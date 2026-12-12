import { aimGuide, H, W, type Ball, type Point } from './pool';
import { AIMING_REACH } from './cue-stroke';

import { AIM_REFERENCE } from './aim-ray';
const TABLE_DIAGONAL = Math.hypot(W, H);

/** Return the signed turn for a given amount of travel, in table coordinates. */
export function fineAimTurn(balls: Ball[], cue: Point, angle: number, direction: -1 | 1, travel: number, project:typeof aimGuide=aimGuide) {
  const start = project(balls, cue, angle);
  // Calibrate the outgoing direction one long, still-visible span from contact.
  function guideTravel(turn: number) {
    const end = project(balls, cue, angle + direction * turn);
    if (end.ballId !== start.ballId) return null;
    const contactTravel = Math.hypot(end.x - start.x, end.y - start.y);
    if (start.ballId === null) return contactTravel;
    return Math.max(contactTravel, AIM_REFERENCE * Math.hypot(end.nx - start.nx, end.ny - start.ny));
  }

  // Even with a very close target, the back of the cue travels at most one increment.
  let hi = 2 * Math.asin(Math.min(1, travel / (2 * AIMING_REACH)));
  let movement = guideTravel(hi);
  if (movement === null) {
    // At a silhouette the guide switches to another ball or the rail. Cross the
    // edge in a small angular step even though those two endpoints are far apart.
    hi = 2 * Math.asin(Math.min(1, travel / (2 * TABLE_DIAGONAL)));
    movement = guideTravel(hi);
  }
  if (movement === null || movement <= travel) return direction * hi;

  // Each projection runs the shot. Interpolating inside the bracket usually
  // finds a subpixel turn in two or three trials, even on a long bank.
  let lo = 0, lowTravel = 0, highTravel = movement;
  for (let i = 0; i < 20; i++) {
    const fraction = (travel - lowTravel) / (highTravel - lowTravel);
    const t = i % 4 === 3 || !(fraction > 0 && fraction < 1) ? .5 : fraction;
    const turn = lo + (hi - lo) * t;
    const shift = guideTravel(turn);
    if (shift !== null && Math.abs(shift - travel) <= travel * .000005) return direction * turn;
    if (shift !== null && shift < travel) { lo = turn; lowTravel = shift; }
    else { hi = turn; highTravel = shift ?? Infinity; }
  }
  // A grazing impact can switch physics ticks. Cross the boundary if its near
  // side offers no usable displacement, so repeated taps can always advance.
  return direction * (lowTravel < travel * .5 ? hi : lo);
}
