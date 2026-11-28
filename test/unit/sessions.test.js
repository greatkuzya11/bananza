const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');

const {
  createSessionService,
  describeUserAgent,
  parseCookies,
  serializeCookie,
  detectClientKind,
} = require('../../sessions');

const SECRET = 'unit-test-secret';

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      is_blocked INTEGER DEFAULT 0,
      sessions_valid_after INTEGER DEFAULT 0
    );
    CREATE TABLE user_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'web' CHECK(kind IN ('web','android','api')),
      label TEXT DEFAULT NULL,
      user_agent TEXT DEFAULT NULL,
      ip TEXT DEFAULT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      last_seen_at TEXT DEFAULT (datetime('now')),
      expires_at TEXT DEFAULT NULL,
      revoked_at TEXT DEFAULT NULL,
      revoked_reason TEXT DEFAULT NULL
    );
  `);
  db.prepare("INSERT INTO users(username) VALUES('alice'), ('bob')").run();
  return db;
}

function setup() {
  const db = createDb();
  const revocations = [];
  const service = createSessionService({
    db,
    jwtSecret: SECRET,
    onSessionsRevoked: (event) => revocations.push(event),
  });
  return { db, service, revocations, alice: { id: 1, username: 'alice' }, bob: { id: 2, username: 'bob' } };
}

const fakeReq = (headers = {}) => ({ headers, ip: '203.0.113.7' });

test('created sessions verify and carry a session id', () => {
  const { service, alice } = setup();
  const req = fakeReq({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0' });
  const { token, sessionId } = service.createSession(alice, { req });
  const verified = service.verifyAccessToken(token);
  assert.equal(verified.userId, 1);
  assert.equal(verified.sessionId, sessionId);
  assert.equal(verified.legacy, false);
  const [listed] = service.listSessions(1, { currentSessionId: sessionId });
  assert.equal(listed.current, true);
  assert.equal(listed.browser, 'Chrome');
  assert.equal(listed.os, 'Windows');
  assert.equal(listed.ip, '203.0.113.7');
});

test('revoking a session rejects its token and notifies once', () => {
  const { service, revocations, alice } = setup();
  const first = service.createSession(alice);
  const second = service.createSession(alice);
  assert.equal(service.revokeSession(1, first.sessionId), true);
  assert.equal(service.revokeSession(1, first.sessionId), false);
  assert.equal(service.verifyAccessToken(first.token), null);
  assert.ok(service.verifyAccessToken(second.token));
  assert.deepEqual(revocations.map((event) => event.sessionIds), [[first.sessionId]]);
});

test('users cannot revoke sessions of other users', () => {
  const { service, alice, bob } = setup();
  const bobSession = service.createSession(bob);
  assert.equal(service.revokeSession(alice.id, bobSession.sessionId), false);
  assert.ok(service.verifyAccessToken(bobSession.token));
});

test('revokeAllForUser keeps the current session and invalidates legacy tokens', () => {
  const { service, revocations, alice, bob } = setup();
  const legacy = jwt.sign({ id: 1, username: 'alice', iat: Math.floor(Date.now() / 1000) - 10 }, SECRET, { expiresIn: '30d' });
  const current = service.createSession(alice);
  const other = service.createSession(alice);
  const bobSession = service.createSession(bob);
  assert.equal(service.verifyAccessToken(legacy).legacy, true);

  const revoked = service.revokeAllForUser(1, { exceptSessionId: current.sessionId, reason: 'test' });
  assert.equal(revoked, 1);
  assert.ok(service.verifyAccessToken(current.token));
  assert.equal(service.verifyAccessToken(other.token), null);
  assert.equal(service.verifyAccessToken(legacy), null);
  assert.ok(service.verifyAccessToken(bobSession.token));
  assert.equal(revocations.at(-1).allLegacy, true);
});

test('blocked users and expired sessions are rejected', () => {
  const { db, service, alice } = setup();
  const session = service.createSession(alice);
  db.prepare('UPDATE users SET is_blocked=1 WHERE id=1').run();
  assert.equal(service.verifyAccessToken(session.token), null);
  assert.deepEqual(service.verifyAccessToken(session.token, { reportBlocked: true }), { blocked: true, userId: 1 });
  db.prepare('UPDATE users SET is_blocked=0 WHERE id=1').run();
  db.prepare("UPDATE user_sessions SET expires_at=datetime('now', '-1 minute') WHERE id=?").run(session.sessionId);
  assert.equal(service.verifyAccessToken(session.token), null);
});

test('API sessions can be created without expiry', () => {
  const { service, alice } = setup();
  const apiSession = service.createSession(alice, { kind: 'api', ttlSeconds: null, label: 'CI bot' });
  assert.equal(apiSession.expiresAt, null);
  assert.equal(jwt.decode(apiSession.token).exp, undefined);
  const [listed] = service.listSessions(1);
  assert.equal(listed.kind, 'api');
  assert.equal(listed.label, 'CI bot');
});

test('tokens signed with another secret are rejected', () => {
  const { service } = setup();
  const forged = jwt.sign({ id: 1, username: 'alice', sid: 'x' }, 'other-secret');
  assert.equal(service.verifyAccessToken(forged), null);
});

test('prune removes long-revoked sessions', () => {
  const { db, service, alice } = setup();
  const session = service.createSession(alice);
  db.prepare("UPDATE user_sessions SET revoked_at=datetime('now', '-40 days') WHERE id=?").run(session.sessionId);
  assert.equal(service.prune(), 1);
});

test('cookie helpers and client detection', () => {
  assert.deepEqual(parseCookies('a=1; bz_sid=abc%2Edef; a=2'), { a: '1', bz_sid: 'abc.def' });
  const cookie = serializeCookie('bz_sid', 'v', { maxAgeSeconds: 60, secure: true });
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /Max-Age=60/);
  assert.equal(detectClientKind(fakeReq({ 'user-agent': 'Mozilla/5.0 (Linux; Android 14; wv) BananzaAndroid/1.0' })), 'android');
  assert.equal(detectClientKind(fakeReq({ 'x-bananza-client': 'android' })), 'android');
  assert.equal(detectClientKind(fakeReq({ 'user-agent': 'Mozilla/5.0 (Macintosh) Safari/605' })), 'web');
  assert.deepEqual(describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17.0 Mobile Safari/604.1'), { browser: 'Safari', os: 'iOS' });
  assert.deepEqual(describeUserAgent('Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 BananzaAndroid/1.0'), { browser: 'BananZa Android', os: 'Android 14' });
});
