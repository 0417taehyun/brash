// Adapted from Astryx ai-chat template. Copyright Meta Platforms, Inc. and affiliates.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes.js';
import { AppShell } from '@astryxdesign/core/AppShell';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import {
  Layout,
  LayoutContent,
  LayoutHeader,
  LayoutPanel,
  LayoutFooter,
} from '@astryxdesign/core/Layout';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import {
  ChatLayout,
  ChatMessageList,
  ChatMessage,
  ChatMessageBubble,
  ChatComposer,
  ChatComposerInput,
} from '@astryxdesign/core/Chat';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Icon } from '@astryxdesign/core/Icon';
import { Divider } from '@astryxdesign/core/Divider';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Grid } from '@astryxdesign/core/Grid';
import type { FolderIcon } from '@heroicons/react/24/outline';
import {
  ChatBubbleLeftRightIcon,
  PlusIcon,
  Bars3Icon,
  DocumentTextIcon,
  ChartBarIcon,
  SparklesIcon,
  ArrowRightIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { directions, initialSessions, createSession, opposite, version } from './preview-model.js';
import type { Direction, View, Session } from './preview-model.js';
import { productName, productShortName } from './product.js';

function Small({ children }: { children: ReactNode }) {
  return (
    <Text type="supporting" color="secondary">
      {children}
    </Text>
  );
}
function Glyph({ icon }: { icon: typeof FolderIcon }) {
  return <Icon icon={icon} size="sm" />;
}
const views: { id: View; label: string; icon: typeof FolderIcon }[] = [
  { id: 'chat', label: '대화', icon: ChatBubbleLeftRightIcon },
  { id: 'artifacts', label: '산출물', icon: DocumentTextIcon },
  { id: 'observability', label: 'Observability', icon: ChartBarIcon },
  { id: 'memory', label: '메모리', icon: SparklesIcon },
];

function ReviewPanel({
  session,
  update,
  requestReview,
}: {
  session: Session;
  update: (patch: Partial<Session>) => void;
  requestReview: () => void;
}) {
  const reviewer = opposite(session.provider);
  const current = session.reviewedVersion === version(session);
  return (
    <VStack gap={4}>
      <HStack gap={2} vAlign="center">
        <Glyph icon={ChatBubbleLeftRightIcon} />
        <Text weight="semibold">{reviewer}의 리뷰</Text>
      </HStack>
      <Small>별도 리뷰 세션 · 예시 데이터</Small>
      {session.stage === 'question' ? (
        <Text>구현 예시를 만든 뒤 리뷰를 요청할 수 있어요.</Text>
      ) : (
        <>
          <Text>
            {session.provider} 구현 v{version(session)} → {reviewer} 검토
          </Text>
          {session.review === 'none' && (
            <>
              <Text>다른 에이전트의 검토를 요청해 보세요.</Text>
              <Button label={`${reviewer}로 리뷰 요청`} onClick={requestReview} />
            </>
          )}
          {session.review === 'running' && (
            <>
              <Text role="status">변경 내용을 검토하고 있어요…</Text>
              <Button
                label="리뷰 중단"
                variant="secondary"
                onClick={() => update({ review: 'none' })}
              />
            </>
          )}
          {session.review === 'failed' && (
            <>
              <Text role="alert">리뷰 연결이 끊겼어요. 검토 결과는 아직 없습니다.</Text>
              <Button label="리뷰 다시 시도" onClick={requestReview} />
            </>
          )}
          {session.review !== 'none' &&
            session.review !== 'running' &&
            session.review !== 'failed' && (
              <>
                {!current ? (
                  <>
                    <Text>v1 리뷰입니다. 현재 v2는 다시 검토해야 해요.</Text>
                    <Button label="v2 재리뷰 요청" onClick={requestReview} />
                  </>
                ) : session.stage === 'revised' ? (
                  <>
                    <Text>이 예시에서는 저장 실패 안내까지 확인했어요.</Text>
                    <Small>실제 검증 결과가 아닙니다.</Small>
                  </>
                ) : (
                  <>
                    <Text weight="semibold">저장 실패가 사용자에게 보이지 않아요.</Text>
                    <Small>저장 공간이 부족하면 “저장됨” 표시가 잘못 나타날 수 있어요.</Small>
                    <HStack gap={2} wrap="wrap">
                      {(['accepted', 'deferred', 'rejected'] as const).map((choice, i) => (
                        <Button
                          key={choice}
                          label={['채택', '보류', '기각'][i] ?? choice}
                          variant={session.review === choice ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => update({ review: choice })}
                        />
                      ))}
                    </HStack>
                    {session.review === 'accepted' && (
                      <>
                        <Small>채택했어요. 수정은 아래 요청을 보내면 시작합니다.</Small>
                        <Button
                          label="채택한 내용으로 수정 요청"
                          onClick={() =>
                            update({
                              stage: 'revised',
                              messages: [
                                ...session.messages,
                                { sender: 'user', text: '저장 실패 안내도 추가해줘.' },
                                {
                                  sender: 'assistant',
                                  text: '저장이 실패하면 안내하도록 v2 예시를 수정했어요. 이전 리뷰는 v1 기준이라 재리뷰가 필요합니다.',
                                },
                              ],
                            })
                          }
                        />
                      </>
                    )}
                    {session.review === 'deferred' && (
                      <Small>보류했어요. 아직 수정하지 않았습니다.</Small>
                    )}
                    {session.review === 'rejected' && (
                      <Small>기각했어요. 아직 수정하지 않았습니다.</Small>
                    )}
                  </>
                )}
              </>
            )}
        </>
      )}
    </VStack>
  );
}

function Artifact({
  session,
  update,
}: {
  session: Session;
  update: (patch: Partial<Session>) => void;
}) {
  if (session.id !== 'memo')
    return (
      <VStack gap={4}>
        <Heading level={2}>{session.title}</Heading>
        <Text>이 세션에는 아직 열린 산출물이 없어요.</Text>
        <Small>자동 저장 예시는 왼쪽 Little Notes에서 체험할 수 있습니다.</Small>
      </VStack>
    );
  if (session.stage === 'question')
    return (
      <VStack gap={4}>
        <Heading level={2}>작업할 메모장</Heading>
        <Text>대화에서 “이전 메모 복원”을 선택하면 여기에 결과가 열립니다.</Text>
        <Card padding={4} variant="muted">
          <Text>메모 입력 → 자동 저장 → 다시 열어도 유지</Text>
        </Card>
      </VStack>
    );
  return (
    <VStack gap={4}>
      <HStack hAlign="between" vAlign="center">
        <Heading level={2}>Little Notes</Heading>
        <Small>v{version(session)} · 체험용</Small>
      </HStack>
      <Small>내용을 바꾸고 “메모장 다시 열기”를 눌러 보세요.</Small>
      <TextArea
        label="내 메모"
        value={session.note}
        rows={6}
        onChange={(note) => update({ note, savedNote: note, notice: '예시 저장소에 저장됨' })}
      />
      <Button
        label="메모장 다시 열기"
        variant="secondary"
        onClick={() =>
          update({
            note: session.savedNote,
            notice: '다시 열었어요. 마지막 저장 내용이 유지됩니다.',
          })
        }
      />
      <Text role="status">{session.notice || '예시 저장소에 저장됨'}</Text>
      <Small>이 체험 안에서만 유지됩니다. 브라우저 페이지를 새로고침하면 초기화됩니다.</Small>
    </VStack>
  );
}
function Observability({ session, compact = false }: { session: Session; compact?: boolean }) {
  const built = session.id === 'memo' && session.stage !== 'question';
  return (
    <VStack gap={4}>
      <Heading level={2}>{compact ? '실행 기록' : 'Observability'}</Heading>
      <Small>
        {session.project} / {session.title} · 예시 데이터
      </Small>
      <HStack gap={6} wrap="wrap">
        <VStack gap={1}>
          <Text weight="semibold">{built ? '18초' : '—'}</Text>
          <Small>구현 시간</Small>
        </VStack>
        <VStack gap={1}>
          <Text weight="semibold">{built ? '2,480' : '미보고'}</Text>
          <Small>입력 토큰</Small>
        </VStack>
        <VStack gap={1}>
          <Text weight="semibold">{built ? '620' : '미보고'}</Text>
          <Small>출력 토큰</Small>
        </VStack>
      </HStack>
      <Divider />
      {(built
        ? [
            '00:00  요청 · 자동 저장 기능',
            '00:02  Read · 메모 편집기 확인',
            '00:06  Edit · 저장 동작 추가',
            '00:15  Test · 복원 시나리오 확인',
            '00:18  구현 v1 완료',
          ]
        : ['사용자 요청 수신', '다음 응답을 기다리는 중']
      ).map((line) => (
        <Text key={line}>{line}</Text>
      ))}
      {session.review !== 'none' && (
        <>
          <Divider />
          <Text>
            {opposite(session.provider)} 리뷰 ·{' '}
            {session.review === 'running'
              ? '진행 중'
              : session.review === 'failed'
                ? '연결 실패'
                : `v${session.reviewedVersion ?? 1} 결과 확인`}
          </Text>
          <Small>리뷰 사용량: 미보고</Small>
        </>
      )}
      {session.stage === 'revised' && (
        <Text>수정 v2 완료 · 재검토 {session.reviewedVersion === 2 ? '완료' : '필요'}</Text>
      )}
      {session.feedback && (
        <>
          <Divider />
          <Text>사용자 피드백: {session.feedback}</Text>
        </>
      )}
    </VStack>
  );
}

export default function DesignPreview() {
  const [direction, setDirection] = useState<Direction>('classic');
  const [colorMode, setColorMode] = useState<'light' | 'dark' | 'system'>('system');
  const [sessions, setSessions] = useState(initialSessions);
  const [activeId, setActiveId] = useState('memo');
  const [view, setView] = useState<View>('chat');
  const [search, setSearch] = useState('');
  const [navOpen, setNavOpen] = useState(true);
  const [wide, setWide] = useState(true);
  const [narrow, setNarrow] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [demoTools, setDemoTools] = useState(false);
  const session = sessions.find((item) => item.id === activeId) ?? initialSessions[0];
  useEffect(() => {
    const syncHash = () => {
      const found = directions.find((item) => item.id === window.location.hash.slice(1));
      if (found) {
        setDirection(found.id);
        setView('chat');
        setPanelOpen(true);
      }
    };
    const resize = () => {
      setWide(window.innerWidth >= 1100);
      setNarrow(window.innerWidth < 800);
    };
    syncHash();
    resize();
    window.addEventListener('hashchange', syncHash);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('hashchange', syncHash);
      window.removeEventListener('resize', resize);
    };
  }, []);
  const runningIds = sessions
    .filter((item) => item.review === 'running')
    .map((item) => item.id)
    .join(',');
  useEffect(() => {
    if (!runningIds) return;
    const timer = window.setTimeout(
      () =>
        setSessions((items) =>
          items.map((item) =>
            runningIds.split(',').includes(item.id) && item.review === 'running'
              ? { ...item, review: 'ready', reviewedVersion: version(item) }
              : item,
          ),
        ),
      1200,
    );
    return () => window.clearTimeout(timer);
  }, [runningIds]);
  if (!session) return null;
  const update = (patch: Partial<Session>) =>
    setSessions((items) =>
      items.map((item) => (item.id === session.id ? { ...item, ...patch } : item)),
    );
  const selectSession = (id: string) => {
    setActiveId(id);
    setView('chat');
  };
  const requestReview = () => update({ review: 'running', reviewedVersion: null });
  const startExample = () =>
    update({
      stage: 'built',
      savedNote: session.note,
      messages: [
        ...session.messages,
        { sender: 'user', text: '이전 메모를 복원해줘.' },
        {
          sender: 'assistant',
          text: '자동 저장 예시를 만들었어요. 메모를 바꾸고 다시 열어보세요. 준비되면 다른 에이전트에게 리뷰를 요청할 수 있어요.',
        },
      ],
    });
  const submit = (value: string) => {
    if (!value.trim()) return;
    update({
      draft: '',
      messages: [
        ...session.messages,
        { sender: 'user', text: value.trim() },
        {
          sender: 'assistant',
          text:
            session.id === 'memo'
              ? '입력을 받았어요. 이 시안의 응답은 미리 준비된 예시입니다. 자동 저장 작업은 아래 선택 버튼으로 계속 체험할 수 있어요.'
              : '입력을 받았어요. 이 시안에서는 메시지 전송과 세션 이동을 체험할 수 있습니다. 실제 에이전트 응답은 연결 전입니다.',
        },
      ],
    });
  };
  const newSession = () => {
    const next = createSession(
      `new-${sessions.length}`,
      session.project,
      `새 대화 ${sessions.length - initialSessions.length + 1}`,
      '',
      '',
    );
    setSessions((items) => [...items, next]);
    selectSession(next.id);
  };
  const reviewPanel = (
    <ReviewPanel session={session} update={update} requestReview={requestReview} />
  );
  const artifact = <Artifact session={session} update={update} />;
  const selectedDirection = directions.find((item) => item.id === direction) ?? directions[0];
  const sideMode = direction === 'canvas' || direction === 'inspector' || direction === 'review';
  const showSidePanel = sideMode && panelOpen && wide && view === 'chat';
  const sideLabel =
    direction === 'canvas' ? '산출물' : direction === 'inspector' ? '실행 기록' : '리뷰';
  const sideContent =
    direction === 'canvas' ? (
      artifact
    ) : direction === 'inspector' ? (
      <Observability session={session} compact />
    ) : (
      reviewPanel
    );
  const memory = (
    <VStack gap={4}>
      <Heading level={2}>이 작업에서 남길 기억</Heading>
      <Small>
        {session.project} / {session.title}
      </Small>
      <Text>다음 작업에서도 참고할 피드백을 직접 남겨 보세요.</Text>
      <TextArea
        label="다음 작업에 반영할 피드백"
        value={session.feedback}
        onChange={(feedback) => update({ feedback, remembered: false })}
        rows={3}
      />
      <Button
        label="메모리에 남기기"
        isDisabled={!session.feedback.trim()}
        onClick={() => update({ remembered: true })}
      />
      <Text role="status">
        {session.remembered
          ? `이 세션의 예시 메모리에 기록했어요: ${session.feedback}`
          : '아직 저장하지 않았어요.'}
      </Text>
      <Small>제품의 자동 기억 기능이 아닌 UI 체험입니다.</Small>
    </VStack>
  );
  const chat = (
    <ChatLayout
      density="spacious"
      style={{ flex: 1, minHeight: 0 }}
      composer={
        <ChatComposer
          value={session.draft}
          onChange={(draft) => update({ draft })}
          onSubmit={submit}
          placeholder="무엇을 함께 만들어 볼까요?"
          input={<ChatComposerInput label="메시지 입력" />}
          footerActions={
            <Button
              label={session.provider}
              size="sm"
              variant="ghost"
              isDisabled={session.stage !== 'question'}
              onClick={() => update({ provider: opposite(session.provider) })}
            />
          }
          headerContext={<Small>로컬 CLI 연결 전 · 시안</Small>}
        />
      }
    >
      <ChatMessageList align="top" gap={6}>
        {session.messages.length === 0 && (
          <VStack gap={3} paddingBlock={10}>
            <Heading level={1}>무엇을 함께 만들어 볼까요?</Heading>
            <Text>새 대화를 입력하거나 왼쪽에서 이전 작업을 이어가세요.</Text>
          </VStack>
        )}
        {session.messages.map((message, index) => (
          <ChatMessage
            key={`${session.id}-${index}`}
            sender={message.sender}
            name={message.sender === 'assistant' ? session.provider : undefined}
          >
            <ChatMessageBubble variant={message.sender === 'user' ? 'filled' : 'ghost'}>
              <Text>{message.text}</Text>
            </ChatMessageBubble>
          </ChatMessage>
        ))}
        {session.id === 'memo' && (
          <ChatMessage sender="assistant" name={session.provider}>
            {session.stage === 'question' ? (
              <Card padding={4}>
                <VStack gap={3}>
                  <Text weight="semibold">메모장을 다시 열면?</Text>
                  <Small>이 예시의 첫 선택입니다.</Small>
                  <HStack gap={2} wrap="wrap">
                    <Button label="이전 메모 복원" onClick={startExample} />
                    <Button
                      label="차이를 설명해줘"
                      variant="secondary"
                      onClick={() =>
                        update({
                          messages: [
                            ...session.messages,
                            { sender: 'user', text: '이전 메모 복원은 어떻게 작동해?' },
                            {
                              sender: 'assistant',
                              text: '마지막 작성 내용을 저장했다가 다시 여는 순간 보여줍니다. 새 메모로 시작하면 이전 내용을 별도로 찾아야 하므로, 이 문제에는 이전 메모 복원을 권합니다.',
                            },
                          ],
                        })
                      }
                    />
                  </HStack>
                </VStack>
              </Card>
            ) : (
              <VStack gap={4}>
                <Card padding={4}>
                  <VStack gap={3}>
                    <HStack gap={2} vAlign="center">
                      <Glyph icon={DocumentTextIcon} />
                      <Text weight="semibold">자동 저장 메모장 · v{version(session)}</Text>
                    </HStack>
                    <Small>입력 → 저장 → 복원 흐름을 직접 확인하세요.</Small>
                    <Button
                      label="메모장 열어보기"
                      variant="secondary"
                      onClick={() => {
                        if (direction === 'canvas' && wide) setPanelOpen(true);
                        else setView('artifacts');
                      }}
                    />
                  </VStack>
                </Card>
                {direction !== 'review' || !showSidePanel ? (
                  reviewPanel
                ) : (
                  <Small>리뷰는 오른쪽 패널에서 확인할 수 있어요.</Small>
                )}
              </VStack>
            )}
          </ChatMessage>
        )}
        {session.approval !== 'none' && (
          <ChatMessage sender="assistant" name={session.provider}>
            <Card padding={4}>
              <VStack gap={3}>
                <Text weight="semibold">테스트 명령을 실행해도 될까요?</Text>
                <Small>현재 프로젝트 · npm test · 모의 권한 요청</Small>
                {session.approval === 'requested' ? (
                  <HStack gap={2} wrap="wrap">
                    <Button
                      label="이번 요청 허용"
                      onClick={() => update({ approval: 'allowed' })}
                    />
                    <Button
                      label="거절"
                      variant="secondary"
                      onClick={() => update({ approval: 'denied' })}
                    />
                  </HStack>
                ) : (
                  <Text role="status">
                    {session.approval === 'allowed'
                      ? '허용을 기록했어요. 시안이므로 명령은 실행하지 않습니다.'
                      : '거절했어요. 테스트는 미실행 상태로 남습니다.'}
                  </Text>
                )}
              </VStack>
            </Card>
          </ChatMessage>
        )}
      </ChatMessageList>
    </ChatLayout>
  );
  const dock =
    direction === 'dock' && view === 'chat' ? (
      <LayoutFooter hasDivider padding={3}>
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center">
            <Button
              label={dockOpen ? '작업 흐름 접기' : '작업 흐름 펼치기'}
              variant="ghost"
              size="sm"
              onClick={() => setDockOpen(!dockOpen)}
            />
            <Button
              label="전체 실행 기록"
              size="sm"
              variant="ghost"
              onClick={() => setView('observability')}
            />
          </HStack>
          {dockOpen && (
            <HStack gap={3} wrap="wrap">
              <Text>① 요청 확인 ✓</Text>
              <Glyph icon={ArrowRightIcon} />
              <Text>② 구현 {session.stage === 'question' ? '대기' : '✓'}</Text>
              <Glyph icon={ArrowRightIcon} />
              <Text>
                ③ 교차 리뷰{' '}
                {session.review === 'none'
                  ? '대기'
                  : session.review === 'running'
                    ? '진행 중'
                    : session.review === 'failed'
                      ? '실패'
                      : '결과 확인'}
              </Text>
              <Glyph icon={ArrowRightIcon} />
              <Text>④ 수정 {session.stage === 'revised' ? '✓' : '대기'}</Text>
            </HStack>
          )}
        </VStack>
      </LayoutFooter>
    ) : undefined;
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={colorMode}>
      <AppShell
        height="fill"
        variant="wash"
        banner={
          <VStack gap={1} padding={2}>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Small>시안 비교 · Astryx</Small>
              {directions.map((item) => (
                <Button
                  key={item.id}
                  label={item.name}
                  size="sm"
                  variant={direction === item.id ? 'primary' : 'ghost'}
                  aria-pressed={direction === item.id}
                  onClick={() => {
                    setDirection(item.id);
                    setPanelOpen(true);
                    setView('chat');
                    window.location.hash = item.id;
                  }}
                />
              ))}
            </HStack>
            <Small>{selectedDirection.detail} · 실제 실행 없이 체험하는 예시입니다.</Small>
          </VStack>
        }
        sideNav={
          navOpen || narrow ? (
            <SideNav
              header={
                <SideNavHeading
                  heading={productShortName}
                  subheading={productName}
                  icon={<Glyph icon={SparklesIcon} />}
                />
              }
              topContent={
                <VStack gap={3} padding={3}>
                  <Button
                    label="새 대화"
                    variant="secondary"
                    icon={<Glyph icon={PlusIcon} />}
                    onClick={newSession}
                  />
                  <TextInput
                    label="세션 검색"
                    value={search}
                    onChange={setSearch}
                    placeholder="제목이나 프로젝트 검색"
                  />
                </VStack>
              }
              footer={
                <VStack padding={3} gap={1}>
                  <Small>개인 작업 공간</Small>
                  <Small>Claude Code · Codex</Small>
                </VStack>
              }
            >
              {Array.from(new Set(sessions.map((item) => item.project))).map((project) => (
                <SideNavSection key={project} title={project}>
                  {sessions
                    .filter(
                      (item) =>
                        item.project === project &&
                        `${item.project} ${item.title}`
                          .toLowerCase()
                          .includes(search.toLowerCase()),
                    )
                    .map((item) => (
                      <SideNavItem
                        key={item.id}
                        label={item.title}
                        icon={<Glyph icon={ChatBubbleLeftRightIcon} />}
                        isSelected={item.id === activeId}
                        onClick={() => selectSession(item.id)}
                      />
                    ))}
                </SideNavSection>
              ))}
              {!sessions.some((item) =>
                `${item.project} ${item.title}`.toLowerCase().includes(search.toLowerCase()),
              ) && (
                <VStack padding={4}>
                  <Text>검색 결과가 없어요.</Text>
                </VStack>
              )}
            </SideNav>
          ) : undefined
        }
      >
        <Layout
          header={
            <LayoutHeader hasDivider padding={3}>
              <VStack gap={3}>
                <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
                  <HStack gap={3} vAlign="center">
                    {!narrow && (
                      <Button
                        label={navOpen ? '세션 목록 접기' : '세션 목록 열기'}
                        isIconOnly
                        icon={<Glyph icon={Bars3Icon} />}
                        variant="ghost"
                        onClick={() => setNavOpen(!navOpen)}
                      />
                    )}
                    <VStack gap={1}>
                      <Small>{session.project}</Small>
                      <Heading level={1}>{session.title}</Heading>
                    </VStack>
                  </HStack>
                  <HStack gap={2} vAlign="center">
                    <DropdownMenu
                      button={{
                        label: `화면 · ${{ light: '라이트', dark: '다크', system: '시스템' }[colorMode]}`,
                        size: 'sm',
                        variant: 'ghost',
                      }}
                      items={[
                        { label: '라이트 모드', onClick: () => setColorMode('light') },
                        { label: '다크 모드', onClick: () => setColorMode('dark') },
                        { label: '시스템 설정 따르기', onClick: () => setColorMode('system') },
                      ]}
                    />
                    <Button
                      label="체험 옵션"
                      size="sm"
                      variant="ghost"
                      onClick={() => setDemoTools(!demoTools)}
                    />
                  </HStack>
                </HStack>
                <TabList
                  value={view}
                  onChange={(value) => {
                    const next = views.find((item) => item.id === value);
                    if (next) setView(next.id);
                  }}
                  role="tablist"
                  hasDivider
                >
                  {views.map((item) => (
                    <Tab
                      key={item.id}
                      value={item.id}
                      label={item.label}
                      icon={<Glyph icon={item.icon} />}
                      panelId="session-content"
                    />
                  ))}
                </TabList>
                {demoTools && (
                  <HStack gap={2} wrap="wrap">
                    <Button
                      label="리뷰 연결 실패 체험"
                      size="sm"
                      variant="secondary"
                      isDisabled={session.stage === 'question'}
                      onClick={() => {
                        update({ review: 'failed', reviewedVersion: null });
                        setView('chat');
                      }}
                    />
                    <Button
                      label="권한 요청 체험"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        update({ approval: 'requested' });
                        setView('chat');
                      }}
                    />
                    <Small>모든 결과와 수치는 모의 데이터입니다.</Small>
                  </HStack>
                )}
                {sideMode && view === 'chat' && (wide || direction !== 'review') && (
                  <HStack hAlign="end">
                    <Button
                      label={showSidePanel ? `${sideLabel} 접기` : `${sideLabel} 펼치기`}
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        if (wide) setPanelOpen(!panelOpen);
                        else
                          setView(
                            direction === 'canvas'
                              ? 'artifacts'
                              : direction === 'inspector'
                                ? 'observability'
                                : 'chat',
                          );
                      }}
                    />
                    {!wide && direction === 'review' && (
                      <Small>좁은 화면에서는 대화 안에 리뷰가 표시됩니다.</Small>
                    )}
                  </HStack>
                )}
              </VStack>
            </LayoutHeader>
          }
          content={
            <LayoutContent padding={0} isScrollable={view !== 'chat'}>
              <VStack
                id="session-content"
                role="tabpanel"
                aria-label={views.find((item) => item.id === view)?.label}
                height="100%"
                style={{ minHeight: 0, minWidth: 0 }}
              >
                {view === 'chat' ? (
                  chat
                ) : (
                  <VStack
                    padding={6}
                    gap={6}
                    maxWidth={960}
                    width="100%"
                    style={{ marginInline: 'auto' }}
                  >
                    <Small>
                      {session.project} / {session.title}
                    </Small>
                    {view === 'artifacts' ? (
                      <Grid columns={{ minWidth: 300, max: 2 }} gap={6}>
                        {artifact}
                        <VStack gap={4}>
                          <Heading level={3}>저장 흐름</Heading>
                          <Text>작성 → 예시 저장소 → 다시 열기</Text>
                          <Divider />
                          <Button
                            label="대화로 돌아가기"
                            variant="secondary"
                            onClick={() => setView('chat')}
                          />
                        </VStack>
                      </Grid>
                    ) : view === 'observability' ? (
                      <Observability session={session} />
                    ) : (
                      memory
                    )}
                  </VStack>
                )}
              </VStack>
            </LayoutContent>
          }
          end={
            showSidePanel ? (
              <LayoutPanel width={360} hasDivider padding={5} label={sideLabel}>
                <VStack gap={4}>
                  <HStack hAlign="end">
                    <Button
                      label={`${sideLabel} 닫기`}
                      isIconOnly
                      icon={<Glyph icon={XMarkIcon} />}
                      variant="ghost"
                      onClick={() => setPanelOpen(false)}
                    />
                  </HStack>
                  {sideContent}
                </VStack>
              </LayoutPanel>
            ) : undefined
          }
          footer={dock}
        />
      </AppShell>
    </Theme>
  );
}
