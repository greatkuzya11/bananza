const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { before, after } = require('node:test');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');

const { createSession, makeUser } = require('../support/api');
const { createSandbox } = require('../support/runtimeSandbox');
const { createBasicChatScenario, waitFor } = require('../support/scenario');

let sandbox;
let scenario;

const PNG = Buffer.from(
  '89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D49444154789C6360606060000000040001F61738550000000049454E44AE426082',
  'hex'
);

before(async () => {
  sandbox = await createSandbox({ name: 'sessions-uploads', env: { UPLOADS_ACCESS_MODE: 'enforce' } });
  scenario = await createBasicChatScenario(sandbox.baseUrl);
});

after(async () => {
  await sandbox?.stop?.();
});

function openDb() {
  return new Database(path.join(sandbox.appDir, 'bananza.db'));
}

function sessionCookieFrom(response) {
  const header = response.headers['set-cookie'] || '';
  const match = /bz_sid=([^;]+)/.exec(header);
  return match ? `bz_sid=${match[1]}` : '';
}

async function loginFresh(user, headers = {}) {
  const session = createSession(sandbox.baseUrl, { headers });
  const response = await session.request('/api/auth/login', {
    method: 'POST',
    json: { username: user.username, password: user.password },
  });
  session.token = response.data.token;
  session.user = response.data.user;
  session.cookie = sessionCookieFrom(response);
  return session;
}

async function registerFresh(prefix) {
  const user = makeUser(prefix);
  const session = createSession(sandbox.baseUrl);
  await session.register(user);
  return { user, session };
}

function waitForClose(socket, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('socket did not close')), timeoutMs);
    socket.once('close', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

async function fetchRaw(route, headers = {}) {
  const response = await fetch(new URL(route, `${sandbox.baseUrl}/`), { headers });
  await response.arrayBuffer();
  return response.status;
}

test('login issues a revocable session, media cookie and device list', async () => {
  const { user } = await registerFresh('dev');
  const phone = await loginFresh(user, { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 BananzaAndroid/1.0' });
  const laptop = await loginFresh(user, { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0' });

  assert.ok(jwt.decode(laptop.token).sid, 'token carries a session id');
  assert.match(laptop.cookie, /^bz_sid=/);

  const listed = await laptop.request('/api/auth/sessions');
  const current = listed.data.sessions.find((session) => session.current);
  assert.equal(current.id, jwt.decode(laptop.token).sid);
  assert.equal(current.os, 'Windows');
  const android = listed.data.sessions.find((session) => session.id === jwt.decode(phone.token).sid);
  assert.equal(android.kind, 'android');

  const phoneSocket = await phone.openWebSocket();
  const closed = waitForClose(phoneSocket);
  await laptop.request(`/api/auth/sessions/${android.id}`, { method: 'DELETE' });
  assert.equal(await closed, 4001);
  await phone.request('/api/auth/me', { expectedStatus: 401 });
  await laptop.request('/api/auth/me');

  // Cannot revoke what is not yours.
  const stranger = await registerFresh('strngr');
  await stranger.session.request(`/api/auth/sessions/${current.id}`, { method: 'DELETE', expectedStatus: 404 });
});

test('revoke-others keeps the current device and disables other push subscriptions', async () => {
  const { user, session: first } = await registerFresh('revoke');
  const second = await loginFresh(user);
  const third = await loginFresh(user);
  const secondSid = jwt.decode(second.token).sid;

  const db = openDb();
  try {
    db.prepare(`
      INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth, session_id)
      VALUES(?, ?, 'k', 'a', ?), (?, ?, 'k', 'a', ?)
    `).run(
      first.user.id, `https://push.example/${secondSid}`, secondSid,
      first.user.id, `https://push.example/${jwt.decode(third.token).sid}`, jwt.decode(third.token).sid,
    );
  } finally {
    db.close();
  }

  const result = await third.request('/api/auth/sessions/revoke-others', { method: 'POST' });
  assert.equal(result.data.revoked, 2);
  assert.equal(result.data.current_revoked, false);
  await first.request('/api/auth/me', { expectedStatus: 401 });
  await second.request('/api/auth/me', { expectedStatus: 401 });
  await third.request('/api/auth/me');

  const check = openDb();
  try {
    const rows = check.prepare('SELECT session_id, disabled_at FROM push_subscriptions WHERE user_id=?').all(first.user.id);
    const bySession = Object.fromEntries(rows.map((row) => [row.session_id, row.disabled_at]));
    assert.ok(bySession[secondSid], 'revoked device push is disabled');
    assert.equal(bySession[jwt.decode(third.token).sid], null, 'current device push stays active');
  } finally {
    check.close();
  }
});

test('password change, admin reset and logout end sessions', async () => {
  const { user, session: keep } = await registerFresh('pwd');
  const other = await loginFresh(user);

  const changed = await keep.request('/api/profile/change-password', {
    method: 'POST',
    json: { oldPassword: user.password, newPassword: 'another_password' },
  });
  assert.equal(changed.data.revoked_sessions, 1);
  await other.request('/api/auth/me', { expectedStatus: 401 });
  await keep.request('/api/auth/me');

  await scenario.admin.request(`/api/admin/users/${keep.user.id}/reset-password`, { method: 'POST' });
  await keep.request('/api/auth/me', { expectedStatus: 401 });

  const fresh = await loginFresh({ username: user.username, password: '123456' });
  const logoutResponse = await fresh.request('/api/auth/logout', { method: 'POST' });
  assert.match(logoutResponse.headers['set-cookie'] || '', /bz_sid=;/);
  await fresh.request('/api/auth/me', { expectedStatus: 401 });
});

test('legacy tokens keep working, upgrade to sessions and die on revoke-all', async () => {
  const { user, session } = await registerFresh('legacy');
  const secret = fs.readFileSync(path.join(sandbox.appDir, '.secret'), 'utf8').trim();
  const legacyToken = jwt.sign(
    { id: session.user.id, username: user.username, iat: Math.floor(Date.now() / 1000) - 60 },
    secret,
    { expiresIn: '30d' },
  );
  const legacy = createSession(sandbox.baseUrl, { token: legacyToken });
  await legacy.request('/api/auth/me');

  const upgraded = await legacy.request('/api/auth/session', { method: 'POST', json: {} });
  assert.equal(upgraded.data.upgraded, true);
  assert.ok(jwt.decode(upgraded.data.token).sid);
  assert.match(upgraded.headers['set-cookie'] || '', /bz_sid=/);

  const sessionToken = upgraded.data.token;
  const again = await createSession(sandbox.baseUrl, { token: sessionToken }).request('/api/auth/session', { method: 'POST', json: {} });
  assert.equal(again.data.upgraded, false);

  await createSession(sandbox.baseUrl, { token: sessionToken }).request('/api/auth/sessions/revoke-others', { method: 'POST' });
  await legacy.request('/api/auth/me', { expectedStatus: 401 });
  await createSession(sandbox.baseUrl, { token: sessionToken }).request('/api/auth/me');
});

test('API tokens are listed separately and can be revoked', async () => {
  const { session } = await registerFresh('apitok');
  const issued = await session.request('/api/auth/tokens', { method: 'POST', json: { neverExpires: true, label: 'CI' } });
  const apiClient = createSession(sandbox.baseUrl, { token: issued.data.token });
  await apiClient.request('/api/auth/me');
  const listed = await session.request('/api/auth/sessions');
  assert.equal(listed.data.api_tokens.length, 1);
  assert.equal(listed.data.api_tokens[0].label, 'CI');
  assert.equal(listed.data.api_tokens[0].expires_at, null);
  await session.request(`/api/auth/sessions/${issued.data.session_id}`, { method: 'DELETE' });
  await apiClient.request('/api/auth/me', { expectedStatus: 401 });
});

test('uploads are served only to chat members, uploaders and admins', async () => {
  const { admin, bob, carol, groupChat, privateChat } = scenario;
  const outsider = await registerFresh('outsdr');
  const bobCookieSession = await loginFresh({ username: bob.user.username, password: 'bananza_test_password' });
  const carolCookieSession = await loginFresh({ username: carol.user.username, password: 'bananza_test_password' });
  const outsiderCookieSession = await loginFresh(outsider.user);

  const draft = await bob.uploadPngFile('draft.png');
  const draftUrl = `/uploads/${draft.stored_name}`;
  assert.equal(await fetchRaw(draftUrl, { Cookie: bobCookieSession.cookie }), 200, 'uploader sees unsent file');
  assert.equal(await fetchRaw(draftUrl, { Cookie: carolCookieSession.cookie }), 404, 'unsent file is private');

  await bob.request(`/api/chats/${groupChat.id}/messages`, { method: 'POST', json: { text: 'pic', fileId: draft.id } });
  assert.equal(await fetchRaw(draftUrl, { Cookie: carolCookieSession.cookie }), 200, 'group member sees file');
  assert.equal(await fetchRaw(`${draftUrl}/preview`, { Cookie: carolCookieSession.cookie }), 200);
  assert.equal(await fetchRaw(draftUrl, { Cookie: outsiderCookieSession.cookie }), 404, 'outsider is denied');
  assert.equal(await fetchRaw(`${draftUrl}/preview`, { Cookie: outsiderCookieSession.cookie }), 404);
  assert.equal(await fetchRaw(`${draftUrl}/thumb`, { Cookie: outsiderCookieSession.cookie }), 404);
  assert.equal(await fetchRaw(`${draftUrl}/thumb`, { Cookie: carolCookieSession.cookie }), 200);
  assert.equal(await fetchRaw(draftUrl), 404, 'anonymous is denied');
  assert.equal(await fetchRaw(draftUrl, { Authorization: `Bearer ${carol.token}` }), 200, 'bearer works for API clients');
  assert.equal(await fetchRaw(draftUrl, { Authorization: `Bearer ${admin.token}` }), 200, 'admin sees everything');

  const privateFile = await admin.uploadPngFile('private.png');
  await admin.request(`/api/chats/${privateChat.id}/messages`, { method: 'POST', json: { text: 'dm', fileId: privateFile.id } });
  assert.equal(await fetchRaw(`/uploads/${privateFile.stored_name}`, { Cookie: bobCookieSession.cookie }), 200);
  assert.equal(await fetchRaw(`/uploads/${privateFile.stored_name}`, { Cookie: carolCookieSession.cookie }), 404, 'private chat stays private');

  // Revoked sessions lose media access too.
  await carolCookieSession.request('/api/auth/logout', { method: 'POST' });
  assert.equal(await fetchRaw(draftUrl, { Cookie: carolCookieSession.cookie }), 404);
});

test('chat backgrounds require membership', async () => {
  const { admin, groupChat } = scenario;
  const outsider = await registerFresh('bgout');
  const outsiderCookieSession = await loginFresh(outsider.user);
  const form = new FormData();
  form.append('background', new Blob([PNG], { type: 'image/png' }), 'bg.png');
  const updated = await admin.request(`/api/chats/${groupChat.id}/background`, { method: 'POST', formData: form });
  const backgroundUrl = updated.data.background_url || updated.data.chat?.background_url;
  assert.match(backgroundUrl, /^\/uploads\/backgrounds\//);
  const bob = await loginFresh({ username: scenario.bob.user.username, password: 'bananza_test_password' });
  assert.equal(await fetchRaw(backgroundUrl, { Cookie: bob.cookie }), 200);
  assert.equal(await fetchRaw(backgroundUrl, { Cookie: outsiderCookieSession.cookie }), 404);
  assert.equal(await fetchRaw('/uploads/avatars/missing.png'), 404);
});

test('document guests can load images of their document only', async () => {
  const { admin } = scenario;
  const created = await admin.request('/api/documents', { method: 'POST', json: { title: 'Guest Doc' } });
  const chatId = created.data.id;
  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'doc.png');
  const uploaded = await admin.request(`/api/documents/${chatId}/images`, { method: 'POST', formData: form });
  const previewUrl = `/uploads/${uploaded.data.asset.stored_name}/preview`;
  assert.equal(await fetchRaw(previewUrl), 404);

  const invite = await admin.request(`/api/documents/${chatId}/invite-link`);
  const guestResponse = await fetch(`${sandbox.baseUrl}/api/document-invites/${invite.data.token}/session`);
  await guestResponse.text();
  const guestCookie = /bz_doc_guest=([^;]+)/.exec(guestResponse.headers.get('set-cookie') || '')?.[1];
  assert.ok(guestCookie, 'guest cookie is set');
  assert.equal(await fetchRaw(previewUrl, { Cookie: `bz_doc_guest=${guestCookie}` }), 200);

  const other = await admin.uploadPngFile('not-doc.png');
  await waitFor(async () => {
    assert.equal(await fetchRaw(`/uploads/${other.stored_name}`, { Cookie: `bz_doc_guest=${guestCookie}` }), 404);
  });
});
