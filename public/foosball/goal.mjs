const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
function smooth(x) {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}
const limit = [1.74, 2.44, 1.54, 1.54, 2.44, 1.74];
const contact = 6.58,
  frequency = 16,
  release = Math.PI / frequency;

// A travelling pulse along the cords. Both posts and the mouth stay fixed.
export function netOffset(net, depth, y) {
  if (!net || depth === 0 || Math.abs(y) >= 1.32) return 0;
  // A ball presses on several adjacent knots, with a round contact patch.
  const distance = Math.hypot(y - net.y, 0.16) - 0.16;
  const t = net.age - distance * 0.082 - (1 - depth) * 0.03;
  if (t <= 0 || t > 1.8) return 0;
  const weight = depth ** 1.6 * Math.min(1, (1.32 - Math.abs(y)) / 0.28);
  return weight * net.amplitude * Math.exp(-distance * 1.35 - t * 4.4) * Math.sin(t * frequency);
}

// This is the visual follow-through of an already scored shot. It never advances
// the match clock or sends a second goal. Times come from the animation frame.
export function goalMotion(shot, start, solo) {
  const [x, y, z, qx, qy, qz, qw] = shot.ball;
  const d = Math.sign(x),
    scorer = d > 0 ? 0 : 1;
  const [vx, vy, vz] = shot.impact.velocity;
  const speed = clamp(Math.abs(vx), 3, 12);
  const from = Math.min(contact, Math.abs(x));
  const travel = (contact - from) / speed;
  const amplitude = 0.24 + speed * 0.014;
  const slide = clamp(vy, -7, 7);
  function lateral(t) {
    // Fold glancing shots back off the two side panels.
    const u = y + (slide * (1 - Math.exp(-7 * t))) / 7;
    return Math.sign(u) * (1 - Math.abs(1 - Math.abs(u)));
  }
  const impactY = lateral(travel) - 0.07;
  const drags = new Map();
  const dragWeight = (drag, time) => (drag ? 1 - smooth((time - drag.time - 350) / 800) : 0);
  function move(i, dx, dy, time) {
    const p = drags.get(i);
    const weight = dragWeight(p, time);
    drags.set(i, {
      y: (p?.y || 0) * weight + dy / 85.84,
      a: (p?.a || 0) * weight - dx * 0.02,
      time,
    });
  }
  function sample(time) {
    const t = Math.max(0, (time - start) / 1000);
    const age = t - travel;
    const net = { d, age, y: impactY, amplitude };
    const rebound = Math.max(0, age - release);
    const depth =
      age < 0
        ? from + speed * t
        : age < release
          ? contact + netOffset(net, 1, impactY)
          : contact -
            0.28 * (1 - Math.exp(-5 * rebound)) +
            0.055 * Math.sin(9 * rebound) * Math.exp(-1.9 * rebound);
    const height =
      Math.max(0.26, z + clamp(vz, -2, 2) * t - 9 * t * t) +
      0.12 * Math.abs(Math.sin(13 * rebound)) * Math.exp(-3.8 * rebound);
    // Keep rolling around the lateral axis as the ball bounces off the mesh.
    const spin = d * ((depth - from) / 0.52 + speed * 0.16 * (1 - Math.exp(-3 * t)));
    const s = Math.sin(spin),
      c = Math.cos(spin);
    const ball = [
      d * depth,
      lateral(t),
      height,
      c * qx + s * qz,
      c * qy + s * qw,
      c * qz - s * qx,
      c * qw - s * qy,
    ];
    const rods = shot.rods.slice();
    for (let i = 0; i < 6; i++) {
      const j = 2 * i;
      const drag = drags.get(i);
      const weight = dragWeight(drag, time);
      const coast = (1 - Math.exp(-7 * t)) / 7;
      const settle = smooth((t - 0.32 - i * 0.06) / 2.3);
      const turn = i % 2 === scorer ? d * 2 * Math.PI * smooth((t - 0.12 - Math.abs(i - 2.5) * 0.12) / 0.88) : 0;
      const dy = clamp(shot.impact.rods[j], -5, 5) * coast;
      const da = clamp(shot.impact.rods[j + 1], -24, 24) * coast;
      const retain = solo ? 1 - settle : 1;
      rods[j] = clamp(rods[j] * retain + dy * (1 - settle) + (drag?.y || 0) * weight, -limit[i], limit[i]);
      rods[j + 1] = rods[j + 1] * retain + da * (1 - settle) + turn + (drag?.a || 0) * weight;
    }
    return { ball, rods, net };
  }
  return { sample, move };
}
