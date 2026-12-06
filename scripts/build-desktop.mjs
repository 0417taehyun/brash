import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
await mkdir('dist/desktop/renderer', { recursive: true });
await Promise.all([
  build({
    entryPoints: ['src/main/desktop.ts'],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    packages: 'external',
    outfile: 'dist/desktop/main.mjs',
  }),
  // The background server; like main, it keeps the Claude Agent SDK external.
  build({
    entryPoints: ['src/host/entry.ts'],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    packages: 'external',
    outfile: 'dist/desktop/host.mjs',
  }),
  build({
    entryPoints: ['src/preload/desktop.ts'],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    external: ['electron'],
    outfile: 'dist/desktop/preload.cjs',
  }),
  build({
    entryPoints: ['src/renderer/desktop-entry.tsx'],
    bundle: true,
    platform: 'browser',
    target: 'chrome140',
    format: 'esm',
    outfile: 'dist/desktop/renderer/app.js',
    loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
    assetNames: 'assets/[name]-[hash]',
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
]);
await writeFile(
  'dist/desktop/renderer/index.html',
  '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Brash</title><link rel="stylesheet" href="app.css"></head><body><div id="root"></div><script type="module" src="app.js"></script></body></html>',
);
console.log('Built dist/desktop/main.mjs and dist/desktop/host.mjs');
