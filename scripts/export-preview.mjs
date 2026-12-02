import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
const target = process.env.BRASH_PREVIEW_DIR ?? resolve(homedir(), '.claude/visuals/brash');
mkdirSync(target, { recursive: true });
// Every labelled design preview, so CI also proves each one still builds.
const previews = [
  ['design-preview.tsx', 'prototypes.html', 'Bring out of a Shell · 다섯 가지 작업 공간'],
  [
    'observability-preview.tsx',
    'observability-prototypes.html',
    'Brash · Observability · Five interactive prototypes',
  ],
  ['sidebar-preview.tsx', 'sidebar-prototypes.html', 'Brash · 프로젝트와 대화 탐색 5가지 시안'],
  [
    'workspace-preview.tsx',
    'workspace-prototypes.html',
    'Brash · Session groups and split workspace',
  ],
];
for (const [source, out, title] of previews) {
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/@astryxdesign/cli/clients/cli/bin/astryx.mjs',
      'experimental',
      'export',
      `src/renderer/${source}`,
      '--out',
      resolve(target, out),
      '--title',
      title,
    ],
    { stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
