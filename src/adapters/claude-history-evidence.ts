import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HistorySession } from '../contracts/history.js';
import { readCanonicalFile } from './workspace.js';
export async function readClaudeHistoryEvidence(session: HistorySession): Promise<unknown[]> {
  if (!session.projectPath || !/^[a-f0-9-]{36}$/i.test(session.id))
    throw new Error('Missing registered native session metadata');
  // Exact registered session only; no home-directory crawl or native resume.
  const config = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const directory = join(config, 'projects', session.projectPath.replace(/[^a-zA-Z0-9]/g, '-'));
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
