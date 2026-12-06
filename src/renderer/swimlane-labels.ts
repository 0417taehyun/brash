import type { Locale } from './locale.js';
import { compactedLabel } from '../contracts/history-evidence.js';
import { afterNoticeLabel } from './swimlane-model.js';
import type { LaneItem, LaneKind, LaneStatus } from './swimlane-model.js';

// Words shared by the history and live timelines, so the two screens cannot drift apart.
type Translate = (korean: string, english: string) => string;

export const laneStatusLabel = (t: Translate) => (status: LaneStatus) =>
  ({
    requested: t('요청됨 · 결과 없음', 'Requested · no result'),
    completed: t('완료', 'Completed'),
    failed: t('실패', 'Failed'),
    cancelled: t('중단 확인', 'Cancelled'),
    running: t('진행 중', 'Running'),
    waiting: t('응답 대기', 'Waiting'),
    unknown: t('알 수 없음', 'Unknown'),
  })[status];

/** Lane titles; only the agent lane differs between the two timelines. */
export const laneTitle = (t: Translate, who: string, agent: string, kind: LaneKind) =>
  ({
    user: t('사용자 · 요청', 'User · requests'),
    wait: t('승인·응답 대기', 'Approvals & answers'),
    agent,
    skill: `${who} · ${t('스킬', 'Skills')}`,
    tool: `${who} · ${t('도구', 'Tools')}`,
    host: t('호스트', 'Host'),
    unknown: t('처음 보는 기록', 'Unseen records'),
  })[kind];

export const providerName = (id: string, fallback: string) =>
  id === 'claude' ? 'Claude' : id === 'codex' ? 'Codex' : fallback;

export const requestLabel = (t: Translate, item: LaneItem) =>
  item.label === compactedLabel
    ? t('압축 후 이어짐', 'Continued after compaction')
    : item.detail.split('\n')[0]?.slice(0, 40) || t('사용자 요청', 'User request');

/** A derived span in history: a request's response, or the work after a background task's notice. */
export const derivedSpan = (t: Translate, item: LaneItem) =>
  item.label === afterNoticeLabel
    ? {
        label: t('알림 뒤 작업', 'After task notice'),
        note: t(
          '계산값: 이 알림(작업 알림이나 다른 대화·에이전트의 메시지)부터 다음 요청이나 알림 전 마지막 기록까지의 범위입니다. 사용자 요청이 아닙니다.',
          'Derived: from this notice (a task notice or a message from another conversation or agent) to the last record before the next request or notice. It is not a user request.',
        ),
      }
    : {
        label: t('응답 구간', 'Response span'),
        note: t(
          '계산값: 이 요청 시각부터 다음 요청이나 알림 전 마지막 기록까지의 범위입니다. 실제 처리 시간과 다를 수 있습니다.',
          'Derived: from this request to the last record before the next request or notice. Actual processing time may differ.',
        ),
      };

/** A message another conversation or agent sent, with its sender when recorded. */
export const peerLabel = (t: Translate, item: LaneItem) =>
  [t('다른 대화·에이전트의 메시지', 'Message from another conversation or agent'), item.label]
    .filter(Boolean)
    .join(' · ');

export const brokenEndNote = (t: Translate) =>
  t(
    '종료 시각이 시작보다 이릅니다. 원본 기록의 오류로 보고 길이를 그리지 않았습니다.',
    'The end is recorded before the start. It is treated as a broken record, so no length is drawn.',
  );

/** Matches when the query appears in the texts, ignoring case and full/half width; empty matches all. */
export function textSearch(query: string, locale: Locale) {
  const search = query.trim().normalize('NFKC').toLocaleLowerCase(locale);
  return (...texts: string[]) =>
    !search || texts.join(' ').normalize('NFKC').toLocaleLowerCase(locale).includes(search);
}

/** The selected item while it still matches, otherwise the first match. */
export const currentItem = (
  items: readonly LaneItem[],
  selected: string,
  matches: (item: LaneItem) => boolean,
) => items.find((item) => item.id === selected && matches(item)) ?? items.find(matches);
