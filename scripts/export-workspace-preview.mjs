import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
const target = process.env.BRASH_PREVIEW_DIR ?? resolve(homedir(), '.claude/visuals/brash');
mkdirSync(target, { recursive: true });
const result = spawnSync(
  process.execPath,
  [
    'node_modules/@astryxdesign/cli/clients/cli/bin/astryx.mjs',
    'experimental',
    'export',
    'src/renderer/workspace-preview.tsx',
    '--out',
    resolve(target, 'workspace-prototypes.html'),
    '--title',
    'Brash · Session groups and split workspace',
  ],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
