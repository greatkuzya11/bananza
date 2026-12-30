export const step = 1000 / 60;
const clamp = (x, max) => Math.max(-max, Math.min(max, x));
const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function interpolate(a, b, k) {
  if (!a || k === 1) return b;
  const rods = b.rods.map((v, i) => {
    const delta = a.rods[i] - v;
    return v + (i % 2 ? angle(delta) : delta) * (1 - k);
  });
  const ball = b.ball.map((v, i) => (i < 3 ? a.ball[i] + (v - a.ball[i]) * k : v));
  // Quaternions q and -q represent the same pose. Use the shorter rotation.
  const sign = a.ball.slice(3).reduce((s, v, i) => s + v * b.ball[i + 3], 0) < 0 ? -1 : 1;
  for (let i = 3; i < 7; i++) ball[i] = a.ball[i] * (1 - k) + sign * b.ball[i] * k;
  const norm = Math.hypot(...ball.slice(3)) || 1;
  for (let i = 3; i < 7; i++) ball[i] /= norm;
  return { rods, ball };
}

export function networkPlayback(seat, send) {
  const frames = [],
    predicted = new Map();
  let cursor,
    last,
    seq = 0;
  function push(frame) {
    const prev = frames.at(-1);
    // Older servers send one packet per two ticks without a sequence number.
    frame.tick ??= (prev?.tick ?? -2) + 2;
    if (prev && frame.tick <= prev.tick) return;
    frames.push(frame);
    if (frames.length > 10) frames.shift();
    cursor ??= frame.tick - 3;
  }
  function input(op, i, x, y, now) {
    send(op, { i, x, y, seq: ++seq });
    if (op !== 'move') return;
    const frame = frames.at(-1);
    if (!frame) return;
    // Inverse of the table's 768px touch projection, with mechanical end stops.
    const limit = [1.74, 2.44, 1.54][Math.min(i, 5 - i)];
    const p = predicted.get(i) || { y: frame.rods[2 * i], a: frame.rods[2 * i + 1] };
    p.y = clamp(p.y + y / 85.84, limit);
    p.a -= clamp(x * (i === 0 || i === 5 ? 0.025 : 0.019), 1.05);
    p.seq = seq;
    p.until = now + 500;
    predicted.set(i, p);
  }
  function sample(now) {
    const tail = frames.at(-1);
    if (!tail) return;
    const elapsed = Math.max(0, now - (last ?? now));
    last = now;
    // A continuous playhead absorbs early and late packets. Do not restart a
    // tween on each arrival. Limit extrapolation to one physics step.
    const drift = tail.tick - 3 - cursor;
    cursor = Math.min(
      tail.tick + 1,
      Math.max(tail.tick - 8, cursor + (elapsed / step) * (1 + clamp(drift * 0.04, 0.12)))
    );
    while (frames.length > 2 && frames[1].tick <= cursor) frames.shift();
    const [a, b] = frames;
    const pose = b ? interpolate(a, b, Math.max(0, (cursor - a.tick) / (b.tick - a.tick))) : a;
    if (!predicted.size) return pose;
    const rods = pose.rods.slice();
    const weight = 1 - Math.exp(-elapsed / 34);
    for (const [i, p] of predicted) {
      // Reconcile only once the visible timeline includes our own command.
      const ack = (cursor >= b?.tick ? b : a).ack?.[seat] ?? 0;
      const j = i * 2;
      if (ack >= p.seq || now >= p.until) {
        const dy = rods[j] - p.y,
          da = angle(rods[j + 1] - p.a);
        if (Math.abs(dy) + Math.abs(da) < 0.005) {
          predicted.delete(i);
          continue;
        }
        p.y += weight * dy;
        p.a += weight * da;
      }
      rods[j] = p.y;
      rods[j + 1] = p.a;
    }
    return { ball: pose.ball, rods };
  }
  return { push, input, sample };
}
