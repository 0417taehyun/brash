import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import electron from 'electron';
const root = resolve(import.meta.dirname, '..');
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
if (process.argv.includes('--demo')) environment.BRASH_DATA_DIR = join(homedir(), '.brash-demo');
const child = spawn(electron, [join(root, 'dist/desktop/main.mjs')], {
  cwd: root,
  env: environment,
  stdio: 'inherit',
});
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
process.on('SIGINT', () => child.kill('SIGTERM'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
