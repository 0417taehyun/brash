// Adapted from Astryx shell-side-nav template. Synthetic workspace only: no IPC or Provider calls.
import { useState } from 'react';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes.js';
import { AppShell } from '@astryxdesign/core/AppShell';
import { SideNav, SideNavHeading, SideNavSection, SideNavItem } from '@astryxdesign/core/SideNav';
import { Layout, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Heading } from '@astryxdesign/core/Heading';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Icon } from '@astryxdesign/core/Icon';
import {
  ArrowsPointingOutIcon,
  ArrowUpIcon,
  BellIcon,
  BeakerIcon,
  CommandLineIcon,
  SparklesIcon,
  Squares2X2Icon,
  RectangleGroupIcon,
  ViewColumnsIcon,
  XMarkIcon,
  PlusIcon,
  Bars3Icon,
  MoonIcon,
  SunIcon,
} from '@heroicons/react/24/outline';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { useLocale } from './locale.js';
import { LanguageSettingsPreview } from './language-settings-preview.js';
import { productShortName } from './product.js';

type WorkState = 'working' | 'queued' | 'completed' | 'failed' | 'waiting' | 'cancelled';
type LayoutMode = 'pair' | 'quad' | 'focus';
type Session = {
  id: string;
  name: string;
  project: string;
  provider: string;
  status: WorkState;
  draft: string;
  messages: string[];
  unread: boolean;
};
type Group = { id: string; name: string; sessions: string[]; layout: LayoutMode; focus: string };
type Notice = { id: number; session: string; status: WorkState };
const initialSessions: Session[] = [
  {
    id: 'brash-implement',
    name: 'Login redirect · implement',
    project: 'brash',
    provider: 'Claude',
    status: 'working',
    draft: '',
    messages: [
      'Request: fix the redirect loop after sign-in.',
      'Sample progress: /dev-flow plan → Read auth.ts.',
    ],
    unread: false,
  },
  {
    id: 'brash-review',
    name: 'Login redirect · review',
    project: 'brash',
    provider: 'Codex',
    status: 'queued',
    draft: '',
    messages: [
      'Waiting for implementation to finish before reviewing artifact v2.',
      'This queued state does not promise same-workspace concurrent execution.',
    ],
    unread: false,
  },
  {
    id: 'auth-test',
    name: 'Session expiry tests',
    project: 'auth-service',
    provider: 'Codex',
    status: 'failed',
    draft: '',
    messages: [
      'Synthetic test attempt: 1 expired-cookie case failed.',
      'The failed attempt remains visible until explicitly retried.',
    ],
    unread: true,
  },
  {
    id: 'docs-update',
    name: 'Update sign-in guide',
    project: 'docs',
    provider: 'Claude',
    status: 'waiting',
    draft: '',
    messages: ['Sample change prepared for sign-in.md.', 'Waiting for approval before editing.'],
    unread: true,
  },
];
const initialGroups: Group[] = [
  {
    id: 'login',
    name: 'Brash 로그인',
    sessions: ['brash-implement', 'brash-review'],
    layout: 'pair',
    focus: 'brash-implement',
  },
  {
    id: 'today',
    name: '오늘 작업',
    sessions: ['brash-implement', 'brash-review', 'auth-test', 'docs-update'],
    layout: 'quad',
    focus: 'auth-test',
  },
];
const symbols: Record<WorkState, string> = {
  working: '◷',
  queued: '⋯',
  completed: '✓',
  failed: '×',
  waiting: 'Ⅱ',
  cancelled: '⊘',
};
const border = 'var(--color-border)';

export default function WorkspacePreview() {
  const { locale, t } = useLocale();
  const [sessions, setSessions] = useState(initialSessions);
  const [groups, setGroups] = useState(initialGroups);
  const [activeId, setActiveId] = useState('login');
  const [collapsed, setCollapsed] = useState(false);
  const [mode, setMode] = useState<'light' | 'dark'>('light');
  const [isManageOpen, setManageOpen] = useState(false);
  const [isDemoOpen, setDemoOpen] = useState(false);
  const [sound, setSound] = useState(false);
  const [pendingSend, setPendingSend] = useState<string | null>(null);
  const [viewHidden, setViewHidden] = useState(false);
  const [soundMessage, setSoundMessage] = useState('');
  const [notices, setNotices] = useState<Notice[]>([
    { id: 1, session: 'auth-test', status: 'failed' },
    { id: 2, session: 'docs-update', status: 'waiting' },
  ]);
  const [isActivityOpen, setActivityOpen] = useState(false);
  const [isGroupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [targetSession, setTargetSession] = useState('auth-test');
  const [eventStatus, setEventStatus] = useState<WorkState>('completed');
  const [announcement, setAnnouncement] = useState('');
  const [groupSequence, setGroupSequence] = useState(3);
  const active = groups.find((group) => group.id === activeId) ?? groups[0];
  const labels: Record<WorkState, string> = {
    working: t('실행 중', 'Working'),
    queued: t('순서 대기', 'Queued'),
    completed: t('완료', 'Completed'),
    failed: t('실패', 'Failed'),
    waiting: t('승인 대기', 'Awaiting approval'),
    cancelled: t('중지됨', 'Stopped'),
  };
  const title = (session: Session) =>
    locale === 'ko'
      ? ({
          'brash-implement': '로그인 리다이렉트 · 구현',
          'brash-review': '로그인 리다이렉트 · 리뷰',
          'auth-test': '세션 만료 테스트',
          'docs-update': '로그인 안내 수정',
        }[session.id] ?? session.name)
      : session.name;
  const displayedIds = (group: Group): string[] =>
    group.layout === 'focus'
      ? group.sessions.filter((id) => id === group.focus).slice(0, 1)
      : group.sessions.slice(0, group.layout === 'quad' ? 4 : 2);
  const shown = active ? displayedIds(active) : [];
  const unseen = sessions.filter((session) => session.unread).length;
  const markSeen = (ids: string[]) =>
    setSessions((current) =>
      current.map((session) =>
        ids.includes(session.id) ? { ...session, unread: false } : session,
      ),
    );
  const updateGroup = (updated: Group) =>
    setGroups((current) => current.map((group) => (group.id === updated.id ? updated : group)));
  const openGroup = (id: string) => {
    const group = groups.find((item) => item.id === id);
    if (!group) return;
    setActiveId(id);
    markSeen(displayedIds(group));
  };
  const changeLayout = (layout: LayoutMode) => {
    if (!active) return;
    const updated = { ...active, layout };
    updateGroup(updated);
    markSeen(displayedIds(updated));
  };
  const showSession = (id: string) => {
    if (!active) return;
    const ids = active.sessions.includes(id)
      ? active.sessions
      : active.sessions.length < 4
        ? [...active.sessions, id]
        : active.sessions.map((item) => (item === active.focus ? id : item));
    const updated = { ...active, sessions: ids, focus: id, layout: 'focus' as const };
    updateGroup(updated);
    markSeen([id]);
    setAnnouncement(
      t(
        '선택한 대화에 집중합니다. 다른 대화는 유지됩니다.',
        'Focused the selected session. Other sessions are retained.',
      ),
    );
  };
  const attachSelected = () => {
    if (!active) return;
    const ids = active.sessions.includes(targetSession)
      ? active.sessions
      : active.sessions.length < 4
        ? [...active.sessions, targetSession]
        : active.sessions.map((id) => (id === active.focus ? targetSession : id));
    const updated: Group = {
      ...active,
      sessions: ids,
      focus: targetSession,
      layout: active.layout === 'focus' ? 'focus' : ids.length > 2 ? 'quad' : active.layout,
    };
    updateGroup(updated);
    markSeen(displayedIds(updated));
    setManageOpen(false);
    setAnnouncement(
      t(
        '선택한 대화를 그룹에 열었습니다. 초안과 실행 상태는 그대로입니다.',
        'Opened the selected session in this group. Drafts and run states are preserved.',
      ),
    );
  };
  const detach = (id: string) => {
    if (!active) return;
    const ids = active.sessions.filter((item) => item !== id);
    updateGroup({
      ...active,
      sessions: ids,
      focus: active.focus === id ? (ids[0] ?? '') : active.focus,
    });
    setAnnouncement(
      t(
        '패널만 닫았습니다. 실행 상태와 초안은 전체 대화 목록에 남아 있습니다.',
        'Pane detached. Its run status and draft remain in All sessions.',
      ),
    );
  };
  const soundTest = async () => {
    if (!sound) return;
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      await context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = 660;
      gain.gain.setValueAtTime(0.035, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.18);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.2);
      oscillator.onended = () => {
        void context?.close().catch(() => undefined);
      };
      setSoundMessage(t('짧은 테스트 소리를 재생했습니다.', 'Played a short test tone.'));
    } catch {
      await context?.close().catch(() => undefined);
      setSoundMessage(
        t(
          '브라우저가 소리를 허용하지 않았습니다. 시각 알림은 유지됩니다.',
          'The browser did not allow sound. Visual notifications remain available.',
        ),
      );
    }
  };
  const simulate = () => {
    if (sessions.find((session) => session.id === targetSession)?.status === eventStatus) {
      setAnnouncement(
        t(
          '동일한 상태 알림은 중복해서 보내지 않습니다.',
          'Repeated notification for the same state is ignored.',
        ),
      );
      return;
    }
    if (sound && !shown.includes(targetSession)) void soundTest();
    setSessions((current) =>
      current.map((session) =>
        session.id === targetSession
          ? { ...session, status: eventStatus, unread: !shown.includes(session.id) }
          : session,
      ),
    );
    setNotices((current) => [
      ...current,
      { id: (current.at(-1)?.id ?? 0) + 1, session: targetSession, status: eventStatus },
    ]);
    setAnnouncement(
      t(
        '가상 상태 알림을 추가했습니다. 실제 실행에는 영향이 없습니다.',
        'Added a simulated status event. No real execution was affected.',
      ),
    );
  };
  const createGroup = () => {
    if (!groupName.trim() || groups.length >= 5) return;
    const id = `group-${groupSequence}`;
    const group: Group = {
      id,
      name: groupName.trim().slice(0, 40),
      sessions: [targetSession],
      focus: targetSession,
      layout: 'focus',
    };
    setGroups((current) => [...current, group]);
    setGroupSequence(groupSequence + 1);
    setActiveId(id);
    markSeen([targetSession]);
    setGroupOpen(false);
    setGroupName('');
  };
  const sendInMock = (id: string, strategy: 'continue' | 'worktree' | 'queue' = 'continue') => {
    setSessions((current) =>
      current.map((session) =>
        session.id === id
          ? {
              ...session,
              messages: [...session.messages, session.draft, `[SIMULATED strategy: ${strategy}]`],
              draft: '',
              status: strategy === 'queue' ? 'queued' : 'working',
            }
          : session,
      ),
    );
    setPendingSend(null);
    setAnnouncement(
      strategy === 'worktree'
        ? t(
            '격리 작업 공간 전략을 시뮬레이션했습니다. 실제 worktree는 만들지 않았습니다.',
            'Simulated an isolated workspace strategy. No real worktree was created.',
          )
        : strategy === 'queue'
          ? t(
              '대기열에 넣은 상태를 시뮬레이션했습니다. 자동 실행하지 않습니다.',
              'Simulated a queued request. It will not automatically execute.',
            )
          : t(
              '기존 작업 공간에서 병렬 진행을 시뮬레이션했습니다. 실제 실행 정책은 바꾸지 않았습니다.',
              'Simulated concurrent work in the existing workspace. Real execution policy is unchanged.',
            ),
    );
  };
  const requestSend = (session: Session) => {
    if (
      sessions.some(
        (other) =>
          other.id !== session.id &&
          other.project === session.project &&
          other.status === 'working',
      )
    )
      setPendingSend(session.id);
    else sendInMock(session.id);
  };
  const pendingSession = sessions.find((session) => session.id === pendingSend);
  const collisions = pendingSession
    ? sessions.filter(
        (session) =>
          session.id !== pendingSession.id &&
          session.project === pendingSession.project &&
          session.status === 'working',
      )
    : [];
  const stopFocused = () =>
    setSessions((current) =>
      current.map((session) =>
        session.id === active?.focus && session.status === 'working'
          ? { ...session, status: 'cancelled' }
          : session,
      ),
    );
  if (viewHidden)
    return (
      <Theme theme={themes[defaultThemeSlug]} mode={mode}>
        <VStack padding={6} gap={5} maxWidth={900}>
          <Text type="supporting">
            {t(
              '화면 닫기 시뮬레이션 · 실제 창은 닫지 않음',
              'CLOSE-VIEW SIMULATION · Actual window stays open',
            )}
          </Text>
          <Heading level={1}>
            {t('화면은 닫혀도 작업은 남습니다.', 'The view closes. The work remains.')}
          </Heading>
          <Text>
            {t(
              '이 시안에서는 대화, 초안, 실행 상태를 메모리에 유지합니다. 실제 백그라운드 실행 서비스는 아직 구현하지 않았습니다.',
              'This mock retains sessions, drafts and run states in memory. A real background execution service is not implemented.',
            )}
          </Text>
          {sessions.map((session) => (
            <HStack key={session.id} gap={3} hAlign="between">
              <Text>
                {symbols[session.status]} {session.project} · {title(session)} ·{' '}
                {labels[session.status]}
              </Text>
              {session.status === 'working' && (
                <Button
                  label={t('백그라운드 완료 시뮬레이션', 'Simulate background completion')}
                  onClick={() => {
                    if (sound) void soundTest();
                    setSessions((current) =>
                      current.map((item) =>
                        item.id === session.id
                          ? { ...item, status: 'completed', unread: true }
                          : item,
                      ),
                    );
                    setNotices((current) => [
                      ...current,
                      {
                        id: (current.at(-1)?.id ?? 0) + 1,
                        session: session.id,
                        status: 'completed',
                      },
                    ]);
                  }}
                />
              )}
            </HStack>
          ))}
          <HStack gap={3} wrap="wrap">
            <Button
              label={t('작업 공간 다시 열기', 'Restore workspace')}
              onClick={() => {
                setViewHidden(false);
                if (active) markSeen(displayedIds(active));
              }}
            />
            <Button
              label={t('집중 실행 중지 · 시안', 'Stop focused run · mock')}
              onClick={stopFocused}
            />
          </HStack>
          <Text type="supporting">
            {t(
              '화면 닫기, 실행 중지, 앱 전체 종료는 별도 동작입니다. 이 시안은 프로세스나 실제 앱 창을 종료하지 않습니다.',
              'Closing a view, stopping a run and quitting the app are separate actions. This mock does not terminate a process or an actual app window.',
            )}
          </Text>
        </VStack>
      </Theme>
    );
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      <AppShell
        height="fill"
        variant="wash"
        sideNav={
          <SideNav
            header={
              <SideNavHeading
                heading={productShortName}
                subheading={t('여러 대화 작업 공간 · 시안', 'Multi-session workspace · mock')}
              />
            }
            collapsible={{
              isCollapsed: collapsed,
              onCollapsedChange: setCollapsed,
              hasButton: true,
            }}
            footer={
              <VStack padding={3} gap={2}>
                <Text type="supporting">{t('가상 대화만 사용', 'Synthetic sessions only')}</Text>
                <LanguageSettingsPreview />
              </VStack>
            }
          >
            <SideNavSection title={t('대화 그룹', 'Session groups')}>
              {groups.map((group) => {
                const count = sessions.filter(
                  (session) => group.sessions.includes(session.id) && session.unread,
                ).length;
                return (
                  <SideNavItem
                    key={group.id}
                    label={`${group.name}${count ? ` · ${count}` : ''}`}
                    isSelected={active?.id === group.id}
                    onClick={() => openGroup(group.id)}
                  />
                );
              })}
            </SideNavSection>
            <SideNavSection
              title={t('전체 대화 · 닫힌 패널 포함', 'All sessions · including detached')}
            >
              {sessions.map((session) => (
                <SideNavItem
                  key={session.id}
                  label={`${symbols[session.status]} ${title(session)}${session.unread ? ' ●' : ''}`}
                  onClick={() => showSession(session.id)}
                />
              ))}
            </SideNavSection>
          </SideNav>
        }
      >
        <Layout
          header={
            <LayoutHeader hasDivider padding={4}>
              <VStack gap={3}>
                <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
                  <HStack gap={2} vAlign="center">
                    <Button
                      size="sm"
                      label={
                        collapsed
                          ? t('사이드바 펼치기', 'Show sidebar')
                          : t('사이드바 접기', 'Hide sidebar')
                      }
                      variant="ghost"
                      icon={<Icon icon={Bars3Icon} />}
                      isIconOnly
                      onClick={() => setCollapsed(!collapsed)}
                    />
                    <Heading level={2}>{t('작업 공간', 'Workspace')}</Heading>
                    <Text type="supporting">
                      {t('로컬 데모 · 가상 대화', 'Local demo · Synthetic sessions')}
                    </Text>
                  </HStack>
                  <HStack gap={2}>
                    <Button
                      size="sm"
                      variant="ghost"
                      label={t('화면 닫기 시안', 'Simulate closing view')}
                      onClick={() => setViewHidden(true)}
                    />
                    <Button
                      size="sm"
                      icon={<Icon icon={BellIcon} size="sm" />}
                      label={`${t('알림', 'Activity')} · ${unseen}`}
                      onClick={() => setActivityOpen(true)}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      label={
                        mode === 'light'
                          ? t('다크 모드', 'Dark mode')
                          : t('라이트 모드', 'Light mode')
                      }
                      icon={<Icon icon={mode === 'light' ? MoonIcon : SunIcon} />}
                      isIconOnly
                      onClick={() => setMode(mode === 'light' ? 'dark' : 'light')}
                    />
                  </HStack>
                </HStack>
                <HStack gap={3} vAlign="center" wrap="wrap">
                  <TabList value={active?.id ?? ''} onChange={openGroup} hasDivider>
                    {groups.map((group) => {
                      const count = sessions.filter(
                        (session) => group.sessions.includes(session.id) && session.unread,
                      ).length;
                      return (
                        <Tab
                          key={group.id}
                          value={group.id}
                          label={`${group.name}${count ? ` · ● ${count}` : ''}`}
                        />
                      );
                    })}
                  </TabList>
                  <Button
                    size="sm"
                    icon={<Icon icon={PlusIcon} size="sm" />}
                    label={t('+ 그룹', '+ Group')}
                    isDisabled={groups.length >= 5}
                    onClick={() => setGroupOpen(true)}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Icon icon={XMarkIcon} size="sm" />}
                    isIconOnly
                    label={t('그룹 닫기', 'Close group')}
                    isDisabled={groups.length <= 1}
                    onClick={() => {
                      if (!active) return;
                      const remaining = groups.filter((group) => group.id !== active.id);
                      setGroups(remaining);
                      const next = remaining[0];
                      if (next) {
                        setActiveId(next.id);
                        markSeen(displayedIds(next));
                      }
                      setAnnouncement(
                        t(
                          '그룹 보기만 닫았습니다. 전체 대화에서 다시 열 수 있습니다.',
                          'Closed the group view. Sessions can be reopened from All sessions.',
                        ),
                      );
                    }}
                  />
                </HStack>
              </VStack>
            </LayoutHeader>
          }
          content={
            <LayoutContent padding={4}>
              <VStack gap={4}>
                <HStack hAlign="between" gap={3} wrap="wrap" vAlign="end">
                  <VStack gap={1}>
                    <Heading level={3}>{active?.name}</Heading>
                    <Text type="supporting">
                      {shown.length}{' '}
                      {t(
                        '개의 대화 · 초안은 대화별로 보관',
                        'sessions · Drafts stay with each conversation',
                      )}
                    </Text>
                  </VStack>
                  <HStack gap={2}>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Icon icon={PlusIcon} size="sm" />}
                      label={t('대화 추가', 'Add session')}
                      onClick={() => setManageOpen(true)}
                    />
                    <Button
                      size="sm"
                      variant={active?.layout === 'pair' ? 'primary' : 'secondary'}
                      icon={<Icon icon={ViewColumnsIcon} size="sm" />}
                      label={t('2분할', '2 panes')}
                      onClick={() => changeLayout('pair')}
                    />
                    <Button
                      size="sm"
                      variant={active?.layout === 'quad' ? 'primary' : 'secondary'}
                      icon={<Icon icon={Squares2X2Icon} size="sm" />}
                      label={t('4분할', '4 panes')}
                      onClick={() => changeLayout('quad')}
                    />
                    <Button
                      size="sm"
                      variant={active?.layout === 'focus' ? 'primary' : 'secondary'}
                      icon={<Icon icon={RectangleGroupIcon} size="sm" />}
                      label={t('집중', 'Focus')}
                      onClick={() => changeLayout('focus')}
                    />
                  </HStack>
                </HStack>

                {active?.layout === 'quad' && (
                  <Text type="supporting">
                    {t(
                      '한눈에 확인하고, 집중 보기에서 이어서 대화하세요.',
                      'Scan every session. Open Focus pane to continue a conversation.',
                    )}
                  </Text>
                )}
                {announcement && (
                  <VStack as="section" role="status">
                    <Text type="supporting">{announcement}</Text>
                  </VStack>
                )}
                <Grid
                  columns={{ minWidth: 370, max: active?.layout === 'focus' ? 1 : 2 }}
                  rowHeight={active?.layout === 'quad' ? 260 : 560}
                  gap={4}
                >
                  {shown.map((id) => {
                    const session = sessions.find((item) => item.id === id);
                    if (!session) return null;
                    return (
                      <VStack
                        key={session.id}
                        gap={0}
                        padding={0}
                        style={{
                          border: `var(--border-width) solid ${active?.focus === id ? 'var(--color-accent)' : border}`,
                          borderRadius: 'var(--radius-container)',
                          background: 'var(--color-background-surface)',
                          minHeight: 0,
                          overflow: 'hidden',
                        }}
                      >
                        <VStack
                          gap={0}
                          padding={0}
                          style={{ borderBlockEnd: `var(--border-width) solid ${border}` }}
                        >
                          <VStack padding={4}>
                            <HStack hAlign="between" vAlign="start" gap={2}>
                              <VStack gap={1} style={{ minWidth: 0 }}>
                                <HStack gap={2} vAlign="center">
                                  <Icon
                                    icon={
                                      session.provider === 'Claude' ? SparklesIcon : CommandLineIcon
                                    }
                                    size="sm"
                                  />
                                  <Text type="supporting">
                                    {session.project} / {session.provider}
                                  </Text>
                                </HStack>
                                <Heading level={3}>{title(session)}</Heading>
                                <Text weight="semibold">
                                  {symbols[session.status]} {labels[session.status]}
                                  {session.unread ? t(' · 새 알림', ' · Unseen') : ''}
                                </Text>
                              </VStack>
                              <HStack gap={1}>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  icon={<Icon icon={ArrowsPointingOutIcon} size="sm" />}
                                  isIconOnly
                                  tooltip={t('집중 보기', 'Focus pane')}
                                  label={t('집중 보기', 'Focus pane')}
                                  onClick={() => {
                                    if (active) {
                                      updateGroup({ ...active, focus: id, layout: 'focus' });
                                      markSeen([id]);
                                    }
                                  }}
                                />
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  icon={<Icon icon={XMarkIcon} size="sm" />}
                                  isIconOnly
                                  tooltip={t('패널 닫기', 'Close pane')}
                                  label={t('패널 닫기', 'Close pane')}
                                  onClick={() => detach(id)}
                                />
                              </HStack>
                            </HStack>
                          </VStack>
                        </VStack>
                        <VStack
                          padding={4}
                          gap={4}
                          minHeight={0}
                          isScrollable
                          style={{ flex: '1 1 auto' }}
                        >
                          {(active?.layout === 'quad'
                            ? session.messages.slice(-2)
                            : session.messages
                          ).map((message, index) => (
                            <Text key={`${index}-${message}`}>{message}</Text>
                          ))}
                        </VStack>
                        {active?.layout === 'quad' ? (
                          <VStack
                            gap={0}
                            padding={0}
                            style={{ borderBlockStart: `var(--border-width) solid ${border}` }}
                          >
                            <VStack padding={3}>
                              <Text type="supporting">
                                {session.draft
                                  ? t(
                                      '● 이 대화에 초안이 저장되어 있습니다.',
                                      '● Draft saved with this session.',
                                    )
                                  : t('집중 보기에서 입력', 'Compose in Focus pane')}
                              </Text>
                            </VStack>
                          </VStack>
                        ) : (
                          <VStack
                            gap={0}
                            padding={0}
                            style={{ borderBlockStart: `var(--border-width) solid ${border}` }}
                          >
                            <VStack gap={3} padding={4}>
                              <TextArea
                                label={t('초안 · 이 대화에 보관', 'Draft · kept with this session')}
                                isLabelHidden
                                placeholder={t(
                                  `${session.provider}에게 요청하세요…`,
                                  `Message ${session.provider}…`,
                                )}
                                value={session.draft}
                                onChange={(draft) =>
                                  setSessions((current) =>
                                    current.map((item) =>
                                      item.id === session.id ? { ...item, draft } : item,
                                    ),
                                  )
                                }
                                rows={2}
                              />
                              <HStack hAlign="between" vAlign="center" gap={2}>
                                <Text type="supporting">
                                  {t(
                                    '가상 전송 · 모델 호출 없음',
                                    'Local mock send · No model call',
                                  )}
                                </Text>
                                <Button
                                  size="sm"
                                  icon={<Icon icon={ArrowUpIcon} size="sm" />}
                                  isIconOnly
                                  label={t('시안에 전송', 'Send in mock')}
                                  isDisabled={!session.draft.trim()}
                                  onClick={() => requestSend(session)}
                                />
                              </HStack>
                            </VStack>
                          </VStack>
                        )}
                      </VStack>
                    );
                  })}
                </Grid>
                {!shown.length && (
                  <VStack padding={6} gap={3}>
                    <Heading level={3}>{t('열린 패널이 없습니다.', 'No panes are open.')}</Heading>
                    <Text>
                      {t(
                        '전체 대화 목록에서 다시 열어 보세요. 초안과 실행 상태는 유지됩니다.',
                        'Reopen a session from All sessions. Drafts and run states are retained.',
                      )}
                    </Text>
                  </VStack>
                )}
                <Collapsible
                  isOpen={isDemoOpen}
                  onOpenChange={setDemoOpen}
                  trigger={
                    <HStack gap={2} vAlign="center">
                      <Icon icon={BeakerIcon} size="sm" />
                      <Text>{t('데모 도구 · 상태와 소리', 'Demo tools · Status and sound')}</Text>
                    </HStack>
                  }
                >
                  <VStack gap={4}>
                    <VStack gap={3}>
                      <Heading level={3}>{t('그룹 상태 목록', 'Group status list')}</Heading>
                      {active?.sessions.map((id) => {
                        const session = sessions.find((item) => item.id === id);
                        return session ? (
                          <HStack key={id} hAlign="between" gap={3} wrap="wrap" vAlign="center">
                            <Text>
                              {symbols[session.status]} {session.project} · {session.provider} ·{' '}
                              {title(session)} · {labels[session.status]}{' '}
                              {session.unread ? '●' : ''}
                            </Text>
                            <Button
                              size="sm"
                              variant="ghost"
                              label={`${t('열기', 'Open')} · ${title(session)}`}
                              onClick={() => showSession(id)}
                            />
                          </HStack>
                        ) : null;
                      })}
                    </VStack>
                    <VStack
                      padding={4}
                      gap={3}
                      style={{
                        background: 'var(--color-background-muted)',
                        borderRadius: 'var(--radius-container)',
                      }}
                    >
                      <Heading level={3}>{t('알림 시뮬레이터', 'Notification simulator')}</Heading>
                      <Text type="supporting">
                        {t(
                          '보이지 않는 대화에 완료·실패·승인 대기를 보내서 그룹 알림을 확인해 보세요.',
                          'Send a completion, failure or approval-wait event to a hidden session to see group notifications.',
                        )}
                      </Text>
                      <HStack gap={3} wrap="wrap" vAlign="end">
                        <Selector
                          label={t('알림 대상', 'Notification target')}
                          value={targetSession}
                          onChange={(value) => {
                            if (value) setTargetSession(value);
                          }}
                          options={sessions.map((session) => ({
                            value: session.id,
                            label: `${session.project} · ${session.provider} · ${title(session)}`,
                          }))}
                        />
                        <Selector
                          label={t('가상 상태', 'Simulated status')}
                          value={eventStatus}
                          onChange={(value) => {
                            if (value === 'completed' || value === 'failed' || value === 'waiting')
                              setEventStatus(value);
                          }}
                          options={(['completed', 'failed', 'waiting'] as const).map((status) => ({
                            value: status,
                            label: `${symbols[status]} ${labels[status]}`,
                          }))}
                        />
                        <Button
                          label={t('상태 알림 보내기', 'Simulate event')}
                          onClick={simulate}
                        />
                      </HStack>
                      <HStack gap={3} wrap="wrap" vAlign="center">
                        <Button
                          label={
                            sound ? t('소리 끄기', 'Disable sound') : t('소리 사용', 'Enable sound')
                          }
                          onClick={() => {
                            setSound(!sound);
                            setSoundMessage('');
                          }}
                        />
                        <Button
                          label={t('테스트 소리 재생', 'Play test sound')}
                          isDisabled={!sound}
                          onClick={() => {
                            void soundTest();
                          }}
                        />
                        <Text type="supporting">
                          {t(
                            '기본 무음. 소리를 켜면 숨겨진 대화의 상태 알림 버튼과 테스트 버튼에서만 재생합니다.',
                            'Silent by default. When enabled, a simulated event for a hidden session or the test button plays a tone.',
                          )}
                        </Text>
                      </HStack>
                      {soundMessage && <Text>{soundMessage}</Text>}
                    </VStack>
                    <Text type="supporting">
                      {t(
                        '패널·화면 닫기와 실행 중지는 별도입니다. 같은 프로젝트 실행 전 조율과 화면 닫기 후 실행 유지는 제안 UX이며 실제 실행 정책과 백그라운드 서비스는 바꾸지 않습니다.',
                        'Closing a pane or view is separate from stopping a run. Preflight coordination and background continuity are proposed UX; actual run policy and background services are unchanged.',
                      )}
                    </Text>
                  </VStack>
                </Collapsible>
              </VStack>
            </LayoutContent>
          }
        />
      </AppShell>
      <Dialog isOpen={isManageOpen} onOpenChange={setManageOpen} padding={6}>
        <DialogHeader
          title={t('대화 추가 / 교체', 'Add / replace session')}
          onOpenChange={setManageOpen}
        />{' '}
        <HStack gap={3} wrap="wrap" vAlign="end">
          <Selector
            label={t('대화 추가 / 교체', 'Add / replace session')}
            value={targetSession}
            onChange={(value) => {
              if (value) setTargetSession(value);
            }}
            options={sessions.map((session) => ({
              value: session.id,
              label: `${session.project} · ${session.provider} · ${title(session)}`,
            }))}
          />
          <Button label={t('선택한 대화 열기', 'Open selected session')} onClick={attachSelected} />
          <Text type="supporting">
            {t(
              '그룹당 최대 4개. 가득 차면 집중 중인 패널만 교체합니다.',
              'Up to 4 per group. When full, replace only the focused pane.',
            )}
          </Text>
        </HStack>
      </Dialog>
      <Dialog
        isOpen={pendingSend !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSend(null);
        }}
        padding={6}
      >
        <DialogHeader
          title={t('같은 프로젝트에서 작업 중입니다.', 'Work is active in this project.')}
          onOpenChange={(open) => {
            if (!open) setPendingSend(null);
          }}
        />
        <VStack gap={4}>
          <Text>
            {pendingSession?.project} ·{' '}
            {collisions.map((session) => `${session.provider}: ${title(session)}`).join(', ')}
          </Text>
          <Text>
            {t(
              '같은 프로젝트에서 여러 CLI를 실행할 수 있습니다. 같은 파일 수정은 충돌할 수 있으니 진행 방식을 선택하세요.',
              'Multiple CLI sessions can run in one project. Edits to the same files may conflict; choose how to proceed.',
            )}
          </Text>
          <Text type="supporting">
            {t(
              '아래 선택은 모두 시뮬레이션입니다. 실제 실행, worktree 생성, 대기열 처리는 하지 않습니다.',
              'All choices below are simulated. No real run, worktree or queue is created.',
            )}
          </Text>
          <Button
            label={t('기존 작업 공간에서 계속', 'Continue in existing workspace')}
            onClick={() => {
              if (pendingSend) sendInMock(pendingSend, 'continue');
            }}
          />
          <Button
            label={t('격리 worktree로 진행 · 시안', 'Use isolated worktree · mock')}
            onClick={() => {
              if (pendingSend) sendInMock(pendingSend, 'worktree');
            }}
          />
          <Button
            label={t('현재 실행 뒤에 대기', 'Queue after active run')}
            onClick={() => {
              if (pendingSend) sendInMock(pendingSend, 'queue');
            }}
          />
          <Button
            variant="ghost"
            label={t('취소 · 초안 유지', 'Cancel · keep draft')}
            onClick={() => setPendingSend(null)}
          />
        </VStack>
      </Dialog>
      <Dialog isOpen={isGroupOpen} onOpenChange={setGroupOpen} padding={6}>
        <DialogHeader title={t('새 대화 그룹', 'New session group')} onOpenChange={setGroupOpen} />
        <VStack gap={4}>
          <TextInput
            label={t('그룹 이름', 'Group name')}
            value={groupName}
            onChange={setGroupName}
          />
          <Selector
            label={t('첫 대화', 'First session')}
            value={targetSession}
            onChange={(value) => {
              if (value) setTargetSession(value);
            }}
            options={sessions.map((session) => ({
              value: session.id,
              label: `${session.project} · ${title(session)}`,
            }))}
          />
          <Text type="supporting">
            {t(
              '이 시안에서는 최대 5개 그룹을 만들 수 있습니다.',
              'This mock supports up to 5 groups.',
            )}
          </Text>
          <Button
            label={t('그룹 만들기', 'Create group')}
            isDisabled={!groupName.trim() || groups.length >= 5}
            onClick={createGroup}
          />
        </VStack>
      </Dialog>
      <Dialog isOpen={isActivityOpen} onOpenChange={setActivityOpen} padding={6}>
        <DialogHeader
          title={t('활동 알림', 'Activity notifications')}
          onOpenChange={setActivityOpen}
        />
        <VStack gap={4}>
          <Text type="supporting">
            {t(
              '완료, 실패, 승인 대기는 서로 다른 상태입니다. 패널을 열면 읽음 처리합니다.',
              'Completed, failed and awaiting approval are different states. Opening a pane marks it seen.',
            )}
          </Text>
          {notices.length ? (
            notices
              .slice()
              .reverse()
              .map((notice) => {
                const session = sessions.find((item) => item.id === notice.session);
                return session ? (
                  <HStack key={notice.id} gap={3} hAlign="between" vAlign="center">
                    <Text>
                      {symbols[notice.status]} {session.project} · {title(session)} ·{' '}
                      {labels[notice.status]}
                    </Text>
                    <Button
                      size="sm"
                      label={t('대화 열기', 'Open session')}
                      onClick={() => {
                        showSession(session.id);
                        setActivityOpen(false);
                      }}
                    />
                  </HStack>
                ) : null;
              })
          ) : (
            <Text>
              {t(
                '새 가상 알림이 없습니다. 알림 시뮬레이터를 사용해 보세요.',
                'No simulated events yet. Try the notification simulator.',
              )}
            </Text>
          )}
        </VStack>
      </Dialog>
    </Theme>
  );
}
