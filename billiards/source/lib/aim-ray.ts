import type { Ball, Point } from './pool';
import { POCKETS } from './pocket-fall';
import { cushionVelocity, discEntry, firstCushion, pocketCaptureRadius, R } from './table-geometry';

// The last fraction of this distance is already below the contrast of the cloth.
export const LIGHT_RANGE = 3000;
export const AIM_REFERENCE = 900;
export function beamLight(distance: number, rollEnd = Infinity) {
  const t = Math.max(0, Math.min(1, distance / LIGHT_RANGE));
  const beyond = Math.max(0, distance - rollEnd);
  const strength = beyond > 0 ? .18 + .82 * Math.exp(-beyond / 110) : 1;
  return strength * (1 - t) ** 2 / (1 + 1.65 * t);
}

export type GuidePoint = Point & { move?: boolean };
export type Contact = Point & { ballId: number | null; nx: number; ny: number };
export type AimGuide = Contact & { path: GuidePoint[]; objectPath: GuidePoint[]; arrowFrom?: Point; seedRays?: Point[]; rollEnd?: number };
type RayBall = Pick<Ball, 'id' | 'x' | 'y' | 'pocketed'>;
type RayOptions = { range: number; speed: number; spin?: number; radius?: number; movingId?: number };
const EPS = .00001;

/** A stable point for one-pixel adjustment on the visible part of a bank shot. */
export function aimReference(path: GuidePoint[], fallback: Point): Point {
  let remaining = AIM_REFERENCE;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (b.move) continue;
    const dx = b.x - a.x, dy = b.y - a.y, span = Math.hypot(dx, dy);
    if (span >= remaining) return { x:a.x + dx * remaining / span, y:a.y + dy * remaining / span };
    remaining -= span;
  }
  return fallback;
}

export function traceRay(balls: RayBall[], start: Point, angle: number, options: RayOptions) {
  const radius = options.radius ?? R, movingId = options.movingId ?? 0;
  const path: GuidePoint[] = [{ x: start.x, y: start.y }];
  let { x, y } = start, dx = Math.cos(angle), dy = Math.sin(angle);
  let speed = options.speed, spin = options.spin ?? 0, distance = 0;
  let ballId: number | null = null, nx = 0, ny = 0;
  for (let bank = 0; bank < 24 && distance < options.range - EPS; bank++) {
    let run = options.range - distance, surface = false, pocket = -1;
    nx = ny = 0;
    const rail=firstCushion(x,y,dx,dy,radius,run);
    if(rail){run=rail.distance;nx=rail.nx;ny=rail.ny;surface=true;}
    for (let i = 0; i < POCKETS.length; i++) {
      const p = POCKETS[i], step = discEntry(p.x - x, p.y - y, dx, dy, pocketCaptureRadius(i));
      if (step <= run) { run = step; pocket = i; surface = false; }
    }
    for (const b of balls) {
      if (!b.id || b.id === movingId || b.pocketed) continue;
      const step = discEntry(b.x - x, b.y - y, dx, dy, R + radius);
      if (step >= run) continue;
      run = step; ballId = b.id; pocket = -1; surface = false;
      nx = b.x - x - dx * run; ny = b.y - y - dy * run;
      const len = Math.hypot(nx, ny) || 1; nx /= len; ny /= len;
    }
    x += dx * run; y += dy * run; distance += run;
    path.push({ x, y });
    if (pocket >= 0) {
      const p = POCKETS[pocket], span = Math.hypot(p.x - x, p.y - y);
      const into = Math.min(span, options.range - distance);
      if (into > EPS) path.push({ x: x + (p.x - x) * into / span, y: y + (p.y - y) * into / span });
      distance += into;
    }
    if (!surface) break;
    // The dim extension keeps the cushion response and the residual side spin.
    speed = Math.max(90, speed - run * (.23 + 82 / Math.max(90, speed)));
    const next = cushionVelocity(dx * speed, dy * speed, nx, ny, spin);
    speed = Math.hypot(next.vx, next.vy); dx = next.vx / speed; dy = next.vy / speed; spin *= .54;
  }
  return { x, y, nx: ballId === null ? 0 : nx, ny: ballId === null ? 0 : ny, ballId, path, distance };
}
