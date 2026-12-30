import { deadBallCheck } from './dead-ball.mjs';
import { aimedKick } from './aim.mjs';
import { brain, manage, f32, mul, add } from './brain.mjs';

// ODE starts its quaternion at identity when a new velocity is placed.
// Compose each subsequent rotation with the orientation at contact.
function ballOrientation(state, base) {
  const x = -state[9],
    y = state[7],
    z = -state[8],
    w = state[6];
  if (!base) return [x, y, z, w];
  const [a, b, c, d] = base;
  return [
    w * a + x * d + y * c - z * b,
    w * b + y * d + z * a - x * c,
    w * c + z * d + x * b - y * a,
    w * d - x * a - y * b - z * c,
  ];
}

// Both peers use identical fixed steps, inputs and seeded random numbers.
export function table({ C, binary, compression }, { bot: hero, level }, seed, side) {
  let sound;
  const fx = (name, gain) => {
    if (gain > 0.25) sound = name;
  };
  // Original ODE axes: X increases up the screen, Y is height, Z towards red.
  // Use 60 fixed updates, regardless of a 60/90/120/144 Hz display.
  const { abs, sqrt, min, max, sign, PI, hypot, random } = Math;

  const clamp = (n, l, h) => max(l, min(h, n)),
    sat = (n, m) => clamp(n, -m, m);
  const R = C.radius,
    H = C.bar_posy,
    STEP = C.step_size;
  const rows = C.rows.map((r, i) => ({ ...r, i, team: i % 2, dir: i % 2 ? -1 : 1 }));
  const ball = { active: false },
    pose = rows.map((r) => [0, H, r.x, 0]);
  const gamepad = [brain(0), brain(1)];
  let deadBall,
    frozen,
    nearMiss = 0,
    ode,
    ptr,
    mem,
    clock = 0,
    frameIndex = 0;
  function instantiate() {
    const unsupported = () => 8;
    const env = {
      wasi_snapshot_preview1: {
        fd_close: unsupported,
        fd_fdstat_get: unsupported,
        fd_seek: unsupported,
        fd_write: unsupported,
      },
    };
    ode = new WebAssembly.Instance(binary, env).exports;
    ode._initialize();
  }
  function setupEngine() {
    instantiate();
    ode.init(
      STEP,
      C.iterations,
      C.erp,
      C.cfm,
      H,
      R,
      C.ballDensity,
      C.damping_factor_linear,
      C.damping_factor_angular,
      C.max_speed_angular
    );
    ode.bounds(C.width, C.back);
    ode.material(0, f32(C.friction_mu) * f32(C.tableFriction), f32(C.bounce_factor) * f32(C.tableBounce));
    ode.material(1, f32(C.friction_mu) * f32(C.bar_friction_mu), f32(C.bounce_factor) * f32(C.bar_bounce_factor));
    ode.plane(0, 1, 0, 0, 1);
    const slope = C.corner_slope_pos,
      norm = Math.sqrt(1 + 2 * slope * slope);
    for (const z of [1, -1])
      for (const x of [1, -1])
        ode.plane((x * slope) / norm, 1 / norm, (z * slope) / norm, C.corner_slope_d / norm, 4);
    for (const end of [1, -1]) {
      ode.plane(end, 0, 0, -C.width, end === 1 ? 2 : 3);
      ode.plane(0, 0, end, -C.back, 8);
      for (const p of C.posts) ode.post(p.x || 0, p.y, end * C.end, p.sizex, p.sizey, p.sizez);
    }
    for (const r of rows) {
      const n = r.i,
        d = C.bar_density,
        head = C.head,
        body = C.torso;
      ode.beginBar(n, r.x);
      ode.piece(n, 0, d, 0, 0, C.barRadius, C.barLength, 0);
      for (const x of r.offsets) {
        ode.piece(n, 1, d, x, head.y, head.radius, 0, 0);
        ode.piece(n, 2, d, x, body.y, body.sizex, body.sizey, body.sizez);
        ode.piece(n, 3, C.bar_density_foot, x, C.foot.y, C.foot.radius, C.foot.length, 0);
      }
      ode.endBar(
        n,
        r.limit,
        C.bar_stop_bounce_factor,
        C.bar_damping_factor_linear,
        C.bar_damping_factor_angular,
        C.bar_max_speed_angular
      );
    }
    ptr = ode.readState();
    resetRows();
  }
  function sync() {
    if (!mem || mem.buffer !== ode.memory.buffer) mem = new Float32Array(ode.memory.buffer, ptr, 81 + 64 * 4);
    const b = ball;
    b.x = mem[2];
    b.y = -mem[0];
    b.z = mem[1];
    b.vx = mem[5];
    b.vy = -mem[3];
    b.vz = mem[4];
    b.q = ballOrientation(mem, b.orientation);
    for (const r of rows) {
      const j = 16 + 6 * r.i;
      r.y = sat(-mem[j], f32(r.limit));
      r.a = -f32(Math.atan2(mem[j + 4], mem[j + 5]));
      r.v = -mem[j + 2];
      r.w = -mem[j + 3];
      pose[r.i][0] = -r.y;
      pose[r.i][3] = -r.a;
      pose[r.i][4] = mem[j + 4];
      pose[r.i][5] = mem[j + 5];
    }
  }
  function resetRows(seed = Math.floor(random() * 4294967296)) {
    matchSeed = seed >>> 0;
    ode.resetBars();
    ode.readState();
    sync();
    clock = frameIndex = 0;
    for (const r of rows) Object.assign(r, { owner: null, stamp: 0, last: 0, edge: -1, pending: false });
    gamepad[0] = brain(0);
    gamepad[1] = brain(1);
  }
  // Independent match stream. The seed varies between games, sound never advances it.
  let matchSeed = 0;
  const intRand = () => (matchSeed = (Math.imul(matchSeed, 1664525) + 1013904223) >>> 0) >>> 1;
  const uniform = () => intRand() / 2147483648;
  const firstSide = () => (intRand() & 1 ? 1 : -1);
  function resetBrains() {
    // The native reset clears actions, preserving the sorted sequence of bars.
    for (let t = 0; t < 2; t++) {
      const fresh = brain(t);
      gamepad[t] = gamepad[t].map((a) => fresh[a.i >> 1]);
    }
  }
  function letGo() {
    for (const r of rows)
      if (r.owner !== null) {
        ode.releaseBar(r.i, 0);
        r.owner = null;
        r.pending = false;
      }
  }
  function impulse(side, draw = intRand) {
    return [
      -side * (2 + (draw() % 20) * 0.1),
      (draw() % 10) * 0.005,
      ((draw() % 10) - 5) * 0.008,
      ((draw() % 10) - 5) * 0.01,
      ((draw() % 10) - 5) * 0.01,
      ((draw() % 10) - 5) * 0.01,
    ].map(f32);
  }
  function serve(side = 1, spot) {
    ball.orientation = null;
    // A stationary ball for controlled shots uses the same solver, with both rails closed.
    if (spot) ode.place(-spot.y, R, spot.x, 0, 0, 0);
    else {
      ode.place(side * 6, 2, 0, 0, 0, 0);
      ode.launch(...impulse(side));
    }
    ode.readState();
    sync();
    deadBall = deadBallCheck(C, hero);
    Object.assign(ball, {
      age: 0,
      served: clock,
      entry: spot ? 0 : side,
      entered: false,
      active: true,
      afterGoal: false,
      goalSound: false,
      last: 0,
      gate: false,
    });
    resetBrains();
    for (const r of rows)
      if (r.owner !== null) release(r);
      else ode.releaseBar(r.i, +(abs(r.w) > 15));
  }
  // Projection 0x82ac after the two 90-degree camera turns (logical 1024 × 768).
  function project(r) {
    const x = -r.y,
      y = f32(H),
      z = r.x;
    const clipY = add(
      add(mul(2.4142134189605713, x), mul(-1.0552862050872136e-7, y)),
      mul(1.0552862050872136e-7, z)
    );
    const clipW = add(12, add(add(mul(-4.371138828673793e-8, x), -y), mul(-1.910685465164705e-15, z)));
    return mul(f32(1 - mul(clipY, f32(1 / clipW))), 384);
  }
  function startDrag(r, id, time = 0, x = 0, y = 0) {
    r.owner = id;
    r.x0 = r.x1 = f32(x);
    r.y1 = f32(y);
    r.anchor = f32(project(r) - r.y1);
    r.stamp = r.last = Math.floor(time);
    r.pending = false;
  }
  function drag(r, dx, dy, ms) {
    r.x1 = add(r.x1, dx);
    r.y1 = add(r.y1, dy);
    r.stamp = Math.floor(ms);
  }
  function release(r, cancel = false) {
    const speed = abs(r.w);
    ode.releaseBar(r.i, cancel ? 2 : +(speed > 15));
    if (!cancel && speed > 15)
      fx('bar-shake' + (speed > 26 ? 1 : speed > 20 ? 2 : 3), speed > 26 ? 3 : speed > 20 ? 4.2 : 6.6);
    r.owner = null;
    r.pending = false;
  }
  function moveCommand(limit, drag, bx, dx, dy, ms, w) {
    let v = f32(-f32(0.3) * f32(dy));
    const edge = f32(f32(limit) - f32(0.01));
    if ((bx > edge && v > 0) || (bx < -edge && v < 0)) v = 0;
    const damping = f32(1 + f32(f32(0.1) * abs(f32(w))));
    const torque = ms > 0 ? f32(f32(f32(20 * f32(drag)) * f32(dx)) / ms) : 0;
    return [f32(v / damping), sat(torque, 200)];
  }
  function control(r) {
    const ms = r.stamp - r.last;
    const [v, torque] = moveCommand(
      r.limit,
      r.drag,
      -r.y,
      r.x1 - r.x0,
      r.y1 - f32(project(r) - r.anchor),
      ms,
      r.w
    );
    ode.hold(r.i, v, torque, +(ms > 0));
    r.last = r.stamp;
    r.x0 = r.x1;
  }
  function virtualTouch(event, i, x, y) {
    const r = rows[i];
    if (event === 'grab') startDrag(r, 'cpu', clock);
    if (event === 'up') release(r);
    if (event === 'move') {
      r.x1 = x;
      r.y1 = y;
      r.stamp = clock;
    }
  }
  function goalTest(x, y, z) {
    const rad = f32(R);
    if (abs(f32(y)) + rad >= f32(C.goal_width / 2) || f32(f32(z) + rad) >= f32(C.goal_height)) return -1;
    return f32(abs(f32(x)) - rad * 0.5) > f32(f32(C.end) - C.goal_depth / 2) ? (x > 0 ? 0 : 1) : -1;
  }
  // Contact dispatcher at 0x6e74. The float cutoffs and the order of
  // multiplications matter at a threshold and for simultaneous hits.
  function impact(kind, depth, x, y) {
    const gain = (n) => mul(12, mul(n, depth));
    if (kind === 6) return fx('collision-ball-bar', gain(5), add(0.75, depth));
    if (kind === 7 && depth > f32(0.085)) return fx('collision-ball-player2', gain(3), f32(0.55 + mul(5, depth)));
    if (kind > 5 || depth <= f32(0.01)) return;
    x = abs(x);
    if (
      kind === 5 &&
      depth > f32(0.05) &&
      ((x > 1.3 && x < 1.5) || (x < 1.3 && y > 1 && y < 1.2)) &&
      !fx.nearBusy?.()
    ) {
      nearMiss ^= 1;
      return fx('crowd-cheer-ooh' + (nearMiss ? '2' : ''), mul(12, f32(0.4)), 1);
    }
    fx('collision-ball-table2', gain(kind === 5 ? 5 : 3), f32(0.55 + depth));
  }
  function tick(cpu, difficulty) {
    const b = ball;
    if (!b.active) return -1;
    clock = Math.round((++frameIndex * 1000) / 60);
    const input = [
      add(-b.y, mem[74]),
      b.z,
      add(b.x, mem[75]),
      f32(sqrt(add(add(mul(b.vy, b.vy), mul(b.vz, b.vz)), mul(b.vx, b.vx)))),
    ];
    for (let team = 0; team < 2; team++)
      if (cpu === 3 || team === cpu) {
        // Aim ahead at the next rod, accounting for rebounds at the side rail.
        if (difficulty === 3) {
          const targets = rows.filter((r) => r.team === team && (r.x - b.x) * b.vx > 0);
          const travel = Math.min(0.18, ...targets.map((r) => (r.x - b.x) / b.vx));
          const range = C.width - R;
          const predicted = input[0] - b.vy * travel;
          input[0] = sign(predicted) * (range - abs(range - abs(predicted)));
        }
        manage(C, team, gamepad[team], difficulty, clock, input, pose, uniform, virtualTouch, hero);
      }
    for (const r of rows) {
      if (abs(r.y) >= r.limit && abs(r.v) > 1 && clock - r.edge > 100) {
        fx('collision-bar-table', abs(r.v) * 0.36);
        r.edge = clock;
      }
      if (r.owner !== null) control(r);
    }
    if (deadBall(b, clock)) {
      ode.coast();
      sync();
      serve(intRand() & 1 ? 1 : -1);
      fx('whistle-short', 6);
      return -1;
    }
    b.age = (clock - b.served) / 1000;
    const previous = mem[73];
    ode.advance(b.age <= 0.75 ? 2 * b.entry : 0, +b.gate);
    const kick = aimedKick(C, rows, b, mem, previous);
    if (kick) {
      b.orientation = ballOrientation(mem, b.orientation);
      ode.place(-kick.y, mem[1], kick.x, -kick.vy, mem[4], kick.vx);
      // place clears spin. Restore the sphere's angular momentum on the next step.
      const inertia = 0.4 * mem[72] * R * R;
      const scale = inertia / STEP;
      ode.launch(0, 0, 0, mem[10] * scale, mem[11] * scale, mem[12] * scale);
      ode.readState();
    }
    sync();
    for (const r of rows) if (r.pending) release(r);
    if (abs(b.y) <= f32(C.width - R)) b.entered = true;
    if (mem[15]) b.last = mem[15];
    for (let e = 81; e < 81 + mem[80] * 4; e += 4) impact(mem[e], mem[e + 1], mem[e + 2], mem[e + 3]);
    b.gate = abs(b.y) < add(f32(R), f32(C.goal_width / 2)) && b.z < add(f32(R), C.goal_height);
    const result = goalTest(b.x, b.y, b.z);
    if (result >= 0) {
      b.active = false;
      b.afterGoal = hypot(b.vx, b.vy, b.vz) <= 9;
    }
    return result;
  }

  setupEngine();
  if (seed !== undefined) resetRows(seed);
  serve(side ?? firstSide());
  const difficulty = ['easy', 'club', 'pro', 'banana'].indexOf(level);
  return {
    step: () => tick(hero ? 1 : -1, difficulty),
    serve,
    release() {
      if (ode) {
        letGo();
        resetBrains();
      }
    },
    // This snapshot never leaves the worker. A restart always starts a fresh serve.
    // Only the same compiled module ever reads its own private linear memory.
    sleep() {
      if (!ode) return;
      frozen = compression.deflateRawSync(new Uint8Array(ode.memory.buffer), { level: 1 });
      ode = mem = null;
    },
    wake() {
      if (!frozen) return;
      instantiate();
      const data = compression.inflateRawSync(frozen);
      if (data.length > ode.memory.buffer.byteLength)
        ode.memory.grow((data.length - ode.memory.buffer.byteLength) / 65536);
      new Uint8Array(ode.memory.buffer).set(data);
      frozen = null;
      sync();
    },
    input(i, op, x, y) {
      const r = rows[i];
      if (op === 'grab') startDrag(r, 'user', clock);
      if (r.owner !== 'user') return;
      if (op === 'move') drag(r, x, y, clock + 16);
      if (op === 'up') r.pending = true;
    },
    frame() {
      const packet = { ball: [ball.x, ball.y, ball.z, ...ball.q], rods: rows.flatMap((r) => [r.y, r.a]), sound };
      // Preserve velocities in real seconds only on the scoring step.
      if (!ball.active) {
        const rate = STEP * 60;
        packet.impact = {
          velocity: [ball.vx * rate, ball.vy * rate, ball.vz * rate],
          rods: rows.flatMap((r) => [r.v * rate, r.w * rate]),
        };
      }
      sound = null;
      return packet;
    },
  };
}
