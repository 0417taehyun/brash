import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOf, hostPaths } from '../adapters/host-client.js';
import { startHost } from './server.js';

// The app starts this file with its own executable in Node mode. Provider CLIs and the commands
// they run must start Electron apps as apps, so the mode does not pass on to them.
delete process.env.ELECTRON_RUN_AS_NODE;
const argument = process.argv[2];
if (!argument) process.exit(2);
const dataDir = resolve(argument);
try {
  const host = await startHost({ dataDir, build: buildOf(fileURLToPath(import.meta.url)) });
  if (host) {
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
      process.on(signal, () => void host.shutdown().catch(() => {}));
    await host.closed;
  }
  process.exit(0);
} catch (error) {
  // Output is ignored, so the app reads the cause here when it cannot connect.
  try {
    const paths = hostPaths(dataDir);
    mkdirSync(paths.folder, { recursive: true, mode: 0o700 });
    writeFileSync(paths.error, error instanceof Error ? error.message : String(error), {
      mode: 0o600,
    });
  } catch {
    // Nowhere left to report; the app shows that the server did not answer.
  }
  process.exit(1);
}
