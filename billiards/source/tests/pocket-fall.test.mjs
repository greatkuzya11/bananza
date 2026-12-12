import assert from 'node:assert/strict';
import test from 'node:test';
import { beginPocketFall, samplePocketFall } from '../lib/pocket-fall.ts';
import { POCKETS, R, STEP, playShot, rack, resolveShot, startShot, step } from '../lib/pool.ts';

const pose = [0, 0, 0, 1];
const spin = { x: 4, y: -3, z: 5 };
const shot = { angle: -Math.PI / 2, power: .31, spinX: 0, spinY: 0 };
function clearTable() {
  const match = rack(72);
  match.opening = false;
  for (const b of match.balls) b.pocketed = b.id !== 0;
  return match;
}

test('all six pockets carry the captured ball into the throat and completely behind the far lip', () => {
  for (const [at, p] of POCKETS.entries()) {
    for (const speed of [9, 290, 1450]) {
      const ball = {
        id: 10, x: p.x - 21 * p.nx - 8 * p.ny, y: p.y - 21 * p.ny + 8 * p.nx,
        vx: speed * (p.nx + .45 * p.ny), vy: speed * (p.ny - .45 * p.nx), orientation: pose,
      };
      const fall = beginPocketFall(ball, spin, at, 1);
      const entry = samplePocketFall(fall, fall.start);
      assert.deepEqual([entry.x, entry.y, entry.orientation], [ball.x, ball.y, ball.orientation]);
      assert.equal(entry.scale, 1);
      assert.equal(entry.shade, 0);
      assert.equal(entry.shadow, 1);
      const rimTime = fall.start + fall.entryTime, epsilon = 1e-6;
      const before = samplePocketFall(fall, rimTime - epsilon);
      const inside = samplePocketFall(fall, rimTime + epsilon);
      assert.ok(!before.belowLip && inside.belowLip);
      assert.ok(Math.hypot(inside.x - before.x, inside.y - before.y) < .001);
      assert.ok(Math.hypot(inside.x - p.x, inside.y - p.y) + R < Math.min(p.rx, p.ry));
      const thud = samplePocketFall(fall, fall.impact);
      const last = samplePocketFall(fall, fall.end - epsilon);
      assert.ok(thud.shade > inside.shade && thud.shade < last.shade);
      assert.ok(last.scale > .75 && thud.scale > last.scale);
      assert.ok(Math.hypot(last.x - p.x, last.y - p.y) - R * last.scale > Math.max(p.rx, p.ry));
      assert.notDeepEqual(thud.orientation, entry.orientation);
      assert.ok(Math.abs(Math.hypot(...thud.orientation) - 1) < 1e-10);
      assert.equal(samplePocketFall(fall, fall.end), null);
      assert.equal(samplePocketFall(fall, fall.start - epsilon), null);
    }
  }
});

test('a grazing pot follows the incoming angle and a gentle ball takes longer to cross the lip', () => {
  const entry = { id: 7, x: 505, y: 20, vx: -80, vy: -180, orientation: pose };
  const slow = beginPocketFall(entry, spin, 1, 0);
  const fast = beginPocketFall({ ...entry, vx: -400, vy: -900 }, spin, 1, 0);
  assert.ok(slow.entryTime > fast.entryTime);
  for (const f of [slow, fast]) {
    const next = samplePocketFall(f, .00001);
    const dx = next.x - entry.x, dy = next.y - entry.y;
    assert.ok(dx < 0 && dy < 0);
    assert.ok(Math.abs(dx / dy - entry.vx / entry.vy) < .001);
    const mid = samplePocketFall(f, f.entryTime + .14);
    assert.ok(mid.x < f.throat.x);
  }
});

test('a scratch is audible once in the pocket and the cue stays down until the descent ends', () => {
  for (const [at, p] of POCKETS.entries()) {
    const match = clearTable();
    Object.assign(match.balls[0], { x: p.x - p.nx * 62, y: p.y - p.ny * 62 });
    const move = { ...shot, angle: Math.atan2(p.ny, p.nx), power: .17 };
    const sim = startShot(match, move);
    const sounds = [];
    while (!sim.done) {
      step(sim, (type, strength, x) => { if (type === 'pocket') sounds.push({ time: sim.elapsed, strength, x }); });
      const f = sim.potted[0];
      if (f && sim.elapsed < f.end) {
        assert.ok(sim.balls[0].pocketed);
        assert.ok(!sim.done);
      }
    }
    const [f] = sim.potted;
    assert.equal(f.at, at);
    assert.equal(sounds.length, 1);
    assert.equal(sounds[0].x, p.x);
    assert.ok(sounds[0].time >= f.impact && sounds[0].time < f.impact + STEP);
    assert.ok(sim.elapsed >= f.end && sim.elapsed < f.end + STEP);
    const next = resolveShot(match, move, sim);
    assert.ok(next.inHand && !next.balls[0].pocketed);
    assert.notDeepEqual([next.balls[0].x, next.balls[0].y], [f.from.x, f.from.y]);
  }
});

test('the final eight finishes falling before the result, with identical frames on a late replay', () => {
  const match = clearTable();
  match.groups = ['solid', 'stripe'];
  Object.assign(match.balls[0], { x: 500, y: 123 });
  Object.assign(match.balls[8], { x: 500, y: 58, pocketed: false });
  const move = { ...shot, called: 1 };
  const host = playShot(match, move);
  assert.equal(host.state.winner, 0);
  const [f] = host.sim.potted;
  assert.deepEqual([f.id, f.at], [8, 1]);
  assert.ok(host.seconds >= f.end);
  const peer = startShot(JSON.parse(JSON.stringify(match)), move);
  while (peer.elapsed < f.impact) step(peer);
  assert.deepEqual(samplePocketFall(peer.potted[0], peer.elapsed), samplePocketFall(f, peer.elapsed));
  while (!peer.done) step(peer);
  assert.deepEqual(resolveShot(match, move, peer), host.state);
});

test('two balls can descend at once and each keeps its own pocket and timing', () => {
  const match = clearTable();
  Object.assign(match.balls[0], { x: 500, y: 35 });
  Object.assign(match.balls[9], { x: 959, y: 459, vx: 125, vy: 125, pocketed: false });
  const { sim } = playShot(match, shot);
  assert.equal(sim.potted.length, 2);
  const [a, b] = sim.potted;
  assert.deepEqual([a.id, a.at, b.id, b.at], [0, 1, 9, 5]);
  assert.ok(b.start > a.start && b.start < a.end);
  const when = b.start + .03;
  assert.ok(samplePocketFall(a, when) && samplePocketFall(b, when));
  assert.equal(samplePocketFall(a, a.end), null);
  assert.ok(samplePocketFall(b, a.end));
  assert.ok(sim.elapsed >= Math.max(a.end, b.end));
});
