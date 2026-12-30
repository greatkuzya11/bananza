// Circular sweep of the boot, including the ball radius beyond each end.
export function sweepHalfWidth(C, row, x, z) {
  const distance = Math.hypot(x - row.x, z - C.bar_posy);
  const radial = Math.max(0, Math.abs(distance - Math.abs(C.foot.y)) - C.foot.radius);
  if (radial > C.radius) return 0;
  return C.foot.length / 2 + Math.sqrt(C.radius ** 2 - radial ** 2);
}

// Offset along the rod plays the role of the line of centres on a cut shot.
// Ease the slope near the centre for fine aim; a grazing contact is tangential.
export function shotDirection(C, row, slide, x, y, z) {
  const dx = x - row.x;
  if (!dx || z > C.radius + 0.1) return null;
  const reach = sweepHalfWidth(C, row, x, z);
  if (!reach) return null;
  for (const offset of row.offsets) {
    const delta = y - slide + offset;
    if (Math.abs(delta) > reach) continue;
    const cut = delta / (C.radius + C.foot.length / 2);
    const across = cut * (0.8 + 0.2 * cut * cut);
    return { x: Math.sign(dx) * Math.sqrt(Math.max(0, 1 - across * across)), y: across };
  }
  return null;
}

// The ODE bridge reports floor, wall and rod contact bits at index 73.
// Resolve only the first step of a single boot strike. Leave traps, deflections
// from standing players, side swipes and simultaneous wall contacts to ODE.
export function aimedKick(C, rows, ball, state, previous) {
  const contacts = state[73];
  const rods = contacts >> 3;
  if (!rods || rods & (rods - 1) || contacts & 6 || previous & contacts & ~7 || state[74] || state[75]) return;
  const row = rows[31 - Math.clz32(rods)];
  const { x, y, z, vx, vy } = ball;
  const swing = row.w * Math.cos(row.a);
  if (swing * Math.sign(x - row.x) < 0.3 || swing * state[5] <= 0) return;
  const direction = shotDirection(C, row, row.y, x, y, z);
  if (!direction) return;
  const speed = Math.hypot(state[5], state[3]);
  // Preserve the original speed. Give incoming momentum and lateral sweeps
  // progressively more weight than the aim of a clean, stationary strike.
  const control = 1 - Math.min(1, (Math.hypot(vx, vy) + Math.abs(row.v)) / speed);
  if (!control) return;
  const dx = state[5] * (1 - control) + direction.x * speed * control;
  const dy = -state[3] * (1 - control) + direction.y * speed * control;
  const scale = speed / Math.hypot(dx, dy);
  const newX = dx * scale,
    newY = dy * scale;
  const travel = C.step_size / (1 - C.damping_factor_linear);
  const px = state[2] + (newX - state[5]) * travel;
  const py = -state[0] + (newY + state[3]) * travel;
  if (Math.abs(py) > C.width - C.radius || Math.abs(px) > C.back - C.radius) return;
  return { x: px, y: py, vx: newX, vy: newY };
}
