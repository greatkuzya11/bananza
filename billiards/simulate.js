'use strict';
const { Worker } = require('node:worker_threads');

// Serial per worker, one outstanding calculation per table. Never hold a SQLite transaction while aiming.
module.exports = function createSimulator() {
  const running = new Set();
  const pool = [];
  return async function simulate(key, input) {
    if (running.has(key) || running.size >= 32) throw Object.assign(new Error('Table busy'), {status:409});
    running.add(key);
    let slot = pool.find(item => !item.count);
    if (!slot && pool.length < 2) pool.push(slot = {count:0, queue:Promise.resolve()});
    if (!slot) slot = pool.reduce((a,b) => a.count <= b.count ? a : b);
    clearTimeout(slot.idle);
    slot.count++;
    const task = slot.queue.then(() => new Promise((resolve,reject) => {
      const worker = slot.worker ||= new Worker(require.resolve('./worker'));
      worker.ref();
      const timer = setTimeout(() => fail(new Error('Simulation timed out')), 15000);
      function clear() {
        clearTimeout(timer);
        worker.off('error',fail);
        worker.off('message',done);
        worker.unref();
      }
      function fail(error) {
        clear(); slot.worker = null; void worker.terminate(); reject(error);
      }
      function done(result) {clear();resolve(result);}
      worker.once('error',fail);
      worker.once('message',done);
      worker.postMessage(input);
    }));
    slot.queue = task.catch(() => {});
    try {return await task;}
    finally {
      running.delete(key);
      if (--slot.count === 0) {
        slot.idle = setTimeout(() => {
          void slot.worker?.terminate();
          slot.worker = null;
        }, 60000).unref();
      }
    }
  };
};
