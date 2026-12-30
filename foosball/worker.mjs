import { parentPort } from 'node:worker_threads';
import { createTable } from './physics.mjs';
import { applyControls, validControls } from '../public/foosball/engine/controls.mjs';

const tables = new Map();
const step = 1000 / 60;
let timer;

function stream(game) {
  game.local = false;
  game.history = null;
  game.next = performance.now();
  if (!timer) timer = setInterval(advance, 8);
}

function tick(id, game) {
  const goal = game.table.step();
  game.tick++;
  if (goal >= 0) {
    game.running = false;
    const shot = game.table.frame();
    game.table.release();
    // A new solo serve can be reconstructed from a seed without earlier goals.
    if (game.options.bot) tables.set(id, { side: goal ? -1 : 1 });
    else game.table.serve(goal ? -1 : 1);
    parentPort.postMessage({ id, goal, ...shot });
    return false;
  }
  if (game.local) {
    if (game.tick >= 7200 || game.history?.length >= 1200) game.history = null;
    if (game.tick % 30 === 0)
      parentPort.postMessage({ id, check: true, round: game.round, tick: game.tick, ...game.table.frame() });
  } else if (game.tick % 2 === 0) {
    parentPort.postMessage({ id, goal, tick: game.tick, ack: game.ack, ...game.table.frame() });
  }
  return true;
}

function advance() {
  const now = performance.now();
  let active = false;
  for (const [id, game] of tables) {
    if (!game.running || game.local) continue;
    active = true;
    game.next = Math.max(game.next, now - 4 * step);
    while (game.next <= now) {
      game.next += step;
      if (!tick(id, game)) break;
    }
  }
  if (!active) {
    clearInterval(timer);
    timer = null;
  }
}

parentPort.on('message', ({ id, op, options, i, x, y, seq, local, round, target, controls }) => {
  let game = tables.get(id);
  if (op === 'stop') return tables.delete(id);
  if (op === 'play') {
    if (!game?.table) {
      const seed = Math.floor(Math.random() * 4294967296),
        side = game?.side;
      game = { table: createTable(options, seed, side), options, seed, side, tick: 0, history: [] };
      tables.set(id, game);
    }
    game.table.wake();
    game.running = true;
    game.ack = [0, 0];
    game.round = round;
    if (!options.bot || !local || !game.history) return stream(game);
    game.local = true;
    game.started = performance.now() - game.tick * step;
    const { seed, side, history, tick } = game;
    parentPort.postMessage({ id, round, seed, side, history, tick, ...game.table.frame() });
  } else if (game?.table && op === 'sleep' && !game.running) {
    game.table.sleep();
  } else if (game?.running && op === 'pause') {
    game.running = false;
    game.table.release();
    game.history?.push([game.tick, []]);
  } else if (game?.running && game.local) {
    if (round !== game.round) return;
    if (op === 'stream') return stream(game);
    if (op !== 'advance' || !validControls(controls) || !Number.isSafeInteger(target) || target <= game.tick)
      return;
    // A client may supply inputs, never a ball position, score or arbitrary simulation time.
    if (target > game.tick + 6 || target > (performance.now() - game.started) / step + 6) return stream(game);
    while (game.tick < target) {
      if (game.tick + 1 === target && controls.length) {
        game.history?.push([game.tick, controls]);
        applyControls(game.table, controls);
      }
      if (!tick(id, game)) return;
    }
  } else if (game?.running && ['grab', 'move', 'up'].includes(op)) {
    game.table.input(i, op, x, y);
    if (seq) game.ack[i % 2] = seq;
  }
});
