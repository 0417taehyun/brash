import { query } from '@anthropic-ai/claude-agent-sdk';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Provider } from '../contracts/desktop.js';
import { isRecord, requireString } from '../contracts/desktop.js';
import type { ModelOption } from '../contracts/composer.js';
import { spawnGroup, closeGroup } from './providers/process.js';
import type { CodexMethod } from '../contracts/compatibility.js';

type Stop = () => Promise<void>;
type Register = (stop: Stop) => () => void;
function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('모델 목록의 형식이 올바르지 않습니다.');
  return value;
}
function rows(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 500)
    throw new Error('모델 목록의 크기 또는 형식이 올바르지 않습니다.');
  return value;
}
function description(value: unknown): string {
  if (typeof value !== 'string') throw new Error('모델 설명의 형식이 올바르지 않습니다.');
  return value.slice(0, 2000);
}
function claudeModels(value: unknown): ModelOption[] {
  return rows(value).map((entry) => {
    const model = object(entry);
    if (model.supportsEffort !== undefined && typeof model.supportsEffort !== 'boolean')
      throw new Error('Claude 사고 수준 정보가 올바르지 않습니다.');
    const efforts =
      model.supportedEffortLevels === undefined
        ? []
        : rows(model.supportedEffortLevels).map((effort) => {
            if (
              effort !== 'low' &&
              effort !== 'medium' &&
              effort !== 'high' &&
              effort !== 'xhigh' &&
              effort !== 'max'
            )
              throw new Error('설치된 SDK에서 지원하지 않는 Claude 사고 수준입니다.');
            return effort;
          });
    return {
      id: requireString(model.value, 'model', 200),
      label: requireString(model.displayName, 'model label', 300),
      description: description(model.description),
      efforts: model.supportsEffort === false ? [] : [...new Set(efforts)],
      defaultEffort: null,
    };
  });
}
function codexModels(value: unknown): ModelOption[] {
  return rows(value).flatMap((entry) => {
    const model = object(entry);
    if (typeof model.hidden !== 'boolean' || typeof model.isDefault !== 'boolean')
      throw new Error('Codex 모델 표시 정보가 올바르지 않습니다.');
    if (model.hidden) return [];
    const efforts = rows(model.supportedReasoningEfforts).map((effort) =>
      requireString(object(effort).reasoningEffort, 'reasoning effort', 100),
    );
    const defaultEffort = requireString(model.defaultReasoningEffort, 'default effort', 100);
    if (efforts.length && !efforts.includes(defaultEffort))
      throw new Error('Codex 기본 사고 수준이 지원 목록에 없습니다.');
    return [
      {
        id: requireString(model.model, 'model', 200),
        label: requireString(model.displayName, 'model label', 300),
        description: description(model.description),
        efforts: [...new Set(efforts)],
        defaultEffort: efforts.length ? defaultEffort : null,
        isDefault: model.isDefault,
      },
    ];
  });
}

async function loadClaude(
  executable: string,
  cwd: string,
  register: Register,
): Promise<ModelOption[]> {
  let child: ChildProcessWithoutNullStreams | undefined;
  let stream: ReturnType<typeof query> | undefined;
  const controller = new AbortController();
  let release: () => void = () => {};
  const idle = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Initialization carries the catalog; the input stream deliberately never yields a user turn.
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    await idle;
    yield* [];
  }
  let closing: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    controller.abort();
    release();
    stream?.close();
    return (closing ??= child ? closeGroup(child) : Promise.resolve());
  };
  const unregister = register(stop);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    stream = query({
      prompt: prompt(),
      options: {
        cwd,
        pathToClaudeCodeExecutable: executable,
        persistSession: false,
        tools: [],
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: {},
        settings: { disableAllHooks: true },
        extraArgs: { 'safe-mode': null, 'disable-slash-commands': null },
        abortController: controller,
        spawnClaudeCodeProcess: (options) => {
          if (controller.signal.aborted) throw new Error('모델 조회가 종료되었습니다.');
          child = spawnGroup(options.command, options.args, {
            cwd: options.cwd ?? cwd,
            env: options.env,
          });
          child.stderr.resume();
          return child;
        },
      },
    });
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(new Error('Claude 모델 조회가 종료되었거나 시간이 초과되었습니다.')),
        { once: true },
      );
      timeout = setTimeout(() => controller.abort(), 15000);
    });
    const result: unknown = await Promise.race([stream.supportedModels(), aborted]);
    return claudeModels(result);
  } finally {
    if (timeout) clearTimeout(timeout);
    try {
      await stop();
    } finally {
      unregister();
    }
  }
}

async function loadCodex(
  executable: string,
  cwd: string,
  register: Register,
): Promise<ModelOption[]> {
  const child = spawnGroup(
    executable,
    [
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
    ],
    { cwd, env: process.env },
  );
  child.stderr.resume();
  let failure: Error | undefined;
  let sequence = 0;
  let received = 0;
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
  const stop = (): Promise<void> => {
    fail(new Error('Codex 모델 조회가 종료되었습니다.'));
    return (closing ??= closeGroup(child));
  };
  const unregister = register(stop);
  const lines = createInterface({ input: child.stdout });
  child.stdout.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > 4 * 1024 * 1024) fail(new Error('모델 응답이 4 MB 한도를 초과했습니다.'));
  });
  child.once('error', fail);
  child.stdin.on('error', fail);
  child.once('exit', () => fail(new Error('모델 조회 응답 전에 Codex가 종료되었습니다.')));
  lines.on('line', (line) => {
    try {
      const message = object(JSON.parse(line));
      if (typeof message.id !== 'number') return;
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error('Codex가 모델 목록 요청을 거절했습니다.'));
      else request.resolve(message.result);
    } catch {
      fail(new Error('Codex 모델 조회 JSON 형식이 올바르지 않습니다.'));
    }
  });
  const call = (method: CodexMethod, params: Record<string, unknown>): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (failure) {
        reject(failure);
        return;
      }
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Codex 모델 조회 시간이 초과되었습니다.'));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  try {
    await call('initialize', {
      clientInfo: { name: 'brash_model_catalog', version: '0.0.0' },
      capabilities: { experimentalApi: true },
    });
    child.stdin.write('{"method":"initialized"}\n');
    const models = new Map<string, ModelOption>();
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const response = object(
        await call('model/list', { cursor, limit: 50, includeHidden: false }),
      );
      for (const model of codexModels(response.data)) models.set(model.id, model);
      if (models.size > 500) throw new Error('모델 목록이 500개 한도를 초과했습니다.');
      if (response.nextCursor === null || response.nextCursor === undefined)
        return [...models.values()];
      cursor = requireString(response.nextCursor, 'model cursor', 4096);
      if (seen.has(cursor)) throw new Error('Codex 모델 페이지 위치가 반복되었습니다.');
      seen.add(cursor);
    }
    throw new Error('모델 목록이 20페이지 한도를 초과했습니다.');
  } finally {
    lines.close();
    try {
      await stop();
    } finally {
      unregister();
    }
  }
}

export function createModelCatalog() {
  let closed = false;
  const active = new Set<Stop>();
  const register: Register = (stop) => {
    active.add(stop);
    return () => {
      active.delete(stop);
    };
  };
  return {
    list: async (provider: Provider, executable: string, cwd: string): Promise<ModelOption[]> => {
      if (closed) throw new Error('모델 조회가 종료되었습니다.');
      return provider === 'claude'
        ? loadClaude(executable, cwd, register)
        : loadCodex(executable, cwd, register);
    },
    close: async (): Promise<void> => {
      closed = true;
      await Promise.all([...active].map((stop) => stop()));
    },
  };
}
