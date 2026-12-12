/** Local ball coordinates to table coordinates, with +Z facing the overhead camera. */
export type Orientation = [x: number, y: number, z: number, w: number];
export type AngularVelocity = { x: number; y: number; z: number };

export function rackedOrientation(id: number, seed: number): Orientation {
  // Independent of the shuffle so changing the artwork never changes the layout.
  let bits = (seed ^ Math.imul(id + 1, 0x9e3779b1)) >>> 0;
  const random = () => {
    bits = (bits + 0x6d2b79f5) >>> 0;
    let h = Math.imul(bits ^ (bits >>> 15), bits | 1);
    h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
    return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
  };
  const t = random();
  const a = 2 * Math.PI * random();
  const b = 2 * Math.PI * random();
  return [
    Math.sqrt(1 - t) * Math.sin(a), Math.sqrt(1 - t) * Math.cos(a),
    Math.sqrt(t) * Math.sin(b), Math.sqrt(t) * Math.cos(b),
  ];
}

const previousVersionPoses = Array.from({ length: 16 }, (_, id) => rackedOrientation(id, 0));

export function orientationOf(ball: { id: number; orientation?: Orientation }): Readonly<Orientation> {
  return ball.orientation ?? previousVersionPoses[ball.id];
}

/** Compose a world-space turn (axis times radians) with the ball's existing orientation. */
export function turnBall(q: Orientation, ax: number, ay: number, az: number) {
  const square = ax * ax + ay * ay + az * az;
  if (square === 0) return;
  const angle = Math.sqrt(square);
  const scale = Math.sin(angle / 2) / angle;
  const x = ax * scale, y = ay * scale, z = az * scale, w = Math.cos(angle / 2);
  const [qx, qy, qz, qw] = q;
  q[0] = w * qx + x * qw + y * qz - z * qy;
  q[1] = w * qy - x * qz + y * qw + z * qx;
  q[2] = w * qz + x * qy - y * qx + z * qw;
  q[3] = w * qw - x * qx - y * qy - z * qz;
}

/**
 * Friction brings a sliding ball into rolling contact. In the table's right-handed
 * frame a screen displacement (dx, dy) rolls about (dy, dx, 0) through distance / radius.
 * A cushion or another ball changes velocity immediately while the surface keeps its pose.
 */
export function rollOnCloth(q: Orientation, spin: AngularVelocity, vx: number, vy: number, radius: number, dt: number) {
  const targetX = vy / radius;
  const targetY = vx / radius;
  const diffX = targetX - spin.x, diffY = targetY - spin.y;
  const grip = 245 * dt;
  const difference = Math.hypot(diffX, diffY);
  if (difference <= grip) {
    spin.x = targetX;
    spin.y = targetY;
  } else {
    spin.x += diffX * grip / difference;
    spin.y += diffY * grip / difference;
  }
  if (spin.z) {
    const remaining = Math.max(0, Math.abs(spin.z) * (1 - 1.85 * dt) - 6 * dt);
    spin.z = Math.sign(spin.z) * remaining;
  }
  if (!spin.x && !spin.y && !spin.z) return false;
  turnBall(q, spin.x * dt, spin.y * dt, spin.z * dt);
  return true;
}
