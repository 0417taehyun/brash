// Builds dist/Brash.app from the installed Electron, following Electron's manual distribution layout.
// shortcut: unsigned (ad-hoc) and Electron's icon, for this machine only; use a real packager before sharing builds.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const app = join(root, 'dist/Brash.app');
const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with ${result.status}`);
};

if (process.platform !== 'darwin') throw new Error('Brash packages for macOS only.');
if (!existsSync(join(root, 'dist/desktop/main.mjs')))
  throw new Error('Run npm run desktop:build first.');

rmSync(app, { recursive: true, force: true });
run('ditto', [
  '--norsrc',
  '--noextattr',
  '--noqtn',
  join(root, 'node_modules/electron/dist/Electron.app'),
  app,
]);

const resources = join(app, 'Contents/Resources');
rmSync(join(resources, 'default_app.asar'), { force: true });
const target = join(resources, 'app');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
mkdirSync(target, { recursive: true });
writeFileSync(
  join(target, 'package.json'),
  JSON.stringify({ name: 'brash', productName: 'Brash', version, main: 'dist/desktop/main.mjs' }),
);
cpSync(join(root, 'dist/desktop'), join(target, 'dist/desktop'), { recursive: true });
// The main bundle keeps the Claude Agent SDK external; it is the only runtime package it imports.
// Its 380 MB platform binary is left out: every SDK call passes the user's installed `claude`.
cpSync(
  join(root, 'node_modules/@anthropic-ai/claude-agent-sdk'),
  join(target, 'node_modules/@anthropic-ai/claude-agent-sdk'),
  { recursive: true },
);

const plist = join(app, 'Contents/Info.plist');
for (const [key, value] of [
  ['CFBundleName', 'Brash'],
  ['CFBundleDisplayName', 'Brash'],
  ['CFBundleIdentifier', 'local.brash.desktop'],
  ['CFBundleShortVersionString', version],
])
  run('plutil', ['-replace', key, '-string', value, plist]);
// Copied files carry extended attributes that codesign rejects.
run('xattr', ['-cr', app]);
run('codesign', ['--force', '--deep', '--sign', '-', app]);

if (process.argv.includes('--install')) {
  rmSync('/Applications/Brash.app', { recursive: true, force: true });
  run('ditto', ['--norsrc', '--noextattr', '--noqtn', app, '/Applications/Brash.app']);
  console.log('Installed /Applications/Brash.app');
} else console.log(`Built ${app}`);
