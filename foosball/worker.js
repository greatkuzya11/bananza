'use strict';
const { parentPort } = require('node:worker_threads');
const createTable = require('./physics');

const tables = new Map();
const step = 1000 / 60;
let timer;

function advance() {
  const now = performance.now();
  let active = false;
  for (const [id, game] of tables) {
    if (!game.running) continue;
    active = true;
    // Do not simulate a burst of old inputs after system sleep.
    game.next = Math.max(game.next, now - 4 * step);
    while (game.next <= now) {
      game.next += step;
      const goal = game.table.step();
      if (goal >= 0) {
        game.running = false;
        game.table.release();
        game.table.serve(goal ? -1 : 1);
      }
      if (++game.frame % 2 === 0 || goal >= 0) {
        parentPort.postMessage({ id, goal, ...game.table.frame() });
      }
      if (goal >= 0) break;
    }
  }
  if (!active) {
    clearInterval(timer);
    timer = null;
  }
}

parentPort.on('message', ({ id, op, options, i, x, y }) => {
  let game = tables.get(id);
  if (op === 'stop') return tables.delete(id);
  if (op === 'play') {
    if (!game) {
      game = { table: createTable(options), frame: 0 };
      tables.set(id, game);
    }
    game.table.wake();
    game.running = true;
    game.next = performance.now();
    if (!timer) timer = setInterval(advance, 8);
  } else if (game && op === 'sleep' && !game.running) {
    game.table.sleep();
  } else if (game && op === 'pause') {
    game.running = false;
    game.table.release();
  } else if (game?.running) {
    game.table.input(i, op, x, y);
  }
});
