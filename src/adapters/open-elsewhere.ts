import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isRecord } from '../contracts/desktop.js';
import type { HistoryProvider } from '../contracts/history.js';

// Claude Code: one record per running process in ~/.claude/sessions. Codex needs no check: Brash
// shares the terminal's server when it runs, and otherwise Codex itself refuses a second writer.
export type OpenRegistry = { provider: 'claude'; sessions: unknown[] };

const livePid = (value: unknown, alive: (pid: number) => boolean) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && alive(value);

/** Whether a live terminal process holds this conversation. */
export function isOpenElsewhere(
  registry: OpenRegistry,
  id: string,
  alive: (pid: number) => boolean,
): boolean {
  return registry.sessions.some(
    (entry) =>
      isRecord(entry) &&
      entry.sessionId === id &&
      entry.entrypoint === 'cli' &&
      livePid(entry.pid, alive),
  );
}

/** Whether a live Claude process started by an SDK, and not by this server, holds this conversation. */
export function isHeldBySdk(
  registry: OpenRegistry,
  id: string,
  alive: (pid: number) => boolean,
  own: ReadonlySet<number>,
): boolean {
  return registry.sessions.some(
    (entry) =>
      isRecord(entry) &&
      entry.sessionId === id &&
      entry.entrypoint !== 'cli' &&
      typeof entry.pid === 'number' &&
      livePid(entry.pid, alive) &&
      !own.has(entry.pid),
  );
}

export function alive(pid: number): boolean {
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

// shortcut: the list is Claude Code's internal files, not an API; replace it when Claude Code offers
// one. A list that cannot be read counts as "not open", so it never blocks sending.
async function registry(): Promise<OpenRegistry> {
  try {
    const directory = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'sessions');
    const names = (await readdir(directory)).filter((name) => /^\d+\.json$/.test(name));
    const sessions = await Promise.all(
      names.map((name) => json(join(directory, name)).catch(() => null)),
    );
    return { provider: 'claude', sessions };
  } catch {
    return { provider: 'claude', sessions: [] };
  }
}

export async function openElsewhere(provider: HistoryProvider, id: string): Promise<boolean> {
  return provider === 'claude' && isOpenElsewhere(await registry(), id, alive);
}

/** An earlier background server's Claude may still hold the conversation after that server ended. */
export async function heldByEarlierServer(id: string, own: ReadonlySet<number>): Promise<boolean> {
  return isHeldBySdk(await registry(), id, alive, own);
}
