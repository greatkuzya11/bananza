'use strict';
const C = require('./engine/table.json');
// Recovered controller 0x4fd04 (arm64, build 2.1.1). Operates in the original
// table coordinates and outputs virtual touch positions on a 1024x768 surface.
// The constants appear consecutively in the per-team controller at +244.
const levels = [
  [0.06, 0.9, 0.8, 0.65, 0.1, 0.15, 0.9, 0.35, 0.2, 0.4, 0.075, 0.95, 0.08, 400, 600, 400, 600, 400, 600],
  [0.15, 0.8, 0.7, 0.65, 0.25, 0.4, 0.8, 0.4, 0.4, 0.3, 0.1, 0.95, 0.1, 300, 500, 200, 400, 200, 400],
  [0.25, 0.7, 0.6, 0.75, 0.25, 0.6, 0.7, 0.5, 0.6, 0.3, 0.2, 0.95, 0.15, 200, 300, 100, 300, 100, 200],
  [0.32, 0.58, 0.52, 0.86, 0.14, 0.72, 0.64, 0.56, 0.63, 0.36, 0.065, 0.88, 0.18, 95, 110, 110, 180, 75, 90],
];
// Round at the same points as single-precision ARM operations. Tiny differences
// in accumulated slide and angle otherwise move the instant of a kick.
const f32 = Math.fround,
  presets = levels.map((row) => row.map(f32));
const mul = (a, b) => f32(a * b),
  add = (a, b) => f32(a + b);
const blend = (old, value, keep) => add(mul(keep, old), mul(f32(1 - keep), value));
function brain(team) {
  return [team, team + 2, team + 4].map((i) => ({
    i,
    held: 0,
    mode: 0,
    until: -1,
    slide: 0,
    noise: 0,
    x: 0,
    y: 0,
    aim: 0,
    prev: 0,
    drive: 0,
    turns: 0,
    spin: 0,
    jitter: 0,
  }));
}
function manage(team, bars, level, now, ball, pose, rng, send, hero, delta = 1 / 60) {
  let [
    gain,
    smooth,
    inertia,
    shoot,
    spinChance,
    aimGain,
    wind,
    top,
    spinGain,
    spinDecay,
    noise,
    noiseDecay,
    centering,
    delay,
    span,
    run,
    runSpan,
    rest,
    restSpan,
  ] = presets[level];
  // Dron winds up earlier, Max prioritizes intercepts and holds his keeper longer.
  if (hero === 'dron') {
    delay *= 0.72;
    spinChance += 0.12;
    top *= 1.14;
    shoot -= 0.09;
  }
  if (hero === 'max') {
    smooth *= 0.92;
    centering *= 1.24;
    span *= 0.82;
  }
  const [x, h, z, speed] = ball.map(f32),
    fast = Math.min(1, f32(speed / 14)),
    dir = team ? 1 : -1;
  const draw = () => f32(rng()),
    signed = () => f32(2 * draw() - 1);
  const ms = mul(f32(delta), 1000);
  const deadline = (base, span) => Math.trunc(add(add(now, base), mul(draw(), span)));
  const adjusted = (t) => f32(t - mul(fast, mul(t, f32(0.9))));
  for (const a of bars) {
    a.dist = dir * f32(z - pose[a.i][2]);
    a.abs = Math.abs(a.dist);
    if (hero === 'max' && C.rows[a.i].offsets.length === 1) a.abs *= 0.68;
  }
  // Native comparator converts the difference to an integer, so sub-unit ties
  // retain the previous ordering. Release the bar ranked third.
  for (let j = 1; j < 3; j++)
    for (let k = j; k && Math.trunc(f32(bars[k - 1].abs - bars[k].abs)) > 0; k--) {
      [bars[k - 1], bars[k]] = [bars[k], bars[k - 1]];
    }
  const far = bars[2];
  if (far.held) {
    send('up', far.i);
    far.held = 0;
  }
  for (let n = 0; n < 2; n++) {
    const a = bars[n],
      i = a.i;
    if (a.mode === 4) {
      if (now <= a.until) continue;
      a.mode = 0;
      a.until = -1;
    }
    if (!a.held) {
      send('grab', i);
      a.held = 1;
      a.x = 0;
      a.y = 0;
    }
    const [bx, by, , rot] = pose[i],
      { offsets } = C.rows[i],
      keeper = offsets.length === 1;
    const limit = f32(C.rows[i].limit),
      edge = f32(limit - f32(0.01));
    let nearest = 1000,
      offset = 0;
    for (const local of offsets) {
      if (!keeper && Math.abs(f32(x - f32(local))) >= add(limit, f32(C.radius))) continue;
      const gap = f32(x - add(f32(bx), f32(local)));
      if (f32(add(Math.abs(gap), draw()) - 0.5) < nearest) {
        nearest = Math.abs(gap);
        offset = gap;
      }
    }
    if (nearest === 1000) continue;
    let rate = mul(gain, add(fast, mul(f32(1 - fast), f32(keeper ? 0.8 : 0.6))));
    if (keeper) rate = mul(rate, f32([0.8, 1, 1.2, 1.35][level] * (hero === 'max' ? 1.25 : 1)));
    a.noise = add(mul(inertia, a.noise), mul(mul(f32(1 - inertia), gain), signed()));
    const drift = f32(-offset - (keeper ? 0 : mul(x, f32(0.06))));
    a.slide = blend(a.slide, add(mul(drift, rate), a.noise), smooth);
    const angle = f32(Math.atan2(pose[i][4] ?? f32(Math.sin(rot)), pose[i][5] ?? f32(Math.cos(rot)))) * dir;
    let force = 0;
    switch (a.mode) {
      case 0:
        if (h < by && nearest < f32(0.8) && a.abs < f32(1.1)) {
          a.mode = 1;
          a.until = deadline(adjusted(delay), adjusted(span));
        }
        break;
      case 1:
        if (now > a.until) {
          const choice = draw();
          if (choice < shoot) {
            a.mode = 2;
            a.aim = f32((add(55, mul(draw(), 20)) * Math.PI) / 180);
            a.prev = angle;
            a.drive = 0;
            a.turns = +(a.dist > 0);
          } else if (choice < add(shoot, spinChance)) {
            a.mode = 3;
            a.until = deadline(run, runSpan);
          } else a.mode = 0;
        }
        break;
      case 2: {
        const target = a.turns > 0 ? top : Math.min(top, mul(aimGain, f32(a.aim - angle)));
        force = a.drive = blend(a.drive, target, wind);
        if (f32(a.prev - angle) > Math.PI) a.turns--;
        if (a.turns <= 0 && angle >= f32(a.aim - f32(Math.PI / 180))) {
          a.mode = 0;
          a.until = -1;
        }
        a.prev = angle;
        break;
      }
      case 3:
        force = a.spin = blend(a.spin, spinGain, spinDecay);
        if (now > a.until) {
          send('up', i);
          a.held = 0;
          a.mode = 4;
          a.until = deadline(rest, restSpan);
        }
        break;
    }
    if (!a.held) continue;
    a.jitter = add(mul(noiseDecay, a.jitter), mul(mul(f32(1 - noiseDecay), noise), signed()));
    force = add(force, a.jitter);
    if (a.mode === 0 || a.mode === 1 || a.mode === 4) force = f32(force - mul(centering, angle));
    a.x = add(a.x, mul(dir * force, mul(ms, f32(2.2))));
    if (!((bx > edge && a.slide < 0) || (bx < -edge && a.slide > 0)))
      a.y = add(a.y, mul(a.slide, mul(ms, f32(2.6))));
    send('move', i, a.x, a.y);
  }
}

module.exports = { brain, manage, f32, mul, add };
