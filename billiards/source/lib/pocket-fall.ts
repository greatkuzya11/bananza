import { turnBall, type AngularVelocity, type Orientation } from './ball-rotation';

type Point = { x: number; y: number };

function pocket(x: number, y: number, outwardX: number, outwardY: number) {
  const length = Math.hypot(outwardX, outwardY);
  const side = outwardX === 0;
  return { x, y, nx: outwardX / length, ny: outwardY / length, rx: side ? 19.8 : 20.3, ry: side ? 19.3 : 20.3 };
}

/** The visible opening and the direction in which the leather pocket curves under the rail. */
export const POCKETS = [
  pocket(0, 0, -1, -1), pocket(500, -4, 0, -1), pocket(1000, 0, 1, -1),
  pocket(0, 500, -1, 1), pocket(500, 504, 0, 1), pocket(1000, 500, 1, 1),
];

export type PocketFall = {
  id: number; at: number; start: number; entryTime: number; end: number;
  impact: number; strength: number;
  from: Point; lead: Point; throat: Point; throatVelocity: Point;
  orientation: Orientation; spin: AngularVelocity;
};

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const DROP_TIME = .40;
const BACK_OF_POCKET = 35;

export function beginPocketFall(
  ball: Point & { id: number; vx: number; vy: number; orientation: Orientation },
  spin: AngularVelocity, at: number, start: number,
): PocketFall {
  const p = POCKETS[at];
  const speed = Math.hypot(ball.vx, ball.vy);
  const distance = Math.hypot(ball.x - p.x, ball.y - p.y);
  const entryTime = clamp(distance / (speed * .72 + 48), .065, .29);
  const lateralSpeed = -p.ny * ball.vx + p.nx * ball.vy;
  const offset = -p.ny * (ball.x - p.x) + p.nx * (ball.y - p.y);
  const side = clamp((offset + lateralSpeed * entryTime * .5) * .47, -5.3, 5.3);
  const throat = { x: p.x - p.ny * side, y: p.y + p.nx * side };
  const inwardSpeed = clamp((p.nx * ball.vx + p.ny * ball.vy) * .23, 34, 68);
  const sidewaysSpeed = clamp(lateralSpeed * .24, -27, 27);
  const throatVelocity = {
    x: p.nx * inwardSpeed - p.ny * sidewaysSpeed,
    y: p.ny * inwardSpeed + p.nx * sidewaysSpeed,
  };
  // Preserve the angle at capture. A fast bank can spend only a short distance
  // travelling straight before it catches the leather and turns into the throat.
  const leadTime = Math.min(entryTime / 3, 13 / Math.max(1, speed));
  return {
    id: ball.id, at, start, entryTime, end: start + entryTime + DROP_TIME,
    impact: start + entryTime + DROP_TIME * .64, strength: Math.min(1, .33 + speed / 1050),
    from: { x: ball.x, y: ball.y },
    lead: { x: ball.x + ball.vx * leadTime, y: ball.y + ball.vy * leadTime },
    throat, throatVelocity, orientation: [...ball.orientation], spin: { ...spin },
  };
}

/** A shot-clock sample, independent of the previous rendered frame or the network arrival time. */
export function samplePocketFall(f: PocketFall, time: number) {
  if (time < f.start || time >= f.end) return null;
  const age = time - f.start;
  const p = POCKETS[f.at];
  const entry = Math.min(1, age / f.entryTime);
  const descent = clamp((age - f.entryTime) / DROP_TIME, 0, 1);
  const belowLip = age >= f.entryTime;
  let x: number, y: number;
  if (!belowLip) {
    // Cubic from the actual capture position to a point where the entire ball
    // fits within the hole. Its final velocity continues into the drop below.
    const a = 1 - entry, b = 3 * a * entry * entry;
    const back = f.entryTime / 3;
    x = a ** 3 * f.from.x + 3 * a * a * entry * f.lead.x
      + b * (f.throat.x - f.throatVelocity.x * back) + entry ** 3 * f.throat.x;
    y = a ** 3 * f.from.y + 3 * a * a * entry * f.lead.y
      + b * (f.throat.y - f.throatVelocity.y * back) + entry ** 3 * f.throat.y;
  } else {
    // The ball accelerates into the curved pocket. Carry the tangential
    // motion from an angled shot, losing it as the leather catches the ball.
    const inward = f.throatVelocity.x * p.nx + f.throatVelocity.y * p.ny;
    const run = DROP_TIME * descent;
    const bend = (BACK_OF_POCKET - inward * DROP_TIME) * descent ** 2;
    const drift = run * (1 - descent * .55);
    x = f.throat.x + p.nx * (inward * run + bend) + (f.throatVelocity.x - p.nx * inward) * drift;
    y = f.throat.y + p.ny * (inward * run + bend) + (f.throatVelocity.y - p.ny * inward) * drift;
  }
  const orientation: Orientation = [...f.orientation];
  const carry = -.15 * Math.expm1(-age / .15);
  turnBall(orientation, f.spin.x * carry, f.spin.y * carry, f.spin.z * carry);
  const tip = .37 * entry ** 2 + 1.35 * descent;
  turnBall(orientation, p.ny * tip, p.nx * tip, 0);
  return {
    id: f.id, x, y, orientation, belowLip,
    scale: 1 - .23 * descent ** 1.6,
    shade: .12 * entry ** 2 + .78 * descent ** 1.25,
    shadow: (1 - entry) ** 1.5,
  };
}
