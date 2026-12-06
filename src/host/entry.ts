import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOf, hostPaths } from '../adapters/host-client.js';
import { startHost } from './server.js';

function letProviderCommandsStartElectronAppsAsApps() {
  delete process.env.ELECTRON_RUN_AS_NODE;
}
letProviderCommandsStartElectronAppsAsApps();
const argument = process.argv[2];
if (!argument) process.exit(2);
const dataDirectory = resolve(argument);
try {
  const host = await startHost({
    dataDir: dataDirectory,
    build: buildOf(fileURLToPath(import.meta.url)),
  });
  if (host) {
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
      process.on(signal, () => void host.shutdown().catch(() => {}));
    await host.closed;
  }
  process.exit(0);
} catch (error) {
  try {
    const paths = hostPaths(dataDirectory);
    mkdirSync(paths.folder, { recursive: true, mode: 0o700 });
    writeFileSync(paths.error, error instanceof Error ? error.message : String(error), {
      mode: 0o600,
    });
  } finally {
    process.exit(1);
  }
}
