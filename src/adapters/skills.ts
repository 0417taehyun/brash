import { query } from '@anthropic-ai/claude-agent-sdk';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Provider } from '../contracts/desktop.js';
import { isRecord, requireString } from '../contracts/desktop.js';
import type { SkillOption } from '../contracts/composer.js';
import type { SelectedSkill } from '../application/provider.js';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { spawnGroup, closeGroup } from './providers/process.js';

type Stop = () => Promise<void>;
type Register = (stop: Stop) => () => void;
function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('스킬 목록의 형식이 올바르지 않습니다.');
  return value;
}
function rows(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 2000)
    throw new Error('스킬 목록의 크기 또는 형식이 올바르지 않습니다.');
  return value;
}
function description(value: unknown): string {
  if (typeof value !== 'string') throw new Error('스킬 설명의 형식이 올바르지 않습니다.');
  return value.slice(0, 2000);
}
type DiscoveredSkill = SelectedSkill & { description: string; scope: string };
function claudeSkills(value: unknown): DiscoveredSkill[] {
  return rows(value).flatMap((entry) => {
    const skill = object(entry);
    if (skill.builtin === true) return [];
    const name = requireString(skill.name, 'skill name', 200);
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_:.-]*$/.test(name)) return [];
    return [{ name, description: description(skill.description), scope: 'Claude Code' }];
  });
}
function codexSkills(value: unknown): { skills: DiscoveredSkill[]; notices: string[] } {
  const skills: DiscoveredSkill[] = [];
  const notices: string[] = [];
  for (const entry of rows(object(value).data)) {
    const group = object(entry);
    for (const failure of rows(group.errors)) notices.push(description(object(failure).message));
    for (const entry of rows(group.skills)) {
      const skill = object(entry);
      if (typeof skill.enabled !== 'boolean')
        throw new Error('스킬 활성화 정보가 올바르지 않습니다.');
      if (!skill.enabled) continue;
      const path = requireString(skill.path, 'skill path', 4096);
      if (!isAbsolute(path)) throw new Error('스킬 경로가 절대 경로가 아닙니다.');
      skills.push({
        name: requireString(skill.name, 'skill name', 200),
        path,
        description: description(skill.description),
        scope: requireString(skill.scope, 'skill scope', 100),
      });
    }
  }
  return { skills, notices };
}

async function loadClaude(
  executable: string,
  cwd: string,
  register: Register,
): Promise<DiscoveredSkill[]> {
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
        settingSources: ['user', 'project'],
        skills: 'all',
        strictMcpConfig: true,
        mcpServers: {},
        settings: { disableAllHooks: true, disableSkillShellExecution: true },
        managedSettings: { disableCommandPluginSources: true, disableSkillShellExecution: true },
        abortController: controller,
        spawnClaudeCodeProcess: (options) => {
          if (controller.signal.aborted) throw new Error('스킬 조회가 종료되었습니다.');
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
        () => reject(new Error('Claude 스킬 조회가 종료되었거나 시간이 초과되었습니다.')),
        { once: true },
      );
      timeout = setTimeout(() => controller.abort(), 15000);
    });
    const result: unknown = await Promise.race([stream.supportedCommands(), aborted]);
    return claudeSkills(result);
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
): Promise<{ skills: DiscoveredSkill[]; notices: string[] }> {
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
    fail(new Error('Codex 스킬 조회가 종료되었습니다.'));
    return (closing ??= closeGroup(child));
  };
  const unregister = register(stop);
  const lines = createInterface({ input: child.stdout });
  child.stdout.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > 8 * 1024 * 1024) fail(new Error('스킬 응답이 8 MB 한도를 초과했습니다.'));
  });
  child.once('error', fail);
  child.stdin.on('error', fail);
  child.once('exit', () => fail(new Error('스킬 조회 응답 전에 Codex가 종료되었습니다.')));
  lines.on('line', (line) => {
    try {
      const message = object(JSON.parse(line));
      if (typeof message.id !== 'number') return;
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error('Codex가 스킬 목록 요청을 거절했습니다.'));
      else request.resolve(message.result);
    } catch {
      fail(new Error('Codex 스킬 조회 JSON 형식이 올바르지 않습니다.'));
    }
  });
  const call = (
    method: 'initialize' | 'skills/list',
    params: Record<string, unknown>,
  ): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (failure) {
        reject(failure);
        return;
      }
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Codex 스킬 조회 시간이 초과되었습니다.'));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  try {
    await call('initialize', {
      clientInfo: { name: 'brash_skill_catalog', version: '0.0.0' },
      capabilities: { experimentalApi: true },
    });
    child.stdin.write('{"method":"initialized"}\n');
    return codexSkills(await call('skills/list', { cwds: [cwd], forceReload: true }));
  } finally {
    lines.close();
    try {
      await stop();
    } finally {
      unregister();
    }
  }
}

export function createSkillCatalog() {
  let closed = false;
  const active = new Set<Stop>();
  const generations = new Map<string, number>();
  const known = new Map<string, { provider: Provider; cwd: string; skill: SelectedSkill }>();
  const register: Register = (stop) => {
    if (closed) throw new Error('스킬 조회가 종료되었습니다.');
    active.add(stop);
    return () => {
      active.delete(stop);
    };
  };
  return {
    list: async (
      provider: Provider,
      executable: string,
      cwd: string,
    ): Promise<{ skills: SkillOption[]; notices: string[] }> => {
      if (closed) throw new Error('스킬 조회가 종료되었습니다.');
      const key = JSON.stringify([provider, cwd]);
      const generation = (generations.get(key) ?? 0) + 1;
      generations.set(key, generation);
      const result =
        provider === 'claude'
          ? {
              skills: await loadClaude(executable, cwd, register),
              notices: ['Claude 스킬의 인라인 셸 실행은 비활성화되어 동적 셸 내용은 생략됩니다.'],
            }
          : await loadCodex(executable, cwd, register);
      if (closed) throw new Error('스킬 조회가 종료되었습니다.');
      if (generations.get(key) !== generation)
        throw new Error('더 최근의 스킬 목록 조회가 있습니다. 다시 확인해 주세요.');
      const prior = [...known].filter(
        ([, entry]) => entry.provider === provider && entry.cwd === cwd,
      );
      for (const [id] of prior) known.delete(id);
      const skills = result.skills.map((skill) => {
        let id = prior.find(
          ([, entry]) =>
            entry.provider === provider &&
            entry.cwd === cwd &&
            entry.skill.name === skill.name &&
            entry.skill.path === skill.path,
        )?.[0];
        if (!id) id = randomUUID();
        known.set(id, {
          provider,
          cwd,
          skill: { name: skill.name, ...(skill.path ? { path: skill.path } : {}) },
        });
        return {
          id,
          name: skill.name,
          description: skill.description,
          provider,
          scope: skill.scope,
        };
      });
      return { skills, notices: result.notices };
    },
    resolve(provider: Provider, cwd: string, id: string): SelectedSkill {
      const entry = known.get(id);
      if (closed || !entry || entry.provider !== provider || entry.cwd !== cwd)
        throw new Error('현재 프로젝트에서 확인한 스킬을 다시 선택해 주세요.');
      return { ...entry.skill };
    },
    close: async (): Promise<void> => {
      closed = true;
      known.clear();
      await Promise.all([...active].map((stop) => stop()));
    },
  };
}
