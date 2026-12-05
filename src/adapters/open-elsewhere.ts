import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isRecord } from '../contracts/desktop.js';
import type { HistoryProvider } from '../contracts/history.js';

export type OpenRegistry =
  // Claude Code: one record per running process in ~/.claude/sessions.
  | { provider: 'claude'; sessions: unknown[] }
  // Codex: the threads the shared app-server daemon (which the Codex TUI uses) has loaded.
  | { provider: 'codex'; loadedThreads: unknown; daemon: unknown };

const livePid = (value: unknown, alive: (pid: number) => boolean) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && alive(value);

/** Whether a live terminal process holds this conversation. */
export function isOpenElsewhere(
  registry: OpenRegistry,
  id: string,
  alive: (pid: number) => boolean,
): boolean {
  if (registry.provider === 'claude')
    return registry.sessions.some(
      (entry) =>
        isRecord(entry) &&
        entry.sessionId === id &&
        entry.entrypoint === 'cli' &&
        livePid(entry.pid, alive),
    );
  return (
    Array.isArray(registry.loadedThreads) &&
    registry.loadedThreads.some(
      (entry) => entry === id || (isRecord(entry) && (entry.threadId === id || entry.id === id)),
    ) &&
    isRecord(registry.daemon) &&
    livePid(registry.daemon.pid, alive)
  );
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // The process exists but belongs to another user.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}
async function json(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

// shortcut: both lists are the CLIs' internal files, not an API; replace them when Claude Code or
// Codex offers one. A list that cannot be read counts as "not open", so it never blocks sending.
export async function openElsewhere(provider: HistoryProvider, id: string): Promise<boolean> {
  try {
    if (provider === 'claude') {
      const directory = join(
        process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
        'sessions',
      );
      const names = (await readdir(directory)).filter((name) => /^\d+\.json$/.test(name));
      const sessions = await Promise.all(
        names.map((name) => json(join(directory, name)).catch(() => null)),
      );
      return isOpenElsewhere({ provider, sessions }, id, alive);
    }
    const directory = join(
      process.env.CODEX_HOME || join(homedir(), '.codex'),
      'app-server-daemon',
    );
    const [loadedThreads, daemon] = await Promise.all([
      json(join(directory, 'loaded-threads.json')),
      json(join(directory, 'daemon.pid')),
    ]);
    return isOpenElsewhere({ provider, loadedThreads, daemon }, id, alive);
  } catch {
    return false;
  }
}
