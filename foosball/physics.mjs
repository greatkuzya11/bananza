import { readFileSync } from 'node:fs';
import * as compression from 'node:zlib';
import { table } from '../public/foosball/engine/table.mjs';

const read = (file) => readFileSync(new URL('../public/foosball/engine/' + file, import.meta.url));
const engine = {
  C: JSON.parse(read('table.json')),
  binary: new WebAssembly.Module(read('table.wasm')),
  compression,
};
export const createTable = (options, seed, side) => table(engine, options, seed, side);
