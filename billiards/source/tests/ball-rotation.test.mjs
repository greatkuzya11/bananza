import assert from 'node:assert/strict';
import test from 'node:test';
import { orientationOf, rollOnCloth, turnBall } from '../lib/ball-rotation.ts';
import { paintBallPixels } from '../lib/ball-surface.ts';
import { R, STEP, playShot, rack, startShot, step } from '../lib/pool.ts';

const pose = () => [0, 0, 0, 1];
const aim = { angle: 0, power: .48, spinX: 0, spinY: 0 };
function front([x, y, z, w]) {
  return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
}
function near(actual, expected, tolerance = 1e-9) {
  assert.equal(actual.length, expected.length);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < tolerance, v + ' vs ' + expected[i]));
}
function rollingQuarter(dx, dy) {
  const duration = .5;
  const speed = Math.PI * R / (2 * duration);
  const vx = dx * speed, vy = dy * speed;
  const spin = { x: vy / R, y: vx / R, z: 0 };
  const q = pose();
  for (let i = 0; i < 72; i++) rollOnCloth(q, spin, vx, vy, R, STEP);
  return q;
}

test('a painted number rolls from the crown to the silhouette in the direction of travel', () => {
  near(front(rollingQuarter(1, 0)), [1, 0, 0]);
  near(front(rollingQuarter(0, 1)), [0, -1, 0]);
  // This diagonal cancelled the old 2-D angle increment.
  const d = Math.hypot(34, -41);
  near(front(rollingQuarter(34/d, -41/d)), [34/d, 41/d, 0]);
});

test('successive turns use the table axes and carry their previous orientation', () => {
  const a = pose(), b = pose();
  turnBall(a, 0, Math.PI / 2, 0);
  turnBall(a, Math.PI / 2, 0, 0);
  turnBall(b, Math.PI / 2, 0, 0);
  turnBall(b, 0, Math.PI / 2, 0);
  near(front(a), [1, 0, 0]);
  near(front(b), [0, -1, 0]);
  const q = pose();
  turnBall(q, 0, Math.PI, 0);
  near(front(q), [0, 0, -1]);
});

test('racked balls have different poses, and shots never mutate the previous board', () => {
  const board = rack(12345);
  const before = JSON.stringify(board);
  assert.equal(new Set(board.balls.map(b => JSON.stringify(b.orientation))).size, 16);
  const inclinations = board.balls.slice(1).map(b => Math.abs(front(b.orientation)[2]));
  assert.ok(Math.min(...inclinations) < .3);
  assert.ok(Math.max(...inclinations) > .75);
  const sim = startShot(board, aim);
  const untouched = [...sim.balls[1].orientation];
  step(sim);
  assert.deepEqual(sim.balls[1].orientation, untouched);
  assert.notDeepEqual(sim.balls[0].orientation, board.balls[0].orientation);
  assert.equal(JSON.stringify(board), before);
});

test('follow, draw and side spin are reflected on the cue ball', () => {
  const board = rack(72);
  for (const [spinX, spinY] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const sim = startShot(board, { ...aim, spinX, spinY });
    step(sim);
    if (spinY) assert.equal(Math.sign(sim.angular[0].y), spinY);
    if (spinX) assert.equal(Math.sign(sim.angular[0].z), spinX);
    assert.notDeepEqual(sim.balls[0].orientation, board.balls[0].orientation);
  }
});

test('placing a legacy cue ball, saving, joining late and skipping frames preserve the pose', () => {
  const old = rack(44);
  old.inHand = true;
  for (const b of old.balls) delete b.orientation;
  const shot = { ...aim, place: { x: 200, y: 270 } };
  const sim = startShot(old, shot);
  near(sim.balls[0].orientation, orientationOf(old.balls[0]));
  assert.equal(sim.balls[0].x, 200);
  // Both the authoritative Worker and clients integrate steps independent of paint frequency.
  const expected = playShot(old, shot).state;
  const other = startShot(JSON.parse(JSON.stringify(old)), shot);
  while (!other.done) {
    for (let i = 0; i < 31 && !other.done; i++) step(other);
  }
  for (const ball of expected.balls) {
    assert.deepEqual(other.balls[ball.id].orientation, ball.orientation);
    assert.ok(Math.abs(Math.hypot(...ball.orientation) - 1) < 1e-9);
  }
  const final = JSON.stringify(other.balls);
  step(other);
  assert.equal(JSON.stringify(other.balls), final);
  const restored = JSON.parse(JSON.stringify(expected));
  near(startShot(restored, aim).balls[0].orientation, expected.balls[0].orientation);
});


test('the rendered badge moves to the rim, the stripe wraps underneath and cue spots rotate', () => {
  const size = 64;
  function sample(id, axisX, axisY, px = 32, py = 32) {
    const q = pose(), rgba = new Uint8ClampedArray(size * size * 4);
    turnBall(q, axisX, axisY, 0);
    paintBallPixels(id, q, size, rgba, null);
    const offset = 4 * (py * size + px);
    return [...rgba.slice(offset, offset + 3)];
  }
  const frontColor = sample(8, 0, 0);
  const sideColor = sample(8, 0, Math.PI / 2);
  assert.ok(frontColor[0] > 220 && sideColor[0] < 60);
  assert.deepEqual(sample(8, 0, Math.PI / 3, 58, 32), frontColor);
  assert.deepEqual(sample(8, 0, Math.PI), frontColor); // opposite numbered spot
  assert.ok(sample(10, 0, 0, 52, 32)[0] < 80);
  assert.ok(sample(10, Math.PI / 2, 0, 52, 32)[0] > 220);
  assert.ok(sample(0, 0, 0)[1] < 100);
  assert.ok(sample(0, 0, Math.PI / 4)[1] > 200);
});

test('small rotating numerals average subpixel detail and colour extends past the clipped silhouette', () => {
  const diameter = 32, bleed = 3, size = diameter + 2 * bleed;
  const pixels = new Uint8ClampedArray(size * size * 4);
  const ink = Uint8Array.from({length:80 * 80}, (_, i) => (i % 80 + Math.floor(i / 80)) % 2 * 255);
  for (const angle of [-.16, -.04, 0, .07, .18]) {
    const q = pose(); turnBall(q, .07, angle, .18);
    paintBallPixels(8, q, size, pixels, ink, bleed);
    const centre = 4 * ((size / 2) * size + size / 2);
    assert.ok(Math.abs(pixels[centre] - (255 + 32) / 2) < 2);
    // A fractional translation can sample outside the ideal circle. These texels
    // supply the edge colour while the final vector circle supplies its coverage.
    assert.equal(pixels[4 * ((size / 2) * size + bleed - 1) + 3], 255);
    assert.equal(pixels[3], 0);
  }
});
