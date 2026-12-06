import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HistorySession } from '../contracts/history.js';
import { readCanonicalFile, readCanonicalRange } from './workspace.js';
import { claudeAgentUsage, isAgentId } from './history-extraction.js';
import type { AgentRecord } from './history-extraction.js';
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
const agentLimit = 64 * 1024 * 1024;
/**
 * The named sub-agents' records under this session's own `subagents` folder, one at a time and each up to
 * 64 MB from its start; no folder is listed. A missing, unreadable or broken record reads as null.
 */
export async function readClaudeAgents(
  session: HistorySession,
  agentIds: readonly string[],
): Promise<AgentRecord[]> {
  const folder = join(recordDirectory(session.projectPath, session.id), session.id, 'subagents');
  const records: AgentRecord[] = [];
  for (const agentId of agentIds) {
    if (!isAgentId(agentId)) continue;
    let name = '';
    try {
      const meta: unknown = JSON.parse(
        (await readCanonicalFile(folder, `agent-${agentId}.meta.json`, 1024 * 1024)).toString(
          'utf8',
        ),
      );
      const text = (value: unknown) => (typeof value === 'string' ? value : '');
      if (typeof meta === 'object' && meta !== null)
        name = (
          ('description' in meta && text(meta.description)) ||
          ('agentType' in meta && text(meta.agentType)) ||
          ''
        ).slice(0, 400);
    } catch {
      // No meta: the launch result's description names it.
    }
    let read: AgentRecord['read'];
    let partial = false;
    try {
      const { size, bytes } = await readCanonicalRange(
        folder,
        `agent-${agentId}.jsonl`,
        0,
        agentLimit,
      );
      partial = size > bytes.length;
      const lines = bytes.toString('utf8').split('\n');
      // The last line may still be being written (or cut by the limit): it counts only when whole.
      const last = lines.pop() ?? '';
      const rows = lines.filter((line) => line.trim()).map((line): unknown => JSON.parse(line));
      try {
        if (last.trim()) rows.push(JSON.parse(last));
      } catch {
        // Not whole yet.
      }
      read = claudeAgentUsage(rows);
    } catch {
      read = null;
    }
    records.push({ agentId, name, read, partial });
  }
  return records;
}
/** Up to `length` bytes of the session record from `from` (from its end when negative): see `readCanonicalRange`. */
export function readClaudeRecord(projectPath: string, id: string, from: number, length: number) {
  return readCanonicalRange(recordDirectory(projectPath, id), `${id}.jsonl`, from, length);
}
