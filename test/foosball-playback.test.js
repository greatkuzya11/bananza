const { test } = require('node:test');
const assert = require('node:assert/strict');

const frame = (tick) => ({ tick, ball: [tick, 0, 0, 0, 0, 0, 1], rods: Array(12).fill(0), ack: [0, 0] });

test('foosball playback advances continuously through jitter, duplicates and bursts', async () => {
  const { networkPlayback, step } = await import('../public/foosball/playback.mjs');
  const playback = networkPlayback(0, () => {});
  let last = 0;
  for (let n = 0; n < 100; n++) {
    if (n % 4 === 0) playback.push(frame(n));
    if (n % 4 === 3) {
      playback.push(frame(n - 1));
      playback.push(frame(n - 3));
    }
    const x = playback.sample(n * step).ball[0];
    assert.ok(x >= last && x - last < 1.2);
    if (n > 8) assert.ok(x > last);
    last = x;
  }
  assert.ok(playback.sample(3000).ball[0] <= 99);
});

test('own rod responds before the round trip, clamps at the stop and smoothly reconciles after ack', async () => {
  const { networkPlayback, step } = await import('../public/foosball/playback.mjs');
  const playback = networkPlayback(1, () => {});
  playback.push(frame(2));
  playback.sample(0);
  playback.input('move', 1, 20, 400, 0);
  for (let n = 1; n < 40; n++) {
    if (n % 2 === 0) {
      const packet = frame(n + 2);
      packet.ack = [1, Number(n >= 10)];
      playback.push(packet);
    }
    const { rods } = playback.sample(n * step);
    assert.equal(rods[0], 0);
    if (n <= 10) {
      assert.equal(rods[2], 2.44);
      assert.ok(rods[3] < 0);
    }
    if (n === 14) assert.ok(rods[2] > 0 && rods[2] < 2.44);
    if (n === 39) assert.equal(rods[2], 0);
  }
});

test('solo runs a full serve at different display rates without waiting for server frames', async () => {
  const { readFileSync } = require('node:fs');
  const { solo } = await import('../public/foosball/solo.mjs');
  const { createTable } = await import('../foosball/physics.mjs');
  const engine = {
    binary: new WebAssembly.Module(readFileSync(require.resolve('../public/foosball/engine/table.wasm'))),
    C: require('../public/foosball/engine/table.json'),
  };
  const options = { bot: 'max', level: 'banana' };
  for (const hz of [30, 60, 90, 120, 144]) {
    const server = createTable(options, 7);
    const start = { ...server.frame(), seed: 7, history: [], tick: 0, round: 'r' };
    const messages = [];
    const play = solo(
      engine,
      options,
      start,
      (op, payload) => messages.push({ op, ...payload }),
      () => {}
    );
    let pose;
    for (let n = 0; n < 3 * hz; n++) pose = play.sample((1000 * n) / hz, () => []);
    let tick = 0,
      goal = -1;
    for (const msg of messages) {
      if (msg.op === 'stream') break;
      assert.ok(msg.target > tick && msg.target <= tick + 6);
      while (tick < msg.target) {
        assert.equal(goal, -1);
        goal = server.step();
        tick++;
      }
    }
    assert.ok(goal >= 0);
    const frame = server.frame();
    assert.deepEqual(pose.rods, frame.rods);
    assert.deepEqual(pose.ball, frame.ball);
  }
});
