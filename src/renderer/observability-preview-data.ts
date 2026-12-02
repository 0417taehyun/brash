// Synthetic fixture only. No Provider history or real execution is loaded.
import type { Locale } from './locale.js';

export type Words = Record<Locale, string>;
export const words = (en: string, ko: string): Words => ({ en, ko });
export type View = 'route' | 'lanes' | 'trace' | 'dag' | 'evidence';
export type NodeKind =
  'task' | 'run' | 'skill' | 'tool' | 'approval' | 'agent' | 'artifact' | 'feedback';
export type Status = 'completed' | 'failed' | 'pending' | 'unknown' | 'running';
export type Evidence = 'OBSERVED' | 'DERIVED' | 'UNKNOWN';
export type SampleNode = {
  id: string;
  label: Words;
  kind: NodeKind;
  provider: 'Claude' | 'Codex' | 'Human' | 'Host';
  status: Status;
  evidence: Evidence;
  start: number;
  duration: number | null;
  tokens: number | null;
  phase: number;
  parent?: string;
  detail: Words;
  source: string;
};

export const views: { id: View; title: Words; question: Words; limit: Words }[] = [
  {
    id: 'route',
    title: words('Route map', '실행 노선도'),
    question: words('Where did the work go next?', '작업이 다음에 어디로 이어졌나요?'),
    limit: words(
      'Sequence and handoffs; spacing is not elapsed time.',
      '순서와 인계를 봅니다. 간격은 실제 시간이 아닙니다.',
    ),
  },
  {
    id: 'lanes',
    title: words('Swimlanes', '주체별 타임라인'),
    question: words('Who worked, and where did we wait?', '누가 일했고, 어디서 기다렸나요?'),
    limit: words(
      'Time is to scale. Separate lanes expose approval waiting and the retry.',
      '시간 비례입니다. 승인 대기와 재시도를 분리해서 봅니다.',
    ),
  },
  {
    id: 'trace',
    title: words('Trace & waterfall', '실행 트리와 시간'),
    question: words('Which invocation contains this call?', '이 호출은 어떤 실행에 속하나요?'),
    limit: words(
      'Nesting needs explicit parent IDs. Missing internals stay unknown.',
      '포함 관계에는 부모 ID가 필요합니다. 숨겨진 내부는 알 수 없음으로 남깁니다.',
    ),
  },
  {
    id: 'dag',
    title: words('Dependency graph', '작업 의존 그래프'),
    question: words('What blocks the next outcome?', '다음 결과를 무엇이 막고 있나요?'),
    limit: words(
      'Dependencies are fixture-authored, not inferred from nearby timestamps.',
      '의존 관계는 시안에 명시했습니다. 가까운 시각만으로 추론하지 않습니다.',
    ),
  },
  {
    id: 'evidence',
    title: words('Evidence map', '산출물과 근거'),
    question: words(
      'What changed, who reviewed it, and what did the user ask?',
      '무엇이 바뀌었고, 누가 검토했으며, 사용자는 무엇을 요청했나요?',
    ),
    limit: words(
      'Feedback targets artifact v2; it does not approve another edit.',
      '의견은 산출물 v2에 연결됩니다. 다음 수정을 승인하지 않습니다.',
    ),
  },
];

export const kindLabels: Record<NodeKind, Words> = {
  task: words('Task', '작업'),
  run: words('Run', '실행'),
  skill: words('Skill invocation', '스킬 실행'),
  tool: words('Tool call', '도구 호출'),
  approval: words('Approval', '승인'),
  agent: words('Agent', '에이전트'),
  artifact: words('Artifact', '산출물'),
  feedback: words('Feedback', '사용자 의견'),
};
export const statusLabels: Record<Status, Words> = {
  running: words('In progress', '진행 중'),
  completed: words('Completed', '완료'),
  failed: words('Failed', '실패'),
  pending: words('Awaiting approval', '승인 대기'),
  unknown: words('Unknown', '알 수 없음'),
};
export const nodes: SampleNode[] = [
  {
    id: 'task',
    label: words('Fix login redirect', '로그인 리다이렉트 수정'),
    kind: 'task',
    provider: 'Human',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 0,
    duration: 0,
    tokens: 0,
    phase: 0,
    detail: words(
      'User requests a fix for the redirect loop after signing in.',
      '사용자가 로그인 후 리다이렉트 반복 수정을 요청합니다.',
    ),
    source: 'fixture:user-message',
  },
  {
    id: 'run',
    label: words('Implement · run 01', '구현 · 실행 01'),
    kind: 'run',
    provider: 'Claude',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 2,
    duration: 136,
    tokens: 8200,
    phase: 0,
    parent: 'task',
    detail: words(
      'One host implementation run. Usage belongs to the entire run, not each child.',
      '호스트의 구현 실행 한 번입니다. 사용량은 실행 전체에 해당하며 자식별 사용량이 아닙니다.',
    ),
    source: 'fixture:run-01',
  },
  {
    id: 'skill',
    label: words('/dev-flow · plan', '/dev-flow · 계획'),
    kind: 'skill',
    provider: 'Claude',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 3,
    duration: 132,
    tokens: null,
    phase: 0,
    parent: 'run',
    detail: words(
      'Explicit native skill invocation. The plan is a visible output; private reasoning is not captured.',
      '명시적인 네이티브 스킬 실행입니다. 계획은 공개된 출력이며 비공개 추론을 수집하지 않습니다.',
    ),
    source: 'fixture:skill-invocation-01',
  },
  {
    id: 'read',
    label: words('Read · auth.ts', 'Read · auth.ts'),
    kind: 'tool',
    provider: 'Claude',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 12,
    duration: 6,
    tokens: null,
    phase: 0,
    parent: 'skill',
    detail: words(
      'Read the redirect handler. Tool identity and duration are synthetic sample events.',
      '리다이렉트 처리기를 읽습니다. 도구 식별자와 소요 시간은 시안용 이벤트입니다.',
    ),
    source: 'fixture:tool-read-01',
  },
  {
    id: 'approval',
    label: words('Edit approval', 'Edit 승인'),
    kind: 'approval',
    provider: 'Human',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 20,
    duration: 28,
    tokens: 0,
    phase: 1,
    parent: 'run',
    detail: words(
      'The host waits for permission before changing auth.ts. Waiting consumes no model tokens in this fixture.',
      'auth.ts를 변경하기 전 호스트가 승인을 기다립니다. 이 시안에서 대기는 모델 토큰을 사용하지 않습니다.',
    ),
    source: 'fixture:approval-01',
  },
  {
    id: 'edit',
    label: words('Edit · attempt 1', 'Edit · 시도 1'),
    kind: 'tool',
    provider: 'Claude',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 48,
    duration: 9,
    tokens: null,
    phase: 2,
    parent: 'skill',
    detail: words('First patch normalizes the return URL.', '첫 패치가 반환 URL을 정규화합니다.'),
    source: 'fixture:tool-edit-01',
  },
  {
    id: 'test-fail',
    label: words('Test · failed', '테스트 · 실패'),
    kind: 'tool',
    provider: 'Host',
    status: 'failed',
    evidence: 'OBSERVED',
    start: 62,
    duration: 15,
    tokens: 0,
    phase: 2,
    parent: 'run',
    detail: words(
      'Synthetic test adapter: 1 failure, relative URL case. This is a proposed event, not a currently enabled test runner.',
      '가상 테스트 어댑터: 상대 URL 사례 1개 실패. 현재 활성화된 테스트 실행기가 아닌 제안 이벤트입니다.',
    ),
    source: 'fixture:test-attempt-1',
  },
  {
    id: 'retry',
    label: words('Edit · attempt 2', 'Edit · 시도 2'),
    kind: 'tool',
    provider: 'Claude',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 82,
    duration: 17,
    tokens: null,
    phase: 3,
    parent: 'skill',
    detail: words(
      'A separate call repairs relative URL handling. Retry link points to attempt 1; it does not overwrite its failure.',
      '별도 호출이 상대 URL 처리를 고칩니다. 재시도는 첫 시도와 연결되며 실패 기록을 덮어쓰지 않습니다.',
    ),
    source: 'fixture:tool-edit-02',
  },
  {
    id: 'test-pass',
    label: words('Test · 12 passed', '테스트 · 12개 통과'),
    kind: 'tool',
    provider: 'Host',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 104,
    duration: 19,
    tokens: 0,
    phase: 3,
    parent: 'run',
    detail: words(
      'Second synthetic test attempt passes all 12 cases.',
      '두 번째 가상 테스트 시도에서 12개 사례가 모두 통과합니다.',
    ),
    source: 'fixture:test-attempt-2',
  },
  {
    id: 'artifact',
    label: words('auth.ts · v2', 'auth.ts · v2'),
    kind: 'artifact',
    provider: 'Host',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 128,
    duration: 0,
    tokens: 0,
    phase: 3,
    parent: 'run',
    detail: words(
      'Immutable sample patch v2 is the exact review target. Filename alone is not version identity.',
      '변경 불가능한 시안 패치 v2가 정확한 리뷰 대상입니다. 파일명만으로 버전을 식별하지 않습니다.',
    ),
    source: 'fixture:artifact-v2:sha-sample',
  },
  {
    id: 'review',
    label: words('Review · run 02', '리뷰 · 실행 02'),
    kind: 'run',
    provider: 'Codex',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 142,
    duration: 44,
    tokens: 3100,
    phase: 4,
    parent: 'task',
    detail: words(
      'A separate read-only Codex run reviews artifact v2. This is a cross-provider handoff, not a Claude child agent.',
      '별도의 읽기 전용 Codex 실행이 산출물 v2를 검토합니다. Claude 자식 에이전트가 아닌 Provider 간 인계입니다.',
    ),
    source: 'fixture:run-02',
  },
  {
    id: 'agent',
    label: words('Codex · reviewer', 'Codex · 검토자'),
    kind: 'agent',
    provider: 'Codex',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 144,
    duration: 40,
    tokens: null,
    phase: 4,
    parent: 'review',
    detail: words(
      'Reviewer actor attached to run 02. Actor identity and an execution span are distinct.',
      '실행 02에 연결된 검토 주체입니다. 주체의 정체성과 실행 구간은 다릅니다.',
    ),
    source: 'fixture:reviewer-actor',
  },
  {
    id: 'finding',
    label: words('Review · edge case', '리뷰 · 경계 사례'),
    kind: 'artifact',
    provider: 'Codex',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 185,
    duration: 0,
    tokens: 0,
    phase: 4,
    parent: 'review',
    detail: words(
      'The review suggests a regression case for an expired session. Suggestion is not a confirmed defect.',
      '리뷰가 만료 세션의 회귀 테스트를 제안합니다. 제안은 확정된 결함이 아닙니다.',
    ),
    source: 'fixture:finding-01:target-v2',
  },
  {
    id: 'feedback',
    label: words('Keep the return path', '원래 경로 유지 요청'),
    kind: 'feedback',
    provider: 'Human',
    status: 'completed',
    evidence: 'OBSERVED',
    start: 195,
    duration: 0,
    tokens: 0,
    phase: 5,
    parent: 'task',
    detail: words(
      'User feedback on v2: preserve the destination after reauthentication. A new request remains unapproved.',
      'v2에 대한 사용자 의견: 재인증 후 목적지를 유지해 주세요. 새 요청은 아직 승인되지 않았습니다.',
    ),
    source: 'fixture:feedback-01:target-v2',
  },
  {
    id: 'next',
    label: words('Next edit · pending', '다음 수정 · 대기'),
    kind: 'approval',
    provider: 'Human',
    status: 'pending',
    evidence: 'OBSERVED',
    start: 200,
    duration: null,
    tokens: 0,
    phase: 5,
    parent: 'task',
    detail: words(
      'Awaiting a new explicit authorization. Replay does not send approval or invoke a Provider.',
      '새로운 명시적 승인을 기다립니다. 재생은 승인을 보내거나 Provider를 호출하지 않습니다.',
    ),
    source: 'fixture:approval-02',
  },
  {
    id: 'hidden',
    label: words('CLI internals', 'CLI 내부 동작'),
    kind: 'agent',
    provider: 'Claude',
    status: 'unknown',
    evidence: 'UNKNOWN',
    start: 18,
    duration: null,
    tokens: null,
    phase: 0,
    parent: 'skill',
    detail: words(
      'No child-agent event or per-skill usage is available. Do not turn this gap into invented reasoning or a completed span.',
      '자식 에이전트 이벤트와 스킬별 사용량이 없습니다. 이 공백을 지어낸 추론이나 완료 구간으로 바꾸지 않습니다.',
    ),
    source: 'not-emitted',
  },
];

export type Edge = { from: string; to: string; label?: Words; derived?: boolean };
export const routeEdges: Edge[] = [
  ['task', 'run'],
  ['run', 'skill'],
  ['skill', 'read'],
  ['read', 'approval'],
  ['approval', 'edit'],
  ['edit', 'test-fail'],
  ['test-fail', 'retry'],
  ['retry', 'test-pass'],
  ['test-pass', 'artifact'],
  ['artifact', 'review'],
  ['review', 'agent'],
  ['agent', 'finding'],
  ['finding', 'feedback'],
  ['feedback', 'next'],
].map(([from = '', to = '']) => ({ from, to }));
export const dependencyEdges: Edge[] = [
  ...routeEdges.filter(
    (edge) =>
      !['run', 'agent', 'finding'].includes(edge.to) &&
      !['run', 'agent', 'finding'].includes(edge.from),
  ),
  { from: 'task', to: 'skill' },
  { from: 'read', to: 'test-fail', derived: true },
  { from: 'review', to: 'feedback' },
];
export const evidenceEdges: Edge[] = [
  { from: 'skill', to: 'edit', label: words('guides', '실행 안내') },
  { from: 'edit', to: 'retry', label: words('revised by', '수정') },
  { from: 'retry', to: 'artifact', label: words('produces', '생성') },
  { from: 'test-fail', to: 'retry', label: words('motivates retry', '재시도 근거'), derived: true },
  { from: 'test-pass', to: 'artifact', label: words('validates', '검증') },
  { from: 'artifact', to: 'review', label: words('review target', '리뷰 대상') },
  { from: 'review', to: 'finding', label: words('records', '기록') },
  { from: 'artifact', to: 'feedback', label: words('feedback target', '의견 대상') },
  { from: 'feedback', to: 'next', label: words('requests', '요청') },
];

export function replayNode(node: SampleNode, phase: number): SampleNode {
  if (phase < 3 && (node.id === 'run' || node.id === 'skill')) {
    return {
      ...node,
      status: 'running',
      duration: null,
      tokens: null,
      detail: words(
        'Invocation in progress. Final duration and usage are not available at this replay point.',
        '실행 중입니다. 이 재생 시점에는 최종 소요 시간과 사용량이 없습니다.',
      ),
    };
  }
  if (phase === 1 && node.id === 'approval') {
    return {
      ...node,
      status: 'pending',
      duration: null,
      detail: words(
        'Edit requested; the host is waiting for an explicit decision. No edit has run.',
        '수정 요청 후 호스트가 명시적인 결정을 기다립니다. 아직 수정하지 않았습니다.',
      ),
    };
  }
  return node;
}

export function stressCalls(count: 0 | 100 | 300): SampleNode[] {
  return Array.from({ length: count }, (_, index) => {
    const number = String(index + 1).padStart(3, '0');
    return {
      id: `stress-call-${number}`,
      label: words(`Read · fixture-${number}.ts`, `Read · fixture-${number}.ts`),
      kind: 'tool',
      provider: 'Claude',
      status: index % 47 === 0 ? 'failed' : 'completed',
      evidence: 'OBSERVED',
      start: Math.round((35 + (index / count) * 85) * 10) / 10,
      duration: index % 31 === 0 ? null : index % 19 === 0 ? 0 : 0.4,
      tokens: null,
      phase: index < count / 2 ? 2 : 3,
      parent: 'skill',
      detail: words(
        `Synthetic repeated call ${number}; metadata search includes every fixture call, including unloaded pages. No real file was read.`,
        `가상 반복 호출 ${number}. 아직 표시하지 않은 페이지를 포함해 모든 시안 메타데이터를 검색합니다. 실제 파일을 읽지 않았습니다.`,
      ),
      source: `fixture:stress-call-${number}`,
    };
  });
}
