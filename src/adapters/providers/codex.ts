import { execFile } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import type { ProviderRunner } from '../../application/provider.js';
import { isRecord } from '../../contracts/desktop.js';
import type { CodexMethod } from '../../contracts/compatibility.js';
import type { Interaction, InteractionAnswer } from '../../contracts/desktop.js';
import { record, string, questions, usage, attachmentPrompt } from './protocol.js';
import { spawnGroup, closeGroup } from './process.js';
import { snapshotPrompt } from './snapshot.js';
import { websocket } from './websocket.js';
const execute = promisify(execFile);
const lostMessage =
  'Codex 공유 서버 연결이 끊겨 결과를 확인하지 못했습니다(Codex에서는 계속 진행 중일 수 있음).';
const stopUnconfirmed =
  'Codex 공유 서버가 중지를 확인하지 않았습니다(Codex에서는 계속 진행 중일 수 있음).';
const activeWriter =
  '이 대화가 다른 Codex 화면에서 열려 있습니다. 그 화면을 닫거나 공유 서버를 쓰는 Codex로 여세요.';
type Connection = {
  child: ChildProcessWithoutNullStreams;
  send: (
    message:
      | { method: CodexMethod; id?: number; params?: unknown }
      | { id: string | number; method?: never; result?: unknown; error?: unknown },
  ) => void;
  socket: ReturnType<typeof websocket> | null;
};

function fileChangeDetail(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) return null;
  const targets: string[] = [];
  const diffs: string[] = [];
  let remaining = 12000;
  let omitted = false;
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.path !== 'string' ||
      !entry.path.trim() ||
      entry.path.length > 1000 ||
      typeof entry.diff !== 'string' ||
      !isRecord(entry.kind)
    )
      return null;
    const kind = entry.kind.type;
    if (kind !== 'add' && kind !== 'delete' && kind !== 'update') return null;
    const destination = entry.kind.move_path;
    if (
      destination !== undefined &&
      destination !== null &&
      (typeof destination !== 'string' || !destination.trim() || destination.length > 1000)
    )
      return null;
    targets.push(
      `[${kind}] ${entry.path}${typeof destination === 'string' ? ` → ${destination}` : ''}`,
    );
    const preview = `${entry.path}\n${entry.diff}\n`;
    if (remaining > 0) diffs.push(preview.slice(0, remaining));
    if (preview.length > remaining) omitted = true;
    remaining = Math.max(0, remaining - preview.length);
  }
  const paths = targets.join('\n');
  if (paths.length > 12000) return null;
  return `변경 대상:\n${paths}\n\n변경 내용:\n${diffs.join('\n')}${omitted ? '\n[변경 내용 미리보기 일부 생략 · 최대 12,000자]' : ''}`;
}

export async function codexArguments(executable: string, cwd: string): Promise<string[]> {
  const { stdout } = await execute(executable, ['mcp', 'list', '--json'], {
    cwd,
    timeout: 10000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const servers: unknown = JSON.parse(stdout);
  if (!Array.isArray(servers)) throw new Error('Cannot establish Codex MCP isolation');
  const args = [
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
  ];
  for (const item of servers) {
    const name = string(record(item, 'MCP registration').name, 'MCP name');
    if (!/^[a-zA-Z0-9_-]+$/.test(name))
      throw new Error('Unsupported MCP registration name; cannot disable safely');
    args.push('-c', `mcp_servers.${name}={command="/usr/bin/false",enabled=false}`);
  }
  return args;
}
// The Codex terminal UI shares threads through its app-server daemon. Brash joins a running one and
// never starts it: starting resets the daemon's feature settings for every client.
async function daemonRunning(executable: string, cwd: string): Promise<boolean> {
  try {
    const { stdout } = await execute(executable, ['app-server', 'daemon', 'version'], {
      cwd,
      timeout: 10000,
    });
    const status: unknown = JSON.parse(stdout);
    return isRecord(status) && status.status === 'running';
  } catch {
    return false;
  }
}
// shortcut: daemon.pid is Codex's internal file, not an API; unreadable, only ping detects a restart.
async function daemonPid(): Promise<unknown> {
  try {
    const value: unknown = JSON.parse(
      await readFile(
        join(
          process.env.CODEX_HOME || join(homedir(), '.codex'),
          'app-server-daemon',
          'daemon.pid',
        ),
        'utf8',
      ),
    );
    return isRecord(value) ? value.pid : null;
  } catch {
    return null;
  }
}
export const runCodex: ProviderRunner = async (input) => {
  if (
    input.resumeSessionId !== undefined &&
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.resumeSessionId)
  )
    throw new Error('Invalid native session identity');
  if (input.signal.aborted) return { status: 'cancelled', text: '' };
  // Reviews and diagram explanations keep Brash's limits; implementation runs follow config.toml.
  const restricted = input.readOnly || input.explanationOnly === true;
  const reviewContext =
    input.readOnly && !input.explanationOnly ? await snapshotPrompt(input.cwd) : '';
  // Implementation runs join the terminal's shared server when it runs, so both write one live thread.
  const shared = !restricted && (await daemonRunning(input.executable, input.cwd));
  const args = restricted
    ? await codexArguments(input.executable, input.cwd)
    : shared
      ? ['app-server', 'proxy']
      : ['app-server', '--stdio'];
  if (input.signal.aborted) return { status: 'cancelled', text: '' };
  let sequence = 0;
  let threadId = '';
  let turnId = '';
  // Set when Codex holds this run's message until another client's turn ends.
  let clientMessageId = '';
  let queuedId = '';
  let text = '';
  let terminal = false;
  let acceptingTurn = false;
  let closing = false;
  let reconnecting = false;
  let daemon: unknown = null;
  const pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  // Requests on screen, by Codex request id, so an answer from another client can withdraw them.
  const asked = new Map<string | number, AbortController>();
  const messages = new Map<string, string>();
  const fileChanges = new Map<string, string>();
  let finish: (value: 'completed' | 'cancelled') => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const completion = new Promise<'completed' | 'cancelled'>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  void completion.catch(() => undefined);
  const connect = (): Connection => {
    const child = spawnGroup(input.executable, args, { cwd: input.cwd, env: process.env });
    child.stderr.resume();
    const receive = (line: string) => {
      if (closing) return;
      if (line.length > 8 * 1024 * 1024) {
        fail(new Error('Codex response exceeded size limit'));
        return;
      }
      try {
        const value: unknown = JSON.parse(line);
        void handle(value).catch((error: unknown) =>
          fail(error instanceof Error ? error : new Error('Codex protocol error')),
        );
      } catch {
        fail(new Error('Codex returned invalid JSON'));
      }
    };
    // Ending the proxy makes its exit handler reconnect.
    const drop = () => void closeGroup(child).catch(() => undefined);
    const socket = shared ? websocket(child.stdin, child.stdout, receive, drop) : null;
    if (!socket) createInterface({ input: child.stdout }).on('line', receive);
    child.stdin.on('error', (error) => (shared ? drop() : fail(error)));
    child.once('error', (error) => {
      for (const item of pending.values()) item.reject(error);
      if (!shared || !acceptingTurn) fail(error);
    });
    child.once('exit', (code) => {
      const error = new Error(`Codex exited before completion (${code ?? 'signal'})`);
      for (const item of pending.values()) item.reject(error);
      if (closing || terminal) return;
      if (shared && acceptingTurn) void reconnect().catch(() => fail(new Error(lostMessage)));
      else if (input.signal.aborted) finish('cancelled');
      else fail(error);
    });
    return {
      child,
      socket,
      send: (message) => {
        if (socket) socket.send(JSON.stringify(message));
        else {
          if (child.stdin.destroyed) throw new Error('Codex connection closed');
          child.stdin.write(`${JSON.stringify(message)}\n`);
        }
      },
    };
  };
  let connection = connect();
  const call = (method: CodexMethod, params: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Codex request timed out: ${method}`));
      }, 20000);
      pending.set(id, { resolve, reject, timer });
      try {
        connection.send({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        reject(error instanceof Error ? error : new Error('Codex send failed'));
      }
    });
  const initialize = async () => {
    daemon = shared ? await daemonPid() : null;
    await call('initialize', {
      clientInfo: { name: 'brash', version: '0.0.0' },
      capabilities: { experimentalApi: true },
    });
    connection.send({ method: 'initialized' });
  };
  const updateText = () => {
    text = [...messages.values()].join('\n\n');
    input.onEvent({ type: 'replaceText', text });
  };
  const requested = () =>
    input.onEvent({
      type: 'observation',
      nativeId: `turn:${turnId}`,
      kind: 'run',
      phase: 'requested',
      label: 'Native turn accepted',
      source: 'codex-app-server',
      nativeAt: null,
    });
  const complete = (turn: Record<string, unknown>) => {
    terminal = true;
    const nativeId = typeof turn.id === 'string' ? turn.id : turnId;
    if (nativeId)
      input.onEvent({
        type: 'observation',
        nativeId: `turn:${nativeId}`,
        kind: 'run',
        phase:
          turn.status === 'completed'
            ? 'completed'
            : turn.status === 'interrupted'
              ? 'cancelled'
              : 'failed',
        label: 'Native turn result',
        source: 'codex-app-server',
        nativeAt: null,
      });
    if (turn.status === 'completed') finish(input.signal.aborted ? 'cancelled' : 'completed');
    else if (turn.status === 'interrupted') finish('cancelled');
    else {
      const error =
        isRecord(turn.error) && typeof turn.error.message === 'string'
          ? turn.error.message
          : 'Codex turn failed';
      fail(new Error(error));
    }
  };
  // Every client sharing the thread gets the same request; the first answer wins, and Codex tells
  // the others with serverRequest/resolved, which withdraws the request here.
  const ask = async (
    requestId: string | number,
    request: Interaction,
  ): Promise<InteractionAnswer | null> => {
    const withdrawn = new AbortController();
    asked.set(requestId, withdrawn);
    try {
      return await input.interact(request, withdrawn.signal);
    } catch (error) {
      if (withdrawn.signal.aborted) return null;
      throw error;
    } finally {
      asked.delete(requestId);
    }
  };
  const handle = async (value: unknown) => {
    const message = record(value, 'message');
    if (typeof message.method !== 'string') {
      if (typeof message.id !== 'number') throw new Error('Codex response has invalid id');
      const request = pending.get(message.id);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(message.id);
      if (message.error !== undefined)
        request.reject(
          new Error(`Codex: ${string(record(message.error, 'error').message, 'error message')}`),
        );
      else request.resolve(message.result);
      return;
    }
    const method = message.method;
    const params = isRecord(message.params) ? message.params : {};
    if (message.id !== undefined) {
      if (typeof message.id !== 'number' && typeof message.id !== 'string')
        throw new Error('Invalid server request id');
      // After a reconnect Codex sends a waiting request again; the one on screen still answers it.
      if (asked.has(message.id)) return;
      const id = randomUUID();
      if (method === 'item/tool/requestUserInput') {
        const parsed = questions(params.questions, 'codex');
        const answer = await ask(message.id, {
          id,
          kind: 'question',
          title: 'Codex 질문',
          questions: parsed,
        });
        if (!answer || input.signal.aborted) return;
        connection.send({
          id: message.id,
          result: {
            answers: Object.fromEntries(
              parsed.map((question) => [
                question.id,
                { answers: answer.answers?.[question.id] ?? [] },
              ]),
            ),
          },
        });
      } else if (
        method === 'item/commandExecution/requestApproval' ||
        method === 'item/fileChange/requestApproval'
      ) {
        let allowed = false;
        if (!restricted) {
          const fileDetail =
            typeof params.itemId === 'string' ? fileChanges.get(params.itemId) : undefined;
          if (method === 'item/fileChange/requestApproval' && !fileDetail) {
            // Another client's turn: the client that saw the changes answers it.
            if (shared && params.turnId !== turnId) return;
            connection.send({ id: message.id, result: { decision: 'decline' } });
            throw new Error(
              '파일 변경 내용을 확인할 수 없어 요청을 거절했습니다. 대상 파일과 차이를 수신한 뒤 다시 요청해야 합니다.',
            );
          }
          const answer = await ask(message.id, {
            id,
            kind: 'approval',
            title: method.includes('commandExecution')
              ? 'Codex 명령 실행 요청'
              : 'Codex 파일 변경 요청',
            detail:
              method === 'item/fileChange/requestApproval'
                ? (fileDetail ?? '')
                : typeof params.command === 'string'
                  ? params.command
                  : typeof params.reason === 'string'
                    ? params.reason
                    : '명령 내용을 받지 못했습니다',
          });
          if (!answer) return;
          allowed = answer.decision === 'allow';
        }
        if (input.signal.aborted) return;
        connection.send({ id: message.id, result: { decision: allowed ? 'accept' : 'decline' } });
      } else if (method === 'item/permissions/requestApproval') {
        let answer: InteractionAnswer | null = null;
        if (!restricted) {
          answer = await ask(message.id, {
            id,
            kind: 'approval',
            title: 'Codex 권한 추가 요청',
            detail: [
              typeof params.reason === 'string' ? params.reason : '',
              JSON.stringify(params.permissions ?? {}).slice(0, 4000),
            ]
              .filter(Boolean)
              .join('\n'),
          });
          if (!answer) return;
        }
        if (input.signal.aborted) return;
        connection.send({
          id: message.id,
          result: {
            permissions:
              answer?.decision === 'allow' && isRecord(params.permissions)
                ? params.permissions
                : {},
            scope: 'turn',
          },
        });
      } else if (method === 'mcpServer/elicitation/request') {
        // A form with no fields is a yes/no question; forms with fields need UI Brash does not have.
        const schema = isRecord(params.requestedSchema) ? params.requestedSchema : null;
        const yesNo =
          params.mode === 'form' &&
          isRecord(schema?.properties) &&
          Object.keys(schema.properties).length === 0;
        if (!yesNo && !restricted)
          input.onEvent({
            type: 'tool',
            label: 'Codex MCP 입력 양식은 Brash가 아직 표시하지 못해 거절했습니다',
          });
        let answer: InteractionAnswer | null = null;
        if (yesNo && !restricted) {
          answer = await ask(message.id, {
            id,
            kind: 'approval',
            title: `Codex MCP · ${typeof params.serverName === 'string' ? params.serverName : '서버'}`,
            detail:
              typeof params.message === 'string' && params.message.trim()
                ? params.message.slice(0, 4000)
                : 'MCP 서버가 확인을 요청했습니다',
          });
          if (!answer) return;
        }
        if (input.signal.aborted) return;
        connection.send({
          id: message.id,
          result:
            answer?.decision === 'allow'
              ? { action: 'accept', content: {} }
              : { action: 'decline' },
        });
      } else {
        connection.send({
          id: message.id,
          error: {
            code: -32601,
            message: 'This request is not supported by Brash; no permission granted.',
          },
        });
        throw new Error(`Unsupported Codex interaction: ${method}`);
      }
      return;
    }
    if (method === 'serverRequest/resolved') {
      if (
        params.threadId === threadId &&
        (typeof params.requestId === 'string' || typeof params.requestId === 'number')
      )
        asked.get(params.requestId)?.abort();
      return;
    }
    const nativeItem = isRecord(params.item) ? params.item : null;
    // Approvals can come from any client's turn, so file changes are kept for every turn.
    if (
      nativeItem?.type === 'fileChange' &&
      typeof nativeItem.id === 'string' &&
      method.startsWith('item/')
    ) {
      const detail = method === 'item/completed' ? null : fileChangeDetail(nativeItem.changes);
      if (detail) fileChanges.set(nativeItem.id, detail);
      else fileChanges.delete(nativeItem.id);
    }
    if (!acceptingTurn) return;
    if (typeof params.threadId === 'string' && threadId && params.threadId !== threadId) return;
    // A queued message becomes a turn of its own; its user message carries the id Brash gave it.
    if (
      !turnId &&
      clientMessageId &&
      method === 'item/started' &&
      nativeItem?.type === 'userMessage' &&
      nativeItem.clientId === clientMessageId &&
      typeof params.turnId === 'string'
    ) {
      turnId = params.turnId;
      input.onEvent({ type: 'queued', queued: false });
      requested();
    }
    const nativeTurn =
      typeof params.turnId === 'string'
        ? params.turnId
        : isRecord(params.turn) && typeof params.turn.id === 'string'
          ? params.turn.id
          : '';
    if (nativeTurn && (turnId || clientMessageId) && nativeTurn !== turnId) return;
    if (method === 'item/agentMessage/delta') {
      const id = string(params.itemId, 'itemId');
      messages.set(id, (messages.get(id) ?? '') + string(params.delta, 'delta'));
      updateText();
    } else if (
      method === 'item/completed' ||
      method === 'item/started' ||
      method === 'item/updated'
    ) {
      const item = record(params.item, 'item');
      if (
        (method === 'item/started' || method === 'item/completed') &&
        typeof item.id === 'string' &&
        typeof item.type === 'string' &&
        item.type !== 'reasoning' &&
        item.type !== 'userMessage'
      ) {
        const parentTurn = typeof params.turnId === 'string' ? params.turnId : turnId;
        input.onEvent({
          type: 'observation',
          nativeId: `item:${item.id}`,
          ...(parentTurn ? { parentNativeId: `turn:${parentTurn}` } : {}),
          kind:
            item.type === 'agentMessage' || item.type === 'contextCompaction' ? 'message' : 'tool',
          phase:
            method === 'item/started'
              ? 'started'
              : item.status === 'failed' ||
                  (typeof item.exitCode === 'number' && item.exitCode !== 0)
                ? 'failed'
                : item.status === 'declined'
                  ? 'cancelled'
                  : 'completed',
          label: item.type,
          source: 'codex-app-server',
          nativeAt: null,
        });
      }
      if (item.type === 'agentMessage' && method === 'item/completed') {
        messages.set(string(item.id, 'item id'), string(item.text, 'assistant text'));
        updateText();
      } else if (
        method === 'item/started' &&
        typeof item.type === 'string' &&
        item.type !== 'reasoning' &&
        item.type !== 'userMessage' &&
        item.type !== 'agentMessage'
      )
        input.onEvent({ type: 'tool', label: `Codex · ${item.type}` });
    } else if (method === 'thread/tokenUsage/updated') {
      const tokenUsage = record(params.tokenUsage, 'usage');
      const numbers = usage(tokenUsage.total, [
        'inputTokens',
        'outputTokens',
        'totalTokens',
        'cachedInputTokens',
        'cacheWriteInputTokens',
        'reasoningOutputTokens',
      ]);
      if (Object.keys(numbers).length)
        input.onEvent({ type: 'usage', usage: numbers, scope: 'session' });
    } else if (method === 'turn/completed') complete(record(params.turn, 'turn'));
  };
  // After a reconnect: what this run's turn did while Brash was away, from the thread's record.
  const catchUp = async () => {
    const page = record(
      await call('thread/turns/list', {
        threadId,
        limit: 20,
        sortDirection: 'desc',
        itemsView: 'full',
      }),
      'thread/turns/list',
    );
    const mine = (Array.isArray(page.data) ? page.data.filter(isRecord) : []).find((turn) =>
      turnId
        ? turn.id === turnId
        : Array.isArray(turn.items) &&
          turn.items.some(
            (item) =>
              isRecord(item) && item.type === 'userMessage' && item.clientId === clientMessageId,
          ),
    );
    if (!mine) {
      const queue = turnId ? null : record(await call('thread/queue/list', { threadId }), 'queue');
      if (
        !queue ||
        !Array.isArray(queue.data) ||
        !queue.data.some(
          (entry) => isRecord(entry) && entry.clientUserMessageId === clientMessageId,
        )
      )
        fail(new Error(lostMessage));
      return;
    }
    if (!turnId && typeof mine.id === 'string') {
      turnId = mine.id;
      input.onEvent({ type: 'queued', queued: false });
      requested();
    }
    if (Array.isArray(mine.items))
      for (const item of mine.items)
        if (
          isRecord(item) &&
          item.type === 'agentMessage' &&
          typeof item.id === 'string' &&
          typeof item.text === 'string'
        )
          messages.set(item.id, item.text);
    updateText();
    if (mine.status !== 'inProgress') complete(mine);
  };
  const reconnect = async () => {
    if (reconnecting) return;
    reconnecting = true;
    input.onEvent({ type: 'tool', label: 'Codex 공유 서버에 다시 연결하는 중' });
    const deadline = Date.now() + 60000;
    try {
      while (!closing && !terminal) {
        await closeGroup(connection.child);
        connection = connect();
        try {
          await initialize();
          await call('thread/resume', { threadId, excludeTurns: true });
          await catchUp();
          return;
        } catch {
          if (Date.now() > deadline) {
            fail(new Error(lostMessage));
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    } finally {
      reconnecting = false;
    }
  };
  // When the daemon restarts (an auto-update does), the proxy neither exits nor closes, so silence
  // or a new daemon pid ends it too.
  const heartbeat = shared
    ? setInterval(() => {
        void daemonPid().then((pid) => {
          const socket = connection.socket;
          if (closing || reconnecting || !socket) return;
          // Silence counts only once the daemon has shown it answers pings; otherwise a long quiet
          // tool run would reconnect every 15 s. A new daemon pid or the proxy exiting still ends it.
          if ((socket.answersPings() && socket.idle() > 15000) || pid !== daemon)
            void closeGroup(connection.child).catch(() => undefined);
          else socket.ping();
        });
      }, 5000)
    : undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  const abort = () => {
    if (shared) {
      // Ending the proxy leaves the turn running in the daemon, so only Codex can confirm a stop.
      if (threadId && turnId)
        void call('turn/interrupt', { threadId, turnId }).then(
          () => {
            if (!closing) stopTimer ??= setTimeout(() => fail(new Error(stopUnconfirmed)), 15000);
          },
          () => fail(new Error(stopUnconfirmed)),
        );
      else if (threadId && queuedId)
        void call('thread/queue/delete', { threadId, queuedSubmissionId: queuedId }).then(
          (result) => {
            if (isRecord(result) && result.deleted === true) finish('cancelled');
            else fail(new Error(stopUnconfirmed));
          },
          () => fail(new Error(stopUnconfirmed)),
        );
      return;
    }
    if (threadId && turnId)
      void call('turn/interrupt', { threadId, turnId }).catch(() => {
        input.onEvent({
          type: 'tool',
          label: 'Codex interrupt unavailable; terminating process group',
        });
      });
    stopTimer = setTimeout(() => {
      void closeGroup(connection.child).then(
        () => finish('cancelled'),
        (error: unknown) =>
          fail(error instanceof Error ? error : new Error('Codex termination failed')),
      );
    }, 1200);
  };
  input.signal.addEventListener('abort', abort, { once: true });
  const timeout = restricted
    ? setTimeout(() => fail(new Error('Codex run timed out after 10 minutes')), 600000)
    : undefined;
  try {
    await initialize();
    const method = input.resumeSessionId ? 'thread/resume' : 'thread/start';
    const started = record(
      await call(method, {
        cwd: input.cwd,
        ...(input.model ? { model: input.model } : {}),
        // Implementation runs make threads the Codex CLI can resume; reviews and new explanations do not.
        ...(input.resumeSessionId
          ? { threadId: input.resumeSessionId, excludeTurns: true }
          : restricted
            ? { ephemeral: true, ...(input.readOnly ? { environments: [] } : {}) }
            : { ephemeral: false }),
        // Omitting sandbox and approvalPolicy lets the user's config.toml decide, as in the CLI.
        ...(restricted
          ? {
              sandbox: 'read-only',
              approvalPolicy: 'never',
              developerInstructions: input.explanationOnly
                ? `Explain or compare only, using the supplied conversation and selected diagram action. You have no execution environment. Do not use tools, read or modify files, run commands, access network, or request elevated access.${input.instructions ? `\n\n${input.instructions}` : ''}`
                : 'Review only. Never modify files, run shell commands, use network, or ask for elevated access. Read the supplied snapshot and report findings.',
              config: { web_search: 'disabled' },
            }
          : input.instructions
            ? { developerInstructions: input.instructions }
            : {}),
      }).catch((error: unknown) => {
        // A Codex screen not using the shared server holds the thread; Codex refuses a second writer.
        if (error instanceof Error && /active writer/.test(error.message))
          throw new Error(activeWriter);
        throw error instanceof Error ? error : new Error('Codex request failed');
      }),
      method,
    );
    const thread = record(started.thread, 'thread');
    threadId = string(thread.id, 'thread id');
    if (input.resumeSessionId && threadId !== input.resumeSessionId)
      throw new Error('Native session identity mismatch');
    if (!restricted && !input.resumeSessionId) input.onEvent({ type: 'session', id: threadId });
    const content: unknown[] = [
      { type: 'text', text: attachmentPrompt(input.prompt, input.attachments) + reviewContext },
    ];
    if (input.selectedSkill) {
      if (!input.selectedSkill.path || !input.selectedSkill.path.startsWith('/'))
        throw new Error('Selected Codex skill has no validated absolute path');
      content.push({
        type: 'skill',
        name: input.selectedSkill.name,
        path: input.selectedSkill.path,
      });
    }
    for (const attachment of input.attachments)
      if (
        attachment.kind === 'image' &&
        ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(attachment.mime)
      )
        content.push({ type: 'localImage', path: attachment.path });
    if (input.signal.aborted) return { status: 'cancelled', text };
    acceptingTurn = true;
    // turn/start during another client's turn would merge into it, so the message waits its turn.
    // shortcut: a turn the terminal starts between resume and turn/start still merges; a check of
    // thread/status/changed would close that gap if it shows up in use.
    if (shared && isRecord(thread.status) && thread.status.type === 'active') {
      clientMessageId = randomUUID();
      const queued = record(
        record(
          await call('thread/queue/add', {
            threadId,
            clientUserMessageId: clientMessageId,
            input: content,
          }),
          'thread/queue/add',
        ).queuedSubmission,
        'queued submission',
      );
      queuedId = string(queued.id, 'queued submission id');
      if (!turnId) input.onEvent({ type: 'queued', queued: true });
    } else {
      const turn = record(
        await call('turn/start', {
          threadId,
          ...(input.model ? { model: input.model } : {}),
          ...(input.effort ? { effort: input.effort } : {}),
          input: content,
          ...(input.readOnly ? { environments: [] } : {}),
        }),
        'turn/start',
      );
      turnId = string(record(turn.turn, 'turn').id, 'turn id');
      if (!terminal) requested();
    }
    if (input.signal.aborted) abort();
    return { status: await completion, text };
  } finally {
    closing = true;
    clearTimeout(timeout);
    clearInterval(heartbeat);
    if (stopTimer) clearTimeout(stopTimer);
    input.signal.removeEventListener('abort', abort);
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('Codex connection closed'));
    }
    pending.clear();
    await closeGroup(connection.child);
  }
};
