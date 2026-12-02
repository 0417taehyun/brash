import { useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Button } from '@astryxdesign/core/Button';
import type { DesktopBridge, Run, Session } from '../contracts/desktop.js';
import { useLocale } from './locale.js';
import { observedSpans } from './live-observation-model.js';
import type { ObservedSpan } from './live-observation-model.js';
import { liveLaneItems } from './swimlane-model.js';
import type { LaneItem, LaneKind } from './swimlane-model.js';
import { Swimlane } from './swimlane.js';

const border = 'var(--color-border)';
const activeStatuses = ['running', 'waiting', 'stopping'];

export function LiveObservation({ session, bridge }: { session: Session; bridge: DesktopBridge }) {
  const { t, locale } = useLocale();
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState('all');
  const [attention, setAttention] = useState(false);
  const [selected, setSelected] = useState('');
  const [scope, setScope] = useState('latest');
  const [actionError, setActionError] = useState({ runId: '', message: '' });
  const search = query.trim().normalize('NFKC').toLocaleLowerCase(locale);
  const statusLabel = (status: string) =>
    ({
      completed: t('완료', 'Completed'),
      failed: t('실패', 'Failed'),
      cancelled: t('중단 확인', 'Cancelled'),
      running: t('진행 중', 'Running'),
      waiting: t('응답 대기', 'Waiting'),
      requested: t('요청됨 · 결과 없음', 'Requested · no result'),
      stopping: t('중단 확인 중', 'Stopping'),
      unknown: t('알 수 없음', 'Unknown'),
    })[status] ?? status;
  const kindLabel = (kind: string) =>
    ({
      run: t('실행', 'Run'),
      skill: t('스킬 요청', 'Skill request'),
      tool: t('도구 호출', 'Tool call'),
      approval: t('승인', 'Approval'),
      question: t('질문', 'Question'),
      message: t('응답 메타데이터', 'Message metadata'),
      usage: t('사용량', 'Usage'),
      memory: t('메모리 포함', 'Memory included'),
    })[kind] ?? kind;
  const eventLabel = (span: ObservedSpan): string => {
    const known: Record<string, string> = {
      'Assistant message observed (may contain partial blocks)': t(
        '어시스턴트 응답 수신 · 일부 블록일 수 있음',
        'Assistant message observed (may contain partial blocks)',
      ),
      'Native turn result': t('네이티브 턴 결과', 'Native turn result'),
      'Native turn accepted': t('네이티브 턴 접수', 'Native turn accepted'),
      'Provider usage snapshot': t('에이전트 사용량 스냅샷', 'Agent usage snapshot'),
      'Waiting for user approval': t('사용자 승인 대기', 'Waiting for user approval'),
      'Waiting for user answer': t('사용자 응답 대기', 'Waiting for user answer'),
      'Enabled memory included in request (effect not verified)': t(
        '활성 메모리 포함 · 효과 미확인',
        'Enabled memory included (effect unverified)',
      ),
      'Stop requested; termination not yet confirmed': t(
        '중단 요청 · 종료 확인 전',
        'Stop requested; termination not yet confirmed',
      ),
      'Tool result (request not observed)': t(
        '도구 결과 · 요청 관측 없음',
        'Tool result (request not observed)',
      ),
    };
    const translated = known[span.label];
    if (translated !== undefined) return translated;
    if (span.label.endsWith(' · native invocation requested'))
      return `${span.label.split(' · ')[0]} · ${t('네이티브 실행 요청', 'Native invocation requested')}`;
    if (span.first.source === 'host' && span.kind === 'run') return t('호스트 실행', 'Host run');
    return span.label;
  };
  const runTitle = (run: Run) =>
    session.messages.find((message) => message.runId === run.id)?.text.slice(0, 100) ??
    (run.role === 'review' ? t('산출물 검토', 'Artifact review') : session.title);
  const runs = session.runs.filter((run) => provider === 'all' || run.provider === provider);
  const newest = runs.at(-1)?.id ?? 'all';
  // A chosen run hidden by the Agent filter falls back to following the latest visible run.
  const following =
    scope === 'latest' || (scope !== 'all' && !runs.some((run) => run.id === scope));
  const activeRun = following ? newest : scope;
  const items = liveLaneItems(runs, session.messages);
  const pending = session.runs.find(
    (run) => run.interaction && activeRun !== 'all' && run.id !== activeRun,
  );
  const spans = new Map<string, ObservedSpan>(
    runs.flatMap((run) => observedSpans(run).map((span) => [`${run.id}/${span.id}`, span])),
  );
  const scoped = activeRun === 'all' ? items : items.filter((item) => item.scope === activeRun);
  const titleOf = (id: string) => {
    const run = runs.find((item) => item.id === id);
    return run ? runTitle(run) : '';
  };
  const matches = (item: LaneItem) =>
    (!attention || item.status === 'failed' || item.status === 'waiting') &&
    (!search ||
      [item.label, item.detail, item.id, item.lane, titleOf(item.scope)]
        .join(' ')
        .normalize('NFKC')
        .toLocaleLowerCase(locale)
        .includes(search));
  const current =
    scoped.find((item) => item.id === selected && matches(item)) ?? scoped.find(matches);
  const selectedRun = session.runs.find((run) => run.id === (current?.scope ?? activeRun));
  const group = selectedRun ? { run: selectedRun } : undefined;
  const selection = current ? spans.get(current.id) : undefined;
  const itemLabel = (item: LaneItem) => {
    const span = spans.get(item.id);
    if (span) return eventLabel(span);
    return item.kind === 'user'
      ? item.detail.split('\n')[0]?.slice(0, 40) || t('사용자 요청', 'User request')
      : t('실행', 'Run');
  };
  const laneTitle = ({ key, kind }: { key: string; kind: LaneKind }) => {
    const [, id = '', role = ''] = key.split(':');
    const who = id === 'claude' ? 'Claude' : id === 'codex' ? 'Codex' : id;
    return {
      user: t('사용자 · 요청', 'User · requests'),
      wait: t('승인·응답 대기', 'Approvals & answers'),
      agent: `${who} · ${role === 'review' ? t('리뷰', 'Review') : t('구현', 'Implement')}`,
      skill: `${who} · ${t('스킬', 'Skills')}`,
      tool: `${who} · ${t('도구', 'Tools')}`,
      host: t('호스트', 'Host'),
    }[kind];
  };
  const act = async (runId: string, action: () => Promise<void>) => {
    setActionError({ runId: '', message: '' });
    try {
      await action();
    } catch (error) {
      setActionError({ runId, message: error instanceof Error ? error.message : String(error) });
    }
  };
  return (
    <VStack gap={4}>
      <HStack gap={3} hAlign="between" wrap="wrap" vAlign="center">
        <VStack gap={1}>
          <Heading level={2}>{t('주체별 타임라인', 'Swimlane timeline')}</Heading>
          <Text>{session.title}</Text>
        </VStack>
        <Text type="supporting">
          {t('저장된 실행 이벤트 · 실제 연결', 'Persisted execution events · Live connection')}
        </Text>
      </HStack>
      <HStack gap={3} wrap="wrap" vAlign="end">
        <Selector
          label={t('범위', 'Range')}
          value={following && runs.length ? 'latest' : activeRun}
          width="min(22rem, 100%)"
          options={[
            ...(runs.length
              ? [
                  {
                    value: 'latest',
                    label: `${t('최신 실행 따라가기', 'Follow latest run')} · ${titleOf(newest).slice(0, 40)}`,
                  },
                ]
              : []),
            ...runs
              .slice()
              .reverse()
              .map((run) => ({
                value: run.id,
                label: `${t('실행', 'Run')} · ${runTitle(run).slice(0, 40)}`,
              })),
            { value: 'all', label: t('전체 실행', 'All runs') },
          ]}
          onChange={(value) => {
            if (value) setScope(value);
            setSelected('');
          }}
        />
        <TextInput
          label={t('이 대화의 실행 검색', 'Search runs in this conversation')}
          value={query}
          onChange={setQuery}
        />
        <Selector
          label={t('에이전트', 'Agent')}
          value={provider}
          onChange={(value) => setProvider(value ?? 'all')}
          options={[
            { value: 'all', label: t('전체', 'All') },
            { value: 'claude', label: 'Claude' },
            { value: 'codex', label: 'Codex' },
          ]}
        />
        <Button
          label={
            attention ? t('전체 상태', 'All states') : t('실패·응답 대기만', 'Failures & waiting')
          }
          variant={attention ? 'primary' : 'secondary'}
          onClick={() => setAttention(!attention)}
        />
        <Button
          variant="ghost"
          label={t('필터 초기화', 'Clear filters')}
          onClick={() => {
            setQuery('');
            setProvider('all');
            setAttention(false);
            setScope('latest');
          }}
        />
      </HStack>
      {!session.runs.length && (
        <Text>
          {t(
            '아직 실행 기록이 없습니다. 대화에서 요청을 보내면 여기에 기록됩니다.',
            'No runs yet. Send a request in the conversation to record execution here.',
          )}
        </Text>
      )}
      {pending && (
        <HStack gap={2} wrap="wrap" vAlign="center">
          <Text role="status">
            {t(
              `다른 실행이 사용자 응답을 기다립니다 · ${runTitle(pending).slice(0, 40)}`,
              `Another run is waiting for you · ${runTitle(pending).slice(0, 40)}`,
            )}
          </Text>
          <Button
            size="sm"
            label={t('그 실행 보기', 'Show that run')}
            onClick={() => {
              setProvider('all');
              setScope(pending.id);
              setSelected('');
            }}
          />
        </HStack>
      )}
      <HStack gap={4} wrap="wrap" vAlign="start">
        <VStack gap={3} style={{ flex: '1 1 calc(var(--spacing-10) * 14)', minWidth: 0 }}>
          {runs.length > 0 && (
            <Swimlane
              scope={`${session.id}:${activeRun}`}
              items={scoped}
              matches={matches}
              selected={current?.id ?? ''}
              onSelect={setSelected}
              laneTitle={laneTitle}
              itemLabel={itemLabel}
              statusLabel={statusLabel}
            />
          )}
          {group?.run.observationsDropped ? (
            <Text>
              {t(
                `저장 한도에 따라 이벤트 ${group.run.observationsDropped}개가 생략되었습니다. 시작·종료 중 일부가 없으면 소요 시간은 알 수 없습니다.`,
                `${group.run.observationsDropped} events were omitted at the storage limit. Missing endpoints mean unknown duration.`,
              )}
            </Text>
          ) : null}
          <Text type="supporting">
            {t(
              '시간축은 앱이 이벤트를 받은 시각입니다. 도구의 실제 실행 시간이나 CPU 합계가 아닙니다. 요청부터 결과까지에는 승인 대기가 포함될 수 있습니다. SDK가 주지 않은 내부 동작·비공개 추론은 추정하지 않습니다.',
              'Axis: when the app received each event, not native execution time or summed CPU time. Request-to-result intervals may include approval waits. Unreported internals and private reasoning are not inferred.',
            )}
          </Text>
        </VStack>
        <VStack
          gap={3}
          padding={4}
          style={{
            flex: '1 1 calc(var(--spacing-10) * 7)',
            maxWidth: 'calc(var(--spacing-10) * 9)',
            border: `var(--border-width) solid ${border}`,
            borderRadius: 'var(--radius-container)',
          }}
        >
          <Heading level={3}>{t('선택한 관측', 'Selected observation')}</Heading>
          {current?.endBeforeStart && (
            <Text>
              {t(
                '종료 시각이 시작보다 이릅니다. 원본 기록의 오류로 보고 길이를 그리지 않았습니다.',
                'The end is recorded before the start. It is treated as a broken record, so no length is drawn.',
              )}
            </Text>
          )}
          {!selection && current?.kind === 'user' && <Text>{current.detail}</Text>}
          {group && group.run.observations === undefined ? (
            <Text>
              {t(
                '이전 실행에는 구조화 이벤트가 없습니다. 도구 이름만으로 호출 관계나 시간을 만들지 않습니다.',
                'This legacy run has no structured events. Tool labels cannot establish call relationships or duration.',
              )}
            </Text>
          ) : (
            !selection &&
            current?.kind !== 'user' && (
              <Text>
                {t(
                  '타임라인에서 관측된 항목을 선택하세요.',
                  'Select an observed item in the timeline.',
                )}
              </Text>
            )
          )}
          {selection && (
            <>
              <Text weight="semibold">{eventLabel(selection)}</Text>
              <Text>
                {kindLabel(selection.kind)} · {statusLabel(current?.status ?? selection.status)}
              </Text>
              <Text type="supporting">
                {t('관측됨', 'Observed')} · {selection.first.source}
              </Text>
              <Text type="supporting">
                {t('수신 간격', 'Received interval')}:{' '}
                {selection.receivedDuration === null
                  ? t('알 수 없음', 'Unknown')
                  : `${selection.receivedDuration} ms`}
              </Text>
              <Text type="supporting">
                {t('처음 수신', 'First received')}:{' '}
                {new Date(selection.first.receivedAt).toLocaleString(locale)}
              </Text>
              <Text type="supporting">
                {t('네이티브 시각', 'Native timestamp')}:{' '}
                {selection.first.nativeAt ?? t('알 수 없음', 'Unknown')}
              </Text>
              <Text type="code">
                {selection.first.nativeId ?? t('호스트 이벤트', 'Host event')}
              </Text>
              <Text type="supporting">
                {t('연결된 부모', 'Linked parent')}: {selection.first.parentSpanId ?? '—'}
              </Text>
              <Text type="supporting">
                {t('호출별 토큰', 'Per-call tokens')}: {t('알 수 없음', 'Unknown')}
              </Text>
              {selection.kind === 'skill' && (
                <Text type="supporting">
                  {t(
                    '스킬 요청은 사용 완료를 보장하지 않습니다. 네이티브 결과가 없으면 알 수 없음으로 남깁니다.',
                    'A skill request does not prove successful use. Without a native result, completion remains unknown.',
                  )}
                </Text>
              )}
              {selection.last.memoryEntryIds && (
                <Text type="supporting">
                  {t('포함된 메모리 ID', 'Included memory IDs')}:{' '}
                  {selection.last.memoryEntryIds.join(', ')} ·{' '}
                  {t('포함은 반영 효과를 증명하지 않습니다.', 'Inclusion does not prove effect.')}
                </Text>
              )}
            </>
          )}
          {group?.run.usage && (
            <VStack gap={1}>
              <Text weight="semibold">{t('에이전트 사용량 스냅샷', 'Agent usage snapshot')}</Text>
              <Text type="supporting">
                {group.run.usageScope === 'session'
                  ? t(
                      '대화 누적값 · 이 실행에 합산하지 않음',
                      'Conversation cumulative · not this run total',
                    )
                  : group.run.usageScope === 'turn'
                    ? t('현재 요청의 합계', 'Current request total')
                    : t('범위 알 수 없음', 'Scope unknown')}
              </Text>
              {Object.entries(group.run.usage).map(([name, value]) => (
                <Text key={name} type="supporting">
                  {name}: {value.toLocaleString(locale)}
                </Text>
              ))}
            </VStack>
          )}
          {group?.run.error && <Text>{group.run.error}</Text>}
          {group?.run.targetVersion && (
            <Text type="supporting">
              {t('검토 대상 버전', 'Review target version')}: {group.run.targetVersion}
            </Text>
          )}
          {group?.run.interaction?.kind === 'question' && (
            <Text>
              {t('질문에 답하려면 대화 탭을 여세요.', 'Open Chat to answer the pending questions.')}
            </Text>
          )}
          {group?.run.interaction?.kind === 'approval' && (
            <VStack gap={3}>
              <Heading level={3}>{group.run.interaction.title}</Heading>
              <Text>{group.run.interaction.detail}</Text>
              <Button
                label={t('이 요청 허용', 'Allow this request')}
                clickAction={() =>
                  act(group.run.id, () =>
                    bridge.respond(group.run.id, {
                      requestId: group.run.interaction?.id ?? '',
                      decision: 'allow',
                    }),
                  )
                }
              />
              <Button
                label={t('거절', 'Deny')}
                clickAction={() =>
                  act(group.run.id, () =>
                    bridge.respond(group.run.id, {
                      requestId: group.run.interaction?.id ?? '',
                      decision: 'deny',
                    }),
                  )
                }
              />
            </VStack>
          )}
          {group && activeStatuses.includes(group.run.status) && (
            <Button
              label={t('실행 중단 요청', 'Request stop')}
              clickAction={() => act(group.run.id, () => bridge.cancel(group.run.id))}
            />
          )}
          {actionError.message && actionError.runId === group?.run.id && (
            <Text role="alert">{actionError.message}</Text>
          )}
        </VStack>
      </HStack>
    </VStack>
  );
}
