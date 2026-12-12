import assert from 'node:assert/strict';
import test from 'node:test';
import { aimingCue, createCueStroke, cueTiming, sampleCueStroke } from '../lib/cue-stroke.ts';
import { H, R, STEP, W, playShot, rack } from '../lib/pool.ts';
import { ClubGame } from '../lib/session.ts';
import { AIM_REFERENCE } from '../lib/aim-ray.ts';

const straight = { angle: 0, power: .55, spinX: 0, spinY: 0 };
const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b);
const xy = p => [p.x, p.y];

test('the tip pulls back, pauses, strikes and follows through with continuous velocity', () => {
  const origin = { x: 450, y: 258 };
  const soft = createCueStroke(origin, { ...straight, power: .04 });
  const hard = createCueStroke(origin, { ...straight, power: 1 });
  assert.ok(hard.back > 3 * soft.back);
  for (const s of [soft, hard]) {
    const resting = aimingCue(s);
    assert.deepEqual(sampleCueStroke(s, -s.windup), resting);
    const half = sampleCueStroke(s, -s.windup + s.pull / 2);
    const peak = sampleCueStroke(s, -s.drive - 1);
    assert.ok(half.x < resting.x && peak.x < half.x);
    assert.deepEqual(peak, sampleCueStroke(s, -s.drive));
    const forward = sampleCueStroke(s, -s.drive / 2);
    const contact = sampleCueStroke(s, 0);
    assert.ok(peak.x < forward.x && forward.x < contact.x);
    near(contact.x, origin.x - R);
    near(contact.y, origin.y);
    const dt = .001;
    near(1000 * (contact.x - sampleCueStroke(s, -dt).x) / dt, s.tipSpeed, .03);
    near(1000 * (sampleCueStroke(s, dt).x - contact.x) / dt, s.tipSpeed, .03);
    const follow = sampleCueStroke(s, s.follow);
    assert.ok(follow.x > contact.x && follow.opacity === 1);
    const lifted = sampleCueStroke(s, s.follow + 110);
    assert.ok(lifted.x < follow.x && lifted.lift > 0 && lifted.opacity < 1);
    assert.equal(sampleCueStroke(s, s.follow + 206), null);
  }
});

test('the cue meets the selected side of the ball and stays in view on every rail', () => {
  const cases = [[R + 1, 180, 0], [W - R - 1, 320, Math.PI], [250, R + 1, Math.PI / 2],
    [730, H - R - 1, -Math.PI / 2], [R + 1, R + 1, Math.PI / 4]];
  for (const [x,y,angle] of cases) {
    for (const spinX of [-.8, 0, .8]) {
      const s = createCueStroke({x,y}, { angle, power: 1, spinX, spinY: .6 });
      const peak = sampleCueStroke(s, -s.drive);
      assert.ok(peak.x >= -34.01 && peak.x <= W + 34.01 && peak.y >= -34.01 && peak.y <= H + 34.01);
      const hit = sampleCueStroke(s, 0), dx = hit.x - x, dy = hit.y - y;
      near(-s.uy * dx + s.ux * dy, R * .58 * spinX);
      near(dx * dx + dy * dy + (R * .58 * .6) ** 2, R * R);
    }
  }
});

function browserGame(t, board = rack(90)) {
  const data = new Map([['luza.solo.2', JSON.stringify(board)]]);
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  for (const [name, value] of Object.entries({
    document: { hidden: false }, location: { href: 'https://club.test/' },
    localStorage: storage, sessionStorage: storage,
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  const game = new ClubGame(), sounds = [];
  game.audio.cue = power => sounds.push(power);
  game.mount();
  game.resumeTable();
  t.after(() => game.stop());
  return { game, sounds };
}

test('a turn button moves the cue and the rendered contact point on press, then stops on release', t => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const { game } = browserGame(t);
  const original = game.angle, initial = game.model().guide, paints = game.paints;
  const lineTravel = (a, b) => AIM_REFERENCE * Math.hypot(b.nx - a.nx, b.ny - a.ny);
  game.pressTurn(1, 12);
  const tapped = game.model();
  assert.ok(tapped.cue.angle < original);
  assert.ok(game.paints > paints);
  near(lineTravel(initial, tapped.guide), 1, .0001);
  game.frame(now += 275);
  near(game.angle, tapped.cue.angle);
  game.pressTurn(-1, 21);
  game.releaseTurn(21); // A second finger cannot take over this press.
  game.frame(now += 550);
  const heldAngle = game.angle;
  assert.ok(heldAngle < tapped.cue.angle);
  const { cue, guide, balls } = game.model();
  near((tapped.cue.angle-heldAngle)*AIM_REFERENCE, 9, .001); // Six held steps after a stalled frame.
  const inbound = guide.path[1];
  const traceAngle = Math.atan2(inbound.y - balls[0].y, inbound.x - balls[0].x);
  near(traceAngle, cue.angle);
  near(cue.angle, heldAngle);
  game.releaseTurn(12);
  game.frame(now += 500);
  near(game.angle, heldAngle);
  game.pressTurn(-1, 22);
  game.releaseTurn(22);
  const reversed = game.model();
  assert.ok(game.angle > heldAngle);
  near(lineTravel(guide, reversed.guide), 1, .0001);
  game.fine(-1, true);
  near(lineTravel(reversed.guide, game.model().guide), .25, .0001);
});

test('starting a shot or losing game interaction cannot leave the turn button running', t => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const board = rack(802);
  board.inHand = true;
  const { game } = browserGame(t, board);
  game.point({x:320, y:250});
  game.shoot();
  game.point({x:520, y:250});
  game.fine(-1);
  game.pressTurn(1, 1);
  const preview = game.model();
  near(preview.cue.angle, 0);
  assert.equal(preview.guide.ballId, 1);
  game.shoot();
  const run = game.run;
  near(run.shot.angle, preview.cue.angle);
  game.frame(now = run.impactAt + 11);
  const ball = run.sim.balls[0];
  near(Math.atan2(ball.vy, ball.vx), Math.atan2(preview.guide.y - 250, preview.guide.x - 320));
  game.frame(now = run.impactAt + 600);
  assert.equal(run.sim.first, preview.guide.ballId);
  near(game.angle, preview.cue.angle);
  game.newSolo();
  game.pressTurn(-1, 2);
  const interrupted = game.angle;
  game.setDialog('settings');
  game.setDialog('');
  game.frame(now += 500);
  near(game.angle, interrupted);
  game.pressTurn(1, 3);
  const beforeHide = game.angle;
  assert.ok(beforeHide < interrupted);
  document.hidden = true;
  game.frame(now += 500);
  document.hidden = false;
  game.frame(now += 500);
  near(game.angle, beforeHide);
});

test('the usual shoot action keeps the placed cue ball at rest until a single audible contact', t => {
  const board = rack(67);
  board.inHand = true;
  const { game, sounds } = browserGame(t, board);
  const place = { x: 380, y: 265 };
  game.point(place);
  game.shoot(); // Confirm ball in hand.
  game.point({ x: 600, y: 265 });
  const aimed = game.model().cue;
  game.shoot();
  const run = game.run;
  game.shoot(); // Repeated input cannot start another stroke.
  assert.equal(game.run, run);
  assert.deepEqual(game.model().cue, aimed);
  assert.equal(game.canAct, false);
  for (const time of [-run.stroke.drive, -1]) {
    game.frame(run.impactAt + time);
    assert.equal(run.sim, null);
    assert.deepEqual(xy(game.visibleBalls[0]), xy(place));
    assert.equal(game.visibleBalls[0].vx, 0);
    assert.equal(sounds.length, 0);
  }
  game.frame(run.impactAt);
  assert.deepEqual(sounds, [run.shot.power]);
  assert.equal(run.sim.steps, 0);
  near(game.model().cue.x, place.x - R);
  game.frame(run.impactAt + STEP * 1000 + .01);
  assert.ok(game.visibleBalls[0].x > place.x);
  assert.ok(game.model().cue.x < game.visibleBalls[0].x - R);
  game.frame(run.impactAt + run.stroke.follow + 210);
  assert.equal(game.model().cue, null);
  game.frame(run.impactAt + 22000);
  assert.equal(sounds.length, 1);
  assert.equal(game.run, null);
  assert.deepEqual(game.board, playShot(board, run.shot).state);
});

test('the computer uses the same stroke and impulse as a human player', t => {
  const { game, sounds } = browserGame(t, rack(185, 1, [0, 0], 1));
  const now = performance.now();
  game.frame(now + 1000);
  const aim = game.model().cue;
  assert.ok(aim);
  game.frame(now + 1900);
  const run = game.run;
  assert.deepEqual(game.model().cue, aim);
  game.frame(run.impactAt - 2);
  assert.equal(run.sim, null);
  assert.deepEqual(sounds, []);
  game.frame(run.impactAt + 8);
  assert.ok(run.sim.balls[0].vx > 0);
  assert.deepEqual(sounds, [run.shot.power]);
});

test('a room peer samples the shared impact clock, including replay catch-up and old saved shots', t => {
  const before = rack(234);
  const { game, sounds } = browserGame(t, before);
  const move = { ...straight, angle: .016 };
  const final = playShot(before, move);
  const start = 9000, wait = cueTiming(move.power, true).windup;
  const room = {
    code:'AB234C', seat:1, revision:3, paired:true, departed:null, votes:0, theme:'emerald',
    names:['А','Б'], now:start - wait + 160, ready:start + Math.round(final.seconds * 1000),
    board:final.state, replay:{before, shot:move, start, id:'current'},
  };
  game.applyRoom(room, true);
  const run = game.run;
  assert.equal(run.sim, null);
  assert.deepEqual(game.model().cue, sampleCueStroke(run.stroke, room.now - start));
  assert.deepEqual(sounds, []);
  game.nextPoll = Infinity;
  game.frame(run.impactAt - 1);
  assert.equal(run.sim, null);
  game.frame(run.impactAt + 30);
  assert.deepEqual(sounds, [move.power]);
  game.applyRoom({...room, now:start + 35});
  assert.equal(game.run, run);
  assert.deepEqual(sounds, [move.power]);
  // A replay received well after contact (including a pre-animation room) skips
  // the backswing and old audio, matching the authoritative physics immediately.
  game.applyRoom({...room, now:start + 600, replay:{...room.replay,id:'late'}}, true);
  assert.equal(game.model().cue, null);
  assert.equal(game.run.sim.steps, Math.floor(600 / (STEP * 1000)));
  assert.deepEqual(sounds, [move.power]);
  game.frame(game.run.impactAt + 22000);
  assert.deepEqual(game.board, final.state);
});
