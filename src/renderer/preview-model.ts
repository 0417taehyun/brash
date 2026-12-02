import { productName, productShortName } from './product.js';
export const directions = [
  { id: 'classic', name: '01 · Classic', detail: '대화에 집중 · 필요한 정보는 위 탭에서' },
  { id: 'canvas', name: '02 · Canvas', detail: '대화하면서 오른쪽 산출물을 함께 확인' },
  { id: 'inspector', name: '03 · Inspector', detail: '대화 옆에서 도구 실행과 사용량 확인' },
  { id: 'dock', name: '04 · Timeline', detail: '대화 아래에 접을 수 있는 작업 흐름' },
  { id: 'review', name: '05 · Review', detail: '구현 대화와 다른 에이전트의 리뷰를 나란히' },
] as const;
export type Direction = (typeof directions)[number]['id'];
export type View = 'chat' | 'artifacts' | 'observability' | 'memory';
export type Provider = 'Claude Code' | 'Codex';
export type Review = 'none' | 'running' | 'failed' | 'ready' | 'accepted' | 'rejected' | 'deferred';
export type Message = { sender: 'user' | 'assistant'; text: string };
export type Session = {
  id: string;
  project: string;
  title: string;
  draft: string;
  messages: Message[];
  provider: Provider;
  stage: 'question' | 'built' | 'revised';
  review: Review;
  reviewedVersion: number | null;
  note: string;
  savedNote: string;
  notice: string;
  feedback: string;
  remembered: boolean;
  approval: 'none' | 'requested' | 'allowed' | 'denied';
};
export function createSession(
  id: string,
  project: string,
  title: string,
  question: string,
  answer: string,
): Session {
  return {
    id,
    project,
    title,
    draft: '',
    messages: question
      ? [
          { sender: 'user', text: question },
          { sender: 'assistant', text: answer },
        ]
      : [],
    provider: 'Claude Code',
    stage: 'question',
    review: 'none',
    reviewedVersion: null,
    note: '내일 회의에서 자동 저장 기능 보여주기',
    savedNote: '',
    notice: '',
    feedback: '',
    remembered: false,
    approval: 'none',
  };
}
export const initialSessions: Session[] = [
  createSession(
    'memo',
    'Little Notes',
    '메모장 자동 저장',
    '새로고침하면 메모가 사라져. 작성 중인 내용이 남도록 고쳐줘.',
    '자동 저장을 추가할게요. 다시 열었을 때의 동작만 먼저 정해 주세요.',
  ),
  createSession(
    'search',
    'Little Notes',
    '메모 검색 UX',
    '메모가 많아졌어. 검색 화면을 단순하게 만들고 싶어.',
    '검색어 입력과 최근 메모를 한 화면에 두는 방향을 정리했어요. 어떤 내용을 우선 찾는지 알려 주세요.',
  ),
  createSession(
    productShortName,
    productName,
    '교차 리뷰 설계',
    'Claude Code가 만든 변경을 Codex로 리뷰하고 싶어.',
    '구현과 리뷰를 별도 세션으로 연결하고, 지적을 채택한 뒤에 수정 요청을 따로 보내는 흐름입니다.',
  ),
  createSession(
    'site',
    'Personal Site',
    '소개 페이지 다듬기',
    '소개 문장을 짧고 담백하게 바꿔줘.',
    '“제품을 만들고, 복잡한 문제를 쉽게 설명합니다.”를 초안으로 제안합니다.',
  ),
];
export function opposite(provider: Provider): Provider {
  return provider === 'Claude Code' ? 'Codex' : 'Claude Code';
}
export function version(session: Session): number {
  return session.stage === 'revised' ? 2 : 1;
}
