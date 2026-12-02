import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, delimiter } from 'node:path';
import { homedir } from 'node:os';
import type { DesktopState } from '../contracts/desktop.js';
export async function discoverProviders(): Promise<DesktopState['providers']> {
  const dirs = Array.from(
    new Set(
      [
        ...(process.env.PATH ?? '').split(delimiter),
        join(homedir(), '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ].filter(Boolean),
    ),
  );
  return Promise.all(
    (['claude', 'codex'] as const).map(async (id) => {
      for (const dir of dirs) {
        const executable = join(dir, id);
        try {
          await access(executable, constants.X_OK);
          return { id, available: true, executable };
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !('code' in error) ||
            !['ENOENT', 'EACCES', 'ENOTDIR'].includes(String(error.code))
          )
            throw error;
        }
      }
      return { id, available: false, executable: null };
    }),
  );
}
