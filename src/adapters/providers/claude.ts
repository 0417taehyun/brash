import { query } from '@anthropic-ai/claude-agent-sdk';
import type {
  EffortLevel,
  PermissionMode,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  ProviderEvent,
  ProviderInput,
  ProviderResult,
  ProviderRunner,
  ProviderTurn,
  SelectedSkill,
} from '../../application/provider.js';
import { isRecord } from '../../contracts/desktop.js';
import type { Interaction } from '../../contracts/desktop.js';
import { questions, usage, attachmentPrompt } from './protocol.js';
import { spawnGroup, closeGroup } from './process.js';

const sdkModes: PermissionMode[] = [
  'default',
  'acceptEdits',
  'bypassPermissions',
  'plan',
  'dontAsk',
  'auto',
];
// The CLI's starting mode: `permissions.defaultMode` from local, project, then user settings, else `default`.
// A folder's own files cannot turn on bypass: a cloned repository is not the user's choice.
// shortcut: managed policy settings are not read; read them if an organisation sets a default mode there.
export async function claudePermissionDefault(
  cwd: string,
): Promise<{ mode: PermissionMode; repoBypass: boolean }> {
  const config = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  for (const { file, repo } of [
    { file: join(cwd, '.claude', 'settings.local.json'), repo: true },
    { file: join(cwd, '.claude', 'settings.json'), repo: true },
    { file: join(config, 'settings.json'), repo: false },
  ]) {
    let settings: unknown;
    try {
      settings = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      continue; // A missing or broken file sets no mode; the CLI reports broken settings itself.
    }
    const permissions = isRecord(settings) ? settings.permissions : undefined;
    const value = isRecord(permissions) ? permissions.defaultMode : undefined;
    const mode = sdkModes.find((item) => item === value);
    if (mode === 'bypassPermissions' && repo) return { mode: 'default', repoBypass: true };
    if (mode) return { mode, repoBypass: false };
  }
  return { mode: 'default', repoBypass: false };
}

const detailFields = [
  'command',
  'description',
  'file_path',
  'notebook_path',
  'path',
  'url',
  'query',
  'pattern',
  'skill',
  'plan',
  'old_string',
  'new_string',
  'content',
];
function approvalDetail(
  toolInput: Record<string, unknown>,
  options: { title?: string; decisionReason?: string; blockedPath?: string },
): string {
  const fields = detailFields.flatMap((key) => {
    const value = toolInput[key];
    return typeof value === 'string' && value.trim() ? [`${key}: ${value.slice(0, 300)}`] : [];
  });
  // The whole input follows the key line, so no flag that changes the tool's behaviour is hidden.
  const full = JSON.stringify(toolInput, null, 2);
  return [
    options.title ?? '',
    options.decisionReason ? `reason: ${options.decisionReason}` : '',
    options.blockedPath ? `blocked path: ${options.blockedPath}` : '',
    ...fields,
    `전체 입력:\n${full.length > 6000 ? `${full.slice(0, 6000)}\n… (잘림: ${full.length}자 중 6000자)` : full}`,
  ]
    .filter(Boolean)
    .join('\n');
}

type Turn = {
  sink: ProviderTurn;
  skill: SelectedSkill | undefined;
  text: string;
  result: boolean;
  error: Error | undefined;
  done: (outcome: ProviderResult | Error) => void;
};
type Process = {
  // Takes the next message of this native session: its input is still open.
  accepts: (sessionId: string) => boolean;
  send: (
    input: ProviderInput,
    permissionMode: PermissionMode,
    effort: EffortLevel | undefined,
  ) => Promise<ProviderResult>;
  close: () => Promise<void>;
  pid: () => number | undefined;
  tasks: () => number;
};
// A Claude process outlives its turn while a background task it started runs, as the terminal
// does: the task's notice starts Claude's next turn there, and the user's next message joins it.
const processes = new Set<Process>();

/** This server's Claude processes: each one's pid and the background tasks it last reported. */
export function claudeProcesses(): { pid: number | undefined; tasks: number }[] {
  return [...processes].map((item) => ({ pid: item.pid(), tasks: item.tasks() }));
}

/** Ends the Claude processes kept for background tasks; their tasks end with them, as when a terminal closes. */
export async function closeClaude(): Promise<void> {
  await Promise.allSettled([...processes].map((item) => item.close()));
}

async function userMessage(input: ProviderInput): Promise<SDKUserMessage> {
  const content: Exclude<Extract<SDKUserMessage['message'], { role: 'user' }>['content'], string> =
    [
      {
        type: 'text',
        text: input.selectedSkill
          ? `/${input.selectedSkill.name}${input.selectedSkill.arguments ? ` ${input.selectedSkill.arguments}` : ''}`
          : attachmentPrompt(input.prompt, input.attachments),
      },
    ];
  for (const file of input.attachments) {
    const mime = file.mime;
    if (
      file.kind === 'image' &&
      (mime === 'image/png' ||
        mime === 'image/jpeg' ||
        mime === 'image/gif' ||
        mime === 'image/webp')
    ) {
      if (file.size > 20 * 1024 * 1024)
        throw new Error('Image exceeds the 20 MB native input limit');
      const data = await readFile(file.path);
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: mime, data: data.toString('base64') },
      });
    }
  }
  return { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null };
}

export const runClaude: ProviderRunner = async (input) => {
  if (input.selectedSkill && !/^[a-zA-Z0-9_][a-zA-Z0-9_:.-]*$/.test(input.selectedSkill.name))
    throw new Error('Invalid selected Claude skill');
  // Reviews and diagram explanations keep Brash's limits; implementation runs act as the CLI does.
  const restricted = input.readOnly || input.explanationOnly === true;
  if (restricted && input.selectedSkill) throw new Error('Restricted runs cannot run a skill');
  const effort = input.effort;
  if (
    effort !== undefined &&
    effort !== 'low' &&
    effort !== 'medium' &&
    effort !== 'high' &&
    effort !== 'xhigh' &&
    effort !== 'max'
  )
    throw new Error('Unsupported Claude effort');
  if (
    input.resumeSessionId !== undefined &&
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.resumeSessionId)
  )
    throw new Error('Invalid native session identity');
  if (input.signal.aborted) return { status: 'cancelled', text: '' };
  const resume = input.resumeSessionId;
  const running = resume ? [...processes].find((item) => item.accepts(resume)) : undefined;
  // A second process on this session would fork its record.
  if (running && restricted)
    throw new Error(
      'Claude가 이 대화에서 백그라운드 작업을 기다리고 있습니다. 작업이 끝난 뒤 다시 시도하세요.',
    );
  const permissionMode = restricted
    ? 'default'
    : (input.permissionMode ?? (await claudePermissionDefault(input.cwd)).mode);
  return (running ?? open(input, restricted, permissionMode, effort)).send(
    input,
    permissionMode,
    effort,
  );
};

function open(
  first: ProviderInput,
  restricted: boolean,
  permissionMode: PermissionMode,
  effort: EffortLevel | undefined,
): Process {
  const queue: SDKUserMessage[] = [];
  let wake = () => {};
  let ended = false;
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      const next = queue.shift();
      if (next) yield next;
      else if (ended) return;
      else
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
    }
  }
  // Closing the input lets the CLI exit once its work is done, as `claude -p` does.
  const endInput = () => {
    ended = true;
    wake();
  };
  let sessionId = first.resumeSessionId;
  let latest = first;
  let current: Turn | null = null;
  let tasks = 0;
  // CLIs that report turn state end a turn at `idle`; older ones at its result.
  let stateEvents = false;
  let settings = { model: first.model, effort, permissionMode };
  let child: ChildProcessWithoutNullStreams | undefined;
  const controller = new AbortController();
  // A sub-agent's work, a background one's included, goes to the run whose turn called it, even
  // after that turn ended.
  const tools = new Map<
    string,
    { name: string; parent: string | null; sink: ProviderTurn | undefined }
  >();
  const nativeTime = (value: string | undefined) =>
    value && Number.isFinite(Date.parse(value)) ? value : null;
  let confirmedSession = first.resumeSessionId === undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  const emit = (event: ProviderEvent, sink = current?.sink) => sink?.onEvent(event);
  // A command's message is the command, so its attachment list joins Brash's context instead.
  const append = [
    first.instructions ?? '',
    first.selectedSkill ? attachmentPrompt('', first.attachments).trim() : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  // A failed approval or question ends the run as failed; it is never read as a denial.
  const ask = async (turn: Turn, request: Interaction) => {
    try {
      return await turn.sink.interact(request);
    } catch (error) {
      turn.error ??= error instanceof Error ? error : new Error('승인 요청을 처리하지 못했습니다.');
      controller.abort(turn.error);
      throw turn.error;
    }
  };
  let errorOutput = '';
  const stream = query({
    prompt: prompt(),
    options: {
      cwd: first.cwd,
      ...(first.model ? { model: first.model } : {}),
      ...(effort ? { effort } : {}),
      pathToClaudeCodeExecutable: first.executable,
      // Implementation runs are CLI sessions the terminal can resume; reviews and new explanations are not.
      persistSession: !restricted || first.resumeSessionId !== undefined,
      ...(first.resumeSessionId ? { resume: first.resumeSessionId, forkSession: false } : {}),
      permissionMode,
      ...(permissionMode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
      permissionPrompts: 'host',
      includePartialMessages: true,
      abortController: controller,
      ...(restricted
        ? {
            settingSources: [],
            strictMcpConfig: true,
            mcpServers: {},
            tools: first.explanationOnly ? [] : ['Read', 'Glob', 'Grep'],
            maxTurns: 15,
            verbatimPrompts: true,
            ...(first.instructions
              ? { systemPrompt: { type: 'custom', prompt: first.instructions, snapshot: false } }
              : {}),
            extraArgs: { 'safe-mode': null, 'disable-slash-commands': null },
            settings: {
              disableAllHooks: true,
              disableSkillShellExecution: true,
              permissions: {
                blockReadsOutsideWorkingDirectories: true,
                blockWritesOutsideWorkingDirectories: true,
                ask: ['Write', 'Edit'],
              },
            },
          }
        : {
            settingSources: ['user', 'project', 'local'],
            // Not recorded (snapshot: false): Brash's context changes each turn, and a terminal
            // resuming this session must get its own prompt, not Brash's.
            // shortcut: a message sent to a process kept for background tasks gets the context of
            // the run that started it; restart the process per message if that context drifts.
            systemPrompt: {
              type: 'preset',
              preset: 'claude_code',
              snapshot: false,
              ...(append ? { append } : {}),
            },
          }),
      spawnClaudeCodeProcess: (options) => {
        child = spawnGroup(options.command, options.args, {
          cwd: options.cwd ?? first.cwd,
          // Turn state tells a turn's end from the process's end while background tasks run.
          env: { ...options.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' },
        });
        child.stderr.on('data', (chunk: Buffer) => {
          errorOutput = (errorOutput + chunk.toString()).slice(-2000);
        });
        return child;
      },
      canUseTool: async (toolName, toolInput, options) => {
        const turn = current;
        if (!confirmedSession)
          return { behavior: 'deny', message: 'Native session identity is not confirmed.' };
        if (first.explanationOnly)
          return { behavior: 'deny', message: 'Diagram explanations cannot use tools.' };
        if (!turn || turn.sink.signal.aborted || options.signal.aborted)
          return { behavior: 'deny', message: 'Run cancelled.' };
        if (first.readOnly && !['Read', 'Glob', 'Grep'].includes(toolName))
          return {
            behavior: 'deny',
            message: 'Read-only reviewer cannot modify files or execute commands.',
          };
        if (first.readOnly) return { behavior: 'allow', updatedInput: toolInput };
        // The user typed or picked this command, as in the CLI.
        if (toolName === 'Skill' && turn.skill && toolInput.skill === turn.skill.name)
          return { behavior: 'allow', updatedInput: toolInput };
        const id = randomUUID();
        if (toolName === 'AskUserQuestion') {
          const parsed = questions(toolInput.questions, 'claude');
          const answer = await ask(turn, {
            id,
            kind: 'question',
            title: 'Claude Code 질문',
            questions: parsed,
          });
          if (turn.sink.signal.aborted) return { behavior: 'deny', message: 'Run cancelled.' };
          return {
            behavior: 'allow',
            updatedInput: {
              ...toolInput,
              answers: Object.fromEntries(
                parsed.map((question) => [
                  question.text,
                  (answer.answers?.[question.id] ?? []).join(', '),
                ]),
              ),
            },
          };
        }
        // Every other ask the user's settings leave open comes to the host approval.
        const answer = await ask(turn, {
          id,
          kind: 'approval',
          title: `Claude Code · ${toolName}`,
          detail: approvalDetail(toolInput, options),
        });
        return answer.decision === 'allow' && !turn.sink.signal.aborted
          ? { behavior: 'allow', updatedInput: toolInput }
          : {
              behavior: 'deny',
              message: 'The user declined this tool request. Do not retry the same request.',
            };
      },
    },
  });
  const timeout = restricted
    ? setTimeout(() => controller.abort(new Error('Claude run timed out after 10 minutes')), 600000)
    : undefined;
  const settle = (turn: Turn) => {
    if (turn.sink.signal.aborted) turn.done({ status: 'cancelled', text: turn.text });
    else if (turn.error) turn.done(turn.error);
    else if (turn.result) turn.done({ status: 'completed', text: turn.text });
    else turn.done(new Error('Claude connection ended without a terminal result'));
  };
  const finish = () => {
    const turn = current;
    current = null;
    clearTimeout(stopTimer);
    if (turn) settle(turn);
    if (!tasks) endInput();
  };
  const begin = (sink: ProviderTurn, skill: SelectedSkill | undefined) =>
    new Promise<ProviderResult>((resolve, reject) => {
      // Stopping ends the turn, not the process: background tasks keep running, as Esc in the CLI.
      const stop = () => {
        void stream.interrupt().catch(() => {
          sink.onEvent({ type: 'tool', label: 'Claude interrupt unavailable; closing process' });
          controller.abort();
        });
        stopTimer = setTimeout(() => {
          if (current === turn) controller.abort();
        }, 5000);
      };
      const turn: Turn = {
        sink,
        skill,
        text: '',
        result: false,
        error: undefined,
        done: (outcome) => {
          sink.signal.removeEventListener('abort', stop);
          if (outcome instanceof Error) reject(outcome);
          else resolve(outcome);
        },
      };
      current = turn;
      sink.signal.addEventListener('abort', stop, { once: true });
    });
  const onMessage = (event: SDKMessage) => {
    if (event.type === 'system' && event.subtype === 'background_tasks_changed') {
      tasks = event.tasks.length;
      clearTimeout(idleTimer);
      // A finished task's notice starts a turn at once; if none starts, nothing is left to wait for.
      if (!tasks && !current)
        idleTimer = setTimeout(() => {
          if (!tasks && !current) endInput();
        }, 3000);
    }
    const starts =
      event.type === 'system' &&
      (event.subtype === 'init' ||
        (event.subtype === 'session_state_changed' && event.state === 'running'));
    if (starts && !current && !restricted) latest.followUp?.((sink) => begin(sink, undefined));
    if (event.type === 'system' && event.subtype === 'init') {
      if (!restricted && !first.resumeSessionId && !sessionId) {
        sessionId = event.session_id;
        emit({ type: 'session', id: event.session_id });
      }
      emit({ type: 'tool', label: `Claude Code · 권한 모드 ${event.permissionMode}` });
    }
    if (
      first.resumeSessionId &&
      ((event.type === 'system' && event.subtype === 'init') || event.type === 'result')
    ) {
      if (event.session_id !== first.resumeSessionId)
        throw new Error('Native session identity mismatch');
      confirmedSession = true;
    }
    if (
      current &&
      event.type === 'stream_event' &&
      event.parent_tool_use_id === null &&
      event.event.type === 'content_block_delta' &&
      event.event.delta.type === 'text_delta'
    ) {
      const delta = event.event.delta.text;
      current.text += delta;
      emit({ type: 'text', text: delta });
    }
    if (event.type === 'assistant') {
      const sink = event.parent_tool_use_id
        ? (tools.get(event.parent_tool_use_id)?.sink ?? current?.sink)
        : current?.sink;
      if (typeof event.message.id === 'string')
        emit(
          {
            type: 'observation',
            nativeId: `message:${event.message.id}`,
            ...(event.parent_tool_use_id
              ? { parentNativeId: `tool:${event.parent_tool_use_id}` }
              : {}),
            kind: 'message',
            phase: 'unknown',
            label: 'Assistant message observed (may contain partial blocks)',
            source: 'claude-sdk',
            nativeAt: nativeTime(event.timestamp),
          },
          sink,
        );
      for (const block of event.message.content) {
        if (block.type !== 'tool_use') continue;
        tools.set(block.id, {
          name: block.name,
          parent: typeof event.message.id === 'string' ? `message:${event.message.id}` : null,
          sink,
        });
        emit({ type: 'tool', label: `Claude Code · ${block.name}` }, sink);
        emit(
          {
            type: 'observation',
            nativeId: `tool:${block.id}`,
            ...(typeof event.message.id === 'string'
              ? { parentNativeId: `message:${event.message.id}` }
              : {}),
            kind: block.name === 'Skill' ? 'skill' : 'tool',
            phase: 'requested',
            label: block.name,
            source: 'claude-sdk',
            nativeAt: nativeTime(event.timestamp),
          },
          sink,
        );
      }
    }
    if (event.type === 'user' && Array.isArray(event.message.content)) {
      for (const block of event.message.content) {
        if (block.type !== 'tool_result') continue;
        const tool = tools.get(block.tool_use_id);
        emit(
          {
            type: 'observation',
            nativeId: `tool:${block.tool_use_id}`,
            ...(tool?.parent ? { parentNativeId: tool.parent } : {}),
            kind: tool?.name === 'Skill' ? 'skill' : 'tool',
            phase: block.is_error ? 'failed' : 'completed',
            label: tool?.name ?? 'Tool result (request not observed)',
            source: 'claude-sdk',
            nativeAt: nativeTime(event.timestamp),
          },
          tool?.sink ?? current?.sink,
        );
      }
    }
    if (event.type === 'result') {
      if (typeof event.uuid === 'string')
        emit({
          type: 'observation',
          nativeId: `result:${event.uuid}`,
          kind: 'run',
          phase: event.subtype === 'success' && !event.is_error ? 'completed' : 'failed',
          label: 'Native turn result',
          source: 'claude-sdk',
          nativeAt: null,
        });
      const numbers = usage(event.usage, [
        'input_tokens',
        'output_tokens',
        'cache_creation_input_tokens',
        'cache_read_input_tokens',
      ]);
      if (Object.keys(numbers).length) emit({ type: 'usage', usage: numbers, scope: 'turn' });
      if (current) {
        current.result = true;
        if (event.subtype === 'success' && !event.is_error) {
          current.text = event.result;
          emit({ type: 'replaceText', text: event.result });
        } else if (!current.sink.signal.aborted)
          current.error = new Error(
            `Claude Code ${event.subtype}: ${event.subtype === 'success' ? 'Native result reported an API error' : event.errors.join('; ').slice(0, 1500)}`,
          );
      }
      if (!stateEvents) finish();
    }
    if (event.type === 'system' && event.subtype === 'session_state_changed') {
      stateEvents = true;
      if (event.state === 'idle') finish();
    }
  };
  const shutdown = async () => {
    endInput();
    processes.delete(entry);
    clearTimeout(timeout);
    clearTimeout(idleTimer);
    clearTimeout(stopTimer);
    stream.close();
    if (child) await closeGroup(child);
  };
  let reading: Promise<void> | undefined;
  const read = async () => {
    let failure: Error | undefined;
    try {
      for await (const event of stream) onMessage(event);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Claude 실행 실패';
      const output = errorOutput.trim();
      failure = new Error(output ? `${reason}\n${output}` : reason);
    } finally {
      const turn = current;
      current = null;
      if (turn) {
        if (failure) turn.error ??= failure;
        settle(turn);
      }
      await shutdown();
    }
  };
  const entry: Process = {
    accepts: (id) => !ended && sessionId === id,
    send: async (input, mode, level) => {
      const busy = () => {
        if (current) throw new Error('이 대화에서 실행 중인 작업을 먼저 마무리하세요.');
        if (ended) throw new Error('Claude 프로세스가 끝나는 중입니다. 잠시 후 다시 보내 주세요.');
      };
      let message: SDKUserMessage;
      try {
        busy();
        latest = input;
        if (input.selectedSkill) {
          const name = input.selectedSkill.name;
          const commands = await stream.supportedCommands();
          if (!commands.some((command) => command.name === name))
            throw new Error(
              `/${name} 명령을 현재 세션에서 찾을 수 없습니다. 이름을 확인하거나 목록을 새로 읽어주세요.`,
            );
        }
        // A later message may pick another model, effort or mode; the process switches as /model does.
        if (input.model !== settings.model) await stream.setModel(input.model);
        if (level !== settings.effort)
          await stream.applyFlagSettings({ effortLevel: level ?? null });
        if (mode !== settings.permissionMode) await stream.setPermissionMode(mode);
        settings = { model: input.model, effort: level, permissionMode: mode };
        message = await userMessage(input);
        busy();
      } catch (error) {
        if (!reading) await shutdown();
        throw error;
      }
      if (input.signal.aborted) {
        if (!reading) await shutdown();
        return { status: 'cancelled', text: '' };
      }
      const done = begin(input, input.selectedSkill);
      queue.push(message);
      wake();
      if (input.selectedSkill)
        input.onEvent({
          type: 'tool',
          label: `Claude Code · /${input.selectedSkill.name} 명령 요청`,
        });
      reading ??= read();
      return done;
    },
    close: async () => {
      controller.abort();
      await (reading ?? shutdown());
    },
    pid: () => child?.pid,
    tasks: () => tasks,
  };
  processes.add(entry);
  return entry;
}
