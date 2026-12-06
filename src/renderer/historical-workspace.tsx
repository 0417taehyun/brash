import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import type { DesktopBridge } from '../contracts/desktop.js';
import type { HandoffSource } from '../contracts/handoff.js';
import type { HistoryEvidence } from '../contracts/history-evidence.js';
import { DocumentViewer } from './artifact-viewer.js';
import { HistoryObservability } from './history-observability.js';
import type { BrashRun } from './history-observability.js';
import { useLocale } from './locale.js';

type Props = {
  source: HandoffSource;
  bridge: DesktopBridge;
  view: 'artifacts' | 'observability';
  /** The bound conversation's Provider, for a `session` source. */
  nativeProvider?: string;
  runs?: readonly BrashRun[];
  renderRun?: (runId: string) => ReactNode;
  refreshKey?: string;
  /** The request Observability selects first. */
  initialRequest?: string;
};
export function HistoricalWorkspace(props: Props) {
  const key = `${props.source.kind}:${props.source.kind === 'history' ? props.source.provider : ''}:${props.source.id}`;
  return <EvidenceWorkspace key={key} {...props} identity={key} />;
}
function EvidenceWorkspace({
  source,
  bridge,
  view,
  identity,
  nativeProvider,
  runs,
  renderRun,
  refreshKey,
  initialRequest,
}: Props & { identity: string }) {
  const { t, locale } = useLocale();
  const [evidence, setEvidence] = useState<HistoryEvidence | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const provider = source.kind === 'history' ? source.provider : null;
  useEffect(() => {
    let active = true;
    setError('');
    const request = provider
      ? bridge.historyInspect(provider, source.id)
      : bridge.appInspect(source.id);
    void request.then(
      (value) => {
        if (active) setEvidence(value);
      },
      (reason: unknown) => {
        if (active) setError(String(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [bridge, provider, source.id, revision, refreshKey]);
  const failure = error && (
    <VStack gap={3} padding={4}>
      <Text role="alert">{error}</Text>
      <Button
        label={t('다시 불러오기', 'Retry')}
        onClick={() => setRevision((value) => value + 1)}
      />
    </VStack>
  );
  // A failed re-read keeps what was shown.
  if (failure && !evidence) return failure;
  if (!evidence)
    return (
      <VStack padding={4}>
        <Text role="status">{t('대화 기록을 확인하는 중…', 'Reading conversation evidence…')}</Text>
      </VStack>
    );
  const notices: Record<string, string> = {
    'native-transcript-unavailable': t(
      '전체 원본 기록을 읽지 못해 제공된 대화 기록만 표시합니다. 과거 도구와 문서가 빠질 수 있습니다.',
      'The complete native file was unavailable. Available conversation records may omit earlier tools and documents.',
    ),
    'native-evidence-unavailable': t(
      '원본 실행 근거를 제공받지 못했습니다.',
      'Native execution evidence was unavailable.',
    ),
    'history-page-limit': t(
      '기록 조회 한도에 도달했습니다. 일부 과거 기록은 포함되지 않았습니다.',
      'The history retrieval limit was reached. Some records were not included.',
    ),
    'history-event-limit': t(
      '이벤트 표시 한도에 도달해 가장 최근 1만 개만 표시합니다. 그 앞의 실행 기록은 빠졌습니다.',
      'The event limit was reached, so only the latest 10,000 are shown. Earlier execution records are omitted.',
    ),
    'history-usage-limit': t(
      '사용량 기록 한도에 도달해 일부만 셌습니다.',
      'The usage record limit was reached, so only part was counted.',
    ),
    'history-document-limit': t(
      '문서 참조 한도에 도달했습니다. 일부 문서는 목록에서 빠졌습니다.',
      'The document reference limit was reached. Some documents are omitted.',
    ),
  };
  return (
    <VStack gap={3} height="100%" style={{ minHeight: 0, minWidth: 0 }}>
      {failure}
      {evidence.notices.map((notice) => (
        <Text key={notice} type="supporting">
          {notices[notice] ?? notice}
        </Text>
      ))}
      {!evidence.complete && (
        <Text role="status">
          {t('일부 기록만 확인되었습니다.', 'Only part of the history could be inspected.')}
        </Text>
      )}
      {view === 'observability' ? (
        <HistoryObservability
          evidence={evidence}
          locale={locale}
          provider={provider ?? 'app'}
          nativeProvider={provider ?? nativeProvider ?? 'app'}
          runs={runs ?? []}
          renderRun={renderRun}
          initialRequest={initialRequest ?? 'latest'}
        />
      ) : (
        <DocumentViewer
          identity={identity}
          sessionId={source.kind === 'session' ? source.id : null}
          bridge={bridge}
          evidence={evidence}
          onRefresh={() => setRevision((value) => value + 1)}
        />
      )}
    </VStack>
  );
}
