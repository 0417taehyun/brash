import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { List, ListItem } from '@astryxdesign/core/List';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import type { HistoryEvidence } from '../contracts/history-evidence.js';
import type { LaneItem, LaneKind } from './swimlane-model.js';
import { elapsed, requestLinks, requestRows, sortRows } from './request-model.js';
import type { RequestRow, SortKey } from './request-model.js';
import { RequestBreakdown, tokenText, usageGap } from './request-breakdown.js';
import { Swimlane } from './swimlane.js';
import {
  brokenEndNote,
  currentItem,
  derivedSpan,
  laneStatusLabel,
  laneTitle as titleFor,
  peerLabel,
  providerName,
  requestLabel,
  textSearch,
} from './swimlane-labels.js';
const sortKeys: SortKey[] = ['fresh', 'total', 'response', 'tools'];
export type BrashRun = {
  id: string;
  title: string;
  startedAt: string;
  isActive: boolean;
  isFailed: boolean;
  nativeIds: readonly string[];
};
const runKey = (run: BrashRun | undefined) => (run ? `run:${run.id}` : undefined);
export function HistoryObservability({
  evidence,
  locale,
  provider,
  nativeProvider = provider,
  runs = [],
  renderRun,
  initialRequest = 'latest',
}: {
  evidence: HistoryEvidence;
  locale: 'ko' | 'en';
  provider: string;
  /** The Provider whose record this is, when `provider` names the app. */
  nativeProvider?: string;
  runs?: readonly BrashRun[];
  renderRun?: ((runId: string) => ReactNode) | undefined;
  /** The request to select first (a summary line in the chat opened it); `latest` by default. */
  initialRequest?: string;
}) {
  const t = (ko: string, en: string) => (locale === 'ko' ? ko : en);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState(initialRequest);
  const [sort, setSort] = useState<SortKey>('fresh');
  const { rows, total, items } = useMemo(
    () => requestRows(evidence.events, evidence.usage, provider),
    [evidence.events, evidence.usage, provider],
  );
  const links = requestLinks(evidence.events, evidence.usage, rows, nativeProvider);
  const linkedRow = new Map(
    runs.flatMap((run) => {
      const row = run.nativeIds.length ? links.run(run.nativeIds) : undefined;
      return row ? [[run.id, row.id] as const] : [];
    }),
  );
  const activeRuns = runs.filter((run) => run.isActive).reverse();
  const unrecorded = runs.filter((run) => !run.isActive && !linkedRow.has(run.id)).reverse();
  const brashRuns = [...activeRuns, ...unrecorded];
  const runningRows = new Set(activeRuns.flatMap((run) => linkedRow.get(run.id) ?? []));
  const listed = rows.filter((row) => !runningRows.has(row.id));
  const latest = runKey(activeRuns.at(0)) ?? listed.at(-1)?.id ?? runKey(unrecorded.at(0));
  const isShown = (key: string) =>
    key === 'all' ||
    listed.some((row) => row.id === key) ||
    brashRuns.some((run) => runKey(run) === key);
  const finishedRun = scope.startsWith('run:')
    ? linkedRow.get(scope.slice('run:'.length))
    : undefined;
  const wanted = isShown(scope) ? scope : (finishedRun ?? scope);
  const active = isShown(wanted) ? wanted : (latest ?? 'all');
  const currentRun = brashRuns.find((run) => runKey(run) === active) ?? null;
  const scoped = active === 'all' ? items : items.filter((item) => item.scope === active);
  const usageReason = evidence.usage ? '' : usageGap(t, nativeProvider);
  const sorts: Record<SortKey, string> = {
    fresh: t('새 토큰', 'New tokens'),
    total: t('총 토큰', 'Total tokens'),
    response: t('응답 시간', 'Response time'),
    tools: t('도구 수', 'Tool calls'),
  };
  const shown = (row: RequestRow) =>
    sort === 'tools'
      ? t(`${row.tools}건`, `${row.tools}`)
      : sort === 'response'
        ? row.response === null
          ? t('알 수 없음', 'Unknown')
          : elapsed(row.response, locale)
        : tokenText(t, locale, row.tokens, sort);
  const amount = (row: RequestRow) =>
    sort === 'tools'
      ? row.tools
      : sort === 'response'
        ? (row.response ?? 0)
        : row.tokens.unknown === 'all'
          ? 0
          : row.tokens[sort];
  const ordered = sortRows(listed, sort);
  const largest = Math.max(1, ...listed.map(amount));
  const rowTitle = (row: RequestRow) =>
    [
      row.isSummary
        ? t('압축 후 이어짐', 'Continued after compaction')
        : row.label || t('사용자 요청', 'User request'),
      ...(row.isInterrupted ? [t('중단', 'Interrupted')] : []),
    ].join(' · ');
  const when = (row: RequestRow) =>
    row.at === null
      ? t('시각 기록 없음', 'Time not recorded')
      : new Date(row.at).toLocaleString(locale);
  const current = listed.find((row) => row.id === active) ?? null;
  const runTitle = (run: BrashRun) =>
    [
      run.title || t('사용자 요청', 'User request'),
      run.isActive ? t('진행 중', 'In progress') : t('CLI 기록 없음', 'Not in the CLI record'),
      ...(run.isFailed ? [t('실패', 'Failed')] : []),
    ].join(' · ');
  const started = (run: BrashRun) => new Date(run.startedAt).toLocaleString(locale);
  const runItem = (run: BrashRun) => {
    const key = `run:${run.id}`;
    return (
      <ListItem
        key={key}
        itemKey={key}
        label={`${key === active ? t('선택됨 · ', 'Selected · ') : ''}${runTitle(run)}`}
        description={<Text type="supporting">{started(run)}</Text>}
        endContent={<Text type="supporting">{t('알 수 없음', 'Unknown')}</Text>}
        isSelected={key === active}
        onClick={() => {
          setScope(key === latest ? 'latest' : key);
          setSelected('');
        }}
      />
    );
  };
  const nativeIds = new Map(evidence.events.map((event) => [event.id, event.nativeId]));
  const found = textSearch(query, locale);
  const matches = (item: LaneItem) =>
    (!failed || item.status === 'failed') &&
    found(item.label, item.detail, item.id, nativeIds.get(item.id) ?? '', item.lane);
  const focused = currentItem(scoped, selected, matches);
  const event = evidence.events.find((item) => item.id === focused?.id);
  const status = laneStatusLabel(t);
  const label = (item: LaneItem) =>
    item.kind === 'user'
      ? requestLabel(t, item)
      : item.derived
        ? derivedSpan(t, item).label
        : item.kind === 'host'
          ? peerLabel(t, item)
          : item.kind === 'unknown'
            ? t(`알 수 없음: ${item.label}`, `Unknown: ${item.label}`)
            : item.label === 'Tool result'
              ? t('도구 결과', 'Tool result')
              : item.kind === 'skill' && item.detail
                ? `/${item.detail}`
                : item.label;
  const who = providerName(provider, t('앱', 'App'));
  const laneTitle = ({ kind }: { kind: LaneKind }) =>
    titleFor(t, who, `${who} · ${t('응답 구간', 'Responses')}`, kind);
  const stamp = (value: number | null) =>
    value === null ? t('기록되지 않음', 'Not recorded') : new Date(value).toLocaleString(locale);
  const at = (value: string | null) =>
    value ? new Date(value).toLocaleString(locale) : t('기록되지 않음', 'Not recorded');
  const totalNote = [
    t(`요청 ${rows.length}개`, `${rows.length} requests`),
    // Codex: the total shows time and tools only.
    ...(total.tokens.unknown === 'all'
      ? []
      : [
          `${t('새', 'New')} ${tokenText(t, locale, total.tokens, 'fresh')}`,
          `${t('총', 'Total')} ${tokenText(t, locale, total.tokens, 'total')}`,
        ]),
    `${t('응답 합', 'Responses')} ${total.response === null ? t('알 수 없음', 'Unknown') : elapsed(total.response, locale)}`,
    t(`도구 ${total.tools}건`, `${total.tools} tool calls`),
    ...(total.unknownRows && total.tokens.unknown !== 'all'
      ? [t(`알 수 없음 포함 ${total.unknownRows}건`, `${total.unknownRows} with unknown values`)]
      : []),
    ...(evidence.unseen
      ? [t(`처음 보는 기록 ${evidence.unseen}건`, `${evidence.unseen} unseen records`)]
      : []),
    ...(unrecorded.length
      ? [
          t(
            `CLI 기록 없는 실행 ${unrecorded.length}건`,
            `${unrecorded.length} runs not in the CLI record`,
          ),
        ]
      : []),
    ...(!evidence.complete ? [t('일부 기록만', 'Partial record')] : []),
  ].join(' · ');
  return (
    <VStack gap={4} style={{ minWidth: 0 }}>
      <Heading level={2}>{t('요청 목록', 'Requests')}</Heading>
      <HStack gap={4} wrap="wrap" vAlign="start" style={{ minWidth: 0 }}>
        <VStack gap={2} style={{ flex: '1 1 calc(var(--spacing-10) * 7)', minWidth: 0 }}>
          <Selector
            label={t('정렬 기준 (큰 순)', 'Sort by (largest first)')}
            value={sort}
            width="100%"
            options={sortKeys.map((key) => ({ value: key, label: sorts[key] }))}
            onChange={(value) => {
              const key = sortKeys.find((item) => item === value);
              if (key) setSort(key);
            }}
          />
          {rows.length === 0 && brashRuns.length === 0 ? (
            <Text>{t('아직 요청이 없습니다.', 'No requests yet.')}</Text>
          ) : (
            <List density="compact" hasDividers>
              <ListItem
                itemKey="all"
                label={`${active === 'all' ? t('선택됨 · ', 'Selected · ') : ''}${t('전체', 'All')}`}
                description={<Text type="supporting">{totalNote}</Text>}
                isSelected={active === 'all'}
                onClick={() => {
                  setScope('all');
                  setSelected('');
                }}
              />
              {activeRuns.map(runItem)}
              {ordered.map((row) => (
                <ListItem
                  key={row.id}
                  itemKey={row.id}
                  label={`${row.id === active ? t('선택됨 · ', 'Selected · ') : ''}${rowTitle(row)}`}
                  description={
                    <VStack gap={1}>
                      <Text type="supporting">{when(row)}</Text>
                      <ProgressBar
                        label={sorts[sort]}
                        isLabelHidden
                        value={amount(row)}
                        max={largest}
                        variant="neutral"
                      />
                    </VStack>
                  }
                  endContent={
                    <Text type="supporting" hasTabularNumbers>
                      {shown(row)}
                    </Text>
                  }
                  isSelected={row.id === active}
                  onClick={() => {
                    setScope(row.id === latest ? 'latest' : row.id);
                    setSelected('');
                  }}
                />
              ))}
              {unrecorded.map(runItem)}
            </List>
          )}
        </VStack>
        {currentRun ? (
          <VStack gap={4} style={{ flex: '3 1 calc(var(--spacing-10) * 14)', minWidth: 0 }}>
            <Heading level={3}>{`${started(currentRun)} · ${runTitle(currentRun)}`}</Heading>
            <Text>
              {currentRun.isActive
                ? t(
                    '진행 중입니다. 끝나면 CLI 기록을 다시 읽고, 이 줄은 기록의 토큰과 시간으로 바뀝니다.',
                    'In progress. When it ends the CLI record is read again and this row shows its tokens and time.',
                  )
                : t(
                    '이 실행은 이 대화의 CLI 기록에 없습니다. 다른 에이전트의 리뷰이거나 CLI가 시작되기 전에 실패한 실행일 수 있습니다. 토큰과 응답 시간은 알 수 없습니다.',
                    "This run is not in the conversation's CLI record. It may be another agent's review or a run that failed before the CLI started. Tokens and response time are unknown.",
                  )}
            </Text>
            {renderRun?.(currentRun.id)}
          </VStack>
        ) : (
          <VStack gap={4} style={{ flex: '3 1 calc(var(--spacing-10) * 14)', minWidth: 0 }}>
            <RequestBreakdown
              row={current ?? total}
              title={
                current
                  ? `${when(current)} · ${rowTitle(current)}`
                  : `${t('전체', 'All')} · ${t(`요청 ${rows.length}개`, `${rows.length} requests`)}`
              }
              isRunning={false}
              usageReason={usageReason}
              locale={locale}
              t={t}
            />
            <Heading level={3}>{t('주체별 타임라인', 'Swimlane timeline')}</Heading>
            <HStack gap={3} wrap="wrap" vAlign="end">
              <TextInput
                label={t('도구·스킬·요청 검색', 'Search tools, skills and requests')}
                value={query}
                onChange={setQuery}
              />
              <Button
                label={failed ? t('전체 상태', 'All states') : t('실패만', 'Failures only')}
                variant={failed ? 'primary' : 'secondary'}
                onClick={() => setFailed(!failed)}
              />
            </HStack>
            {evidence.events.length === 0 ? (
              <Text>
                {t(
                  '이 원본에서 도구 실행 기록을 확인할 수 없습니다. 대화를 전송해야 열리는 화면은 아닙니다.',
                  'No tool execution records were available in this source. Sending a message is not required to open this view.',
                )}
              </Text>
            ) : (
              <HStack gap={4} wrap="wrap" vAlign="start" style={{ minWidth: 0 }}>
                <VStack style={{ flex: '3 1 calc(var(--spacing-10) * 14)', minWidth: 0 }}>
                  <Swimlane
                    scope={active}
                    items={scoped}
                    matches={matches}
                    selected={focused?.id ?? ''}
                    onSelect={setSelected}
                    laneTitle={laneTitle}
                    itemLabel={label}
                    statusLabel={status}
                  />
                </VStack>
                {focused && (
                  <VStack
                    gap={2}
                    style={{
                      flex: '1 1 calc(var(--spacing-10) * 7)',
                      minWidth: 0,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    <Heading level={3}>{label(focused)}</Heading>
                    <Text>{status(focused.status)}</Text>
                    {focused.endBeforeStart && <Text>{brokenEndNote(t)}</Text>}
                    {focused.derived ? (
                      <>
                        <Text type="supporting">{derivedSpan(t, focused).note}</Text>
                        <Text type="supporting">
                          {t('시작', 'Start')}: {stamp(focused.start)}
                        </Text>
                        <Text type="supporting">
                          {t('마지막 기록', 'Last record')}: {stamp(focused.end)}
                        </Text>
                      </>
                    ) : (
                      <>
                        <Text type="supporting">
                          {t('관측값 · 원본 기록', 'Observed · native record')}
                        </Text>
                        <Text type="supporting">
                          {t('요청 시각', 'Request time')}: {at(event?.nativeAt ?? null)}
                        </Text>
                        <Text type="supporting">
                          {t('결과 시각', 'Result time')}: {at(event?.endedAt ?? null)}
                        </Text>
                        <Text type="supporting">
                          {t('원본 ID', 'Native ID')}:{' '}
                          {event?.nativeId ?? t('기록되지 않음', 'Not recorded')}
                        </Text>
                        {event?.parentId && (
                          <Text type="supporting">
                            {t('상위 참조', 'Parent reference')}: {event.parentId}
                          </Text>
                        )}
                      </>
                    )}
                    {focused.detail && (
                      <Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                        {focused.detail}
                      </Text>
                    )}
                    {focused.kind === 'skill' && (
                      <Text type="supporting">
                        {t(
                          '스킬 호출 결과는 스킬의 전체 검증 완료를 의미하지 않습니다.',
                          'A skill call result does not certify completion of its full workflow.',
                        )}
                      </Text>
                    )}
                    <Text type="supporting">
                      {t(
                        '토큰: 이 도구 단위로 확인할 수 없음',
                        'Tokens: unavailable at this tool level',
                      )}
                    </Text>
                  </VStack>
                )}
              </HStack>
            )}
          </VStack>
        )}
      </HStack>
    </VStack>
  );
}
