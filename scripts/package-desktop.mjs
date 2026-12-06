import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const app = join(root, 'dist/Brash.app');
const run = (command, commandArguments) => {
  const result = spawnSync(command, commandArguments, { stdio: 'inherit' });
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
const onlyExternalPackageOfMainBundleWithoutItsPlatformBinary =
  'node_modules/@anthropic-ai/claude-agent-sdk';
cpSync(
  join(root, onlyExternalPackageOfMainBundleWithoutItsPlatformBinary),
  join(target, onlyExternalPackageOfMainBundleWithoutItsPlatformBinary),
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
const removeExtendedAttributesThatCodesignRejects = () => run('xattr', ['-cr', app]);
const adHocIdentityForThisMachineOnly = '-';
removeExtendedAttributesThatCodesignRejects();
run('codesign', ['--force', '--deep', '--sign', adHocIdentityForThisMachineOnly, app]);

if (process.argv.includes('--install')) {
  rmSync('/Applications/Brash.app', { recursive: true, force: true });
  run('ditto', ['--norsrc', '--noextattr', '--noqtn', app, '/Applications/Brash.app']);
  console.log('Installed /Applications/Brash.app');
} else console.log(`Built ${app}`);
