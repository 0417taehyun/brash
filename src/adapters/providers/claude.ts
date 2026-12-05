import { query } from '@anthropic-ai/claude-agent-sdk';
import type { PermissionMode, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ProviderRunner } from '../../application/provider.js';
import { isRecord } from '../../contracts/desktop.js';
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
  let releasePrompt: () => void = () => {};
  const selectedCommandReady = new Promise<void>((resolve) => {
    releasePrompt = resolve;
  });
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    if (input.selectedSkill) await selectedCommandReady;
    yield await Promise.resolve({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
    } satisfies SDKUserMessage);
  }
  let child: ChildProcessWithoutNullStreams | undefined;
  const controller = new AbortController();
  let text = '';
  let receivedResult = false;
  const tools = new Map<string, { name: string; parent: string | null }>();
  const nativeTime = (value: string | undefined) =>
    value && Number.isFinite(Date.parse(value)) ? value : null;
  let confirmedSession = input.resumeSessionId === undefined;
  let sessionId: string | undefined;
  // A command's message is the command, so its attachment list joins Brash's context instead.
  const append = [
    input.instructions ?? '',
    input.selectedSkill ? attachmentPrompt('', input.attachments).trim() : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  // A failed approval or question ends the run as failed; it is never read as a denial.
  let interactionError: Error | undefined;
  const ask: typeof input.interact = async (request) => {
    try {
      return await input.interact(request);
    } catch (error) {
      interactionError ??=
        error instanceof Error ? error : new Error('승인 요청을 처리하지 못했습니다.');
      controller.abort(interactionError);
      throw interactionError;
    }
  };
  const permissionMode = restricted
    ? 'default'
    : (input.permissionMode ?? (await claudePermissionDefault(input.cwd)).mode);
  const stream = query({
    prompt: prompt(),
    options: {
      cwd: input.cwd,
      ...(input.model ? { model: input.model } : {}),
      ...(effort ? { effort } : {}),
      pathToClaudeCodeExecutable: input.executable,
      // Implementation runs are CLI sessions the terminal can resume; reviews and new explanations are not.
      persistSession: !restricted || input.resumeSessionId !== undefined,
      ...(input.resumeSessionId ? { resume: input.resumeSessionId, forkSession: false } : {}),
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
            tools: input.explanationOnly ? [] : ['Read', 'Glob', 'Grep'],
            maxTurns: 15,
            verbatimPrompts: true,
            ...(input.instructions
              ? { systemPrompt: { type: 'custom', prompt: input.instructions, snapshot: false } }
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
            systemPrompt: {
              type: 'preset',
              preset: 'claude_code',
              snapshot: false,
              ...(append ? { append } : {}),
            },
          }),
      spawnClaudeCodeProcess: (options) => {
        child = spawnGroup(options.command, options.args, {
          cwd: options.cwd ?? input.cwd,
          env: options.env,
        });
        child.stderr.resume();
        return child;
      },
      canUseTool: async (toolName, toolInput, options) => {
        if (!confirmedSession)
          return { behavior: 'deny', message: 'Native session identity is not confirmed.' };
        if (input.explanationOnly)
          return { behavior: 'deny', message: 'Diagram explanations cannot use tools.' };
        if (input.signal.aborted || options.signal.aborted)
          return { behavior: 'deny', message: 'Run cancelled.' };
        if (input.readOnly && !['Read', 'Glob', 'Grep'].includes(toolName))
          return {
            behavior: 'deny',
            message: 'Read-only reviewer cannot modify files or execute commands.',
          };
        if (input.readOnly) return { behavior: 'allow', updatedInput: toolInput };
        // The user typed or picked this command, as in the CLI.
        if (
          toolName === 'Skill' &&
          input.selectedSkill &&
          toolInput.skill === input.selectedSkill.name
        )
          return { behavior: 'allow', updatedInput: toolInput };
        const id = randomUUID();
        if (toolName === 'AskUserQuestion') {
          const parsed = questions(toolInput.questions, 'claude');
          const answer = await ask({
            id,
            kind: 'question',
            title: 'Claude Code 질문',
            questions: parsed,
          });
          if (input.signal.aborted) return { behavior: 'deny', message: 'Run cancelled.' };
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
        const answer = await ask({
          id,
          kind: 'approval',
          title: `Claude Code · ${toolName}`,
          detail: approvalDetail(toolInput, options),
        });
        return answer.decision === 'allow' && !input.signal.aborted
          ? { behavior: 'allow', updatedInput: toolInput }
          : {
              behavior: 'deny',
              message: 'The user declined this tool request. Do not retry the same request.',
            };
      },
    },
  });
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  const abort = () => {
    void stream
      .interrupt()
      .catch(() =>
        input.onEvent({ type: 'tool', label: 'Claude interrupt unavailable; closing process' }),
      );
    stopTimer = setTimeout(() => controller.abort(), 1200);
  };
  input.signal.addEventListener('abort', abort, { once: true });
  const timeout = restricted
    ? setTimeout(() => controller.abort(new Error('Claude run timed out after 10 minutes')), 600000)
    : undefined;
  try {
    if (input.signal.aborted) abort();
    if (input.selectedSkill) {
      const commands = await stream.supportedCommands();
      if (!commands.some((command) => command.name === input.selectedSkill?.name))
        throw new Error(
          `/${input.selectedSkill.name} 명령을 현재 세션에서 찾을 수 없습니다. 이름을 확인하거나 목록을 새로 읽어주세요.`,
        );
      releasePrompt();
      input.onEvent({
        type: 'tool',
        label: `Claude Code · /${input.selectedSkill.name} 명령 요청`,
      });
    }
    for await (const event of stream) {
      if (event.type === 'system' && event.subtype === 'init') {
        if (!restricted && !input.resumeSessionId) sessionId = event.session_id;
        input.onEvent({ type: 'tool', label: `Claude Code · 권한 모드 ${event.permissionMode}` });
      }
      if (
        input.resumeSessionId &&
        ((event.type === 'system' && event.subtype === 'init') || event.type === 'result')
      ) {
        if (event.session_id !== input.resumeSessionId)
          throw new Error('Native session identity mismatch');
        confirmedSession = true;
      }
      if (
        event.type === 'stream_event' &&
        event.event.type === 'content_block_delta' &&
        event.event.delta.type === 'text_delta'
      ) {
        const delta = event.event.delta.text;
        text += delta;
        input.onEvent({ type: 'text', text: delta });
      }
      if (event.type === 'assistant') {
        if (typeof event.message.id === 'string')
          input.onEvent({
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
          });
        for (const block of event.message.content) {
          if (block.type !== 'tool_use') continue;
          tools.set(block.id, {
            name: block.name,
            parent: typeof event.message.id === 'string' ? `message:${event.message.id}` : null,
          });
          input.onEvent({ type: 'tool', label: `Claude Code · ${block.name}` });
          input.onEvent({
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
          });
        }
      }
      if (event.type === 'user' && Array.isArray(event.message.content)) {
        for (const block of event.message.content) {
          if (block.type !== 'tool_result') continue;
          const tool = tools.get(block.tool_use_id);
          input.onEvent({
            type: 'observation',
            nativeId: `tool:${block.tool_use_id}`,
            ...(tool?.parent ? { parentNativeId: tool.parent } : {}),
            kind: tool?.name === 'Skill' ? 'skill' : 'tool',
            phase: block.is_error ? 'failed' : 'completed',
            label: tool?.name ?? 'Tool result (request not observed)',
            source: 'claude-sdk',
            nativeAt: nativeTime(event.timestamp),
          });
        }
      }
      if (event.type === 'result') {
        receivedResult = true;
        if (typeof event.uuid === 'string')
          input.onEvent({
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
        if (Object.keys(numbers).length)
          input.onEvent({ type: 'usage', usage: numbers, scope: 'turn' });
        if (event.subtype === 'success' && !event.is_error) {
          text = event.result;
          input.onEvent({ type: 'replaceText', text });
        } else if (!input.signal.aborted)
          throw new Error(
            `Claude Code ${event.subtype}: ${event.subtype === 'success' ? 'Native result reported an API error' : event.errors.join('; ').slice(0, 1500)}`,
          );
      }
    }
    if (input.signal.aborted) return { status: 'cancelled', text };
    if (interactionError) throw interactionError;
    if (!receivedResult) throw new Error('Claude connection ended without a terminal result');
    return { status: 'completed', text, ...(sessionId ? { sessionId } : {}) };
  } catch (error) {
    if (input.signal.aborted) return { status: 'cancelled', text };
    throw interactionError ?? error;
  } finally {
    releasePrompt();
    clearTimeout(timeout);
    if (stopTimer) clearTimeout(stopTimer);
    input.signal.removeEventListener('abort', abort);
    stream.close();
    if (child) await closeGroup(child);
  }
};
