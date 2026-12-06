import { t, useLocale } from './locale.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { ChatMessage, ChatMessageBubble } from '@astryxdesign/core/Chat';
import { Markdown } from '@astryxdesign/core/Markdown';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Divider } from '@astryxdesign/core/Divider';
import { Banner } from '@astryxdesign/core/Banner';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { ArrowPathIcon } from '@heroicons/react/24/outline';
import type { DesktopBridge } from '../contracts/desktop.js';
import type {
  HistoryMessage,
  HistoryProvider,
  HistorySession,
  HistoryTimeline,
  HistoryTimelineCursor,
  HistoryTimelineMessage,
} from '../contracts/history.js';
import { LongMessage } from './long-message.js';
import { markdownPlugins, userMarkdownPlugins } from './markdown-plugins.js';
import { RequestSummaryLine, useRequestRows } from './request-breakdown.js';
import { answeredRequest } from './request-model.js';

const names: Record<HistoryProvider, string> = { claude: 'Claude Code', codex: 'Codex' };
const providers: HistoryProvider[] = ['claude', 'codex'];
export type HistorySource = {
  sessions: HistorySession[];
  nextCursor: string | null;
  notices: string[];
  status: 'loading' | 'ready' | 'error';
  error: string;
  loadedAt: string | null;
};
const emptySource = (): HistorySource => ({
  sessions: [],
  nextCursor: null,
  notices: [],
  status: 'loading',
  error: '',
  loadedAt: null,
});
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const keyOf = (session: HistorySession) => `${session.provider}:${session.id}`;
const markdown = (text: string) => (
  <Markdown density="compact" headingLevelStart={3} contentWidth="100%" plugins={markdownPlugins}>
    {text}
  </Markdown>
);
/** What a person typed, as Markdown that keeps their line breaks and wraps long words. */
export const userMarkdown = (text: string) => (
  <Markdown
    density="compact"
    headingLevelStart={3}
    contentWidth="100%"
    plugins={userMarkdownPlugins}
    style={{ overflowWrap: 'anywhere' }}
  >
    {text}
  </Markdown>
);

export function useCliHistory(bridge: DesktopBridge | undefined) {
  const [sources, setSources] = useState<Record<HistoryProvider, HistorySource>>({
    claude: emptySource(),
    codex: emptySource(),
  });
  const generations = useRef({ claude: 0, codex: 0 });
  const inFlight = useRef({ claude: false, codex: false });
  const load = useCallback(
    async (provider: HistoryProvider, cursor: string | null) => {
      if (!bridge || inFlight.current[provider]) return;
      inFlight.current[provider] = true;
      const generation = ++generations.current[provider];
      setSources((previous) => ({
        ...previous,
        [provider]: { ...previous[provider], status: 'loading', error: '' },
      }));
      try {
        const page = await bridge.historyList(provider, cursor);
        if (generations.current[provider] !== generation) return;
        setSources((previous) => ({
          ...previous,
          [provider]: {
            sessions: [
              ...new Map(
                [...(cursor ? previous[provider].sessions : []), ...page.sessions].map(
                  (session) => [keyOf(session), session],
                ),
              ).values(),
            ],
            nextCursor: page.nextCursor,
            notices: [...new Set([...(cursor ? previous[provider].notices : []), ...page.notices])],
            status: 'ready',
            error: '',
            loadedAt: new Date().toISOString(),
          },
        }));
      } catch (error) {
        if (generations.current[provider] === generation)
          setSources((previous) => ({
            ...previous,
            [provider]: { ...previous[provider], status: 'error', error: errorText(error) },
          }));
      } finally {
        if (generations.current[provider] === generation) inFlight.current[provider] = false;
      }
    },
    [bridge],
  );
  useEffect(() => {
    for (const provider of providers) void load(provider, null);
    const currentGenerations = generations.current;
    const currentInFlight = inFlight.current;
    return () => {
      for (const provider of providers) {
        currentGenerations[provider]++;
        currentInFlight[provider] = false;
      }
    };
  }, [load]);
  return { sources, load };
}

/** One message of a native record; `origin` says in words where it came from. */
export function HistoryMessageView({
  message,
  provider,
  origin,
}: {
  message: HistoryMessage;
  provider: HistoryProvider;
  origin?: string;
}) {
  if (message.role === 'notice')
    return (
      <Collapsible
        trigger={
          <Text type="supporting">
            {t('기록 안내', 'History note')} · {message.text.split('\n')[0]?.slice(0, 100)}
          </Text>
        }
        defaultIsOpen={false}
      >
        <VStack paddingBlock={3}>
          <Text type="code">{message.text}</Text>
        </VStack>
      </Collapsible>
    );
  const name =
    message.role === 'assistant'
      ? names[provider]
      : message.isCompactSummary
        ? t('이전 대화 요약 · 자동 삽입', 'Earlier conversation summary · added automatically')
        : t('사용자', 'You');
  return (
    <ChatMessage sender={message.role} name={origin ? `${name} · ${origin}` : name}>
      <ChatMessageBubble variant={message.role === 'assistant' ? 'ghost' : 'filled'}>
        {message.role === 'assistant' ? (
          markdown(message.text)
        ) : (
          <LongMessage
            text={message.text}
            isFoldedAlways={message.isCompactSummary === true}
            render={userMarkdown}
          />
        )}
      </ChatMessageBubble>
    </ChatMessage>
  );
}

type NativeTimeline = {
  sessionId: string;
  messages: HistoryTimelineMessage[];
  hasEarlier: boolean;
  notices: string[];
  openElsewhere: boolean;
  status: 'loading' | 'ready' | 'error';
  error: string;
};
/**
 * The bound conversation's native record from its end, read again every 2 seconds while it is open;
 * each read brings only what was added, and `loadEarlier` the part before. A failed read keeps the last
 * messages and says why.
 */
export function useNativeTimeline(
  bridge: DesktopBridge | undefined,
  sessionId: string | null,
  isBound: boolean,
): NativeTimeline & { loadEarlier: () => Promise<void> } {
  const earlier = useRef(async () => {});
  const [state, setState] = useState<NativeTimeline>({
    sessionId: '',
    messages: [],
    hasEarlier: false,
    notices: [],
    openElsewhere: false,
    status: 'loading',
    error: '',
  });
  useEffect(() => {
    if (!bridge || !sessionId || !isBound) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let messages: HistoryTimelineMessage[] = [];
    let cursor: HistoryTimelineCursor | null = null;
    const apply = (page: HistoryTimeline) => {
      // A page that adds to a copy replaced meanwhile is stale.
      if (!active || (page.start > 0 && page.generation !== cursor?.generation)) return;
      const changed = page.start === 0 || page.messages.length > 0;
      messages = [...messages.slice(0, page.start), ...page.messages];
      cursor = { generation: page.generation, count: messages.length };
      setState((previous) =>
        previous.sessionId === sessionId &&
        previous.status === 'ready' &&
        !changed &&
        previous.hasEarlier === page.hasEarlier &&
        previous.openElsewhere === page.openElsewhere &&
        previous.notices.join('\n') === page.notices.join('\n')
          ? previous
          : {
              sessionId,
              messages,
              hasEarlier: page.hasEarlier,
              notices: page.notices,
              openElsewhere: page.openElsewhere,
              status: 'ready',
              error: '',
            },
      );
    };
    const fail = (cause: unknown) => {
      if (active)
        setState((previous) => ({
          ...(previous.sessionId === sessionId
            ? previous
            : { sessionId, messages: [], hasEarlier: false, notices: [], openElsewhere: false }),
          status: 'error',
          error: errorText(cause),
        }));
    };
    const read = async () => {
      try {
        apply(await bridge.sessionTimeline(sessionId, cursor));
      } catch (cause) {
        fail(cause);
      } finally {
        if (active) timer = setTimeout(() => void read(), 2000);
      }
    };
    earlier.current = async () => {
      if (!cursor) return;
      try {
        apply(await bridge.sessionTimeline(sessionId, { ...cursor, earlier: true }));
      } catch (cause) {
        fail(cause);
      }
    };
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [bridge, sessionId, isBound]);
  const loadEarlier = () => earlier.current();
  return state.sessionId === sessionId
    ? { ...state, loadEarlier }
    : {
        ...state,
        loadEarlier,
        sessionId: sessionId ?? '',
        messages: [],
        hasEarlier: false,
        notices: [],
        openElsewhere: false,
        status: 'loading',
        error: '',
      };
}

export function CliHistoryTranscript({
  session,
  bridge,
  onResume,
  isResuming = false,
  actions,
  onOpenRequest,
}: {
  session: HistorySession;
  bridge: DesktopBridge;
  onResume?: () => void;
  isResuming?: boolean;
  actions?: ReactNode;
  /** Opens Observability with a request selected, from the summary line under its answer. */
  onOpenRequest?: (id: string) => void;
}) {
  const { locale } = useLocale();
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  const [sourceSession, setSourceSession] = useState<HistorySession | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  // The last read added no message: its records were all tool calls or reasoning.
  const [isLastReadEmpty, setIsLastReadEmpty] = useState(false);
  // Where the failed read was asked for: a refresh fails at the top, loading more at the bottom.
  const [error, setError] = useState<{ text: string; more: boolean } | null>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const load = useCallback(
    async (cursor: string | null) => {
      if (inFlight.current) return;
      inFlight.current = true;
      const request = ++generation.current;
      setStatus('loading');
      setError(null);
      try {
        const pages = [await bridge.historyRead(session.provider, session.id, cursor)];
        // A page of only tool calls or reasoning shows nothing, so read on (up to 5 pages).
        for (let page = pages[0]; page && !page.messages.length && page.nextCursor;) {
          if (pages.length >= 5 || generation.current !== request) break;
          page = await bridge.historyRead(session.provider, session.id, page.nextCursor);
          pages.push(page);
        }
        const last = pages.at(-1);
        if (generation.current !== request || !last) return;
        const loaded = pages.flatMap((page) => page.messages);
        setSourceSession(last.session);
        setMessages((previous) => [
          ...new Map(
            [...(cursor ? previous : []), ...loaded].map((message) => [message.id, message]),
          ).values(),
        ]);
        setNotices((previous) => [
          ...new Set([...(cursor ? previous : []), ...pages.flatMap((page) => page.notices)]),
        ]);
        setNextCursor(last.nextCursor);
        setIsLastReadEmpty(!loaded.length);
        setStatus('ready');
      } catch (cause) {
        if (generation.current === request) {
          setError({ text: errorText(cause), more: cursor !== null });
          setStatus('error');
        }
      } finally {
        if (generation.current === request) inFlight.current = false;
      }
    },
    [bridge, session.provider, session.id],
  );
  // Read again only when the record changed (a refresh found a newer update time).
  const requests = useRequestRows(
    onOpenRequest ? bridge : undefined,
    { kind: 'history', provider: session.provider, id: session.id },
    session.provider,
    sourceSession?.updatedAt ?? '',
  );
  // Leaving the conversation makes a read still in flight ignore its result.
  const invalidate = useCallback(() => {
    generation.current++;
    inFlight.current = false;
  }, []);
  useEffect(() => {
    void load(null);
    return invalidate;
  }, [load, invalidate]);
  return (
    <VStack gap={5} padding={6} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <VStack gap={2}>
        <Banner
          status="info"
          title={`${t('읽기 전용 기록', 'Read-only history')} · ${names[session.provider]}${
            sourceSession
              ? ` · ${t('마지막 변경', 'Updated')} ${new Date(sourceSession.updatedAt).toLocaleString(locale === 'ko' ? 'ko-KR' : 'en-US')}${sourceSession.archived ? t(' · 보관된 대화', ' · Archived conversation') : ''}`
              : ''
          }`}
          collapsible={{ defaultIsOpen: true }}
          endContent={
            <HStack gap={2} vAlign="center" wrap="wrap">
              {onResume && (
                <Button
                  label={t('이어서 대화하기', 'Continue conversation')}
                  size="sm"
                  onClick={onResume}
                  isLoading={isResuming}
                />
              )}
              {actions}
              <IconButton
                label={t('대화 기록 새로고침', 'Refresh transcript')}
                tooltip={t('대화 기록 새로고침', 'Refresh transcript')}
                icon={<Icon icon={ArrowPathIcon} />}
                size="sm"
                variant="ghost"
                isLoading={status === 'loading'}
                onClick={() => {
                  void load(null);
                }}
              />
            </HStack>
          }
        >
          <VStack gap={1}>
            <Text type="supporting">
              {sourceSession
                ? (sourceSession.projectPath ??
                  t(
                    '프로젝트 경로가 원본에 기록되지 않았습니다.',
                    'The source record has no project path.',
                  ))
                : t('원본 프로젝트를 확인하고 있습니다…', 'Checking source project…')}
            </Text>
            <Text type="supporting">
              {t(
                '원본 대화를 읽고 있습니다. 기록을 보는 동안에는 모델을 호출하거나 원본을 수정하지 않습니다.',
                'Viewing the original conversation does not call a model or modify the source.',
              )}{' '}
              {onResume
                ? t(
                    ' 이어서 대화하기를 선택한 뒤 메시지를 전송하면 같은 CLI 대화에서 계속합니다.',
                    ' Choose Continue conversation, then send a message to continue the same CLI conversation.',
                  )
                : t(
                    ' 아래에 새 메시지를 전송하면 같은 CLI 대화에서 계속합니다.',
                    ' Send a message below to continue the same CLI conversation.',
                  )}
            </Text>
          </VStack>
        </Banner>
        {error && !error.more && (
          <Text role="alert">
            {t(
              '대화 기록을 새로 읽지 못했습니다. 위 시각 기준의 기록입니다.',
              'Could not refresh the transcript. It shows the record as of the time above.',
            )}{' '}
            {t('앱·CLI 메시지:', 'App/CLI message:')} {error.text}
          </Text>
        )}
        {notices.map((notice) => (
          <Text key={notice} type="supporting">
            {t('원본 안내:', 'Source note:')} {notice}
          </Text>
        ))}
      </VStack>
      <Divider />
      {isLastReadEmpty && status === 'ready' && (
        <Text role="status">
          {!messages.length && !nextCursor
            ? t('표시할 대화 메시지가 없습니다.', 'No messages to display.')
            : t(
                '이번에 불러온 기록에는 대화 메시지가 없습니다.',
                'The records just loaded hold no messages.',
              )}{' '}
          {t(
            '도구 실행과 추론은 Observability 탭에 있습니다.',
            'Tool runs and reasoning are in the Observability tab.',
          )}
        </Text>
      )}
      {messages.map((message, index) => {
        const askedId = onOpenRequest ? answeredRequest(messages, index) : null;
        const asked = askedId ? (requests?.message(askedId) ?? null) : null;
        return (
          <VStack gap={2} key={message.id}>
            <HistoryMessageView message={message} provider={session.provider} />
            {onOpenRequest && askedId && requests && (asked || requests.failure !== 'none') && (
              <RequestSummaryLine
                row={asked}
                isRunning={false}
                hasUsage={requests.hasUsage}
                failure={requests.failure}
                locale={locale}
                t={t}
                onOpen={() => onOpenRequest(asked?.id ?? 'latest')}
              />
            )}
          </VStack>
        );
      })}
      {status === 'loading' && (
        <Text role="status">{t('대화 기록을 읽고 있습니다…', 'Loading transcript…')}</Text>
      )}
      {error?.more && (
        <Text role="alert">
          {t('앱·CLI 메시지:', 'App/CLI message:')} {error.text}
        </Text>
      )}
      {nextCursor && (
        <Button
          label={t('다음 대화 기록 더 보기', 'Load more messages')}
          variant="secondary"
          isDisabled={status === 'loading'}
          onClick={() => {
            void load(nextCursor);
          }}
        />
      )}
    </VStack>
  );
}
