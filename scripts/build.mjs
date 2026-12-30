import { execFileSync } from 'node:child_process';
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
await rm('dist', { recursive: true, force: true });

const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['electron'] };
const client = { bundle: true, platform: 'neutral', target: 'es2020', entryPoints: ['src/client/index.ts'] };

await Promise.all([
  build({ ...node, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.cjs' }),
  build({ ...node, entryPoints: ['src/preload/app.ts'], outfile: 'dist/preload/app.cjs' }),
  build({ ...node, entryPoints: ['src/preload/dialog.ts'], outfile: 'dist/preload/dialog.cjs' }),
  build({ ...client, format: 'esm', outfile: 'dist/client/index.mjs' }),
  build({ ...client, format: 'cjs', outfile: 'dist/client/index.cjs' }),
  build({
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome128',
    entryPoints: ['src/ui/dialog.ts'],
    outfile: 'dist/ui/dialog.js',
  }),
  cp('src/ui/index.html', 'dist/ui/index.html'),
  cp('src/ui/dialog.css', 'dist/ui/dialog.css'),
]);

execFileSync(
  process.execPath,
  ['node_modules/typescript/bin/tsc', '--declaration', '--emitDeclarationOnly', '--outDir', 'dist/types'],
  { stdio: 'inherit' },
);
