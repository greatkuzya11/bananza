const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Database = require('better-sqlite3');
const { createSandbox } = require('../support/runtimeSandbox');
const { createBasicChatScenario, waitFor } = require('../support/scenario');
const { waitForSocketMessage } = require('../support/api');
let createTable;
let sb, a, b, c, chat, group, notes, db;
const req = async (u, p, json, expectedStatus = 200) =>
  (await u.request('/api/foosball/' + p, { method: json ? 'POST' : 'GET', json, expectedStatus })).data;
const act = (user, g, op, status) => req(user, 'games/' + g.code + '/' + op, {}, status);
const invite = () => req(a, 'invites', { chatId: chat.id, arena: 'galaxy' });
before(async () => {
  ({ createTable } = await import('../../foosball/physics.mjs'));
  sb = await createSandbox({ name: 'foosball' });
  ({
    admin: a,
    bob: b,
    carol: c,
    privateChat: chat,
    groupChat: group,
  } = await createBasicChatScenario(sb.baseUrl));
  notes = (await a.request('/api/chats')).data.find((r) => r.is_notes);
  db = new Database(path.join(sb.appDir, 'bananza.db'));
});
after(async () => {
  db?.close();
  await sb?.stop();
});
test('all hero and level pairings use independent finite ODE worlds', () => {
  const results = new Set();
  for (const bot of ['kuzy', 'dron', 'max'])
    for (const level of ['easy', 'club', 'pro', 'banana']) {
      const t = createTable({ bot, level }, 42);
      for (let i = 0; i < 800; i++) {
        if (t.step() >= 0) t.serve(-1);
      }
      const { ball, rods } = t.frame();
      assert.ok([...ball, ...rods].every(Number.isFinite));
      results.add(rods.join(','));
    }
  assert.equal(results.size, 12);
});
test('access rules, expiry, cancellation and competing games', async () => {
  for (const chatId of [notes.id, group.id]) await req(a, 'invites', { chatId, arena: 'jungle' }, 403);
  await req(b, 'solo', { chatId: notes.id, bot: 'max', level: 'pro', arena: 'beach' }, 403);
  await req(a, 'invites', { chatId: chat.id, arena: 'no' }, 400);
  const g = await invite();
  await req(c, 'games/' + g.code, undefined, 403);
  await act(a, g, 'accept', 403);
  await req(a, 'invites', { chatId: chat.id, arena: 'beach' }, 409);
  await act(b, g, 'decline');
  await act(a, await invite(), 'cancel');
  const late = await invite();
  db.prepare('UPDATE foosball_games SET expires=1 WHERE id=?').run(late.code);
  await act(b, late, 'accept', 409);
  assert.equal((await req(a, 'state')).current, null);
});
test('both users share frames, only control own rods, pause and forfeit, rematch produces one result', async (t) => {
  const g = await invite();
  await act(b, g, 'accept');
  const p = await a.openWebSocket(),
    q = await b.openWebSocket(),
    outsider = await c.openWebSocket();
  t.after(() => [p, q, outsider].forEach((ws) => ws.close()));
  const send = (ws, op, i, x, y) => ws.send(JSON.stringify({ type: 'foosball', id: g.code, op, i, x, y }));
  const frame = (ws, predicate = () => true) =>
    waitForSocketMessage(ws, (m) => m.type === 'foosball_frame' && predicate(m));
  let leaked = false;
  outsider.on('message', (m) => {
    if (JSON.parse(m).type === 'foosball_frame') leaked = true;
  });
  for (const ws of [p, q, outsider]) send(ws, 'join');
  const [first, second] = await Promise.all([frame(p), frame(q)]);
  assert.deepEqual(first, second);
  send(q, 'grab', 0);
  send(q, 'move', 0, 50, 80);
  send(p, 'grab', 2);
  send(p, 'move', 2, 45, 95);
  const moved = await frame(q, (m) => Math.abs(m.rods[4]) > 0.1);
  assert.ok(Math.abs(moved.rods[0]) < 0.01);
  assert.equal(leaked, false);
  send(q, 'leave');
  await waitFor(async () => assert.ok((await req(a, 'state')).current.expires > Date.now() + 175000));
  const resumed = waitForSocketMessage(q, (m) => m.type === 'foosball_frame' && m.tick > moved.tick, 1500);
  send(q, 'join');
  await resumed;
  const active = (await req(a, 'state')).current;
  assert.equal(active.expires, null);
  assert.ok(active.ready > 0 && active.ready <= active.now);
  q.close();
  await waitFor(async () => assert.ok((await req(a, 'state')).current.expires));
  db.prepare('UPDATE foosball_games SET expires=1 WHERE id=?').run(g.code);
  const done = await req(a, 'games/' + g.code);
  assert.equal(done.reason, 'timeout');
  assert.equal(done.winner, 0);
  await act(b, g, 'resign', 409);
  assert.equal(
    db.prepare("SELECT COUNT(*) n FROM chat_system_events WHERE event_type='foosball_result'").get().n,
    1
  );
  const again = await act(b, g, 'rematch');
  await act(a, again, 'accept');
  await act(a, again, 'resign');
  assert.equal((await req(a, 'stats'))[0].wins, 1);
});
test('a long solo pause releases WASM and restores the same ball, rods and AI', () => {
  const config = { bot: 'max', level: 'banana' };
  const a = createTable(config, 19),
    b = createTable(config, 19);
  for (const game of [a, b]) {
    for (let n = 0; n < 75; n++) game.step();
    game.release();
  }
  a.sleep();
  a.wake();
  assert.deepEqual(a.frame(), b.frame());
  for (let n = 0; n < 340; n++) {
    const goal = a.step();
    assert.equal(goal, b.step());
    if (goal >= 0) {
      a.serve(-1);
      b.serve(-1);
    }
  }
  assert.deepEqual(a.frame(), b.frame());
});
test('the newest device takes over, blocking ends play and releases both seats', async (t) => {
  const g = await invite();
  await act(b, g, 'accept');
  const first = await a.openWebSocket(),
    second = await a.openWebSocket();
  t.after(() => {
    first.close();
    second.close();
  });
  const join = JSON.stringify({ type: 'foosball', op: 'join', id: g.code });
  first.send(join);
  await waitFor(async () => assert.equal((await req(a, 'state')).current.online[0], true));
  const replaced = waitForSocketMessage(first, (m) => m.type === 'foosball_update' && m.event === 'replaced');
  second.send(join);
  await replaced;
  first.close();
  assert.equal((await req(a, 'state')).current.online[0], true);
  await b.request('/api/blocks/' + a.user.id, { method: 'PUT' });
  assert.equal((await req(a, 'state')).current, null);
  assert.equal((await req(b, 'state')).current, null);
  await b.request('/api/blocks/' + a.user.id, { method: 'DELETE' });
});

test('solo worker verifies sparse steps, rejects foreign rods and resumes the same serve', async (t) => {
  const { applyControls, restore } = await import('../../public/foosball/engine/controls.mjs');
  const g = await req(a, 'solo', { chatId: notes.id, bot: 'max', level: 'banana', arena: 'beach' });
  const ws = await a.openWebSocket();
  t.after(() => ws.close());
  const send = (op, data = {}) => ws.send(JSON.stringify({ type: 'foosball', id: g.code, op, ...data }));
  const join = (timeout) => {
    const start = waitForSocketMessage(ws, (m) => m.type === 'foosball_frame' && !!m.history, timeout);
    send('join', { local: true });
    return start;
  };
  const { round, seed } = await join();
  const client = createTable(g, seed);
  const controls = [
    [0, 1, 7, 23],
    [2, 3, 11, -42],
  ];
  send('advance', { round, target: 1, controls: [[1, 1, 1, 60]], goal: 0 });
  send('advance', { round: 'stale', target: 1, controls: [[0, 1, 1, 60]] });
  const check = waitForSocketMessage(ws, (m) => m.check && m.tick === 30);
  applyControls(client, controls);
  for (let n = 1; n <= 30; n++) {
    assert.equal(client.step(), -1);
    if (n === 1 || n % 6 === 0) send('advance', { round, target: n, controls: n === 1 ? controls : [] });
    if (n % 6 === 0 && n < 30) await new Promise((resolve) => setTimeout(resolve, 110));
  }
  const verified = await check;
  // Compare wire values (JSON serializes negative zero as zero).
  const wire = (pose) => JSON.parse(JSON.stringify(pose));
  const expected = wire(client.frame());
  assert.deepEqual(verified.rods, expected.rods);
  assert.deepEqual(verified.ball, expected.ball);
  send('leave');
  const start = await join(1500);
  assert.notEqual(start.round, round);
  assert.equal(start.tick, 30);
  const restored = createTable(g, start.seed, start.side);
  const pose = wire(restore(restored, start));
  assert.deepEqual(pose.rods, start.rods);
  assert.deepEqual(pose.ball, start.ball);
  client.release();
  for (let n = 0; n < 150; n++) assert.equal(restored.step(), client.step());
  assert.deepEqual(restored.frame(), client.frame());
  const stream = waitForSocketMessage(ws, (m) => m.type === 'foosball_frame' && !m.history && !m.check);
  send('advance', { round: start.round, target: 50000, controls: [], goal: 0 });
  assert.ok((await stream).tick < 40);
  assert.deepEqual((await req(a, 'state')).current.score, [0, 0]);
  await act(a, g, 'resign');
});
