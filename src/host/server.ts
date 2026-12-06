import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DesktopService } from './desktop-service.js';
import { MemoryService } from '../application/memory-service.js';
import type { ProviderRunner } from '../application/provider.js';
import { MemoryStore } from '../adapters/memory-store.js';
import { hostPaths, liveLockPid } from '../adapters/host-client.js';
import { heldByEarlierServer } from '../adapters/open-elsewhere.js';
import { claudeProcesses } from '../adapters/providers/claude.js';
import { parseHandoffBrief, parseHandoffSource } from '../contracts/handoff.js';
import { parseMemorySave } from '../contracts/memory.js';
import { parseHistoryCursor, parseHistoryTimelineCursor } from '../contracts/history.js';
import { parseAnswer, parseSend, requireProvider, requireString } from '../contracts/desktop.js';
import type { DesktopState, Session } from '../contracts/desktop.js';
import {
  anyVersionMethods,
  hostMethods,
  hostProtocol,
  parseHostRequest,
  parsePaths,
  sameMajor,
} from '../contracts/host.js';
import type { HostMessage, HostMethod, HostRequest, HostStatus } from '../contracts/host.js';

export type HostOptions = {
  dataDir: string;
  /** The server's code, as `buildOf` names it; told to apps when they join. */
  build?: string;
  /** How long the server stays with no run, no Claude process and no app before it ends. */
  idleMs?: number;
  runner?: ProviderRunner;
  discoverProviders?: () => Promise<DesktopState['providers']>;
  notify?: (text: string) => void;
};
export type Host = { closed: Promise<void>; shutdown: () => Promise<void> };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Arguments reach the script as argv, never its source, so no text can run as AppleScript.
function notify(text: string) {
  execFile(
    'osascript',
    ['-e', 'on run argv', '-e', 'display notification (item 1 of argv)', '-e', 'end run', text],
    () => {},
  );
}

/** Takes the lock when no live server holds it; a dead server's lock is removed first. */
function acquire(lock: string): boolean {
  const temp = `${lock}.${process.pid}`;
  writeFileSync(temp, String(process.pid), { mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        // A hard link appears whole or not at all, so no server reads a half-written pid.
        linkSync(temp, lock);
        return true;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      }
      if (liveLockPid(lock) !== null) return false;
      // shortcut: two servers starting together over a dead lock could both remove it; the app
      // starts one server at a time, so only two app builds opening at once can race here.
      rmSync(lock, { force: true });
    }
    return false;
  } finally {
    rmSync(temp, { force: true });
  }
}

/**
 * Starts the background server: it owns Provider processes and live state, and apps join and
 * leave over a Unix socket. Resolves null when another live server holds the lock.
 */
export async function startHost(options: HostOptions): Promise<Host | null> {
  const paths = hostPaths(options.dataDir);
  mkdirSync(paths.folder, { recursive: true, mode: 0o700 });
  chmodSync(paths.folder, 0o700);
  if (!acquire(paths.lock)) return null;
  const sockets = new Set<Socket>();
  const clients = new Set<Socket>();
  const limited = new Set<Socket>();
  const notified = new Set<string>();
  let idleTimer: ReturnType<typeof setInterval> | undefined;
  let ended = () => {};
  const closed = new Promise<void>((done) => {
    ended = done;
  });
  const send = (socket: Socket, body: HostMessage) => {
    if (!socket.destroyed && socket.writable) socket.write(JSON.stringify(body) + '\n');
  };
  const push = (state: DesktopState) => {
    for (const client of clients) send(client, { type: 'state', state });
    // Notification Center keeps what it shows, so the text names the request, never its command or content.
    for (const session of state.sessions)
      for (const run of session.runs) {
        const request = run.interaction;
        if (!request || notified.has(request.id)) continue;
        notified.add(request.id);
        if (clients.size) continue;
        const clean = (text: string) =>
          text
            .split('')
            .filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
            .join('')
            .slice(0, 80);
        (options.notify ?? notify)(
          `Brash · 승인 대기 · ${clean(session.title)} · ${clean(request.title.split(' · ').at(-1) ?? request.title)}`,
        );
      }
  };
  try {
    rmSync(paths.socket, { force: true });
    rmSync(paths.error, { force: true });
    rmSync(paths.token, { force: true });
    const token = randomBytes(32).toString('hex');
    writeFileSync(paths.token, token, { mode: 0o600 });
    const storage = join(options.dataDir, 'local');
    const memory = new MemoryService({
      store: new MemoryStore(storage),
      newId: randomUUID,
      now: () => new Date().toISOString(),
    });
    const service = new DesktopService(
      storage,
      push,
      options.runner,
      memory,
      options.discoverProviders,
    );
    await service.initialize();
    const status = (): HostStatus => ({
      protocol: hostProtocol,
      busy: {
        runs: service.sessions.reduce(
          (total, session) =>
            total +
            session.runs.filter((run) => ['running', 'waiting', 'stopping'].includes(run.status))
              .length,
          0,
        ),
        tasks: claudeProcesses().reduce((total, item) => total + item.tasks, 0),
      },
    });
    let inflight = 0;
    let retiring = false;
    const working = () => service.hasActiveRuns() || claudeProcesses().length > 0 || inflight > 0;
    const selected = (value: unknown): Session => {
      const id = requireString(value, 'sessionId', 100);
      const session = service.sessions.find((item) => item.id === id);
      if (!session) throw new Error('Unknown session');
      return session;
    };
    const workspaceOf = (value: unknown) => (value === null ? null : selected(value).workspacePath);
    const handlers: Record<Exclude<HostMethod, 'shutdownAll'>, (...args: unknown[]) => unknown> = {
      prepareHandoff: (source, target) =>
        service.prepareHandoff(parseHandoffSource(source), requireProvider(target)),
      confirmHandoff: (id, brief) =>
        service.confirmHandoff(requireString(id, 'handoffId', 100), parseHandoffBrief(brief)),
      historyInspect: (provider, id) =>
        service.evidence.inspect(
          requireProvider(provider),
          requireString(id, 'history session', 120),
        ),
      appInspect: (id) => service.evidence.inspectApp(selected(id)),
      historyDocument: (id) => service.evidence.document(requireString(id, 'documentId', 200)),
      memoryList: (id) => memory.list(workspaceOf(id)),
      memorySave: (value) => {
        const input = parseMemorySave(value);
        const session = input.sessionId === null ? null : selected(input.sessionId);
        return memory.save(
          input,
          session?.workspacePath ?? null,
          session?.runs.map((run) => run.id) ?? [],
        );
      },
      memoryDelete: (id, sessionId) =>
        memory.delete(requireString(id, 'memoryId', 120), workspaceOf(sessionId)),
      refreshArtifacts: (id) => service.refreshArtifacts(requireString(id, 'sessionId', 100)),
      composerOptions: (provider, sessionId) =>
        service.composerOptions(
          requireProvider(provider),
          sessionId === null ? null : requireString(sessionId, 'sessionId', 100),
        ),
      resumeHistory: (provider, id) =>
        service.resumeHistory(requireProvider(provider), requireString(id, 'history session', 120)),
      snapshot: () => service.snapshot(),
      historyList: (provider, cursor) =>
        service.historyList(requireProvider(provider), parseHistoryCursor(cursor)),
      historyRead: (provider, id, cursor) =>
        service.historyRead(
          requireProvider(provider),
          requireString(id, 'history session', 120),
          parseHistoryCursor(cursor),
        ),
      openProject: (provider, path) =>
        service.create(requireProvider(provider), requireString(path, 'project path', 4096)),
      newConversation: (provider, source) =>
        service.newConversation(requireProvider(provider), parseHandoffSource(source)),
      sessionTimeline: (id, cursor) =>
        service.timeline(selected(id).id, parseHistoryTimelineCursor(cursor)),
      send: async (value) => {
        const input = parseSend(value);
        await service.assertNotOpenElsewhere(input.sessionId);
        const session = selected(input.sessionId);
        const own = new Set(claudeProcesses().flatMap((item) => (item.pid ? [item.pid] : [])));
        if (
          session.provider === 'claude' &&
          session.nativeSession &&
          (await heldByEarlierServer(session.nativeSession.id, own))
        )
          throw new Error(
            '다른 프로그램(이전 백그라운드 서버 등)이 띄운 Claude가 아직 이 대화를 쓰고 있습니다. 그 Claude가 끝난 뒤 다시 보내세요.',
          );
        service.send(input);
      },
      attach: (id, paths) => service.attach(requireString(id, 'sessionId', 100), parsePaths(paths)),
      cancel: (id) => service.cancel(requireString(id, 'runId', 100)),
      respond: (id, value) => service.respond(requireString(id, 'runId', 100), parseAnswer(value)),
      review: (id) => service.review(requireString(id, 'sessionId', 100)),
      artifact: (id, path) =>
        service.artifact(selected(id).id, requireString(path, 'artifact path', 1000)),
      status,
      retire: () => {
        retiring = true;
        return null;
      },
    };
    let stopping: Promise<void> | null = null;
    // The current close(): cancel every run, wait up to 8 seconds for them to stop, end Claude.
    const stop = () => (stopping ??= service.close());
    let finishing: Promise<void> | null = null;
    const finish = () =>
      (finishing ??= (async () => {
        clearInterval(idleTimer);
        server.close();
        for (const socket of sockets) socket.end();
        // Replies already written reach the apps before the process exits.
        await Promise.race([
          Promise.all(
            [...sockets].map((socket) => new Promise((done) => socket.once('close', done))),
          ),
          new Promise((done) => setTimeout(done, 1000)),
        ]);
        for (const socket of sockets) socket.destroy();
        rmSync(paths.socket, { force: true });
        rmSync(paths.token, { force: true });
        if (liveLockPid(paths.lock) === process.pid) rmSync(paths.lock, { force: true });
        ended();
      })());
    const shutdown = async () => {
      try {
        await stop();
      } finally {
        await finish();
      }
    };
    // A server of an older build hands over to the app's build once nothing runs in it, apps or not.
    const retireIfIdle = () => {
      if (retiring && !stopping && !working()) void shutdown().catch(() => {});
    };
    const call = async (socket: Socket, request: Extract<HostRequest, { type: 'call' }>) => {
      const reply = (body: { value: unknown } | { error: string }) =>
        send(socket, { type: 'reply', id: request.id, ...body });
      const method = hostMethods.find((name) => name === request.method);
      if (!method)
        return reply({ error: `백그라운드 서버가 지원하지 않는 호출입니다: ${request.method}` });
      if (limited.has(socket) && !anyVersionMethods.includes(method))
        return reply({
          error: '백그라운드 서버와 프로토콜 버전이 달라 status와 shutdownAll만 받습니다.',
        });
      if (stopping && method !== 'status')
        return reply({ error: '백그라운드 서버가 끝나는 중입니다. 잠시 뒤 다시 시도하세요.' });
      if (method === 'shutdownAll') {
        try {
          await stop();
          reply({ value: null });
        } catch (error) {
          // The server still ends: the user asked for everything to stop, and the reply says what was not confirmed.
          reply({ error: message(error) });
        }
        return finish();
      }
      inflight++;
      try {
        reply({ value: await handlers[method](...request.args) });
      } catch (error) {
        reply({ error: message(error) });
      } finally {
        inflight--;
      }
      if (method === 'retire') retireIfIdle();
    };
    const expected = Buffer.from(token);
    const server = createServer((socket) => {
      sockets.add(socket);
      createInterface({ input: socket, crlfDelay: Infinity }).on('line', (line) => {
        let request: HostRequest;
        try {
          const raw: unknown = JSON.parse(line);
          request = parseHostRequest(raw);
        } catch {
          socket.destroy();
          return;
        }
        const joined = clients.has(socket) || limited.has(socket);
        if (request.type === 'call') {
          if (joined) void call(socket, request);
          else socket.destroy();
          return;
        }
        const given = Buffer.from(request.token);
        if (joined || given.length !== expected.length || !timingSafeEqual(given, expected)) {
          socket.destroy();
          return;
        }
        const same = sameMajor(request.protocol, hostProtocol);
        (same ? clients : limited).add(socket);
        send(socket, {
          type: 'welcome',
          protocol: hostProtocol,
          build: options.build ?? '',
          busy: status().busy,
          state: same ? service.snapshot() : null,
        });
      });
      // An app that vanished; its close event follows.
      socket.on('error', () => {});
      socket.on('close', () => {
        sockets.delete(socket);
        clients.delete(socket);
        limited.delete(socket);
      });
    });
    await new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen(paths.socket, () => {
        server.off('error', fail);
        done();
      });
    });
    chmodSync(paths.socket, 0o600);
    const idleMs = options.idleMs ?? 10 * 60 * 1000;
    let idleSince = Date.now();
    idleTimer = setInterval(
      () => {
        retireIfIdle();
        if (sockets.size || working()) idleSince = Date.now();
        else if (Date.now() - idleSince >= idleMs && !stopping) void shutdown().catch(() => {});
      },
      Math.min(idleMs / 4, 30000),
    );
    return { closed, shutdown };
  } catch (error) {
    rmSync(paths.socket, { force: true });
    rmSync(paths.token, { force: true });
    rmSync(paths.lock, { force: true });
    throw error;
  }
}
