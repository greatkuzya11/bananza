import { H, R, W, shotSpeed, type Point, type Shot } from './pool';

type CueInput = Pick<Shot, 'angle' | 'power' | 'spinX' | 'spinY'>;
export type CuePose = Point & { angle: number; opacity: number; lift: number; rest?: Point };
const REST_GAP = 4;
export const CUE_LENGTH = 320; // Full length from the striking tip to the stalk.
export const AIMING_REACH = CUE_LENGTH + REST_GAP + R;
const WITHDRAW_MS = 205;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Milliseconds. In a room the longer backswing gives the other screen time to see it. */
export function cueTiming(power: number, online = false) {
  const pull = Math.round(205 + 105 * power) + (online ? 175 : 0);
  const pause = Math.round(30 + 18 * power);
  const drive = Math.round(180 - 52 * power);
  return { pull, drive, windup: pull + pause + drive };
}

function spaceBehind(coordinate: number, direction: number, tableSize: number) {
  if (Math.abs(direction) < 1e-8) return Infinity;
  return ((direction < 0 ? -34 : tableSize + 34) - coordinate) / direction;
}

export function createCueStroke(origin: Point, shot: CueInput, online = false) {
  const { angle, power, spinX, spinY } = shot;
  const ux = Math.cos(angle), uy = Math.sin(angle);
  const lateral = spinX * R * .58, height = spinY * R * .58;
  const chord = Math.sqrt(Math.max(0, R * R - lateral * lateral - height * height));
  const x = origin.x - ux * chord - uy * lateral;
  const y = origin.y - uy * chord + ux * lateral;
  const timing = cueTiming(power, online);
  // Even against a cushion some of the shaft stays visible at full draw.
  const back = Math.max(REST_GAP, Math.min(22 + 89 * power, spaceBehind(x, -ux, W), spaceBehind(y, -uy, H)));
  const tipSpeed = Math.min(.69 * shotSpeed(power), 2 * back * 1000 / timing.drive);
  const follow = Math.round(140 - 35 * power);
  const reach = tipSpeed * follow / 3000;
  const rest = { x: x - ux * REST_GAP, y: y - uy * REST_GAP };
  return { x, y, ux, uy, angle, back, tipSpeed, follow, reach, rest, ...timing };
}

export type CueStroke = ReturnType<typeof createCueStroke>;

function tipPose(s: CueStroke, gap: number, opacity = 1, lift = 0): CuePose {
  return { x: s.x - s.ux * gap, y: s.y - s.uy * gap, angle: s.angle, opacity, lift, rest: s.rest };
}

export function aimingCue(s: CueStroke) { return tipPose(s, REST_GAP); }

/** The clock is zero at contact. The cue stays anchored to the original strike point. */
export function sampleCueStroke(s: CueStroke, sinceImpact: number): CuePose | null {
  if (sinceImpact <= -s.windup) return aimingCue(s);
  if (sinceImpact < -s.drive) {
    const t = Math.min(1, (sinceImpact + s.windup) / s.pull);
    return tipPose(s, REST_GAP + (s.back - REST_GAP) * smooth(t));
  }
  if (sinceImpact < 0) {
    const t = 1 + sinceImpact / s.drive;
    // This Hermite stroke leaves rest at full draw and meets the ball at tipSpeed.
    const gap = s.back * (1 - smooth(t)) + s.tipSpeed * s.drive / 1000 * t * t * (1 - t);
    return tipPose(s, gap);
  }
  if (sinceImpact <= s.follow) {
    const t = sinceImpact / s.follow;
    return tipPose(s, -s.reach * (1 - (1 - t) ** 3));
  }
  const t = (sinceImpact - s.follow) / WITHDRAW_MS;
  if (t >= 1) return null;
  const lift = smooth(t);
  const opacity = 1 - smooth(Math.max(0, (t - .2) / .8));
  return tipPose(s, -s.reach + (s.reach + s.back) * lift, opacity, 7 * lift);
}
