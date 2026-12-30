import { table } from './engine/table.mjs';
import { applyControls, restore } from './engine/controls.mjs';
import { interpolate, step } from './playback.mjs';

let engine, config;
export function tableConfig() {
  return (config ??= fetch('/foosball/engine/table.json')
    .then((r) => r.json())
    .catch((error) => {
      config = null;
      throw error;
    }));
}
export async function prepare() {
  if (engine) return engine;
  const [C, binary] = await Promise.all([
    tableConfig(),
    fetch('/foosball/engine/table.wasm')
      .then((r) => r.arrayBuffer())
      .then((bytes) => WebAssembly.compile(bytes)),
  ]);
  return (engine = { C, binary });
}

function samePose(a, b) {
  return ['ball', 'rods'].every((key) => a[key].every((v, i) => Math.abs(v - b[key][i]) < 0.00001));
}

export function solo(engine, options, start, send, effect) {
  const world = table(engine, options, start.seed, start.side);
  const { round } = start;
  let current = restore(world, start),
    previous,
    tick = start.tick,
    sent = tick,
    next,
    stopped = false;
  if (!samePose(start, current)) throw Error('Foosball replay mismatch');
  const checkpoints = new Map();
  function fallback() {
    stopped = true;
    send('stream', { round });
  }
  function check(frame) {
    if (round !== frame.round) return;
    const local = checkpoints.get(frame.tick);
    if (local && !samePose(frame, local)) fallback();
    checkpoints.delete(frame.tick);
  }
  function sample(time, takeControls) {
    if (stopped) return current;
    next = Math.max(next ?? time, time - 4 * step);
    while (next <= time) {
      const controls = takeControls();
      applyControls(world, controls);
      const goal = world.step();
      previous = current;
      current = world.frame();
      if (current.sound) effect(current.sound);
      tick++;
      next += step;
      if (tick % 30 === 0) {
        checkpoints.set(tick, current);
        if (checkpoints.size > 10) checkpoints.delete(checkpoints.keys().next().value);
      }
      if (controls.length || tick - sent >= 6 || goal >= 0) {
        send('advance', { round, target: tick, controls });
        sent = tick;
      }
      if (goal >= 0) {
        // The worker ignores this if it also saw a goal. Otherwise resume its stream.
        fallback();
        return current;
      }
    }
    return interpolate(previous, current, Math.max(0, 1 - (next - time) / step));
  }
  function flush() {
    if (!stopped && tick > sent) send('advance', { round, target: tick, controls: [] });
  }
  return { sample, check, flush };
}
