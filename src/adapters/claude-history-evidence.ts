import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HistorySession } from '../contracts/history.js';
import { readCanonicalFile, readCanonicalTail } from './workspace.js';
// Exact registered session only; no home-directory crawl or native resume.
function recordDirectory(projectPath: string | null, id: string): string {
  if (!projectPath || !/^[a-f0-9-]{36}$/i.test(id))
    throw new Error('Missing registered native session metadata');
  const config = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  return join(config, 'projects', projectPath.replace(/[^a-zA-Z0-9]/g, '-'));
}
export async function readClaudeHistoryEvidence(session: HistorySession): Promise<unknown[]> {
  const directory = recordDirectory(session.projectPath, session.id);
  const bytes = await readCanonicalFile(directory, `${session.id}.jsonl`, 64 * 1024 * 1024);
  const rows: unknown[] = [];
  for (const line of bytes.toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      rows.push(value);
    } catch {
      throw new Error('Native history contains an incomplete or invalid JSONL record');
    }
  }
  return rows;
}
/** The session record's bytes from `from` on, and its size: a refresh reads only what was added. */
export function readClaudeRecord(projectPath: string, id: string, from: number) {
  return readCanonicalTail(recordDirectory(projectPath, id), `${id}.jsonl`, from, 64 * 1024 * 1024);
}
