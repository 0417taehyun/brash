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
    'src/renderer/sidebar-preview.tsx',
    '--out',
    resolve(target, 'sidebar-prototypes.html'),
    '--title',
    'Brash · 프로젝트와 대화 탐색 5가지 시안',
  ],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
