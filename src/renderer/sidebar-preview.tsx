// Adapted from Astryx ai-chat template. Copyright Meta Platforms, Inc. and affiliates.
// Interactive design prototype: synthetic data only; no desktop bridge or Provider calls.
import { useState } from 'react';
import { useLocale } from './locale.js';
import { LanguageSettingsPreview } from './language-settings-preview.js';
import { CommandPalette, CommandPaletteInput } from '@astryxdesign/core/CommandPalette';
import { createStaticSource } from '@astryxdesign/core/Typeahead';
import { sidebarCopy } from './sidebar-preview-copy.js';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes.js';
import { AppShell } from '@astryxdesign/core/AppShell';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { Layout, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import {
  ChatLayout,
  ChatComposer,
  ChatComposerInput,
  ChatMessageList,
  ChatMessage,
  ChatMessageBubble,
} from '@astryxdesign/core/Chat';
import { Text } from '@astryxdesign/core/Text';
import { Heading } from '@astryxdesign/core/Heading';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Grid } from '@astryxdesign/core/Grid';
import { Divider } from '@astryxdesign/core/Divider';
import {
  ArrowPathIcon,
  EllipsisHorizontalIcon,
  FolderIcon,
  ChatBubbleLeftRightIcon,
  PlusIcon,
} from '@heroicons/react/24/outline';
import { productShortName } from './product.js';

type Variant = 'tree' | 'focus' | 'rail' | 'timeline' | 'search';
type Provider = 'claude' | 'codex';
type Project = { id: string; name: string; path: string; initial: string };
type Conversation = {
  id: string;
  project: string;
  day: string;
  title: string;
  provider: Provider;
  time: string;
};
const baseProjects: Project[] = [
  { id: 'brash', name: 'brash', path: '/Projects/brash', initial: 'B' },
  { id: 'auth', name: 'auth-service', path: '/Projects/auth-service', initial: 'A' },
  { id: 'atlas', name: 'atlas-notes', path: '/Projects/atlas-notes', initial: 'N' },
];
const baseDays = [
  { id: '2026-12-01', name: '오늘 · 12월 1일', short: '1', weekday: '화' },
  { id: '2026-11-30', name: '어제 · 11월 30일', short: '30', weekday: '월' },
  { id: '2026-11-29', name: '11월 29일', short: '29', weekday: '일' },
];
const initial: Conversation[] = [
  {
    id: 'login',
    project: 'brash',
    day: '2026-12-01',
    title: '로그인 리다이렉트 정리',
    provider: 'claude',
    time: '14:42',
  },
  {
    id: 'review',
    project: 'brash',
    day: '2026-12-01',
    title: '인증 흐름 교차 리뷰',
    provider: 'codex',
    time: '14:10',
  },
  {
    id: 'diagram',
    project: 'brash',
    day: '2026-12-01',
    title: 'A2UI로 흐름 설명하기',
    provider: 'claude',
    time: '10:20',
  },
  {
    id: 'sidebar',
    project: 'brash',
    day: '2026-11-30',
    title: '세션 탐색 구조',
    provider: 'codex',
    time: '17:05',
  },
  {
    id: 'memory',
    project: 'brash',
    day: '2026-11-29',
    title: '메모리와 용어 연결',
    provider: 'claude',
    time: '11:30',
  },
  {
    id: 'auth-test',
    project: 'auth',
    day: '2026-12-01',
    title: '세션 만료 테스트',
    provider: 'codex',
    time: '13:10',
  },
  {
    id: 'auth-cookie',
    project: 'auth',
    day: '2026-11-30',
    title: '쿠키 정책 검토',
    provider: 'claude',
    time: '16:50',
  },
  {
    id: 'atlas-glossary',
    project: 'atlas',
    day: '2026-12-01',
    title: '도메인 용어 정리',
    provider: 'claude',
    time: '09:40',
  },
  {
    id: 'atlas-review',
    project: 'atlas',
    day: '2026-11-29',
    title: '문서 구조 리뷰',
    provider: 'codex',
    time: '15:00',
  },
];
const expandedProjects: Project[] = [
  ...baseProjects,
  { id: 'api-team-a', name: 'api', path: '/Projects/team-a/api', initial: 'A' },
  { id: 'api-team-b', name: 'api', path: '/Projects/team-b/api', initial: 'A' },
  ...Array.from({ length: 120 }, (_, index) => ({
    id: `project-${index + 1}`,
    name: `project-${String(index + 1).padStart(3, '0')}`,
    path: `/Projects/archive/project-${String(index + 1).padStart(3, '0')}`,
    initial: 'P',
  })),
];
const expandedDays = [
  ...baseDays,
  ...Array.from({ length: 27 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 11, 1 - index - 3));
    const id = date.toISOString().slice(0, 10);
    return {
      id,
      name: id,
      short: String(date.getUTCDate()),
      weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()] ?? '',
    };
  }),
];
const expandedSessions: Conversation[] = [
  ...initial,
  ...Array.from({ length: 300 }, (_, index): Conversation => ({
    id: `brash-large-${index}`,
    project: 'brash',
    day: expandedDays[Math.floor(index / 10)]?.id ?? '2026-12-01',
    title: `Sample task ${String(index + 1).padStart(3, '0')}`,
    provider: index % 2 ? 'codex' : 'claude',
    time: `09:${String(59 - (index % 10)).padStart(2, '0')}`,
  })),
  ...expandedProjects.slice(3).map((project): Conversation => ({
    id: `${project.id}-start`,
    project: project.id,
    day: '2026-12-01',
    title: `Workspace check · ${project.name}`,
    provider: 'codex',
    time: '08:30',
  })),
];
const variants: { id: Variant; label: string; summary: string; tradeoff: string }[] = [
  {
    id: 'tree',
    label: '1 · 프로젝트 트리',
    summary: '여러 프로젝트의 위치를 한눈에.',
    tradeoff: '프로젝트가 많으면 목록이 길어집니다.',
  },
  {
    id: 'focus',
    label: '2 · 한 프로젝트 집중',
    summary: '프로젝트를 바꾸고 날짜별 대화에 집중.',
    tradeoff: '다른 프로젝트의 최근 작업은 전환해야 보입니다.',
  },
  {
    id: 'rail',
    label: '3 · 프로젝트 레일',
    summary: '짧은 프로젝트 버튼으로 빠르게 왕복.',
    tradeoff: '약어에 익숙해져야 하고 목록 폭이 줄어듭니다.',
  },
  {
    id: 'timeline',
    label: '4 · 날짜 타임라인',
    summary: '언제 했는지 기억나는 작업을 찾기.',
    tradeoff: '여러 날짜의 대화를 한 번에 비교하기 어렵습니다.',
  },
  {
    id: 'search',
    label: '5 · 검색 중심 트리',
    summary: '검색한 결과도 프로젝트와 날짜 맥락 안에.',
    tradeoff: '이름을 기억하지 못하면 트리를 펼쳐 찾아야 합니다.',
  },
];
const providerName: Record<Provider, string> = { claude: 'Claude', codex: 'Codex' };
const tabs = ['대화', '산출물', 'Observability', '메모리'];
const isVariant = (value: string): value is Variant => variants.some((item) => item.id === value);

export default function SidebarPreview() {
  const { t } = useLocale();
  const tr = (value: string) => t(value, sidebarCopy[value] ?? value);
  const [variant, setVariant] = useState<Variant>('focus');
  const [comparison, setComparison] = useState(false);
  const projects = comparison ? baseProjects : expandedProjects;
  const days = comparison ? baseDays : expandedDays;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lastActive, setLastActive] = useState<Record<string, string>>({ brash: 'login' });
  const [pageSizes, setPageSizes] = useState<Record<string, number>>({});
  const [mode, setMode] = useState<'light' | 'dark'>('light');
  const [sessions, setSessions] = useState(expandedSessions);
  const [activeId, setActiveId] = useState('login');
  const [projectId, setProjectId] = useState('brash');
  const [dayId, setDayId] = useState('2026-12-01');
  const [filters, setFilters] = useState<Record<string, 'all' | Provider>>({});
  const [searches, setSearches] = useState<Record<string, string>>({});
  const contextKey = comparison ? 'comparison' : projectId;
  const filter = filters[contextKey] ?? 'all';
  const search = searches[contextKey] ?? '';
  const setFilter = (value: 'all' | Provider) =>
    setFilters((previous) => ({ ...previous, [contextKey]: value }));
  const setSearch = (value: string) =>
    setSearches((previous) => ({ ...previous, [contextKey]: value }));
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [rename, setRename] = useState<{ key: string; original: string; kind: string } | null>(
    null,
  );
  const [renameValue, setRenameValue] = useState('');
  const [view, setView] = useState('대화');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draft = drafts[activeId] ?? '';
  const setDraft = (value: string) => setDrafts((previous) => ({ ...previous, [activeId]: value }));
  const [sent, setSent] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('샘플 데이터 · 2026년 12월 1일');
  const [refreshing, setRefreshing] = useState(false);
  const active = sessions.find((item) => item.id === activeId) ?? initial[0];
  const project = projects.find((item) => item.id === projectId) ?? projects[0];
  const direction = variants.find((item) => item.id === variant) ?? variants[0];
  if (!active || !project || !direction) return null;
  const name = (key: string, fallback: string) => aliases[key] ?? tr(fallback);
  const projectLabel = (item: Project) => name(`project:${item.id}`, item.name);
  const groupLabel = (pid: string, day: (typeof days)[number]) =>
    aliases[`day:${pid}:${day.id}`]
      ? `${aliases[`day:${pid}:${day.id}`]} · ${day.id.slice(5)}`
      : tr(day.name);
  const sessionLabel = (item: Conversation) => name(`session:${item.id}`, item.title);
  const selectedProject = projects.find((item) => item.id === active.project) ?? project;
  const selectedDay = days.find((item) => item.id === active.day);
  const visible = sessions.filter((item) => {
    const parent = projects.find((entry) => entry.id === item.project);
    return (
      (comparison
        ? baseProjects.some((original) => original.id === item.project) &&
          !item.id.startsWith('brash-large-')
        : item.project === projectId) &&
      (filter === 'all' || item.provider === filter) &&
      (comparison
        ? `${sessionLabel(item)} ${parent ? projectLabel(parent) : ''} ${parent?.path ?? ''}`
        : sessionLabel(item)
      )
        .toLowerCase()
        .includes(search.toLowerCase())
    );
  });
  const openRename = (key: string, original: string, kind: string) => {
    setRename({ key, original, kind });
    setRenameValue(name(key, original));
  };
  const actions = (key: string, original: string, kind: string) => (
    <DropdownMenu
      renderTrigger={(props) => (
        <IconButton
          {...props}
          label={t(`${name(key, original)} 이름 메뉴`, `${name(key, original)} name menu`)}
          icon={<Icon icon={EllipsisHorizontalIcon} size="sm" />}
          size="sm"
          variant="ghost"
        />
      )}
      hasChevron={false}
      items={[{ label: tr('이름 바꾸기'), onClick: () => openRename(key, original, kind) }]}
    />
  );
  const select = (item: Conversation) => {
    setActiveId(item.id);
    setLastActive((previous) => ({ ...previous, [item.project]: item.id }));
    setProjectId(item.project);
    setDayId(item.day);
    setView('대화');
  };
  const switchProject = (id: string) => {
    if (id === projectId) {
      setPickerOpen(false);
      return;
    }
    const next =
      sessions.find((item) => item.id === lastActive[id] && item.project === id) ??
      sessions.find((item) => item.project === id);
    if (next) select(next);
    setPickerOpen(false);
  };
  const sessionRows = (pid: string, day: string) => {
    const items = visible.filter((item) => item.project === pid && item.day === day);
    const key = `${pid}:${day}`;
    const limit = comparison ? items.length : (pageSizes[key] ?? 8);
    return (
      <>
        {items.slice(0, limit).map((item) => (
          <SideNavItem
            key={item.id}
            label={sessionLabel(item)}
            isSelected={activeId === item.id}
            icon={<Icon icon={ChatBubbleLeftRightIcon} size="sm" />}
            endContent={<Text type="supporting">{providerName[item.provider]}</Text>}
            actions={actions(`session:${item.id}`, item.title, '대화')}
            onClick={() => select(item)}
          />
        ))}
        {items.length > limit && (
          <SideNavItem
            label={t(
              `대화 더 보기 · ${items.length - limit}개 남음`,
              `More conversations · ${items.length - limit} remaining`,
            )}
            onClick={() => setPageSizes((previous) => ({ ...previous, [key]: limit + 8 }))}
          />
        )}
      </>
    );
  };
  const setAllDates = (value: boolean) =>
    setCollapsed((previous) => ({
      ...previous,
      ...Object.fromEntries(
        days
          .filter((day) =>
            visible.some((item) => item.project === projectId && item.day === day.id),
          )
          .map((day) => [`day:${projectId}:${day.id}`, value]),
      ),
    }));
  const dateRows = (pid: string, onlyDay?: string) =>
    days
      .filter(
        (day) =>
          (!onlyDay || onlyDay === day.id) &&
          visible.some((item) => item.project === pid && item.day === day.id),
      )
      .map((day) => {
        const key = `day:${pid}:${day.id}`;
        return (
          <SideNavItem
            key={key}
            label={groupLabel(pid, day)}
            collapsible={
              search
                ? false
                : {
                    isCollapsed:
                      collapsed[key] ??
                      (!comparison && days.findIndex((entry) => entry.id === day.id) > 1),
                    onCollapsedChange: (value) =>
                      setCollapsed((previous) => ({ ...previous, [key]: value })),
                  }
            }
            actions={actions(key, day.name, '날짜 그룹')}
          >
            {sessionRows(pid, day.id)}
          </SideNavItem>
        );
      });
  const projectRows = projects
    .filter((item) => visible.some((entry) => entry.project === item.id))
    .map((item) => {
      const key = `project:${item.id}`;
      return (
        <SideNavItem
          key={key}
          label={projectLabel(item)}
          icon={<Icon icon={FolderIcon} size="sm" />}
          collapsible={{
            isCollapsed: Boolean(collapsed[key]),
            onCollapsedChange: (value) =>
              setCollapsed((previous) => ({ ...previous, [key]: value })),
          }}
          actions={actions(key, item.name, '프로젝트 표시 이름')}
        >
          {dateRows(item.id)}
        </SideNavItem>
      );
    });
  const projectPicker = (
    <Button
      label={t(
        `프로젝트 전환 · ${projectLabel(project)}`,
        `Switch project · ${projectLabel(project)}`,
      )}
      variant="secondary"
      icon={<Icon icon={FolderIcon} size="sm" />}
      onClick={() => setPickerOpen(true)}
    />
  );
  const projectSource = createStaticSource(
    projects.map((item) => ({ id: item.id, label: `${projectLabel(item)} ${item.path}` })),
  );
  const focusHeading = (
    <SideNavSection
      title={projectLabel(project)}
      subtitle={project.path}
      endContent={actions(`project:${project.id}`, project.name, '프로젝트 표시 이름')}
      children={null}
    />
  );
  const navContents =
    variant === 'tree' || variant === 'search' ? (
      <SideNavSection
        title={
          search
            ? t(`검색 결과 · ${visible.length}개`, `Results · ${visible.length}`)
            : tr('프로젝트')
        }
      >
        {projectRows}
      </SideNavSection>
    ) : variant === 'rail' ? (
      <HStack gap={1} vAlign="start" hAlign="start" width="100%" style={{ minWidth: 0 }}>
        <VStack gap={2} padding={2} width={48} style={{ flexShrink: 0 }}>
          {projects.map((item) => (
            <Button
              key={item.id}
              label={item.initial}
              aria-label={t(`${projectLabel(item)} 프로젝트`, `${projectLabel(item)} project`)}
              variant={project.id === item.id ? 'primary' : 'ghost'}
              size="sm"
              onClick={() => {
                switchProject(item.id);
              }}
            />
          ))}
        </VStack>
        <VStack style={{ minWidth: 0, flex: 1 }}>
          {focusHeading}
          {dateRows(project.id)}
        </VStack>
      </HStack>
    ) : variant === 'timeline' ? (
      <>
        {focusHeading}
        <VStack gap={3} padding={3}>
          <Text weight="semibold">{tr('최근 작업 날짜')}</Text>
          <Grid columns={3} gap={2}>
            {days.map((day) => (
              <Button
                key={day.id}
                label={`${day.short} ${tr(day.weekday)}`}
                aria-label={t(`${day.name} 선택`, `Select ${tr(day.name)}`)}
                variant={day.id === dayId ? 'primary' : 'secondary'}
                onClick={() => setDayId(day.id)}
              />
            ))}
          </Grid>
          <Text type="supporting">{tr('11월 → 12월 · 선택한 날짜만 표시')}</Text>
        </VStack>
        {dateRows(project.id, dayId)}
        {!visible.some((item) => item.project === project.id && item.day === dayId) && (
          <VStack padding={4}>
            <Text type="supporting">{tr('이 날짜에 일치하는 대화가 없습니다.')}</Text>
          </VStack>
        )}
      </>
    ) : (
      <>
        {focusHeading}
        {dateRows(project.id)}
      </>
    );
  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    setNotice('샘플 목록 확인 중…');
    setTimeout(() => {
      setRefreshing(false);
      setNotice('샘플 목록을 새로 읽었습니다 · 실제 CLI 호출 없음');
    }, 350);
  };
  const sidebar = (
    <SideNav
      resizable={{ defaultWidth: 360, minWidth: 360, maxWidth: 440 }}
      header={
        <SideNavHeading
          heading={productShortName}
          subheading={tr('프로젝트와 대화')}
          headerEndContent={
            <IconButton
              label={tr('목록 새로고침')}
              tooltip={tr('목록 새로고침 · 시뮬레이션')}
              icon={<Icon icon={ArrowPathIcon} size="sm" />}
              variant="ghost"
              size="sm"
              isLoading={refreshing}
              onClick={refresh}
            />
          }
        />
      }
      topContent={
        <VStack gap={3} padding={3}>
          {!comparison || variant === 'focus' || variant === 'timeline' ? projectPicker : null}
          <Button
            label={tr('새 대화')}
            icon={<Icon icon={PlusIcon} size="sm" />}
            onClick={() => {
              const next: Conversation = {
                id: `sample-${sessions.length}`,
                project: projectId,
                day: '2026-12-01',
                title: '새 대화',
                provider: filter === 'all' ? 'claude' : filter,
                time: '15:00',
              };
              setSessions((previous) => [next, ...previous]);
              select(next);
              setNotice('시안 안에 샘플 대화를 추가했습니다.');
            }}
          />
          <TextInput
            label={
              !comparison
                ? t(
                    `${projectLabel(project)}에서 대화 검색`,
                    `Search conversations in ${projectLabel(project)}`,
                  )
                : variant === 'search'
                  ? tr('프로젝트와 대화 찾기')
                  : tr('대화 검색')
            }
            placeholder={
              !comparison
                ? t('전체 대화 제목에서 검색', 'Search all conversation titles')
                : variant === 'search'
                  ? tr('예: 로그인, 인증, 쿠키')
                  : tr('제목 또는 프로젝트')
            }
            value={search}
            onChange={(value) => {
              setSearch(value);
            }}
          />
          <DropdownMenu
            button={{
              label: filter === 'all' ? tr('모든 에이전트') : providerName[filter],
              variant: 'ghost',
              size: 'sm',
            }}
            items={[
              { label: tr('모든 에이전트'), onClick: () => setFilter('all') },
              { label: 'Claude', onClick: () => setFilter('claude') },
              { label: 'Codex', onClick: () => setFilter('codex') },
            ]}
          />
          {!comparison && (
            <VStack gap={2}>
              <HStack gap={2} wrap="wrap">
                <Button
                  label={t('전체 펼치기', 'Expand all')}
                  variant="ghost"
                  size="sm"
                  onClick={() => setAllDates(false)}
                  isDisabled={Boolean(search)}
                />
                <Button
                  label={t('전체 접기', 'Collapse all')}
                  variant="ghost"
                  size="sm"
                  onClick={() => setAllDates(true)}
                  isDisabled={Boolean(search)}
                />
              </HStack>
              <Text type="supporting">
                {t(
                  `${sessions.filter((item) => item.project === projectId).length}개 대화 전체에서 검색 · ${visible.length}개 일치`,
                  `Search all ${sessions.filter((item) => item.project === projectId).length} conversations · ${visible.length} matches`,
                )}
              </Text>
              {(search || filter !== 'all') && (
                <Button
                  label={t('검색·필터 초기화', 'Reset search and filter')}
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                  }}
                />
              )}
              {search && (
                <Text type="supporting">
                  {t(
                    '검색 중에는 일치하는 날짜를 펼칩니다. 지우면 이전 접기 상태로 돌아갑니다.',
                    'Matching dates expand during search. Clearing restores your folded groups.',
                  )}
                </Text>
              )}
            </VStack>
          )}
          {variant === 'search' && !search && (
            <HStack gap={2} wrap="wrap">
              <Button
                label={tr('로그인')}
                variant="ghost"
                size="sm"
                onClick={() => setSearch(tr('로그인'))}
              />
              <Button
                label={tr('리뷰')}
                variant="ghost"
                size="sm"
                onClick={() => setSearch(tr('리뷰'))}
              />
            </HStack>
          )}
        </VStack>
      }
      footer={
        <VStack padding={3} gap={2}>
          <LanguageSettingsPreview />
          <Text type="supporting" role="status">
            {tr(notice)}
          </Text>
          <Text type="supporting">{tr('이름 변경은 이 시안에서만 유지됩니다.')}</Text>
        </VStack>
      }
    >
      {navContents}
      {!visible.length && (
        <VStack padding={4}>
          <Text>{tr('검색 결과가 없습니다.')}</Text>
        </VStack>
      )}
    </SideNav>
  );
  const chat = (
    <ChatLayout
      density="spacious"
      style={{ flex: 1, minHeight: 0 }}
      composer={
        <ChatComposer
          value={draft}
          onChange={setDraft}
          onSubmit={(text) => {
            if (!text.trim()) return;
            setSent((previous) => ({ ...previous, [active.id]: text }));
            setDraft('');
            setNotice('시뮬레이션 응답입니다. 실제 에이전트는 호출하지 않았습니다.');
          }}
          input={<ChatComposerInput label={tr('시안 메시지 입력')} />}
          placeholder={tr('시안에서 메시지를 입력해 보세요')}
          footerActions={
            <Text type="supporting">
              {providerName[active.provider]}
              {tr('· 시뮬레이션')}
            </Text>
          }
        />
      }
    >
      <ChatMessageList align="top" gap={6}>
        <ChatMessage sender="user">
          <ChatMessageBubble>
            <Text>
              {active.id === 'login'
                ? tr('로그인 후 원래 페이지로 돌아가는 흐름을 쉽게 설명해줘.')
                : t(
                    `${sessionLabel(active)} 작업에서 결정한 내용을 다시 알려줘.`,
                    `Remind me what we decided in ${sessionLabel(active)}.`,
                  )}
            </Text>
          </ChatMessageBubble>
        </ChatMessage>
        <ChatMessage
          sender="assistant"
          name={providerName[active.provider]}
          metadata={
            <VStack paddingBlock={3}>
              <Text weight="semibold">{tr('완료 · 예시 응답')}</Text>
            </VStack>
          }
        >
          <ChatMessageBubble variant="ghost">
            <VStack gap={4}>
              <Text>{tr('먼저 이전 작업을 찾아 이어가는 흐름부터 확인해 볼게요.')}</Text>
              <HStack gap={2} wrap="wrap">
                <Text weight="semibold">{tr('프로젝트')}</Text>
                <Text>→</Text>
                <Text weight="semibold">{tr('작업 날짜')}</Text>
                <Text>→</Text>
                <Text weight="semibold">{tr('대화')}</Text>
              </HStack>
              <Text>
                {tr(
                  '왼쪽에서 같은 날짜의 Claude와 Codex 대화를 함께 볼 수 있습니다. 대화 옆 메뉴에서 이름을 바꾸고, 프로젝트와 날짜 그룹도 접어 보세요.',
                )}
              </Text>
              <Button
                label={tr('이 대화 이름 바꾸기')}
                variant="secondary"
                size="sm"
                onClick={() => openRename(`session:${active.id}`, active.title, '대화')}
              />
            </VStack>
          </ChatMessageBubble>
        </ChatMessage>
        {sent[active.id] && (
          <>
            <ChatMessage sender="user">
              <ChatMessageBubble>
                <Text>{sent[active.id]}</Text>
              </ChatMessageBubble>
            </ChatMessage>
            <ChatMessage sender="assistant" name={tr('시안 응답')}>
              <ChatMessageBubble variant="ghost">
                <Text>
                  {tr(
                    '입력한 요청을 이 화면에 표시했습니다. 실제 파일이나 CLI 세션은 바뀌지 않습니다.',
                  )}
                </Text>
              </ChatMessageBubble>
            </ChatMessage>
          </>
        )}
      </ChatMessageList>
    </ChatLayout>
  );
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      <AppShell height="fill" variant="wash" sideNav={sidebar}>
        <Layout
          header={
            <LayoutHeader hasDivider padding={4}>
              <VStack gap={3}>
                <HStack gap={3} hAlign="between" vAlign="center" wrap="wrap">
                  <HStack gap={2} wrap="wrap">
                    {!comparison ? (
                      <Text weight="semibold">
                        {t(
                          'Focus · 많은 프로젝트와 대화',
                          'Focus · Many projects and conversations',
                        )}
                      </Text>
                    ) : (
                      <DropdownMenu
                        button={{ label: tr(direction.label), variant: 'secondary', size: 'sm' }}
                        items={variants.map((item) => ({
                          label: tr(item.label),
                          description: tr(item.summary),
                          onClick: () => setVariant(item.id),
                        }))}
                      />
                    )}
                    <Button
                      label={
                        comparison
                          ? t('Focus 개선안으로', 'Return to revised Focus')
                          : t('이전 5개 시안 비교', 'Previous 5 prototypes')
                      }
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setComparison(!comparison);
                        setVariant(!comparison ? 'tree' : 'focus');
                        switchProject('brash');
                      }}
                    />
                  </HStack>
                  <HStack gap={2}>
                    <Text type="supporting">{tr('인터랙티브 시안 · 실제 실행 없음')}</Text>
                    <Button
                      label={mode === 'light' ? tr('다크 모드') : tr('라이트 모드')}
                      size="sm"
                      variant="ghost"
                      onClick={() => setMode(mode === 'light' ? 'dark' : 'light')}
                    />
                  </HStack>
                </HStack>
                {comparison && (
                  <TabList
                    role="tablist"
                    value={variant}
                    onChange={(value) => {
                      if (isVariant(value)) {
                        setVariant(value);
                      }
                    }}
                    aria-label={tr('사이드바 시안 선택')}
                  >
                    {variants.map((item) => (
                      <Tab
                        key={item.id}
                        value={item.id}
                        label={item.label.split(' · ')[0] ?? item.label}
                        panelId="prototype-content"
                      />
                    ))}
                  </TabList>
                )}
                <Text type="supporting">
                  {comparison ? (
                    <>
                      {tr(direction.summary)} {tr(direction.tradeoff)}
                    </>
                  ) : (
                    t(
                      '125개 프로젝트 · brash 305개 대화 / 30일 · 모두 가상 데이터',
                      '125 projects · 305 brash conversations across 30 dates · Synthetic data',
                    )
                  )}
                </Text>
                <Divider />
                <Text type="supporting">
                  {projectLabel(selectedProject)} /{' '}
                  {selectedDay ? groupLabel(active.project, selectedDay) : active.day} ·{' '}
                  {active.time} · {selectedProject.path}
                </Text>
                <Heading level={1}>{sessionLabel(active)}</Heading>
                <TabList
                  role="tablist"
                  value={view}
                  onChange={setView}
                  aria-label={tr('작업 보기')}
                >
                  {tabs.map((tab) => (
                    <Tab key={tab} value={tab} label={tr(tab)} panelId="prototype-content" />
                  ))}
                </TabList>
              </VStack>
            </LayoutHeader>
          }
          content={
            <LayoutContent padding={0} isScrollable={view !== '대화'}>
              <VStack
                id="prototype-content"
                role="tabpanel"
                aria-label={`${tr(direction.label)} · ${tr(view)}`}
                height="100%"
                style={{ minHeight: 0, minWidth: 0 }}
              >
                {view === '대화' ? (
                  chat
                ) : (
                  <VStack padding={6} gap={4}>
                    <Heading level={2}>
                      {tr(view)}
                      {tr('· 시안')}
                    </Heading>
                    <Text>
                      {view === '산출물'
                        ? tr('선택한 대화에서 만든 HTML·문서를 여는 영역입니다.')
                        : view === 'Observability'
                          ? tr('선택한 대화의 실행 순서와 도구 사용·소요 시간을 보는 영역입니다.')
                          : tr('선택한 프로젝트의 용어와 작업 메모리를 모아 보는 영역입니다.')}
                    </Text>
                    <Text>
                      {tr(
                        '이번 비교의 대상은 왼쪽 세션 탐색입니다. 다른 탭은 위치만 확인하는 예시입니다.',
                      )}
                    </Text>
                    <Button
                      label={tr('대화로 돌아가기')}
                      variant="secondary"
                      onClick={() => setView('대화')}
                    />
                  </VStack>
                )}
              </VStack>
            </LayoutContent>
          }
        />
      </AppShell>
      <CommandPalette
        isOpen={pickerOpen}
        onOpenChange={setPickerOpen}
        value={projectId}
        onValueChange={switchProject}
        label={t('프로젝트 전환', 'Switch project')}
        width={640}
        maxHeight="min(70dvh, 32rem)"
        searchSource={projectSource}
        input={
          <CommandPaletteInput
            label={t('프로젝트 이름 또는 경로 검색', 'Search project name or path')}
            placeholder={t('예: api, team-b, project-120', 'Try: api, team-b, project-120')}
          />
        }
        renderItem={(item) => {
          const entry = projects.find((candidate) => candidate.id === item.id);
          return (
            <VStack gap={1}>
              <Text weight="semibold">{entry ? projectLabel(entry) : item.label}</Text>
              <Text type="supporting">{entry?.path ?? ''}</Text>
            </VStack>
          );
        }}
        emptySearchText={t('일치하는 프로젝트가 없습니다.', 'No matching projects.')}
        footer={
          <VStack padding={3}>
            <Text type="supporting">
              {t(
                `${projects.length}개 프로젝트 이름·경로 검색 · ↑↓ 이동 · Enter 선택 · Esc 닫기`,
                `Search ${projects.length} project names and paths · ↑↓ navigate · Enter select · Esc close`,
              )}
            </Text>
          </VStack>
        }
      />
      <Dialog
        isOpen={rename !== null}
        onOpenChange={(open) => {
          if (!open) setRename(null);
        }}
        purpose="form"
        padding={6}
      >
        <DialogHeader
          title={t(`${rename?.kind ?? ''} 이름 바꾸기`, `Rename ${tr(rename?.kind ?? '')}`)}
          onOpenChange={(open) => {
            if (!open) setRename(null);
          }}
        />
        <VStack paddingBlock={4} gap={4}>
          <TextInput label={tr('표시 이름')} value={renameValue} onChange={setRenameValue} />
          <Text type="supporting">
            {tr('실제 디렉터리·날짜·원본 CLI 세션 이름은 변경하지 않습니다.')}
          </Text>
          <HStack gap={3}>
            <Button
              label={tr('저장')}
              isDisabled={!renameValue.trim()}
              onClick={() => {
                if (!rename || !renameValue.trim()) return;
                setAliases((previous) => ({ ...previous, [rename.key]: renameValue.trim() }));
                setNotice('표시 이름을 변경했습니다 · 시안 안에서만 적용');
                setRename(null);
              }}
            />
            <Button label={tr('취소')} variant="secondary" onClick={() => setRename(null)} />
          </HStack>
        </VStack>
      </Dialog>
    </Theme>
  );
}
