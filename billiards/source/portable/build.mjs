import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {copyFile} from 'node:fs/promises';
const dir = fileURLToPath(new URL('../',import.meta.url));
const options = {absWorkingDir:dir, bundle:true, target:'es2022', legalComments:'inline', minify:true};
await build({...options, entryPoints:['portable/client.tsx'], outfile:'../../public/billiards/club.js',
  platform:'browser',format:'iife',jsx:'automatic',jsxImportSource:'pool',alias:{'pool/jsx-runtime':'./portable/translate.ts'},define:{'process.env.NODE_ENV':'"production"'}});
await build({...options,entryPoints:['portable/engine.ts'],outfile:'../engine.cjs',platform:'node',format:'cjs',target:'node20'});
await copyFile(dir+'app/globals.css',dir+'../../public/billiards/club.css');
