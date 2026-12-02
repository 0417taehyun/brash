import { useMemo, useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import type { HistoryEvidence } from '../contracts/history-evidence.js';
import { historyLaneItems } from './swimlane-model.js';
import type { LaneItem, LaneKind, LaneStatus } from './swimlane-model.js';
import { Swimlane } from './swimlane.js';
export function HistoryObservability({
  evidence,
  locale,
  provider,
}: {
  evidence: HistoryEvidence;
  locale: 'ko' | 'en';
  provider: string;
}) {
  const t = (ko: string, en: string) => (locale === 'ko' ? ko : en);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState('latest');
  const { scopes, items } = useMemo(
    () => historyLaneItems(evidence.events, provider),
    [evidence.events, provider],
  );
  const active = scope === 'latest' ? (scopes[0]?.id ?? 'all') : scope;
  const scoped = active === 'all' ? items : items.filter((item) => item.scope === active);
  const nativeIds = new Map(evidence.events.map((event) => [event.id, event.nativeId]));
  const search = query.trim().normalize('NFKC').toLocaleLowerCase(locale);
  const matches = (item: LaneItem) =>
    (!failed || item.status === 'failed') &&
    (!search ||
      `${item.label} ${item.detail} ${item.id} ${nativeIds.get(item.id) ?? ''} ${item.lane}`
        .normalize('NFKC')
        .toLocaleLowerCase(locale)
        .includes(search));
  const current =
    scoped.find((item) => item.id === selected && matches(item)) ?? scoped.find(matches);
  const event = evidence.events.find((item) => item.id === current?.id);
  const status = (value: LaneStatus) =>
    ({
      requested: t('요청됨 · 결과 없음', 'Requested · no result'),
      completed: t('완료', 'Completed'),
      failed: t('실패', 'Failed'),
      cancelled: t('중단 확인', 'Cancelled'),
      running: t('진행 중', 'Running'),
      waiting: t('응답 대기', 'Waiting'),
      unknown: t('알 수 없음', 'Unknown'),
    })[value];
  const label = (item: LaneItem) =>
    item.kind === 'user'
      ? item.detail.split('\n')[0]?.slice(0, 40) || t('사용자 요청', 'User request')
      : item.derived
        ? t('응답 구간', 'Response span')
        : item.label === 'Tool result'
          ? t('도구 결과', 'Tool result')
          : item.kind === 'skill' && item.detail
            ? `/${item.detail}`
            : item.label;
  const who = provider === 'claude' ? 'Claude' : provider === 'codex' ? 'Codex' : t('앱', 'App');
  const laneTitle = ({ kind }: { kind: LaneKind }) =>
    ({
      user: t('사용자 · 요청', 'User · requests'),
      wait: t('승인·응답 대기', 'Approvals & answers'),
      agent: `${who} · ${t('응답 구간', 'Responses')}`,
      skill: `${who} · ${t('스킬', 'Skills')}`,
      tool: `${who} · ${t('도구', 'Tools')}`,
      host: t('호스트', 'Host'),
    })[kind];
  const stamp = (value: number | null) =>
    value === null ? t('기록되지 않음', 'Not recorded') : new Date(value).toLocaleString(locale);
  const at = (value: string | null) =>
    value ? new Date(value).toLocaleString(locale) : t('기록되지 않음', 'Not recorded');
  return (
    <VStack gap={4} style={{ minWidth: 0 }}>
      <Heading level={2}>{t('주체별 타임라인', 'Swimlane timeline')}</Heading>
      <HStack gap={3} wrap="wrap" vAlign="end">
        <Selector
          label={t('범위', 'Range')}
          value={active}
          width="min(22rem, 100%)"
          options={[
            ...scopes.map((item, index) => ({
              value: item.id,
              label: `${index === 0 ? t('최근 요청', 'Latest request') : t('요청', 'Request')} · ${item.label.slice(0, 40) || item.id}`,
            })),
            { value: 'all', label: t('전체 기록', 'Entire history') },
          ]}
          onChange={(value) => {
            if (value) setScope(value === scopes[0]?.id ? 'latest' : value);
            setSelected('');
          }}
        />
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
              selected={current?.id ?? ''}
              onSelect={setSelected}
              laneTitle={laneTitle}
              itemLabel={label}
              statusLabel={status}
            />
          </VStack>
          {current && (
            <VStack
              gap={2}
              style={{
                flex: '1 1 calc(var(--spacing-10) * 7)',
                minWidth: 0,
                overflowWrap: 'anywhere',
              }}
            >
              <Heading level={3}>{label(current)}</Heading>
              <Text>{status(current.status)}</Text>
              {current.endBeforeStart && (
                <Text>
                  {t(
                    '종료 시각이 시작보다 이릅니다. 원본 기록의 오류로 보고 길이를 그리지 않았습니다.',
                    'The end is recorded before the start. It is treated as a broken record, so no length is drawn.',
                  )}
                </Text>
              )}
              {current.derived ? (
                <>
                  <Text type="supporting">
                    {t(
                      '계산값: 이 요청 시각부터 다음 요청 전 마지막 기록까지의 범위입니다. 실제 처리 시간과 다를 수 있습니다.',
                      'Derived: from this request to the last record before the next request. Actual processing time may differ.',
                    )}
                  </Text>
                  <Text type="supporting">
                    {t('시작', 'Start')}: {stamp(current.start)}
                  </Text>
                  <Text type="supporting">
                    {t('마지막 기록', 'Last record')}: {stamp(current.end)}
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
              {current.detail && (
                <Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {current.detail}
                </Text>
              )}
              {current.kind === 'skill' && (
                <Text type="supporting">
                  {t(
                    '스킬 호출 결과는 스킬의 전체 검증 완료를 의미하지 않습니다.',
                    'A skill call result does not certify completion of its full workflow.',
                  )}
                </Text>
              )}
              <Text type="supporting">
                {t('토큰: 이 도구 단위로 확인할 수 없음', 'Tokens: unavailable at this tool level')}
              </Text>
            </VStack>
          )}
        </HStack>
      )}
    </VStack>
  );
}
