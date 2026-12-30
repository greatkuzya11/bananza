// One entry per touched rod per step. A tap can begin and end in the same step.
export function validControls(controls) {
  return (
    Array.isArray(controls) &&
    controls.length <= 3 &&
    controls.every((entry) => {
      if (!Array.isArray(entry) || entry.length !== 4) return false;
      const [i, flags, x, y] = entry;
      return (
        [0, 2, 4].includes(i) &&
        Number.isInteger(flags) &&
        flags >= 0 &&
        flags <= 3 &&
        Number.isFinite(x) &&
        Math.abs(x) <= 1024 &&
        Number.isFinite(y) &&
        Math.abs(y) <= 768
      );
    })
  );
}

export function applyControls(table, controls) {
  for (const [i, flags, x, y] of controls) {
    if (flags & 1) table.input(i, 'grab');
    if (x || y) table.input(i, 'move', x, y);
    if (flags & 2) table.input(i, 'up');
  }
}

// Replay sparse input from the current serve only. A pause releases rods and AI.
export function restore(table, { tick, history }) {
  let n = 0;
  for (const [at, controls] of history) {
    while (n < at) {
      table.step();
      n++;
    }
    if (controls.length) applyControls(table, controls);
    else table.release();
  }
  while (n++ < tick) table.step();
  return table.frame();
}
