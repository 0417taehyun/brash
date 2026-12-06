import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isRecord } from '../contracts/desktop.js';
import type { HistoryProvider } from '../contracts/history.js';

export type OpenRegistry = { provider: 'claude'; sessions: unknown[] };

const isLiveProcessId = (value: unknown, alive: (processId: number) => boolean) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && alive(value);

export function isOpenElsewhere(
  registry: OpenRegistry,
  id: string,
  alive: (processId: number) => boolean,
): boolean {
  return registry.sessions.some(
    (entry) =>
      isRecord(entry) &&
      entry.sessionId === id &&
      entry.entrypoint === 'cli' &&
      isLiveProcessId(entry.pid, alive),
  );
}

export function isHeldBySdk(
  registry: OpenRegistry,
  id: string,
  alive: (processId: number) => boolean,
  own: ReadonlySet<number>,
): boolean {
  return registry.sessions.some(
    (entry) =>
      isRecord(entry) &&
      entry.sessionId === id &&
      entry.entrypoint !== 'cli' &&
      typeof entry.pid === 'number' &&
      isLiveProcessId(entry.pid, alive) &&
      !own.has(entry.pid),
  );
}

export function alive(processId: number): boolean {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    const existsUnderAnotherUser =
      error instanceof Error && 'code' in error && error.code === 'EPERM';
    return existsUnderAnotherUser;
  }
}
async function json(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function readClaudeCodeInternalRegistry(): Promise<OpenRegistry> {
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
  return (
    provider === 'claude' && isOpenElsewhere(await readClaudeCodeInternalRegistry(), id, alive)
  );
}

export async function heldByEarlierServer(id: string, own: ReadonlySet<number>): Promise<boolean> {
  return isHeldBySdk(await readClaudeCodeInternalRegistry(), id, alive, own);
}
