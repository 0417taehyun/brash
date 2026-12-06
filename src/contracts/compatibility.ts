export type CompatibilityProvider = 'claude' | 'codex';
export type DependencyKind = 'method' | 'notification' | 'serverRequest' | 'historyItem' | 'flag';
export type Dependency = {
  provider: CompatibilityProvider;
  kind: DependencyKind;
  name: string;
  feature: string;
};
export type NameSets = Partial<Record<DependencyKind, readonly string[]>>;
export type CodexCompatibility = { version: string; missing: string[] };

const codexMethods = {
  initialize: 'Codex 연결',
  initialized: 'Codex 연결',
  'thread/start': '새 Codex 대화 시작',
  'thread/resume': 'Codex 대화 이어 가기',
  'thread/list': 'Codex 기록 목록 보기',
  'thread/items/list': 'Codex 기록 읽기',
  'thread/turns/list': '공유 서버에 다시 연결한 뒤 답 받기',
  'thread/queue/add': '답이 오는 중에 보낸 메시지를 대기열에 넣기',
  'thread/queue/list': '공유 서버에 다시 연결한 뒤 대기열 확인',
  'thread/queue/delete': '대기열에 넣은 메시지 취소',
  'turn/start': 'Codex에 메시지 보내기',
  'turn/interrupt': 'Codex 답 멈추기',
  'model/list': 'Codex 모델 목록 보기',
  'skills/list': 'Codex 스킬 목록 보기',
} as const;
export type CodexMethod = keyof typeof codexMethods;
const codexNotifications = {
  'item/started': 'Codex 작업 진행 보기',
  'item/completed': 'Codex 답 받기',
  'item/agentMessage/delta': '답을 쓰는 중에 보여 주기',
  'turn/completed': 'Codex 답이 끝난 것 알기',
  'thread/tokenUsage/updated': 'Codex 사용량 보기',
  'serverRequest/resolved': '다른 곳에서 답한 승인 요청 닫기',
};
const codexServerRequests = {
  'item/commandExecution/requestApproval': 'Codex 명령 실행 승인',
  'item/fileChange/requestApproval': 'Codex 파일 변경 승인',
  'item/permissions/requestApproval': 'Codex 권한 추가 승인',
  'item/tool/requestUserInput': 'Codex 질문에 답하기',
  'mcpServer/elicitation/request': 'Codex MCP 서버의 확인 요청에 답하기',
};
const codexHistoryItems = {
  userMessage: 'Codex 기록에서 사용자 메시지 보기',
  agentMessage: 'Codex 기록에서 답 보기',
  reasoning: 'Codex 기록에서 추론 건너뛰기',
  contextCompaction: 'Codex 기록에서 대화 압축 보기',
  commandExecution: 'Observability에서 Codex 명령 실행 보기',
  fileChange: 'Observability에서 Codex 파일 변경 보기',
  mcpToolCall: 'Observability에서 Codex MCP 도구 보기',
  dynamicToolCall: 'Observability에서 Codex 도구 보기',
  webSearch: 'Observability에서 Codex 웹 검색 보기',
  imageView: 'Observability에서 Codex 이미지 보기',
  imageGeneration: 'Observability에서 Codex 이미지 생성 보기',
  collabAgentToolCall: 'Observability에서 Codex 하위 에이전트 보기',
};
const claudeFlags = {
  '--output-format': 'Claude 답 받기',
  '--input-format': 'Claude에 메시지 보내기',
  '--verbose': 'Claude 실행 과정 받기',
  '--model': '모델 고르기',
  '--effort': '추론 수준 고르기',
  '--resume': '대화 이어 가기',
  '--permission-mode': '권한 모드 고르기',
  '--allow-dangerously-skip-permissions': '권한 확인 없이 실행하기',
  '--permission-prompt-tool': 'Brash에서 도구 사용 승인하기',
  '--permission-prompts': 'Brash에서 권한 요청 받기',
  '--include-partial-messages': '답을 쓰는 중에 보여 주기',
  '--setting-sources': '사용자·프로젝트 설정 불러오기',
  '--strict-mcp-config': '검토에서 MCP 서버 끄기',
  '--tools': '검토에서 읽기 도구만 쓰기',
  '--no-session-persistence': '검토를 기록에 남기지 않기',
  '--safe-mode': '검토에서 사용자 설정 끄기',
  '--disable-slash-commands': '검토에서 명령 끄기',
};
const group = (
  provider: CompatibilityProvider,
  kind: DependencyKind,
  features: Record<string, string>,
): Dependency[] =>
  Object.entries(features).map(([name, feature]) => ({ provider, kind, name, feature }));
export const dependencies: readonly Dependency[] = [
  ...group('codex', 'method', codexMethods),
  ...group('codex', 'notification', codexNotifications),
  ...group('codex', 'serverRequest', codexServerRequests),
  ...group('codex', 'historyItem', codexHistoryItems),
  ...group('claude', 'flag', claudeFlags),
];

export const knownCodexItemTypes: ReadonlySet<string> = new Set([
  ...Object.keys(codexHistoryItems),
  'hookPrompt',
  'functionCallOutput',
  'plan',
  'subAgentActivity',
  'sleep',
  'enteredReviewMode',
  'exitedReviewMode',
]);
export const knownClaudeRowTypes: ReadonlySet<string> = new Set([
  'user',
  'assistant',
  'attachment',
  'system',
  'summary',
  'progress',
  'custom-title',
  'ai-title',
  'agent-name',
  'last-prompt',
  'mode',
  'permission-mode',
  'queue-operation',
  'file-history-snapshot',
  'file-history-delta',
  'api-request',
  'api-request-blob',
  'api-request-route',
  'api-request-shape',
  'atis-latch',
  'cost-state',
  'data-flow-records',
  'data-flow-incomplete',
  'derived-from',
  'continued-in',
  'session-owner',
  'bridge-session',
  'tools-used',
  'frame-link',
  'pr-link',
  'artifact-autoreact-ledger',
  'artifact-comment-monitor',
]);

export function missingDependencies(
  list: readonly Dependency[],
  provider: CompatibilityProvider,
  present: NameSets,
): Dependency[] {
  return list.filter(
    (item) => item.provider === provider && !(present[item.kind] ?? []).includes(item.name),
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
function variantNames(schema: unknown, property: string): string[] {
  const variants = isObject(schema) && Array.isArray(schema.oneOf) ? schema.oneOf : [];
  return variants.flatMap((variant: unknown) => {
    const field =
      isObject(variant) && isObject(variant.properties) ? variant.properties[property] : null;
    const names = isObject(field) && Array.isArray(field.enum) ? field.enum : [];
    return names.filter((name: unknown): name is string => typeof name === 'string');
  });
}
export type CodexSchemaFiles = {
  clientRequest: unknown;
  clientNotification: unknown;
  serverNotification: unknown;
  serverRequest: unknown;
  protocol: unknown;
};
export function codexSchemaNames(files: CodexSchemaFiles): NameSets | null {
  const definitions = isObject(files.protocol) ? files.protocol.definitions : null;
  const names: NameSets = {
    method: [
      ...variantNames(files.clientRequest, 'method'),
      ...variantNames(files.clientNotification, 'method'),
    ],
    notification: variantNames(files.serverNotification, 'method'),
    serverRequest: variantNames(files.serverRequest, 'method'),
    historyItem: variantNames(isObject(definitions) ? definitions.ThreadItem : null, 'type'),
  };
  return Object.values(names).every((list) => list.length > 0) ? names : null;
}
export function claudeHelpFlags(help: string): string[] {
  return [...new Set(help.match(/--[a-z][a-z0-9-]*/g) ?? [])];
}
export function dependencyNames(provider: CompatibilityProvider, present: NameSets): NameSets {
  const kinds: DependencyKind[] = [
    'method',
    'notification',
    'serverRequest',
    'historyItem',
    'flag',
  ];
  return Object.fromEntries(
    kinds.flatMap((kind) => {
      const wanted = dependencies.filter(
        (item) => item.provider === provider && item.kind === kind,
      );
      return wanted.length
        ? [[kind, wanted.map((item) => item.name).filter((name) => present[kind]?.includes(name))]]
        : [];
    }),
  );
}

export const providerTitle = (provider: CompatibilityProvider) =>
  provider === 'claude' ? 'Claude Code' : 'Codex';
const subjectParticle = (word: string) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 !== 0 ? '이' : '가';
};
const errorNamePatterns = [
  /method not found:?\s*[`'"]?([\w/.-]+)/i,
  /unknown variant [`'"]([^`'"]+)[`'"]/i,
  /unknown (?:option|argument|field) [`'"]?([\w/.-]+)/i,
  /unexpected argument [`'"]([^`'"]+)[`'"]/i,
];
export function providerErrorSentence(
  provider: CompatibilityProvider,
  version: string | null,
  original: string,
): string {
  const who = version ? `${providerTitle(provider)} ${version}` : providerTitle(provider);
  for (const pattern of errorNamePatterns) {
    const name = pattern.exec(original)?.[1];
    const found = dependencies.find((item) => item.provider === provider && item.name === name);
    if (found)
      return `${who}에서 ${found.feature}${subjectParticle(found.feature)} 안 됩니다. (원문: ${original.slice(0, 300)})`;
  }
  return `${who}: ${original}`;
}
export function compatibilityNotice(compatibility: CodexCompatibility): string {
  const features = [...new Set(compatibility.missing)];
  const shown = features.slice(0, 2).join(', ');
  const rest = features.length - 2;
  return `Codex ${compatibility.version}에서 바뀐 부분이 있어 이 기능이 안 됩니다: ${shown}${rest > 0 ? ` 외 ${rest}개` : ''}`;
}
export function parseCodexCompatibility(value: unknown): CodexCompatibility {
  if (
    !isObject(value) ||
    typeof value.version !== 'string' ||
    value.version.length > 100 ||
    !Array.isArray(value.missing) ||
    value.missing.length > 200
  )
    throw new Error('Invalid Codex compatibility');
  const missing = value.missing.filter(
    (feature: unknown): feature is string => typeof feature === 'string' && feature.length <= 200,
  );
  if (missing.length !== value.missing.length) throw new Error('Invalid Codex compatibility');
  return { version: value.version, missing };
}
