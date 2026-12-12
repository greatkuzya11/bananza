'use strict';
const { parentPort } = require('node:worker_threads');
const engine = require('./engine.cjs');

parentPort.on('message', ({board,shot,bot,level}) => {
  try {
    if (bot) shot = engine.chooseShot(board,level,Math.random,bot);
    const error = engine.shotProblem(board,shot);
    if (error) return parentPort.postMessage({error});
    const {state,seconds} = engine.playShot(board,shot);
    parentPort.postMessage({state,seconds,shot});
  } catch {
    parentPort.postMessage({error:'Invalid shot'});
  }
});
