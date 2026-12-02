import { query } from '@anthropic-ai/claude-agent-sdk';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { ProviderRunner } from '../../application/provider.js';
import { questions, usage, attachmentPrompt } from './protocol.js';
import { spawnGroup, closeGroup } from './process.js';

export const runClaude: ProviderRunner = async (input) => {
  if (input.selectedSkill && !/^[a-zA-Z0-9_][a-zA-Z0-9_:.-]*$/.test(input.selectedSkill.name))
    throw new Error('Invalid selected Claude skill');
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
  const stream = query({
    prompt: prompt(),
    options: {
      cwd: input.cwd,
      ...(input.model ? { model: input.model } : {}),
      ...(effort ? { effort } : {}),
      pathToClaudeCodeExecutable: input.executable,
      settingSources: input.selectedSkill ? ['user', 'project'] : [],
      ...(input.selectedSkill
        ? {
            skills: [input.selectedSkill.name],
            disallowedTools: ['Bash', 'PowerShell', 'Agent', 'WebFetch', 'WebSearch'],
          }
        : {}),
      strictMcpConfig: true,
      mcpServers: {},
      persistSession: input.resumeSessionId !== undefined,
      ...(input.resumeSessionId ? { resume: input.resumeSessionId, forkSession: false } : {}),
      tools: input.explanationOnly
        ? []
        : input.readOnly
          ? ['Read', 'Glob', 'Grep']
          : [
              'Read',
              'Glob',
              'Grep',
              'Write',
              'Edit',
              'AskUserQuestion',
              ...(input.selectedSkill ? ['Skill'] : []),
            ],
      permissionMode: 'default',
      permissionPrompts: 'host',
      includePartialMessages: true,
      maxTurns: 15,
      abortController: controller,
      verbatimPrompts: input.selectedSkill === undefined,
      ...(input.selectedSkill
        ? {
            systemPrompt: {
              type: 'preset' as const,
              preset: 'claude_code' as const,
              snapshot: false,
              append: attachmentPrompt(input.prompt, input.attachments),
            },
          }
        : {}),
      extraArgs: input.selectedSkill ? {} : { 'safe-mode': null, 'disable-slash-commands': null },
      ...(input.selectedSkill
        ? {
            managedSettings: {
              disableCommandPluginSources: true,
              disableSkillShellExecution: true,
            },
          }
        : {}),
      settings: {
        disableAllHooks: true,
        disableSkillShellExecution: true,
        permissions: {
          blockReadsOutsideWorkingDirectories: true,
          blockWritesOutsideWorkingDirectories: true,
          ask: ['Write', 'Edit'],
        },
      },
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
        if (toolName === 'Skill') {
          if (input.selectedSkill && toolInput.skill === input.selectedSkill.name)
            return { behavior: 'allow', updatedInput: toolInput };
          return { behavior: 'deny', message: 'Only the explicitly selected skill may run.' };
        }
        if (input.readOnly && !['Read', 'Glob', 'Grep'].includes(toolName))
          return {
            behavior: 'deny',
            message: 'Read-only reviewer cannot modify files or execute commands.',
          };
        if (['Read', 'Glob', 'Grep'].includes(toolName))
          return { behavior: 'allow', updatedInput: toolInput };
        const id = randomUUID();
        if (toolName === 'AskUserQuestion') {
          const parsed = questions(toolInput.questions, 'claude');
          const answer = await input.interact({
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
        if (toolName !== 'Write' && toolName !== 'Edit')
          return { behavior: 'deny', message: 'Unsupported tool. No permission granted.' };
        const path =
          typeof toolInput.file_path === 'string' ? toolInput.file_path : '현재 프로젝트 파일';
        const answer = await input.interact({
          id,
          kind: 'approval',
          title: `Claude Code · ${toolName}`,
          detail: path,
        });
        return answer.decision === 'allow' && !input.signal.aborted
          ? { behavior: 'allow', updatedInput: toolInput }
          : {
              behavior: 'deny',
              message: 'The user declined this file change. Do not retry the same change.',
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
  const timeout = setTimeout(
    () => controller.abort(new Error('Claude run timed out after 10 minutes')),
    600000,
  );
  try {
    if (input.signal.aborted) abort();
    if (input.selectedSkill) {
      const commands = await stream.supportedCommands();
      if (
        !commands.some(
          (command) => command.name === input.selectedSkill?.name && command.builtin !== true,
        )
      )
        throw new Error(
          '선택한 Claude 스킬을 현재 세션에서 찾을 수 없습니다. 목록을 새로 읽어주세요.',
        );
      releasePrompt();
      input.onEvent({
        type: 'tool',
        label: `Claude Code · /${input.selectedSkill.name} 명령 요청`,
      });
    }
    for await (const event of stream) {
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
    if (!receivedResult) throw new Error('Claude connection ended without a terminal result');
    return { status: 'completed', text };
  } catch (error) {
    if (input.signal.aborted) return { status: 'cancelled', text };
    throw error;
  } finally {
    releasePrompt();
    clearTimeout(timeout);
    if (stopTimer) clearTimeout(stopTimer);
    input.signal.removeEventListener('abort', abort);
    stream.close();
    if (child) await closeGroup(child);
  }
};
