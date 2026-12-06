import { t, useLocale } from './locale.js';
// Adapted from Astryx ai-chat template. Copyright Meta Platforms, Inc. and affiliates.
import { useEffect, useMemo, useRef, useState } from 'react';
import { A2uiReply } from './a2ui-reply.js';
import {
  CliHistoryTranscript,
  HistoryMessageView,
  useCliHistory,
  useNativeTimeline,
  userMarkdown,
} from './cli-history.js';
import { mergeTimeline, nativeOnly } from './timeline-model.js';
import { ProjectNavigation } from './project-navigation.js';
import { isUnsent } from './navigation-model.js';
import { ArtifactViewer } from './session-viewer.js';
import { LiveObservation } from './live-observation.js';
import { HistoricalWorkspace } from './historical-workspace.js';
import { HistoryObservability } from './history-observability.js';
import type { HistoryEvidence } from '../contracts/history-evidence.js';
import { RequestSummaryLine, useRequestRows } from './request-breakdown.js';
import { answeredRequest } from './request-model.js';
import { HandoffDialog } from './handoff-dialog.js';
import type { HandoffSource } from '../contracts/handoff.js';
import { SettingsMenu, useColorMode } from './settings-menu.js';
import { LongMessage } from './long-message.js';
import { productName } from './product.js';
import { MemoryPanel } from './memory-panel.js';
import { ComposerControls, skillTrigger, useComposerOptions } from './composer-controls.js';
import type { ComposerSelection } from './composer-controls.js';
import { onComposerListKey } from './composer-lists.js';
import type { HistorySession } from '../contracts/history.js';
import type { ReactNode } from 'react';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes.js';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Layout, LayoutContent, LayoutHeader } from '@astryxdesign/core/Layout';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import {
  ChatLayout,
  ChatMessageList,
  ChatMessage,
  ChatMessageBubble,
  ChatComposer,
  ChatComposerInput,
  ChatComposerDrawer,
  ChatSendButton,
} from '@astryxdesign/core/Chat';
import type { ChatComposerInputHandle } from '@astryxdesign/core/Chat';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Token } from '@astryxdesign/core/Token';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Icon } from '@astryxdesign/core/Icon';
import { PaperClipIcon } from '@heroicons/react/24/outline';
import type {
  Attachment,
  DesktopBridge,
  DesktopState,
  Interaction,
  InteractionAnswer,
  Provider,
  Run,
  Session,
} from '../contracts/desktop.js';
import { compatibilityNotice } from '../contracts/compatibility.js';

const providerNames: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex' };
const runLabels = (): Record<Run['status'], string> => ({
  running: t('실행 중', 'Running'),
  waiting: t('응답 대기', 'Awaiting response'),
  stopping: t('종료 확인 중', 'Confirming stop'),
  completed: t('완료', 'Completed'),
  cancelled: t('중단됨', 'Stopped'),
  failed: t('실패', 'Failed'),
});
const demoPrompt = () =>
  t(
    '외부 리소스 없이 동작하는 할 일 목록을 index.html로 만들어줘. 추가/완료/삭제와 한국어 UI를 포함해줘. localStorage가 차단된 환경에서도 메모리 저장으로 동작하도록 예외 처리해줘. 먼저 필요한 선택 하나를 질문해줘.',
    'Build a self-contained to-do list in index.html with add, complete and delete actions and an English UI. Fall back to in-memory storage when localStorage is blocked. Ask me one necessary question first.',
  );
type TabId = 'chat' | 'artifacts' | 'observability' | 'memory';
const tabNames = (): Record<TabId, string> => ({
  chat: t('대화', 'Chat'),
  artifacts: t('뷰어', 'Viewer'),
  observability: 'Observability',
  memory: t('메모리', 'Memory'),
});
const noRecord: HistoryEvidence = { documents: [], events: [], notices: [], complete: true };
function SessionObservation({
  session,
  bridge,
  focus,
}: {
  session: Session;
  bridge: DesktopBridge;
  focus: string | null;
}) {
  const { locale } = useLocale();
  const runs = session.runs.map((run) => ({
    id: run.id,
    title:
      session.messages.find((message) => message.runId === run.id)?.text.slice(0, 100) ??
      (run.role === 'review' ? t('산출물 검토', 'Artifact review') : session.title),
    startedAt: run.startedAt,
    isActive: pending(run),
    isFailed: run.status === 'failed',
    nativeIds: run.observations?.flatMap((item) => item.nativeId ?? []) ?? [],
  }));
  const renderRun = (runId: string) => (
    <LiveObservation key={runId} session={session} bridge={bridge} runId={runId} />
  );
  if (!session.nativeSession)
    return (
      <HistoryObservability
        evidence={noRecord}
        locale={locale}
        provider="app"
        nativeProvider={session.provider}
        runs={runs}
        renderRun={renderRun}
        initialRequest={focus ?? 'latest'}
      />
    );
  return (
    <HistoricalWorkspace
      source={{ kind: 'session', id: session.id }}
      bridge={bridge}
      view="observability"
      nativeProvider={session.provider}
      runs={runs}
      renderRun={renderRun}
      refreshKey={String(session.runs.filter((run) => !pending(run)).length)}
      initialRequest={focus ?? 'latest'}
    />
  );
}
function Small({ children }: { children: ReactNode }) {
  return (
    <Text type="supporting" color="secondary">
      {children}
    </Text>
  );
}
function Copy({ children }: { children: string }) {
  return (
    <VStack style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      <Text>{children}</Text>
    </VStack>
  );
}
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
function pending(run: Run): boolean {
  return run.status === 'running' || run.status === 'waiting' || run.status === 'stopping';
}
function projectName(path: string, sessions: Session[]): string {
  const name = path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
  const demo = sessions.find((item) => item.workspacePath === path && item.id === name);
  if (!demo) return name;
  const demos = sessions
    .filter((item) => item.workspacePath.split(/[\\/]/).at(-1) === item.id)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return `${t('데모 프로젝트', 'Demo project')} ${demos.findIndex((item) => item.id === demo.id) + 1}`;
}

function RequestForm({
  request,
  onAnswer,
}: {
  request: Interaction;
  onAnswer: (answer: InteractionAnswer) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'ready' | 'sending'>('ready');
  const [error, setError] = useState('');
  const send = async (answer: InteractionAnswer) => {
    if (status === 'sending') return;
    setStatus('sending');
    setError('');
    try {
      await onAnswer(answer);
    } catch (cause) {
      setError(errorText(cause));
      setStatus('ready');
    }
  };
  const isSending = status === 'sending';
  const answers =
    request.kind === 'question'
      ? Object.fromEntries(
          request.questions.map((question) => [
            question.id,
            custom[question.id]?.trim()
              ? [custom[question.id]?.trim() ?? '']
              : (values[question.id] ?? []),
          ]),
        )
      : {};
  return (
    <Card padding={4}>
      <VStack gap={4}>
        <Text weight="semibold">{request.title}</Text>
        {request.kind === 'approval' ? (
          <>
            <Copy>{request.detail}</Copy>
            <Small>
              {t(
                '허용하면 이 요청을 실제 CLI에 전달합니다.',
                'Allowing sends this request to the actual CLI.',
              )}
            </Small>
            <HStack gap={2} wrap="wrap">
              <Button
                label={t('이번 요청 허용', 'Allow this request')}
                isDisabled={isSending}
                onClick={() => {
                  void send({ requestId: request.id, decision: 'allow' });
                }}
              />
              <Button
                label={t('거절', 'Decline')}
                variant="secondary"
                isDisabled={isSending}
                onClick={() => {
                  void send({ requestId: request.id, decision: 'deny' });
                }}
              />
            </HStack>
          </>
        ) : (
          <>
            {request.questions.map((question) => (
              <VStack gap={3} key={question.id}>
                <Text>{question.text}</Text>
                <HStack gap={2} wrap="wrap">
                  {question.options.map((option) => (
                    <Button
                      key={option}
                      label={option}
                      variant={
                        (values[question.id] ?? []).includes(option) && !custom[question.id]
                          ? 'primary'
                          : 'secondary'
                      }
                      size="sm"
                      isDisabled={isSending}
                      aria-pressed={
                        (values[question.id] ?? []).includes(option) && !custom[question.id]
                      }
                      onClick={() => {
                        setCustom((previous) => ({ ...previous, [question.id]: '' }));
                        setValues((previous) => {
                          const current = previous[question.id] ?? [];
                          return {
                            ...previous,
                            [question.id]: question.multiSelect
                              ? current.includes(option)
                                ? current.filter((item) => item !== option)
                                : [...current, option]
                              : [option],
                          };
                        });
                      }}
                    />
                  ))}
                </HStack>
                <TextInput
                  label={`${question.text} — ${t('직접 답변', 'Your own answer')}`}
                  value={custom[question.id] ?? ''}
                  onChange={(value) =>
                    setCustom((previous) => ({ ...previous, [question.id]: value }))
                  }
                  isDisabled={isSending}
                />
              </VStack>
            ))}
            <Button
              label={t('답변 보내기', 'Send answer')}
              isDisabled={
                isSending || request.questions.some((question) => !answers[question.id]?.length)
              }
              onClick={() => {
                void send({ requestId: request.id, answers });
              }}
            />
          </>
        )}
        {isSending && (
          <Text role="status">{t('응답을 전달하고 있습니다…', 'Sending your response…')}</Text>
        )}
        {error && (
          <Text role="alert">
            {t('앱·CLI 메시지:', 'App/CLI message:')} {error}
          </Text>
        )}
      </VStack>
    </Card>
  );
}

function RunMessage({
  run,
  bridge,
  newerWork,
  sessionId,
  canSend,
  canRetry,
  permissionMode,
}: {
  permissionMode: ComposerSelection['permissionMode'];
  run: Run;
  bridge: DesktopBridge;
  newerWork: boolean;
  sessionId: string;
  canSend: boolean;
  canRetry: boolean;
}) {
  const [retryError, setRetryError] = useState('');
  return (
    <ChatMessage
      sender="assistant"
      name={`${providerNames[run.provider]}${run.role === 'review' ? t(' · 교차 리뷰', ' · Cross-provider review') : ''}`}
      metadata={
        <VStack gap={2} paddingBlock={3}>
          <Text weight="semibold">{runLabels()[run.status]}</Text>
          {run.targetVersion && (
            <Small>
              {t('대상', 'Target')} {run.targetVersion.slice(0, 12)}
            </Small>
          )}
        </VStack>
      }
    >
      <ChatMessageBubble variant="ghost">
        <VStack gap={4}>
          {newerWork && (
            <Text role="status">
              {t(
                '이 리뷰 이후 작업이 있습니다. 현재 산출물에 적용되는지 다시 확인해 주세요.',
                'Work has changed since this review. Check whether its findings still apply.',
              )}{' '}
            </Text>
          )}
          {run.text ? (
            <A2uiReply
              run={run}
              sessionId={sessionId}
              bridge={bridge}
              canSend={canSend}
              permissionMode={permissionMode}
            />
          ) : (
            <Text>
              {run.status === 'failed'
                ? t('응답을 받지 못했습니다.', 'No response received.')
                : pending(run)
                  ? t('CLI에 요청을 전달했습니다…', 'Request sent to the CLI…')
                  : t(
                      '텍스트 응답 없이 실행이 끝났습니다.',
                      'The run ended without a text response.',
                    )}
            </Text>
          )}
          {run.responses?.map((response, index) => (
            <Small key={`${run.id}-response-${index}`}>
              {t('선택한 답변 ·', 'Selected answer ·')} {response.question}:{' '}
              {response.answers.join(', ')}
            </Small>
          ))}
          {run.events.length > 0 && (
            <Collapsible
              trigger={
                <Text>
                  {t('도구와 실행 기록 ·', 'Tools and run events ·')} {run.events.length}
                  {t('개', ' items')}
                </Text>
              }
              defaultIsOpen={false}
            >
              <VStack gap={2} paddingBlock={3}>
                {run.events.slice(-20).map((event, index) => (
                  <Small key={`${event.at}-${index}`}>{event.label}</Small>
                ))}
              </VStack>
            </Collapsible>
          )}
          {run.error && (
            <Text role="alert">
              {t('앱·CLI 메시지:', 'App/CLI message:')} {run.error}
            </Text>
          )}
          {canRetry && (
            <Button
              label={t('도식 질문 다시 보내기', 'Retry diagram question')}
              clickAction={async () => {
                setRetryError('');
                try {
                  await bridge.send({
                    sessionId,
                    text: t('도식 질문 다시 보내기', 'Retry diagram question'),
                    attachmentIds: [],
                    retryRunId: run.id,
                  });
                } catch (cause) {
                  setRetryError(errorText(cause));
                }
              }}
            />
          )}
          {retryError && (
            <Text role="alert">
              {t('앱·CLI 메시지:', 'App/CLI message:')} {retryError}
            </Text>
          )}
          {run.answeredElsewhere && (
            <Text role="status">
              {t('Codex 요청에 다른 곳에서 답했습니다.', 'A Codex request was answered elsewhere.')}
            </Text>
          )}
          {run.interaction && (
            <RequestForm
              key={run.interaction.id}
              request={run.interaction}
              onAnswer={(answer) => bridge.respond(run.id, answer)}
            />
          )}
        </VStack>
      </ChatMessageBubble>
    </ChatMessage>
  );
}

export default function DesktopApp() {
  const { locale } = useLocale();
  const bridge = window.brash;
  const history = useCliHistory(bridge);
  const [historySession, setHistorySession] = useState<HistorySession | null>(null);
  const navigation = useRef(0);
  const [state, setState] = useState<DesktopState | null>(null);
  const [activeId, setActiveId] = useState('');
  const [selections, setSelections] = useState<Record<string, ComposerSelection>>({});
  const [view, setView] = useState<TabId>('chat');
  // The request a chat summary line asked Observability to select.
  const [focus, setFocus] = useState<string | null>(null);
  const { colorMode, setColorMode, saveFailed: colorSaveFailed } = useColorMode();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const drafted = useMemo(() => Object.keys(drafts).filter((id) => drafts[id]?.trim()), [drafts]);
  const composerInput = useRef<ChatComposerInputHandle>(null);
  const [files, setFiles] = useState<Record<string, Attachment[]>>({});
  const [error, setError] = useState<string | { ko: string; en: string }>('');
  const [busy, setBusy] = useState(false);
  const [handoff, setHandoff] = useState<{
    source: HandoffSource;
    targetProvider: Provider;
  } | null>(null);
  useEffect(() => {
    if (!bridge) {
      setError({
        ko: 'Electron 연결을 찾을 수 없습니다. npm run desktop:demo로 앱을 실행해 주세요.',
        en: 'Electron is not connected. Start the app with npm run desktop:demo.',
      });
      return;
    }
    let active = true;
    let receivedEvent = false;
    const unsubscribe = bridge.onState((next) => {
      receivedEvent = true;
      if (active) setState(next);
    });
    void bridge.snapshot().then(
      (next) => {
        if (active && !receivedEvent) setState(next);
      },
      (cause: unknown) => {
        if (active) setError(errorText(cause));
      },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [bridge]);
  const session = state?.sessions.find((item) => item.id === activeId) ?? state?.sessions[0];
  const nativeTimeline = useNativeTimeline(
    bridge,
    session?.id ?? null,
    Boolean(session?.nativeSession),
  );
  // Brash's runs and the messages written elsewhere (a terminal) in one time order, newest last.
  const [limits, setLimits] = useState<Record<string, number>>({});
  // Runs from before the first native message read wait with the part of the record not read yet.
  const readFrom = nativeTimeline.hasEarlier
    ? Date.parse(nativeTimeline.messages[0]?.at ?? '')
    : NaN;
  const entries = session
    ? mergeTimeline(
        session.runs,
        session.nativeSession
          ? nativeOnly(nativeTimeline.messages, session.runs, session.provider)
          : [],
      ).filter((entry) => Number.isNaN(readFrom) || entry.at >= readFrom)
    : [];
  const requests = useRequestRows(
    bridge,
    session?.nativeSession ? { kind: 'session', id: session.id } : null,
    session?.provider ?? 'claude',
    // A run ended or a request appeared; not the 2-second timeline read itself.
    `${session?.runs.filter((run) => !pending(run)).length ?? 0}:${nativeTimeline.messages.filter((message) => message.role === 'user').length}`,
  );
  const openRequest = (id: string) => {
    navigation.current++;
    setFocus(id);
    setView('observability');
  };
  const limit = (session && limits[session.id]) || 40;
  const shown = entries.slice(-limit);
  const memorySession = historySession
    ? (state?.sessions.find(
        (item) =>
          item.provider === historySession.provider && item.nativeSession?.id === historySession.id,
      ) ??
      state?.sessions.find((item) => item.workspacePath === historySession.projectPath) ??
      null)
    : (session ?? null);
  const selection: ComposerSelection = (session && selections[session.id]) || {
    provider: session?.provider ?? state?.providers.find((item) => item.available)?.id ?? 'claude',
    model: '',
    effort: '',
    permissionMode: '',
  };
  const provider = session?.nativeSession ? session.provider : selection.provider;
  const composerOptions = useComposerOptions(bridge, provider, session?.id ?? null);
  const skills =
    composerOptions.current.status === 'ready' ? composerOptions.current.data.skills : [];
  const selectedSkill = skills.find((skill) => skill.id === selection.skillId);
  const setSelection = (next: ComposerSelection) => {
    if (session) setSelections((previous) => ({ ...previous, [session.id]: next }));
  };
  const changeDraft = (text: string) => {
    if (!session) return;
    setDrafts((previous) => ({ ...previous, [session.id]: text }));
    if (
      selection.skillId &&
      (!selectedSkill || /^\/([^\s]+)/.exec(text.trimStart())?.[1] !== selectedSkill.name)
    )
      setSelection({
        provider,
        model: selection.model,
        effort: selection.effort,
        permissionMode: selection.permissionMode,
      });
  };
  const activeRun = session?.runs.find(pending);
  const neighbourRunning = Boolean(
    session &&
    state?.sessions.some(
      (other) =>
        other.id !== session.id &&
        other.workspacePath === session.workspacePath &&
        other.runs.some(pending),
    ),
  );
  const selectedFiles = session ? (files[session.id] ?? []) : [];
  const canUseProvider =
    state?.providers.some((item) => item.id === provider && item.available) ?? false;
  const operate = async (action: () => Promise<void>) => {
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(errorText(cause));
    }
  };
  const newConversation = async (source: HandoffSource) => {
    if (!bridge || busy) return;
    setBusy(true);
    await operate(async () => {
      // Starts with the agent of the conversation on screen; the composer can change it before sending.
      const id = await bridge.newConversation(historySession?.provider ?? provider, source);
      navigation.current++;
      setHistorySession(null);
      setActiveId(id);
      setView('chat');
      requestAnimationFrame(() => composerInput.current?.focus());
    });
    setBusy(false);
  };
  const openProject = async () => {
    if (!bridge || busy) return;
    setBusy(true);
    await operate(async () => {
      const id = await bridge.openProject(provider, locale);
      if (id) {
        navigation.current++;
        setHistorySession(null);
        setActiveId(id);
        setView('chat');
      }
    });
    setBusy(false);
  };
  const resumeHistory = async (
    selected: HistorySession,
    destination: 'chat' | 'memory' = 'chat',
  ) => {
    if (!bridge || busy) return;
    const origin = navigation.current;
    setBusy(true);
    await operate(async () => {
      const id = await bridge.resumeHistory(selected.provider, selected.id);
      const next = await bridge.snapshot();
      if (navigation.current !== origin) return;
      setState(next);
      setHistorySession(null);
      setActiveId(id);
      setView(destination);
    });
    setBusy(false);
  };
  const send = async (text: string) => {
    if (!bridge || !session || activeRun || busy || nativeTimeline.openElsewhere || !text.trim())
      return;
    if (selection.model) {
      const model =
        composerOptions.current.status === 'ready'
          ? composerOptions.current.data.models.find((item) => item.id === selection.model)
          : undefined;
      if (!model || (selection.effort && !model.efforts.includes(selection.effort))) {
        setError({
          ko: '선택한 모델·추론 강도를 확인할 수 없습니다. 목록을 새로 읽고 다시 선택해 주세요.',
          en: 'The selected model or reasoning effort is unavailable. Refresh the list and select again.',
        });
        return;
      }
    }
    const slashName = /^\/([^\s]+)/.exec(text.trimStart())?.[1];
    // A typed name runs the listed skill; any other command goes to the CLI as typed.
    const skill =
      slashName && selectedSkill?.name === slashName
        ? selectedSkill
        : skills.find((item) => item.name === slashName);
    const id = session.id;
    setBusy(true);
    await operate(async () => {
      await bridge.send({
        sessionId: id,
        text,
        attachmentIds: selectedFiles.map((file) => file.id),
        provider,
        ...(selection.model ? { model: selection.model } : {}),
        ...(selection.effort ? { effort: selection.effort } : {}),
        ...(skill ? { skillId: skill.id } : {}),
        ...(provider === 'claude' && selection.permissionMode
          ? { permissionMode: selection.permissionMode }
          : {}),
      });
      setDrafts((previous) => ({ ...previous, [id]: '' }));
      setFiles((previous) => ({ ...previous, [id]: [] }));
      setSelections((previous) => ({
        ...previous,
        [id]: {
          provider,
          model: selection.model,
          effort: selection.effort,
          permissionMode: selection.permissionMode,
        },
      }));
    });
    setBusy(false);
  };
  const attach = async () => {
    if (!bridge || !session || busy) return;
    const id = session.id;
    setBusy(true);
    await operate(async () => {
      const added = await bridge.attach(id, locale);
      setFiles((previous) => ({
        ...previous,
        [id]: [...(previous[id] ?? []), ...added].filter(
          (file, index, all) => all.findIndex((item) => item.id === file.id) === index,
        ),
      }));
    });
    setBusy(false);
  };
  const sidebar = (
    <ProjectNavigation
      sessions={state?.sessions ?? []}
      sources={history.sources}
      load={history.load}
      activeAppId={session?.id ?? null}
      activeHistory={historySession}
      canOpenProject={canUseProvider}
      busy={busy}
      onOpenProject={() => {
        void openProject();
      }}
      onNewConversation={(source) => {
        void newConversation(source);
      }}
      drafted={drafted}
      onApp={(id) => {
        navigation.current++;
        setHistorySession(null);
        setActiveId(id);
        setView('chat');
        setError('');
      }}
      onHistory={(selected) => {
        navigation.current++;
        setHistorySession(selected);
        setView('chat');
        setError('');
      }}
    />
  );
  const welcome = (
    <VStack gap={5} padding={8} maxWidth={720} style={{ marginInline: 'auto' }}>
      <Heading level={1}>
        {t('대화에서 실제 결과까지.', 'From conversation to working results.')}
      </Heading>
      <Text>
        {t(
          '작업할 폴더를 선택하세요. 나중에는 사이드바의 프로젝트 이름을 눌러 다른 폴더를 열 수 있습니다.',
          'Choose a folder to work in. Later, open another folder from the project name in the sidebar.',
        )}
      </Text>
      <HStack>
        <Button
          label={t('프로젝트 열기', 'Open project')}
          variant="primary"
          isDisabled={!canUseProvider || busy}
          onClick={() => {
            void openProject();
          }}
        />
      </HStack>
      <Small>
        {t(
          'CLI가 실제 파일을 만들고, 뷰어 탭에서 HTML 결과를 확인할 수 있습니다. 리뷰는 다른 CLI에 별도로 요청합니다.',
          'The CLI creates real files. Open HTML results in Viewer, then request a separate review from another CLI.',
        )}{' '}
      </Small>
      {!state && !error && (
        <Text role="status">
          {t(
            '설치된 CLI와 작업 기록을 확인하고 있습니다…',
            'Checking installed CLIs and saved work…',
          )}
        </Text>
      )}
      {state && (
        <VStack gap={2}>
          {state.providers.map((item) => (
            <Text key={item.id}>
              {providerNames[item.id]} ·{' '}
              {item.available
                ? t('설치 확인', 'Installed')
                : t('실행 파일을 찾지 못함', 'Executable not found')}
            </Text>
          ))}
        </VStack>
      )}
    </VStack>
  );
  const codexNotice =
    provider === 'codex' && state?.codexCompatibility?.missing.length
      ? compatibilityNotice(state.codexCompatibility)
      : null;
  const chat =
    session && bridge ? (
      <ChatLayout
        density="spacious"
        style={{ flex: 1, minHeight: 0 }}
        composer={
          <ChatComposer
            value={drafts[session.id] ?? ''}
            onChange={changeDraft}
            onSubmit={(text) => {
              void send(text);
            }}
            onStop={() => {
              if (activeRun) void operate(() => bridge.cancel(activeRun.id));
            }}
            isStopShown={Boolean(activeRun)}
            isDisabled={busy || activeRun?.status === 'stopping'}
            // Sending while a terminal holds the conversation would split its record in two.
            sendButton={nativeTimeline.openElsewhere ? <ChatSendButton isDisabled /> : undefined}
            {...(nativeTimeline.openElsewhere
              ? {
                  status: {
                    type: 'warning',
                    message: t(
                      '이 대화가 터미널에서 열려 있습니다. 두 곳에서 동시에 쓰면 기록이 두 갈래로 갈라져서 여기서는 보내지 않습니다. 터미널을 닫으면 보낼 수 있습니다.',
                      'This conversation is open in a terminal. Writing from both would split its record in two, so Brash does not send here. Close the terminal to send.',
                    ),
                  },
                }
              : codexNotice
                ? { status: { type: 'warning', message: codexNotice } }
                : {})}
            statusPosition="top"
            placeholder={
              session.nativeSession
                ? t('이 대화에서 이어서 요청하세요', 'Continue this conversation')
                : t('어떤 작업을 함께 할까요?', 'What would you like to work on?')
            }
            input={
              <ChatComposerInput
                handleRef={composerInput}
                label={t('메시지 입력', 'Message')}
                onKeyDown={onComposerListKey}
                triggers={
                  skills.length
                    ? [
                        skillTrigger(skills, (skill) =>
                          setSelection({ ...selection, skillId: skill.id }),
                        ),
                      ]
                    : []
                }
              />
            }
            headerActions={
              <Button
                label={t('파일 첨부', 'Attach files')}
                size="sm"
                variant="ghost"
                icon={<Icon icon={PaperClipIcon} size="sm" />}
                isDisabled={busy || Boolean(activeRun)}
                onClick={() => {
                  void attach();
                }}
              />
            }
            footerActions={
              <ComposerControls
                selection={{ ...selection, provider }}
                onChange={setSelection}
                onProviderHandoff={(targetProvider) =>
                  setHandoff({ source: { kind: 'session', id: session.id }, targetProvider })
                }
                native={Boolean(session.nativeSession)}
                disabled={busy || Boolean(activeRun)}
                available={
                  state?.providers.filter((item) => item.available).map((item) => item.id) ?? []
                }
                options={composerOptions.current}
                refresh={composerOptions.refresh}
              />
            }
            headerContext={
              <Small>
                {activeRun?.status === 'running' && activeRun.queued
                  ? t('앞 턴이 끝나면 이어서 보냅니다', 'Sends when the turn in progress ends')
                  : activeRun
                    ? runLabels()[activeRun.status]
                    : neighbourRunning
                      ? t(
                          '이 프로젝트에서 다른 대화도 실행 중입니다 · 같은 파일을 고치면 서로 덮어쓸 수 있습니다',
                          'Another conversation is running in this project · Edits to the same file can overwrite each other',
                        )
                      : t(
                          '첨부: 이미지 20 MB · 기타 50 MB',
                          'Attachments: images 20 MB · other files 50 MB',
                        )}
              </Small>
            }
            drawer={
              selectedFiles.length > 0 ? (
                <ChatComposerDrawer
                  count={selectedFiles.length}
                  label={t('첨부 파일', 'Attachments')}
                >
                  <VStack gap={2}>
                    <HStack gap={2} wrap="wrap">
                      {selectedFiles.map((file) => (
                        <Token
                          key={file.id}
                          label={file.name}
                          description={`${file.mime}, ${Math.ceil(file.size / 1024)} KB`}
                          onRemove={() =>
                            setFiles((previous) => ({
                              ...previous,
                              [session.id]: (previous[session.id] ?? []).filter(
                                (item) => item.id !== file.id,
                              ),
                            }))
                          }
                        />
                      ))}
                    </HStack>
                    <Small>
                      {t(
                        '지원되는 이미지는 이미지 입력으로 전달합니다. 문서·일반 파일·동영상은 파일 경로로 전달하며, 동영상 내용 분석에는 별도 도구나 변환이 필요합니다.',
                        'Supported images are sent as image input. Documents, other files and videos are sent as file paths. Video analysis needs additional tools or conversion.',
                      )}{' '}
                    </Small>
                  </VStack>
                </ChatComposerDrawer>
              ) : undefined
            }
          />
        }
      >
        <ChatMessageList align="top" gap={6} isStreaming={activeRun?.status === 'running'}>
          {session.handoff && (
            <VStack gap={2}>
              <Text weight="semibold">
                {t(
                  `${providerNames[session.handoff.sourceProvider]} 대화에서 문맥을 전달받았습니다.`,
                  `Context transferred from a ${providerNames[session.handoff.sourceProvider]} conversation.`,
                )}
              </Text>
              <Text type="supporting">
                {t(
                  '요약·발췌 문맥을 사용한 새 대화입니다. 원래 CLI 대화를 이어 간 것이 아닙니다.',
                  'This is a new conversation using reviewed context excerpts, not the original CLI conversation continued.',
                )}
              </Text>
              <Collapsible
                trigger={<Text>{t('전달한 문맥 보기', 'View transferred context')}</Text>}
              >
                <Copy>{session.handoff.brief}</Copy>
              </Collapsible>
            </VStack>
          )}
          {(entries.length > shown.length || nativeTimeline.hasEarlier) && (
            <Button
              label={t('이전 메시지 더 보기', 'Show earlier messages')}
              variant="secondary"
              clickAction={async () => {
                setLimits((previous) => ({ ...previous, [session.id]: limit + 40 }));
                // The record's earlier part is read once the messages already read run out.
                if (entries.length - shown.length < 40 && nativeTimeline.hasEarlier)
                  await nativeTimeline.loadEarlier();
              }}
            />
          )}
          {session.nativeSession && nativeTimeline.status === 'loading' && (
            <Text role="status">{t('CLI 기록을 읽고 있습니다…', 'Reading the CLI record…')}</Text>
          )}
          {!session.runs.length && !session.nativeSession && (
            <VStack gap={4} paddingBlock={6}>
              <Heading level={2}>
                {t('첫 결과를 만들어 볼까요?', 'Create your first result')}
              </Heading>
              <Text>
                {t(
                  '할 일 목록을 만들고, 실제 HTML을 열어 본 뒤 다른 에이전트에게 리뷰를 요청해 보세요.',
                  'Build a to-do list, open the HTML, then ask another agent to review it.',
                )}{' '}
              </Text>
              <Button
                label={t('할 일 목록 예시 입력', 'Insert to-do example')}
                variant="secondary"
                onClick={() =>
                  setDrafts((previous) => ({ ...previous, [session.id]: demoPrompt() }))
                }
              />
              <Button
                label={t('도식으로 설명받기 예시 입력', 'Insert diagram example')}
                variant="secondary"
                onClick={() =>
                  setDrafts((previous) => ({
                    ...previous,
                    [session.id]: t(
                      `${productName}의 요청 → CLI 실행 → 산출물 → 교차 리뷰 흐름을 이해하기 쉽게 설명해줘. 대화 안에 A2UI 흐름도를 그리고 각 단계를 선택해 후속 질문할 수 있게 해줘. 이어서 Claude 구현→Codex 리뷰와 반대 방향을 비교하는 선택지도 보여줘. 파일이나 HTML은 만들지 말아줘.`,
                      `Explain ${productName}'s request → CLI execution → artifact → cross-provider review flow. Include an inline A2UI diagram with selectable steps for follow-up questions, plus choices comparing Claude implementation → Codex review with the reverse direction. Do not create files or HTML.`,
                    ),
                  }))
                }
              />
              <Small>
                {t(
                  '예시를 입력한 후 직접 전송하면 실행됩니다.',
                  'Examples run only after you send them.',
                )}
              </Small>
            </VStack>
          )}
          {shown.map((entry, index) => {
            if (entry.kind === 'native') {
              // Under the last message of an answer, the line for the request it answers.
              const askedId = answeredRequest(
                shown.map((item) => (item.kind === 'native' ? item.message : null)),
                index,
              );
              const asked = askedId ? (requests?.message(askedId) ?? null) : null;
              return (
                <VStack gap={2} key={`native:${entry.message.id}`}>
                  <HistoryMessageView
                    message={entry.message}
                    provider={session.provider}
                    origin={
                      entry.message.entrypoint === 'cli'
                        ? t('터미널에서', 'From the terminal')
                        : t('CLI 기록에서', 'From the CLI record')
                    }
                  />
                  {askedId && requests && (asked || requests.failure !== 'none') && (
                    <RequestSummaryLine
                      row={asked}
                      isRunning={false}
                      hasUsage={requests.hasUsage}
                      failure={requests.failure}
                      locale={locale}
                      t={t}
                      onOpen={() => openRequest(asked?.id ?? 'latest')}
                    />
                  )}
                </VStack>
              );
            }
            const { run } = entry;
            const runIndex = session.runs.indexOf(run);
            // Only this conversation's own runs: a review runs in a conversation of its own.
            const isOwn = run.role === 'implement' && run.provider === session.provider;
            const answered = isOwn
              ? (requests?.run((run.observations ?? []).flatMap((item) => item.nativeId ?? [])) ??
                null)
              : null;
            const message = session.messages.find((item) => item.runId === run.id);
            return (
              <VStack gap={5} key={run.id}>
                {message && (
                  <ChatMessage sender="user">
                    <ChatMessageBubble>
                      <VStack gap={3}>
                        <LongMessage text={message.text} render={userMarkdown} />
                        {message.attachments.length > 0 && (
                          <HStack gap={2} wrap="wrap">
                            {message.attachments.map((file) => (
                              <Token key={file.id} label={file.name} />
                            ))}
                          </HStack>
                        )}
                      </VStack>
                    </ChatMessageBubble>
                  </ChatMessage>
                )}
                <RunMessage
                  run={run}
                  bridge={bridge}
                  sessionId={session.id}
                  permissionMode={selection.permissionMode}
                  canRetry={
                    !activeRun &&
                    !busy &&
                    run.status === 'failed' &&
                    runIndex === session.runs.length - 1 &&
                    message?.uiAction !== undefined
                  }
                  canSend={
                    !activeRun &&
                    !busy &&
                    run.status === 'completed' &&
                    runIndex === session.runs.length - 1
                  }
                  newerWork={
                    run.role === 'review' &&
                    session.runs.slice(runIndex + 1).some((later) => later.role === 'implement')
                  }
                />
                {requests && isOwn && (answered || pending(run) || requests.failure !== 'none') && (
                  <RequestSummaryLine
                    row={answered}
                    isRunning={pending(run)}
                    hasUsage={requests.hasUsage}
                    failure={requests.failure}
                    locale={locale}
                    t={t}
                    onOpen={() => openRequest(answered?.id ?? 'latest')}
                  />
                )}
              </VStack>
            );
          })}
          {session.nativeSession && nativeTimeline.status === 'error' && (
            <Text role="alert">
              {t(
                'CLI 기록을 새로 읽지 못했습니다. 마지막으로 읽은 내용을 보여 줍니다.',
                'Could not read the CLI record again. Showing what was last read.',
              )}{' '}
              {t('앱·CLI 메시지:', 'App/CLI message:')} {nativeTimeline.error}
            </Text>
          )}
          {session.nativeSession &&
            nativeTimeline.notices.map((notice) => (
              <Text key={notice} type="supporting">
                {t('원본 안내:', 'Source note:')} {notice}
              </Text>
            ))}
          {session.artifacts.length > 0 && !activeRun && (
            <HStack gap={3} wrap="wrap">
              <Button
                label={t('뷰어 열기', 'Open viewer')}
                variant="secondary"
                onClick={() => setView('artifacts')}
              />
              <Button
                label={t(
                  `${providerNames[session.provider === 'claude' ? 'codex' : 'claude']}로 리뷰 요청`,
                  `Request ${providerNames[session.provider === 'claude' ? 'codex' : 'claude']} review`,
                )}
                variant="secondary"
                isDisabled={
                  busy ||
                  !state?.providers.some((item) => item.id !== session.provider && item.available)
                }
                onClick={() => {
                  void operate(() => bridge.review(session.id));
                }}
              />
            </HStack>
          )}
        </ChatMessageList>
      </ChatLayout>
    ) : (
      welcome
    );
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={colorMode}>
      <AppShell height="fill" sideNav={sidebar}>
        <Layout
          header={
            <LayoutHeader hasDivider padding={4}>
              <VStack gap={3}>
                <HStack gap={3} hAlign="between" vAlign="center" wrap="wrap">
                  <VStack gap={1}>
                    <Small>
                      {historySession
                        ? `${providerNames[historySession.provider]} · ${t('이전 CLI 기록', 'CLI history')}`
                        : session
                          ? projectName(session.workspacePath, state?.sessions ?? [])
                          : t('개인 작업 공간', 'Personal workspace')}
                    </Small>
                    <Heading level={session ? 1 : 2}>
                      {historySession?.title ??
                        (session && isUnsent(session)
                          ? t('새 대화', 'New conversation')
                          : session?.title) ??
                        productName}
                    </Heading>
                  </VStack>
                  <HStack gap={2} vAlign="center" wrap="wrap">
                    {!historySession && activeRun && bridge && (
                      <Button
                        label={
                          activeRun.status === 'stopping'
                            ? t('종료 확인 중', 'Confirming stop')
                            : t('실행 중단', 'Stop run')
                        }
                        variant="secondary"
                        size="sm"
                        isDisabled={activeRun.status === 'stopping'}
                        onClick={() => {
                          void operate(() => bridge.cancel(activeRun.id));
                        }}
                      />
                    )}
                    <SettingsMenu
                      colorMode={colorMode}
                      onColorMode={setColorMode}
                      colorSaveFailed={colorSaveFailed}
                    />
                  </HStack>
                </HStack>
                {
                  <TabList
                    value={view}
                    onChange={(next) => {
                      if (
                        next === 'chat' ||
                        next === 'artifacts' ||
                        next === 'observability' ||
                        next === 'memory'
                      ) {
                        if (next !== view) navigation.current++;
                        setFocus(null);
                        setView(next);
                      }
                    }}
                    role="tablist"
                    hasDivider
                  >
                    {(['chat', 'artifacts', 'observability', 'memory'] as const).map((id) => (
                      <Tab key={id} value={id} label={tabNames()[id]} panelId="desktop-content" />
                    ))}
                  </TabList>
                }
                {error && (
                  <HStack gap={3} wrap="wrap">
                    <Text role="alert">
                      {typeof error === 'string'
                        ? `${t('앱·CLI 메시지:', 'App/CLI message:')} ${error}`
                        : t(error.ko, error.en)}
                    </Text>
                    <Button
                      label={t('오류 닫기', 'Dismiss error')}
                      variant="ghost"
                      size="sm"
                      onClick={() => setError('')}
                    />
                  </HStack>
                )}
              </VStack>
            </LayoutHeader>
          }
          content={
            <LayoutContent
              padding={view === 'memory' || view === 'observability' ? 4 : 0}
              isScrollable={Boolean(historySession) || view !== 'chat' || !session}
            >
              <VStack
                id="desktop-content"
                role="tabpanel"
                aria-label={
                  historySession && view === 'chat'
                    ? t('이전 CLI 대화 기록', 'Previous CLI transcript')
                    : tabNames()[view]
                }
                height="100%"
                style={{ minHeight: 0, minWidth: 0 }}
              >
                {view === 'memory' && bridge ? (
                  <VStack gap={4}>
                    {historySession && !memorySession && (
                      <VStack gap={2}>
                        <Text type="supporting">
                          {historySession.projectPath
                            ? t(
                                '이전 CLI 프로젝트의 메모리를 열려면 앱에 연결하세요. 대화 연결만 준비하며 메시지는 보내지 않습니다.',
                                'Connect this CLI project to open its memory. This only links the conversation and sends no message.',
                              )
                            : t(
                                '원본 기록에 프로젝트 경로가 없어 프로젝트 메모리를 열 수 없습니다. 전역 메모리는 계속 사용할 수 있습니다.',
                                'The original record has no project path, so project memory is unavailable. Global memory remains available.',
                              )}
                        </Text>
                        {historySession.projectPath && (
                          <Button
                            label={t('이 프로젝트 메모리 열기', 'Open memory for this project')}
                            isLoading={busy}
                            isDisabled={busy}
                            onClick={() => {
                              void resumeHistory(historySession, 'memory');
                            }}
                          />
                        )}
                      </VStack>
                    )}
                    <MemoryPanel session={memorySession} bridge={bridge} />
                  </VStack>
                ) : historySession && view === 'chat' && bridge ? (
                  <CliHistoryTranscript
                    key={`${historySession.provider}:${historySession.id}`}
                    session={historySession}
                    bridge={bridge}
                    isResuming={busy}
                    actions={
                      <Button
                        label={t(
                          `${providerNames[historySession.provider === 'claude' ? 'codex' : 'claude']}로 이어가기`,
                          `Continue with ${providerNames[historySession.provider === 'claude' ? 'codex' : 'claude']}`,
                        )}
                        variant="secondary"
                        size="sm"
                        isDisabled={
                          busy ||
                          !state?.providers.some(
                            (item) => item.id !== historySession.provider && item.available,
                          )
                        }
                        onClick={() =>
                          setHandoff({
                            source: {
                              kind: 'history',
                              provider: historySession.provider,
                              id: historySession.id,
                            },
                            targetProvider:
                              historySession.provider === 'claude' ? 'codex' : 'claude',
                          })
                        }
                      />
                    }
                    onResume={() => {
                      void resumeHistory(historySession);
                    }}
                    onOpenRequest={openRequest}
                  />
                ) : historySession &&
                  bridge &&
                  (view === 'artifacts' || view === 'observability') ? (
                  <HistoricalWorkspace
                    key={`${historySession.provider}:${historySession.id}:${view}`}
                    source={{
                      kind: 'history',
                      provider: historySession.provider,
                      id: historySession.id,
                    }}
                    bridge={bridge}
                    view={view}
                    initialRequest={focus ?? 'latest'}
                  />
                ) : !session || view === 'chat' ? (
                  chat
                ) : view === 'artifacts' && bridge ? (
                  <ArtifactViewer key={session.id} session={session} bridge={bridge} />
                ) : view === 'observability' && bridge ? (
                  <SessionObservation
                    key={session.id}
                    session={session}
                    bridge={bridge}
                    focus={focus}
                  />
                ) : (
                  welcome
                )}
              </VStack>
            </LayoutContent>
          }
        />
      </AppShell>
      {handoff && bridge && (
        <HandoffDialog
          source={handoff.source}
          targetProvider={handoff.targetProvider}
          bridge={bridge}
          locale={locale}
          onClose={() => setHandoff(null)}
          onCreated={(id) => {
            setHandoff(null);
            const origin = navigation.current;
            void operate(async () => {
              const next = await bridge.snapshot();
              if (origin !== navigation.current) return;
              setState(next);
              navigation.current++;
              setHistorySession(null);
              setActiveId(id);
              setView('chat');
            });
          }}
        />
      )}
    </Theme>
  );
}
