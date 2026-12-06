import { useEffect, useMemo, useRef, useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Card } from '@astryxdesign/core/Card';
import { Button } from '@astryxdesign/core/Button';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import type { DesktopBridge } from '../contracts/desktop.js';
import type { HandoffSource } from '../contracts/handoff.js';
import type { HistoryEvidence } from '../contracts/history-evidence.js';
import { elapsed, requestLinks, requestRows, tokenCount } from './request-model.js';
import type { AgentRow, RequestRow, TokenSum, Tokens } from './request-model.js';

type Translate = (korean: string, english: string) => string;
type Locale = 'ko' | 'en';

/** Why a conversation's tokens are unknown. */
export const usageGap = (t: Translate, provider: string) =>
  provider === 'codex'
    ? t('Codex 기록에 요청별 사용량이 없음', 'Codex records hold no usage per request')
    : t(
        '전체 원본 기록을 읽지 못해 사용량을 알 수 없음',
        'Usage is unknown because the complete native record could not be read',
      );

export function tokenText(t: Translate, locale: Locale, tokens: Tokens, key: keyof TokenSum) {
  if (tokens.unknown === 'all') return t('알 수 없음', 'Unknown');
  const shown = tokenCount(tokens[key], locale);
  return tokens.unknown === 'some'
    ? t(`${shown} 이상 · 일부 알 수 없음`, `${shown}+ · partly unknown`)
    : shown;
}
const timeText = (t: Translate, locale: Locale, ms: number | null) =>
  ms === null ? t('알 수 없음', 'Unknown') : elapsed(ms, locale);

/** A labelled bar whose length is the value against the largest in its group. */
function Bar({
  label,
  value,
  max,
  text,
}: {
  label: string;
  value: number;
  max: number;
  text: string;
}) {
  return (
    <VStack gap={1} style={{ minWidth: 0 }}>
      <HStack gap={2} hAlign="between" vAlign="center">
        <Text type="supporting">{label}</Text>
        <Text type="supporting" hasTabularNumbers>
          {text}
        </Text>
      </HStack>
      <ProgressBar
        label={label}
        isLabelHidden
        value={value}
        max={Math.max(1, max)}
        variant="neutral"
      />
    </VStack>
  );
}

function agentTokens(t: Translate, locale: Locale, agent: AgentRow) {
  if (!agent.tokens) return t('알 수 없음', 'Unknown');
  const pair = `${tokenCount(agent.tokens.total, locale)} (${tokenCount(agent.tokens.fresh, locale)})`;
  return agent.partial ? t(`${pair} 이상`, `${pair}+`) : pair;
}

/** The selected request's (or the whole conversation's) time and token breakdown. */
export function RequestBreakdown({
  row,
  title,
  isRunning,
  usageReason,
  locale,
  t,
}: {
  row: RequestRow;
  title: string;
  isRunning: boolean;
  /** Set when the record has no usage: the reason replaces the token breakdown. */
  usageReason: string;
  locale: Locale;
  t: Translate;
}) {
  const observed = t('관측', 'observed');
  const agentName = (agent: AgentRow) =>
    agent.agentId
      ? `${agent.name} · ${observed}`
      : `${agent.name || t('이름 없음', 'Unnamed')} · ${t('연결 기록 없음', 'No link recorded')}`;
  const times = [
    ...(row.outside === null
      ? []
      : [
          {
            label: `${t('도구 밖 시간 (모델 생성 등)', 'Outside tools (model generation and more)')} · ${t('계산', 'derived')}`,
            value: row.outside,
          },
        ]),
    ...row.names.map((name) => ({
      label: `${name.name} · ${observed}${name.open ? ` · ${t(`끝 없음 ${name.open}건`, `${name.open} without an end`)}` : ''}`,
      value: name.time,
    })),
  ];
  const timeMax = Math.max(0, ...times.map((item) => item.value));
  const agentMax = Math.max(0, ...row.agents.map((agent) => agent.duration ?? 0));
  const shownAgents = row.id === 'all' ? row.agents.slice(0, 10) : row.agents;
  const otherAgents = row.agents.slice(shownAgents.length);
  const otherTokens = otherAgents.reduce(
    (all, agent) => ({
      total: all.total + (agent.tokens?.total ?? 0),
      fresh: all.fresh + (agent.tokens?.fresh ?? 0),
      unknown: all.unknown || !agent.tokens || agent.partial,
    }),
    { total: 0, fresh: 0, unknown: false },
  );
  const tokenRows = [
    ...(row.main
      ? [
          {
            label: `${t(`본 대화 · 모델 호출 ${row.calls ?? 0}회`, `Main conversation · ${row.calls ?? 0} model calls`)} · ${observed}`,
            value: row.main.total,
            text: `${tokenCount(row.main.total, locale)} (${tokenCount(row.main.fresh, locale)})${row.mainPartial ? t(' 이상', '+') : ''}`,
          },
        ]
      : []),
    ...shownAgents.map((agent) => ({
      key: agent.toolId,
      label: `${t('서브에이전트', 'Sub-agent')} · ${agentName(agent)}`,
      value: agent.tokens?.total ?? 0,
      text: agentTokens(t, locale, agent),
    })),
    ...(otherAgents.length
      ? [
          {
            label: t(`그 외 ${otherAgents.length}개`, `${otherAgents.length} more`),
            value: otherTokens.total,
            text: `${tokenCount(otherTokens.total, locale)} (${tokenCount(otherTokens.fresh, locale)})${otherTokens.unknown ? t(' 이상', '+') : ''}`,
          },
        ]
      : []),
  ];
  const tokenMax = Math.max(0, ...tokenRows.map((item) => item.value));
  // Partly known: the largest known run after the response is a lower bound.
  const afterUnknown = row.agents.some((agent) => agent.after === null);
  const afterText = !row.agents.length
    ? t('서브에이전트 없음', 'No sub-agents')
    : row.id === 'all'
      ? t(
          `서브에이전트 ${row.agents.length}개 · 요청별로 확인`,
          `${row.agents.length} sub-agents · see each request`,
        )
      : row.after
        ? t(
            `응답 뒤 서브에이전트가 ${elapsed(row.after, locale)}${afterUnknown ? ' 이상' : ''} 더 실행`,
            `Sub-agents ran ${elapsed(row.after, locale)}${afterUnknown ? '+' : ''} after the response`,
          )
        : afterUnknown
          ? t('응답 뒤 실행 시간 알 수 없음', 'Time after the response unknown')
          : t('응답 뒤 실행 없음', 'Nothing ran after the response');
  return (
    <VStack gap={4} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <Heading level={3}>{title}</Heading>
      <HStack gap={3} wrap="wrap" vAlign="stretch">
        <Card padding={3} variant="muted">
          <VStack gap={1}>
            <Text type="supporting">{t('총 토큰 (새 토큰)', 'Total tokens (new tokens)')}</Text>
            <Text weight="semibold" size="lg">
              {tokenText(t, locale, row.tokens, 'total')}
            </Text>
            <Text type="supporting">
              {usageReason || `${t('새', 'New')} ${tokenText(t, locale, row.tokens, 'fresh')}`}
            </Text>
          </VStack>
        </Card>
        <Card padding={3} variant="muted">
          <VStack gap={1}>
            <Text type="supporting">
              {row.id === 'all'
                ? t('응답 시간 합 · 계산', 'Total response time · derived')
                : t('응답 시간 · 계산', 'Response time · derived')}
            </Text>
            <Text weight="semibold" size="lg">
              {isRunning
                ? `${t('진행 중', 'In progress')} · ${timeText(t, locale, row.response)}`
                : timeText(t, locale, row.response)}
            </Text>
            <Text type="supporting">{afterText}</Text>
          </VStack>
        </Card>
        <Card padding={3} variant="muted">
          <VStack gap={1}>
            <Text type="supporting">
              {t('모델 호출 · 도구 · 실패', 'Model calls · tools · failures')}
            </Text>
            <Text weight="semibold" size="lg">
              {`${row.calls ?? t('알 수 없음', 'Unknown')} · ${row.tools} · ${row.failures}`}
            </Text>
            <Text type="supporting">
              {row.failures
                ? t(`실패 ${row.failures}건 있음`, `${row.failures} failed`)
                : t('실패 없음', 'No failures')}
            </Text>
          </VStack>
        </Card>
      </HStack>
      <HStack gap={6} wrap="wrap" vAlign="start">
        <VStack gap={2} style={{ flex: '1 1 calc(var(--spacing-10) * 6)', minWidth: 0 }}>
          <Text weight="semibold">{t('시간 · 응답 구간 안', 'Time · inside the response')}</Text>
          {times.length ? (
            times.map((item) => (
              <Bar
                key={item.label}
                label={item.label}
                value={item.value}
                max={timeMax}
                text={elapsed(item.value, locale)}
              />
            ))
          ) : (
            <Text type="supporting">{t('기록된 시간이 없습니다.', 'No recorded time.')}</Text>
          )}
          {row.agents.length > 0 && (
            <>
              <Text weight="semibold">
                {t(
                  '시간 · 서브에이전트 (응답 시간에 더하지 않음)',
                  'Time · sub-agents (not added to the response time)',
                )}
              </Text>
              {shownAgents.map((agent) => (
                <Bar
                  key={agent.toolId}
                  label={agentName(agent)}
                  value={agent.duration ?? 0}
                  max={agentMax}
                  text={timeText(t, locale, agent.duration)}
                />
              ))}
            </>
          )}
        </VStack>
        <VStack gap={2} style={{ flex: '1 1 calc(var(--spacing-10) * 6)', minWidth: 0 }}>
          <Text weight="semibold">{t('토큰 · 총 (새)', 'Tokens · total (new)')}</Text>
          {usageReason ? (
            <Text type="supporting">{usageReason}</Text>
          ) : (
            <>
              {tokenRows.map((item) => (
                <Bar
                  key={'key' in item ? item.key : item.label}
                  label={item.label}
                  value={item.value}
                  max={tokenMax}
                  text={item.text}
                />
              ))}
              <Text type="supporting">
                {t(
                  '도구·스킬별 토큰은 기록에 없어서 보이지 않습니다.',
                  'Tokens per tool or skill are not in the record, so none are shown.',
                )}
              </Text>
            </>
          )}
        </VStack>
      </HStack>
    </VStack>
  );
}

/**
 * A conversation's request rows for the chat's summary lines. The evidence is read when the conversation
 * opens and whenever `trigger` changes (a run ended, a new request appeared, a refresh), at most once every
 * 30 seconds; never on the timeline's 2-second refresh. A failed read is said in words and retried after
 * 5, 10, 20 then every 30 seconds, keeping the values read before.
 */
export function useRequestRows(
  bridge: DesktopBridge | undefined,
  source: HandoffSource | null,
  provider: string,
  trigger: string,
) {
  const [state, setState] = useState<{
    key: string;
    evidence: HistoryEvidence | null;
    failed: boolean;
  } | null>(null);
  const last = useRef({ key: '', at: 0 });
  const kind = source?.kind ?? null;
  const id = source?.id ?? '';
  const native = source?.kind === 'history' ? source.provider : null;
  const key = kind ? `${kind}:${native ?? ''}:${id}` : '';
  useEffect(() => {
    if (!bridge || !key) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 5000;
    const read = () => {
      last.current = { key, at: Date.now() };
      void (native ? bridge.historyInspect(native, id) : bridge.appInspect(id)).then(
        (evidence) => {
          if (active) setState({ key, evidence, failed: false });
        },
        () => {
          if (!active) return;
          setState((previous) => ({
            key,
            evidence: previous?.key === key ? previous.evidence : null,
            failed: true,
          }));
          // The next trigger reads at once; meanwhile retry, backing off.
          last.current = { key, at: 0 };
          timer = setTimeout(read, delay);
          delay = Math.min(30000, delay * 2);
        },
      );
    };
    const wait = last.current.key === key ? Math.max(0, last.current.at + 30000 - Date.now()) : 0;
    timer = setTimeout(read, wait);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [bridge, key, native, id, trigger]);
  const current = state?.key === key ? state : null;
  const evidence = current?.evidence ?? null;
  const failure: Failure = !current?.failed ? 'none' : evidence ? 'stale' : 'failed';
  const links = useMemo(() => {
    if (!evidence) return null;
    const { rows } = requestRows(evidence.events, evidence.usage, provider);
    return {
      hasUsage: evidence.usage !== undefined,
      ...requestLinks(evidence.events, evidence.usage, rows, provider),
    };
  }, [evidence, provider]);
  if (links) return { ...links, failure };
  if (failure === 'none') return null;
  return { hasUsage: false, message: () => null, run: () => null, failure };
}
/** `stale`: the last read failed, so the values are from the read before; `failed`: none were read. */
type Failure = 'none' | 'stale' | 'failed';

/** "토큰 N (새 M) · 응답 T · Observability에서 보기" under an answer. */
export function RequestSummaryLine({
  row,
  isRunning,
  hasUsage,
  failure,
  locale,
  t,
  onOpen,
}: {
  row: RequestRow | null;
  isRunning: boolean;
  hasUsage: boolean;
  failure: Failure;
  locale: Locale;
  t: Translate;
  onOpen: () => void;
}) {
  const tokens =
    !row || !hasUsage || row.tokens.unknown === 'all'
      ? row || !isRunning
        ? t('토큰 알 수 없음', 'Tokens unknown')
        : ''
      : t(
          `토큰 ${tokenText(t, locale, row.tokens, 'total')} (새 ${tokenText(t, locale, row.tokens, 'fresh')})`,
          `Tokens ${tokenText(t, locale, row.tokens, 'total')} (new ${tokenText(t, locale, row.tokens, 'fresh')})`,
        );
  const time = isRunning
    ? t('진행 중', 'In progress')
    : `${t('응답', 'Response')} ${timeText(t, locale, row?.response ?? null)}`;
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Text type="supporting" hasTabularNumbers>
        {failure !== 'none' && !row
          ? [t('요약을 읽지 못했습니다', 'Could not read the summary'), isRunning ? time : '']
              .filter(Boolean)
              .join(' · ')
          : [
              tokens,
              time,
              failure === 'stale'
                ? t(
                    '이전에 읽은 값 · 다시 읽지 못함',
                    'From the previous read · could not read again',
                  )
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
      </Text>
      <Button
        label={t('Observability에서 보기', 'View in Observability')}
        variant="ghost"
        size="sm"
        onClick={onOpen}
      />
    </HStack>
  );
}
