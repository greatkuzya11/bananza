'use strict';
const { parentPort } = require('node:worker_threads');
const engine = require('./engine.cjs');

parentPort.on('message', ({board,shot,bot,level,school}) => {
  try {
    if (school) {
      const {profile,cmd}=school;
      engine.schoolAction(profile,cmd);
      const {attempt,schoolVersion,lessons,stars}=profile;
      return parentPort.postMessage({attempt,schoolVersion,lessons,stars});
    }
    if (bot) shot = engine.chooseShot(board,level,Math.random,bot);
    const error = engine.shotProblem(board,shot);
    if (error) return parentPort.postMessage({error});
    const {state,seconds} = engine.playShot(board,shot);
    parentPort.postMessage({state,seconds,shot});
  } catch {
    parentPort.postMessage({error:'Invalid shot'});
  }
});
