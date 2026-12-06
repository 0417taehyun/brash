import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { alive } from './open-elsewhere.js';
import { hostProtocol, parseHostMessage } from '../contracts/host.js';
import type { HostBusy, HostMethod } from '../contracts/host.js';
import type { DesktopState } from '../contracts/desktop.js';

const macosSocketPathBytesIncludingClosingNul = 104;

export function hostPaths(dataDirectory: string) {
  const folder = join(dataDirectory, 'host');
  const socket = join(folder, 'socket');
  const bytes = Buffer.byteLength(socket);
  if (bytes >= macosSocketPathBytesIncludingClosingNul)
    throw new Error(
      `백그라운드 서버 소켓 경로가 macOS 한도(104바이트)를 넘습니다: ${socket} (${bytes}바이트). 사용자 데이터 폴더(BRASH_DATA_DIR)를 더 짧은 경로로 옮기세요.`,
    );
  return {
    folder,
    socket,
    token: join(folder, 'token'),
    lock: join(folder, 'lock'),
    error: join(folder, 'error'),
  };
}

export function buildOf(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
}

export function liveLockProcessId(lock: string): number | null {
  try {
    const processId = Number(readFileSync(lock, 'utf8'));
    const machineBootedAt = Date.now() - uptime() * 1000;
    return Number.isSafeInteger(processId) &&
      processId > 0 &&
      statSync(lock).mtimeMs > machineBootedAt &&
      alive(processId)
      ? processId
      : null;
  } catch {
    return null;
  }
}

export type HostConnection = {
  protocol: string;
  build: string;
  busy: HostBusy;
  state: DesktopState | null;
  call(method: HostMethod, ...callArguments: unknown[]): Promise<unknown>;
  close(): void;
  closed: Promise<void>;
};

export function connectHost(
  dataDirectory: string,
  options: { onState?: (state: DesktopState) => void; protocol?: string; token?: string } = {},
): Promise<HostConnection> {
  return new Promise((resolve, reject) => {
    const paths = hostPaths(dataDirectory);
    let token: string;
    try {
      token = options.token ?? readFileSync(paths.token, 'utf8');
    } catch (error) {
      reject(error instanceof Error ? error : new Error('백그라운드 서버 토큰을 읽지 못했습니다.'));
      return;
    }
    const socket = createConnection(paths.socket);
    const calls = new Map<
      number,
      { resolve: (value: unknown) => void; reject: (error: Error) => void }
    >();
    let next = 0;
    let joined = false;
    let failure: Error | undefined;
    let ended = () => {};
    const closed = new Promise<void>((done) => {
      ended = done;
    });
    socket.on('connect', () => {
      socket.write(
        JSON.stringify({ type: 'hello', token, protocol: options.protocol ?? hostProtocol }) + '\n',
      );
    });
    createInterface({ input: socket, crlfDelay: Infinity }).on('line', (line) => {
      try {
        const raw: unknown = JSON.parse(line);
        const message = parseHostMessage(raw);
        if (message.type === 'welcome') {
          joined = true;
          resolve({
            protocol: message.protocol,
            build: message.build,
            busy: message.busy,
            state: message.state,
            call: (method, ...callArguments) =>
              new Promise((settle, fail) => {
                if (socket.destroyed || !socket.writable) {
                  fail(new Error('백그라운드 서버와 연결이 끊겼습니다.'));
                  return;
                }
                const id = ++next;
                calls.set(id, { resolve: settle, reject: fail });
                socket.write(
                  JSON.stringify({ type: 'call', id, method, args: callArguments }) + '\n',
                );
              }),
            close: () => socket.end(),
            closed,
          });
        } else if (message.type === 'state') options.onState?.(message.state);
        else {
          const call = calls.get(message.id);
          calls.delete(message.id);
          if (message.error !== undefined) call?.reject(new Error(message.error));
          else call?.resolve(message.value);
        }
      } catch (error) {
        socket.destroy(error instanceof Error ? error : new Error('Invalid server message'));
      }
    });
    socket.on('error', (error) => {
      failure = error;
    });
    socket.on('close', () => {
      const error = failure ?? new Error('백그라운드 서버와 연결이 끊겼습니다.');
      for (const call of calls.values()) call.reject(error);
      calls.clear();
      if (!joined)
        reject(
          failure ??
            new Error('백그라운드 서버가 이 앱을 받지 않았습니다(토큰 불일치 또는 종료 중).'),
        );
      ended();
    });
  });
}
