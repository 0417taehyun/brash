import { useEffect, useMemo, useState } from 'react';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { CommandPalette, CommandPaletteInput } from '@astryxdesign/core/CommandPalette';
import { createStaticSource } from '@astryxdesign/core/Typeahead';
import {
  ArrowPathIcon,
  ChatBubbleLeftRightIcon,
  ExclamationTriangleIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  PencilSquareIcon,
} from '@heroicons/react/24/outline';
import type { Session, Provider } from '../contracts/desktop.js';
import type { HistorySession } from '../contracts/history.js';
import type { HandoffSource } from '../contracts/handoff.js';
import type { HistorySource } from './cli-history.js';
import {
  filterNavigation,
  isUnsent,
  navigationDay,
  navigationEntries,
} from './navigation-model.js';
import type { NavigationEntry } from './navigation-model.js';
import { useLocale } from './locale.js';
import { productName, productShortName } from './product.js';

const providers: Provider[] = ['claude', 'codex'];
const names = { claude: 'Claude Code', codex: 'Codex' };
const missingProject = '__unrecorded_project__';
const projectKey = (path: string | null) => path ?? missingProject;
export function ProjectNavigation({
  sessions,
  sources,
  load,
  activeAppId,
  activeHistory,
  onApp,
  onHistory,
  onOpenProject,
  onNewConversation,
  drafted,
  canOpenProject,
  busy,
}: {
  sessions: Session[];
  sources: Record<Provider, HistorySource>;
  load: (provider: Provider, cursor: string | null) => Promise<void>;
  activeAppId: string | null;
  activeHistory: HistorySession | null;
  onApp: (id: string) => void;
  onHistory: (session: HistorySession) => void;
  onOpenProject: () => void;
  onNewConversation: (source: HandoffSource) => void;
  /** Sessions with unsent text in the composer. */
  drafted: string[];
  canOpenProject: boolean;
  busy: boolean;
}) {
  const { locale, t } = useLocale();
  const entries = useMemo(
    () =>
      navigationEntries(
        // An unsent new conversation is listed only while open or holding text, so none pile up.
        sessions.filter(
          (session) =>
            !isUnsent(session) || session.id === activeAppId || drafted.includes(session.id),
        ),
        [
          ...providers.flatMap((provider) => sources[provider].sessions),
          ...(activeHistory &&
          !sources[activeHistory.provider].sessions.some((item) => item.id === activeHistory.id)
            ? [activeHistory]
            : []),
        ],
      ),
    [sessions, sources, activeHistory, activeAppId, drafted],
  );
  const projects = [...new Set(entries.map((entry) => projectKey(entry.projectPath)))];
  const activeEntry = entries.find((entry) =>
    activeHistory
      ? entry.history?.id === activeHistory.id && entry.provider === activeHistory.provider
      : entry.appSessionId === activeAppId,
  );
  const activeProject = activeEntry ? projectKey(activeEntry.projectPath) : null;
  const [chosenProject, setChosenProject] = useState<string | null>(null);
  const currentProject =
    chosenProject && projects.includes(chosenProject)
      ? chosenProject
      : (activeProject ?? projects[0] ?? missingProject);
  useEffect(() => {
    if (activeProject) setChosenProject(activeProject);
  }, [activeProject]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [queries, setQueries] = useState<Record<string, string>>({});
  const [filters, setFilters] = useState<Record<string, Provider | 'all'>>({});
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [lastSelected, setLastSelected] = useState<Record<string, string>>({});
  const query = queries[currentProject] ?? '';
  const provider = filters[currentProject] ?? 'all';
  const path = currentProject === missingProject ? null : currentProject;
  const title = (key: string) =>
    key === missingProject
      ? t('프로젝트 미기록', 'Project not recorded')
      : (key.split(/[\\/]/).filter(Boolean).at(-1) ?? key);
  const visible = filterNavigation(entries, path, query, provider);
  const days = [...new Set(visible.map((entry) => navigationDay(entry.at)))];
  const unsent = new Set(sessions.filter(isUnsent).map((session) => session.id));
  // The project's newest conversation names it; the main process reads the folder itself.
  const anchor =
    path === null
      ? undefined
      : entries.find((entry) => projectKey(entry.projectPath) === currentProject);
  const newSource: HandoffSource | null = anchor?.appSessionId
    ? { kind: 'session', id: anchor.appSessionId }
    : anchor?.history
      ? { kind: 'history', provider: anchor.history.provider, id: anchor.history.id }
      : null;
  const mac = navigator.userAgent.includes('Mac');
  const newLabel = newSource
    ? t(
        `${title(currentProject)}에서 새 대화 (${mac ? '⌘N' : 'Ctrl+N'})`,
        `New conversation in ${title(currentProject)} (${mac ? '⌘N' : 'Ctrl+N'})`,
      )
    : t(
        '경로가 기록된 프로젝트에서만 새 대화를 열 수 있습니다',
        'New conversations need a project with a recorded path',
      );
  const startNew = () => {
    if (newSource && canOpenProject && !busy) onNewConversation(newSource);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(mac ? event.metaKey : event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (event.code !== 'KeyN') return;
      event.preventDefault();
      startNew();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const select = (entry: NavigationEntry) => {
    setLastSelected((previous) => ({ ...previous, [projectKey(entry.projectPath)]: entry.id }));
    if (entry.appSessionId) onApp(entry.appSessionId);
    else if (entry.history) onHistory(entry.history);
  };
  const selectProject = (key: string) => {
    setPickerOpen(false);
    if (key === currentProject) return;
    setChosenProject(key);
    const group = entries.filter((entry) => projectKey(entry.projectPath) === key);
    const entry = group.find((item) => item.id === lastSelected[key]) ?? group[0];
    if (entry) select(entry);
  };
  const source = createStaticSource(
    projects.map((key) => ({
      id: key,
      label: `${title(key)} ${key === missingProject ? '' : key}`,
    })),
  );
  const loading = providers.some((item) => sources[item].status === 'loading');
  const more = providers.filter((item) => sources[item].nextCursor);
  const failed = providers.filter((item) => sources[item].error);
  return (
    <>
      <SideNav
        resizable={{ defaultWidth: 360, minWidth: 320, maxWidth: 440 }}
        collapsible={{ isCollapsed, onCollapsedChange: setIsCollapsed }}
        header={<SideNavHeading heading={productShortName} subheading={productName} />}
        topContent={
          !isCollapsed && (
            <VStack padding={3} gap={2}>
              <HStack gap={1} vAlign="center" hAlign="between">
                <Button
                  label={title(currentProject)}
                  tooltip={t('프로젝트 전환', 'Switch project')}
                  variant="ghost"
                  icon={<Icon icon={FolderOpenIcon} size="sm" />}
                  onClick={() => setPickerOpen(true)}
                />
                <IconButton
                  label={newLabel}
                  tooltip={newLabel}
                  icon={<Icon icon={PencilSquareIcon} />}
                  variant="ghost"
                  size="sm"
                  onClick={startNew}
                  isDisabled={!newSource || !canOpenProject || busy}
                />
              </HStack>
              <HStack gap={2} vAlign="center">
                <TextInput
                  label={t(
                    `${title(currentProject)}에서 대화 검색`,
                    `Search conversations in ${title(currentProject)}`,
                  )}
                  isLabelHidden
                  size="sm"
                  startIcon="search"
                  hasClear
                  value={query}
                  onChange={(value) =>
                    setQueries((previous) => ({ ...previous, [currentProject]: value }))
                  }
                  placeholder={t('불러온 대화 검색', 'Search loaded conversations')}
                />
                <Selector
                  label={t('에이전트', 'Agent')}
                  isLabelHidden
                  size="sm"
                  variant="ghost"
                  value={provider}
                  onChange={(value) => {
                    if (value === 'all' || value === 'claude' || value === 'codex')
                      setFilters((previous) => ({ ...previous, [currentProject]: value }));
                  }}
                  options={[
                    { value: 'all', label: t('전체', 'All') },
                    { value: 'claude', label: 'Claude' },
                    { value: 'codex', label: 'Codex' },
                  ]}
                />
              </HStack>
            </VStack>
          )
        }
      >
        {isCollapsed ? (
          <>
            <SideNavItem
              label={t('프로젝트 전환', 'Switch project')}
              icon={<Icon icon={FolderOpenIcon} size="sm" />}
              onClick={() => setPickerOpen(true)}
            />
            <SideNavItem
              label={newLabel}
              icon={<Icon icon={PencilSquareIcon} size="sm" />}
              onClick={startNew}
              isDisabled={!newSource || !canOpenProject || busy}
            />
          </>
        ) : (
          <>
            <SideNavSection
              title={title(currentProject)}
              subtitle={path ?? t('원본에 경로가 없습니다', 'No path in source')}
            >
              {days.map((day, index) => {
                const key = `${currentProject}:${day}`;
                const group = visible.filter((entry) => navigationDay(entry.at) === day);
                const limit = limits[key] ?? 8;
                return (
                  <SideNavItem
                    key={key}
                    label={new Date(`${day}T12:00:00`).toLocaleDateString(locale, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                    })}
                    collapsible={
                      query.trim()
                        ? false
                        : {
                            isCollapsed: folds[key] ?? index > 1,
                            onCollapsedChange: (value) =>
                              setFolds((previous) => ({ ...previous, [key]: value })),
                          }
                    }
                  >
                    {group.slice(0, limit).map((entry) => (
                      <SideNavItem
                        key={entry.id}
                        label={`${
                          entry.appSessionId && unsent.has(entry.appSessionId)
                            ? `${t('새 대화', 'New conversation')}${drafted.includes(entry.appSessionId) ? t(' · 작성 중', ' · Draft') : ''}`
                            : entry.title
                        }${entry.history?.archived ? t(' · 보관됨', ' · Archived') : ''}${entry.appSessionId ? t(' · 앱', ' · App') : ''}`}
                        icon={<Icon icon={ChatBubbleLeftRightIcon} size="sm" />}
                        endContent={
                          <Text type="supporting">
                            {entry.provider === 'claude' ? 'Claude' : 'Codex'}
                          </Text>
                        }
                        isSelected={activeEntry?.id === entry.id}
                        onClick={() => select(entry)}
                      />
                    ))}
                    {group.length > limit && (
                      <SideNavItem
                        label={t(
                          `대화 더 보기 · ${group.length - limit}개 남음`,
                          `More conversations · ${group.length - limit} remaining`,
                        )}
                        onClick={() => setLimits((previous) => ({ ...previous, [key]: limit + 8 }))}
                      />
                    )}
                  </SideNavItem>
                );
              })}
              {more.length > 0 && (
                <SideNavItem
                  label={t('이전 기록 더 불러오기', 'Load earlier history')}
                  icon={<Icon icon={ArrowPathIcon} size="sm" />}
                  isDisabled={loading}
                  onClick={() => {
                    for (const item of more) void load(item, sources[item].nextCursor);
                  }}
                />
              )}
              {failed.length > 0 && (
                <SideNavItem
                  label={t(
                    `${failed.map((item) => names[item]).join('·')} 기록을 읽지 못했습니다 · 자세히`,
                    `Could not read ${failed.map((item) => names[item]).join(' & ')} history · Details`,
                  )}
                  icon={<Icon icon={ExclamationTriangleIcon} size="sm" />}
                  onClick={() => setPickerOpen(true)}
                />
              )}
              {!visible.length && (
                <VStack padding={3}>
                  <Text type="supporting">
                    {loading
                      ? t('기록을 불러오는 중입니다…', 'Loading history…')
                      : t(
                          '불러온 대화에 일치하는 항목이 없습니다.',
                          'No matching loaded conversations.',
                        )}
                  </Text>
                </VStack>
              )}
            </SideNavSection>
          </>
        )}
      </SideNav>
      <CommandPalette
        isOpen={pickerOpen}
        onOpenChange={setPickerOpen}
        value={currentProject}
        onValueChange={selectProject}
        label={t('프로젝트 전환', 'Switch project')}
        width={640}
        maxHeight="min(70dvh, 32rem)"
        searchSource={source}
        input={
          <CommandPaletteInput
            label={t('프로젝트 이름 또는 경로 검색', 'Search project name or path')}
            placeholder={t('프로젝트 이름 또는 전체 경로', 'Project name or full path')}
          />
        }
        renderItem={(item) => (
          <VStack gap={1}>
            <Text weight="semibold">{title(item.id)}</Text>
            <Text type="supporting">
              {item.id === missingProject ? t('경로 미기록', 'Path not recorded') : item.id}
            </Text>
          </VStack>
        )}
        emptySearchText={t(
          '불러온 프로젝트에 검색 결과가 없습니다.',
          'No matching loaded projects.',
        )}
        footer={
          <VStack padding={3} gap={2}>
            <HStack>
              <Button
                label={t('다른 폴더 열기…', 'Open another folder…')}
                size="sm"
                variant="secondary"
                icon={<Icon icon={FolderPlusIcon} size="sm" />}
                isDisabled={!canOpenProject || busy}
                onClick={() => {
                  setPickerOpen(false);
                  onOpenProject();
                }}
              />
            </HStack>
            <HStack hAlign="between" vAlign="center">
              <Text type="supporting">
                {projects.length}{' '}
                {t('개 프로젝트 · 이름과 경로 검색', 'projects · Search names and paths')}
              </Text>
              <Button
                label={t('CLI 기록 새로고침', 'Refresh CLI history')}
                size="sm"
                variant="ghost"
                icon={<Icon icon={ArrowPathIcon} size="sm" />}
                isLoading={loading}
                onClick={() => {
                  for (const item of providers) void load(item, null);
                }}
              />
            </HStack>
            <VStack gap={2} style={{ maxHeight: 'calc(var(--spacing-10) * 4)' }} isScrollable>
              {providers.map((item) => (
                <VStack key={item} gap={1}>
                  <Text type="supporting">
                    {names[item]} ·{' '}
                    {sources[item].status === 'loading'
                      ? t('읽는 중…', 'Loading…')
                      : sources[item].loadedAt
                        ? `${t('조회', 'Loaded')} ${new Date(sources[item].loadedAt).toLocaleTimeString(locale)}`
                        : t('조회 기록 없음', 'Not loaded yet')}
                  </Text>
                  {sources[item].error && (
                    <Text role="alert" type="supporting">
                      {sources[item].error}
                    </Text>
                  )}
                  {sources[item].notices.map((notice) => (
                    <Text key={notice} type="supporting">
                      {notice}
                    </Text>
                  ))}
                </VStack>
              ))}
            </VStack>
          </VStack>
        }
      />
    </>
  );
}
