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

/** The background server's files in the user data folder. */
export function hostPaths(dataDir: string) {
  const folder = join(dataDir, 'host');
  const socket = join(folder, 'socket');
  const bytes = Buffer.byteLength(socket);
  // macOS keeps a socket path in 104 bytes, its closing NUL included.
  if (bytes >= 104)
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

/** Names a server build by its bundle's content, so a rebuilt or updated app tells it apart. */
export function buildOf(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
}

/** The pid of the live server holding the lock; null when no lock or a dead server's lock. */
export function liveLockPid(lock: string): number | null {
  try {
    const pid = Number(readFileSync(lock, 'utf8'));
    const bootedAt = Date.now() - uptime() * 1000;
    // A lock written before this boot is a dead server's, even when its pid now names another process.
    return Number.isSafeInteger(pid) && pid > 0 && statSync(lock).mtimeMs > bootedAt && alive(pid)
      ? pid
      : null;
  } catch {
    return null;
  }
}

export type HostConnection = {
  protocol: string;
  build: string;
  busy: HostBusy;
  /** The whole state when the server joined; null from a server of another major version. */
  state: DesktopState | null;
  call(method: HostMethod, ...args: unknown[]): Promise<unknown>;
  close(): void;
  closed: Promise<void>;
};

/** Joins the running background server; rejects when none answers or it turns the app away. */
export function connectHost(
  dataDir: string,
  options: { onState?: (state: DesktopState) => void; protocol?: string; token?: string } = {},
): Promise<HostConnection> {
  return new Promise((resolve, reject) => {
    const paths = hostPaths(dataDir);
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
            call: (method, ...args) =>
              new Promise((settle, fail) => {
                if (socket.destroyed || !socket.writable) {
                  fail(new Error('백그라운드 서버와 연결이 끊겼습니다.'));
                  return;
                }
                const id = ++next;
                calls.set(id, { resolve: settle, reject: fail });
                socket.write(JSON.stringify({ type: 'call', id, method, args }) + '\n');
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
