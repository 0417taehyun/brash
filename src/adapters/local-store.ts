import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { isSession } from '../contracts/desktop.js';
import type { Session } from '../contracts/desktop.js';
export class LocalStore {
  constructor(readonly directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
  load(): Session[] {
    const file = join(this.directory, 'sessions.json');
    if (!existsSync(file)) return [];
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(data) || !data.every(isSession))
      throw new Error('세션 저장 파일 형식이 올바르지 않습니다. 원본을 보존했습니다.');
    return data.map((session) => ({
      ...session,
      runs: session.runs.map((run) =>
        ['running', 'waiting', 'stopping'].includes(run.status)
          ? {
              ...run,
              status: 'failed',
              error: '백그라운드 서버가 멈춰 실행 결과를 알 수 없습니다.',
              endedAt: new Date().toISOString(),
              interaction: null,
            }
          : run,
      ),
    }));
  }
  save(sessions: Session[]): void {
    const temporary = join(this.directory, 'sessions.tmp');
    writeFileSync(temporary, JSON.stringify(sessions), { mode: 0o600 });
    renameSync(temporary, join(this.directory, 'sessions.json'));
  }
  record(sessionId: string, event: Record<string, unknown>): void {
    if (!/^[a-f0-9-]{36}$/.test(sessionId)) throw new Error('Invalid session log id');
    appendFileSync(
      join(this.directory, `${sessionId}.jsonl`),
      JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n',
      { mode: 0o600 },
    );
  }
}
