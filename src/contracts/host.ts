import { isRecord, parseState, requireString } from './desktop.js';
import type { DesktopState } from './desktop.js';

export const hostProtocol = '1.0';
export const hostMethods = [
  'prepareHandoff',
  'confirmHandoff',
  'historyInspect',
  'appInspect',
  'historyDocument',
  'memoryList',
  'memorySave',
  'memoryDelete',
  'refreshArtifacts',
  'composerOptions',
  'resumeHistory',
  'snapshot',
  'historyList',
  'historyRead',
  'openProject',
  'newConversation',
  'sessionTimeline',
  'send',
  'attach',
  'cancel',
  'respond',
  'review',
  'artifact',
  'status',
  'retire',
  'shutdownAll',
] as const;
export type HostMethod = (typeof hostMethods)[number];
export const anyVersionMethods: readonly HostMethod[] = ['status', 'shutdownAll'];
export type HostBusy = { runs: number; tasks: number };
export type HostStatus = { protocol: string; busy: HostBusy };
export type HostRequest =
  | { type: 'hello'; token: string; protocol: string }
  | { type: 'call'; id: number; method: string; args: unknown[] };
export type HostMessage =
  | {
      type: 'welcome';
      protocol: string;
      build: string;
      busy: HostBusy;
      state: DesktopState | null;
    }
  | { type: 'reply'; id: number; value?: unknown; error?: string }
  | { type: 'state'; state: DesktopState };

export const sameMajor = (left: string, right: string) =>
  left.split('.')[0] === right.split('.')[0];
const version = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{1,4}\.\d{1,4}$/.test(value);
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function parseBusy(value: unknown): HostBusy {
  if (!isRecord(value) || !count(value.runs) || !count(value.tasks))
    throw new Error('Invalid background server status');
  return { runs: value.runs, tasks: value.tasks };
}
export function parseStatus(value: unknown): HostStatus {
  if (!isRecord(value) || !version(value.protocol))
    throw new Error('Invalid background server status');
  return { protocol: value.protocol, busy: parseBusy(value.busy) };
}
export function parseHostRequest(value: unknown): HostRequest {
  if (isRecord(value) && value.type === 'hello') {
    if (typeof value.token !== 'string' || value.token.length > 200 || !version(value.protocol))
      throw new Error('Invalid hello');
    return { type: 'hello', token: value.token, protocol: value.protocol };
  }
  if (
    !isRecord(value) ||
    value.type !== 'call' ||
    !count(value.id) ||
    typeof value.method !== 'string' ||
    value.method.length > 100 ||
    !Array.isArray(value.args) ||
    value.args.length > 8
  )
    throw new Error('Invalid background server call');
  return { type: 'call', id: value.id, method: value.method, args: value.args };
}
export function parseHostMessage(value: unknown): HostMessage {
  if (!isRecord(value)) throw new Error('Invalid background server message');
  if (
    value.type === 'welcome' &&
    version(value.protocol) &&
    typeof value.build === 'string' &&
    value.build.length <= 100
  )
    return {
      type: 'welcome',
      protocol: value.protocol,
      build: value.build,
      busy: parseBusy(value.busy),
      state: value.state === null ? null : parseState(value.state),
    };
  if (value.type === 'state') return { type: 'state', state: parseState(value.state) };
  if (value.type === 'reply' && count(value.id) && typeof value.error === 'string')
    return { type: 'reply', id: value.id, error: value.error };
  if (value.type === 'reply' && count(value.id) && value.error === undefined)
    return { type: 'reply', id: value.id, value: value.value };
  throw new Error('Invalid background server message');
}
export function parsePaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error('Invalid file paths');
  return value.map((item: unknown) => requireString(item, 'file path', 4096));
}
