import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { discoverProviders } from './executables.js';
import { spawnGroup, closeGroup } from './providers/process.js';
import { isRecord } from '../contracts/desktop.js';
import type { CodexMethod } from '../contracts/compatibility.js';

export type HistoryMethod = Extract<CodexMethod, 'thread/list' | 'thread/items/list'>;
type Command = { executable: string; args: string[]; cwd: string };
async function installedCommand(): Promise<Command> {
  const info = (await discoverProviders()).find((item) => item.id === 'codex');
  if (!info?.executable) throw new Error('Codex CLI를 찾을 수 없어 이전 기록을 읽지 못했습니다.');
  return {
    executable: info.executable,
    args: [
      'app-server',
      '--stdio',
      '-c',
      'features.apps=false',
      '-c',
      'features.plugins=false',
      '-c',
      'features.hooks=false',
      '-c',
      'features.multi_agent=false',
      '-c',
      'features.web_search_request=false',
    ],
    cwd: homedir(),
  };
}

export function createCodexHistorySource(command: () => Promise<Command> = installedCommand) {
  let closed = false;
  const active = new Set<() => Promise<void>>();
  return {
    close: async (): Promise<void> => {
      closed = true;
      await Promise.all([...active].map((stop) => stop()));
    },
    read: async (method: HistoryMethod, params: Record<string, unknown>): Promise<unknown> => {
      if (closed) throw new Error('기록 읽기가 종료되었습니다.');
      if (method !== 'thread/list' && method !== 'thread/items/list')
        throw new Error('지원하지 않는 기록 조회입니다.');
      const config = await command();
      if (closed) throw new Error('기록 읽기가 종료되었습니다.');
      const child = spawnGroup(config.executable, config.args, {
        cwd: config.cwd,
        env: process.env,
      });
      child.stderr.resume();
      let nextId = 0;
      let bytes = 0;
      let failure: Error | null = null;
      let closing: Promise<void> | undefined;
      const pending = new Map<
        number,
        {
          resolve: (value: unknown) => void;
          reject: (error: Error) => void;
          timer: ReturnType<typeof setTimeout>;
        }
      >();
      const fail = (error: Error) => {
        failure = error;
        for (const request of pending.values()) {
          clearTimeout(request.timer);
          request.reject(error);
        }
        pending.clear();
      };
      const stop = () => {
        fail(new Error('기록 조회가 종료되었습니다.'));
        return (closing ??= closeGroup(child));
      };
      active.add(stop);
      child.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.byteLength;
        if (bytes > 16 * 1024 * 1024)
          fail(new Error('Codex 기록 응답이 16 MB 한도를 초과했습니다.'));
      });
      const lines = createInterface({ input: child.stdout });
      lines.on('line', (line) => {
        try {
          const response: unknown = JSON.parse(line);
          if (!isRecord(response)) throw new Error('Codex 기록 응답 형식이 올바르지 않습니다.');
          if (typeof response.id !== 'number') return;
          const request = pending.get(response.id);
          if (!request) return;
          clearTimeout(request.timer);
          pending.delete(response.id);
          if (isRecord(response.error)) {
            request.reject(
              new Error(
                `Codex 기록 조회 실패: ${typeof response.error.message === 'string' ? response.error.message.slice(0, 500) : '알 수 없는 오류'}`,
              ),
            );
          } else request.resolve(response.result);
        } catch {
          fail(new Error('Codex 기록 응답 JSON을 읽을 수 없습니다.'));
        }
      });
      child.once('error', (error) => fail(error));
      child.stdin.on('error', (error) => fail(error));
      child.once('exit', () => fail(new Error('Codex가 기록 응답 전에 종료되었습니다.')));
      const call = (name: CodexMethod, value: Record<string, unknown>): Promise<unknown> =>
        new Promise((resolve, reject) => {
          if (failure) {
            reject(failure);
            return;
          }
          const id = ++nextId;
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error('Codex 기록 조회 시간이 초과되었습니다.'));
          }, 10000);
          pending.set(id, { resolve, reject, timer });
          child.stdin.write(`${JSON.stringify({ id, method: name, params: value })}\n`);
        });
      try {
        await call('initialize', {
          clientInfo: { name: 'brash_history', version: '0.0.0' },
          capabilities: { experimentalApi: true },
        });
        child.stdin.write('{"method":"initialized"}\n');
        return await call(method, params);
      } finally {
        lines.close();
        try {
          await stop();
        } finally {
          active.delete(stop);
        }
      }
    },
  };
}
