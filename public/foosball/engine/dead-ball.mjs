import { sweepHalfWidth } from './aim.mjs';

function canReach(C, row, ball) {
  const reach = sweepHalfWidth(C, row, ball.x, ball.z);
  return reach > 0 && row.offsets.some((offset) => Math.abs(ball.y + offset) <= row.limit + reach);
}

// Use simulation time so a pause and a replay have identical results.
export function deadBallCheck(C, bot) {
  let anchor;
  const drift = (C.radius * 0.2) ** 2;
  return (ball, now) => {
    const { x, y, z } = ball;
    if (!anchor || (x - anchor.x) ** 2 + (y - anchor.y) ** 2 + (z - anchor.z) ** 2 > drift) {
      anchor = { x, y, z, since: now };
      return false;
    }
    const still = now - anchor.since;
    if (still < 2000 || ball.vx ** 2 + ball.vy ** 2 + ball.vz ** 2 > 0.01 ** 2) return false;
    let cpuOnly = false;
    for (let i = 0; i < C.rows.length; i++) {
      if (!canReach(C, C.rows[i], ball)) continue;
      if (!bot || i % 2 === 0) {
        anchor.since = now;
        return false;
      }
      cpuOnly = true;
    }
    // A bot that can reach the ball gets several attempts to dislodge it.
    return !cpuOnly || still >= 6000;
  };
}
