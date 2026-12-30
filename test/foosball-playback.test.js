const { test } = require('node:test');
const assert = require('node:assert/strict');

// This serve ends in a goal with the rounded kick direction.
const scoringSeed = 30;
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
    const server = createTable(options, scoringSeed);
    const start = { ...server.frame(), seed: scoringSeed, history: [], tick: 0, round: 'r' };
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

test('the scoring frame keeps the impact velocity before the next serve', async () => {
  const { createTable } = await import('../foosball/physics.mjs');
  const table = createTable({ bot: 'max', level: 'banana' }, scoringSeed);
  let frame;
  for (let n = 0; n < 200; n++) {
    const goal = table.step();
    frame = table.frame();
    if (goal >= 0) break;
    assert.equal(frame.impact, undefined);
  }
  assert.ok(frame.impact);
  assert.ok(frame.ball[0] * frame.impact.velocity[0] > 0);
  assert.equal(frame.impact.rods.length, 12);
  table.serve();
  assert.equal(table.frame().impact, undefined);
});

test('both nets absorb the shot near its impact point while rods coast and respond to drags', async () => {
  const { goalMotion, netOffset } = await import('../public/foosball/goal.mjs');
  for (const d of [-1, 1]) {
    const shot = {
      ...frame(0),
      ball: [6.05 * d, 0.56, 0.3, 0, 0, 0, 1],
      impact: { velocity: [d * 9, 0, 0], rods: [1, -3, ...Array(10).fill(0)] },
    };
    const motion = goalMotion(shot, 0, true);
    const start = motion.sample(0);
    assert.deepEqual(start.ball, shot.ball);
    let far = 0,
      stretch = 0;
    for (let ms = 0; ms < 3000; ms += 10) {
      const pose = motion.sample(ms);
      assert.ok([...pose.ball, ...pose.rods].every(Number.isFinite));
      assert.ok(d * pose.ball[0] >= 6 && d * pose.ball[0] < 6.94);
      far = Math.max(far, d * pose.ball[0]);
      const offset = netOffset(pose.net, 1, pose.net.y);
      stretch = Math.max(stretch, offset);
      assert.equal(netOffset(pose.net, 0, pose.net.y), 0);
      assert.equal(netOffset(pose.net, 1, 1.32), 0);
      if (offset > 0.15) assert.ok(offset > netOffset(pose.net, 1, -1));
    }
    assert.ok(far > 6.75 && stretch > 0.15);
    assert.ok(Math.abs(netOffset(motion.sample(1800).net, 1, 0.56)) < 0.01);
    const pose = motion.sample(250);
    assert.notEqual(pose.rods[0], start.rods[0]);
    assert.notDeepEqual(pose.rods, motion.sample(1800).rods);
    assert.notDeepEqual(pose.ball, motion.sample(1800).ball);
    motion.move(2, 15, 50, 250);
    assert.ok(motion.sample(250).rods[4] > pose.rods[4] + 0.3);
    motion.move(2, 0, -25, 1600);
    assert.ok(motion.sample(1600).rods[4] < -0.2);
    assert.deepEqual(shot.rods, Array(12).fill(0));
  }
});

test('a human can leave a playable ball still without triggering another serve', async () => {
  const { createTable } = await import('../foosball/physics.mjs');
  for (const options of [{}, { bot: 'max', level: 'banana' }]) {
    const world = createTable(options, 0);
    for (let n = 0; n < 1000; n++) {
      assert.equal(world.step(), -1);
      const frame = world.frame();
      assert.notEqual(frame.sound, 'whistle-short', 'unexpected serve at step ' + n);
      if (n > 500) assert.ok(Math.abs(frame.ball[0] + 1) < 1.07);
    }
  }
});

test('only an unreachable ball or a stranded CPU-only ball can cause a new serve', async () => {
  const { deadBallCheck } = await import('../public/foosball/engine/dead-ball.mjs');
  const C = require('../public/foosball/engine/table.json');
  function replay(x, y, bot, seconds, dx = 0) {
    const check = deadBallCheck(C, bot);
    for (let n = 0; n <= seconds * 60; n++) {
      if (check({ x: x + n * dx, y, z: C.radius, vx: dx / C.step_size, vy: 0, vz: 0 }, (n * 1000) / 60))
        return true;
    }
    return false;
  }
  assert.equal(replay(-5, 3.55, false, 3), true);
  assert.equal(replay(5, -3.55, true, 3), true);
  assert.equal(replay(-5, 2.1, true, 9), false);
  assert.equal(replay(0, 3.65, true, 9), false);
  assert.equal(replay(1, 0, false, 12), false);
  assert.equal(replay(1, 0, true, 4), false);
  assert.equal(replay(1, 0, true, 7), true);
  assert.equal(replay(1, 0, true, 8, 0.002), false);
});

test('boot offset steers actual ODE kicks continuously at different powers on either team', async () => {
  const { createTable } = await import('../foosball/physics.mjs');
  const { shotDirection } = await import('../public/foosball/engine/aim.mjs');
  const C = require('../public/foosball/engine/table.json');
  function shoot(i, power, offset) {
    const game = createTable({}, 11);
    const row = C.rows[i];
    const x = row.x + Math.sign(power) * 0.62,
      y = -row.offsets[0] + offset;
    game.serve(0, { x, y });
    game.input(i, 'grab');
    game.input(i, 'move', -power, 0);
    game.input(i, 'up');
    for (let n = 0; n < 10; n++) {
      game.step();
      const [bx, by] = game.frame().ball;
      const length = Math.hypot(bx - x, by - y);
      if (length < 0.001) continue;
      const guide = shotDirection(C, row, 0, x, y, C.radius);
      assert.ok(guide && Math.hypot((bx - x) / length - guide.x, (by - y) / length - guide.y) < 0.01);
      return (Math.atan2(by - y, Math.abs(bx - x)) * 180) / Math.PI;
    }
    return null;
  }
  for (const i of [1, 4]) {
    for (const power of [-20, -14, -7, 7, 14, 20]) {
      let angle = shoot(i, power, 0);
      assert.ok(angle !== null && Math.abs(angle) < 0.1);
      for (const offset of [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4]) {
        const right = shoot(i, power, offset),
          left = shoot(i, power, -offset);
        assert.ok(right > angle + 3 && right < angle + 11, [i, power, offset, angle, right].join(' '));
        assert.ok(Math.abs(left + right) < 0.1);
        angle = right;
      }
      assert.equal(shoot(i, power, 0.5), null);
    }
  }
});

test('aim preserves shot speed and leaves moving deflections, rails and repeated contacts alone', async () => {
  const { aimedKick } = await import('../public/foosball/engine/aim.mjs');
  const C = require('../public/foosball/engine/table.json');
  const rows = C.rows.map((row) => ({ ...row, y: 0, a: 0.26, w: 7, v: 0 }));
  const ball = { x: 3.62, y: 1.4, z: C.radius, vx: 0, vy: 0 };
  const state = new Float32Array(81);
  state[0] = -ball.y;
  state[2] = 3.86;
  state[5] = 6.68;
  const rod = 1 << (4 + 3);
  state[73] = rod | 1;
  const hit = (previous = 0) => aimedKick(C, rows, ball, state, previous);
  const stopped = hit();
  assert.ok(stopped.vy > 0 && Math.abs(Math.hypot(stopped.vx, stopped.vy) - state[5]) < 1e-6);
  assert.equal(hit(rod), undefined);
  state[73] |= 2;
  assert.equal(hit(), undefined);
  state[73] = rod | 1;
  rows[4].w = 0;
  assert.equal(hit(), undefined);
  rows[4].w = 7;
  ball.vx = -2;
  const moving = hit();
  assert.ok(moving.vy > 0 && moving.vy < stopped.vy);
  ball.vx = -8;
  assert.equal(hit(), undefined);
});
