import { useEffect, useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { Heading } from '@astryxdesign/core/Heading';
import type { ArtifactContent, DesktopBridge } from '../contracts/desktop.js';
import { useLocale } from './locale.js';
import type { HistoryEvidence } from '../contracts/history-evidence.js';

const opened = new Map<string, ArtifactContent>();
type View =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty' }
  | { status: 'ready'; data: ArtifactContent; target: string };
export function DocumentViewer({
  identity,
  sessionId,
  evidence,
  bridge,
  onRefresh,
}: {
  identity: string;
  sessionId: string | null;
  evidence: HistoryEvidence;
  bridge: DesktopBridge;
  onRefresh: () => void;
}) {
  const { t, locale } = useLocale();
  const [external, setExternal] = useState(() => opened.get(identity));
  const [selected, setSelected] = useState(external ? '@opened' : '');
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [issues, setIssues] = useState<string[]>([]);
  const [view, setView] = useState<View>({ status: 'empty' });
  const lifetime = useRef(true);
  const candidates = evidence.documents;
  const chosen =
    candidates.find((item) => item.id === selected) ??
    candidates.find((item) => item.status === 'available') ??
    candidates[0];
  const isExternal = selected === '@opened' && Boolean(external);
  const path = isExternal ? undefined : chosen?.id;
  const version = isExternal ? external?.version : chosen?.status;
  const target = `${identity}:${isExternal ? '@opened' : (path ?? '')}:${version ?? ''}:${revision}`;
  useEffect(() => {
    lifetime.current = true;
    return () => {
      lifetime.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setNotice('');
    if (isExternal && external) setView({ status: 'ready', data: external, target });
    else if (!path) setView({ status: 'empty' });
    else if (chosen?.status !== 'available')
      setView({
        status: 'error',
        message: t(
          '참조된 문서를 열 수 없습니다. 파일이 이동되었거나 삭제되었을 수 있습니다.',
          'The referenced document is unavailable. It may have moved or been deleted.',
        ),
      });
    else {
      setView({ status: 'loading' });
      void bridge.historyDocument(path).then(
        (data) => {
          if (active) setView({ status: 'ready', data, target });
        },
        (error: unknown) => {
          if (active) setView({ status: 'error', message: String(error) });
        },
      );
    }
    return () => {
      active = false;
    };
  }, [bridge, identity, path, version, target, external, isExternal, chosen?.status, t, locale]);
  const previewUrl =
    view.status === 'ready' && view.target === target ? view.data.previewUrl : undefined;
  useEffect(() => {
    setIssues([]);
    if (!previewUrl) return;
    let active = true;
    const poll = () => {
      void bridge.previewIssues(previewUrl).then(
        (value) => {
          if (active) setIssues(value);
        },
        (error: unknown) => {
          if (active) setNotice(String(error));
        },
      );
    };
    poll();
    const timer = window.setInterval(poll, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [bridge, previewUrl]);
  async function openHtml() {
    setPending(true);
    setNotice('');
    try {
      const content = await bridge.openHtml(sessionId, locale);
      if (content) {
        opened.set(identity, content);
        if (lifetime.current) {
          setExternal(content);
          setSelected('@opened');
        }
      }
    } catch (error) {
      if (lifetime.current) setNotice(String(error));
    } finally {
      if (lifetime.current) setPending(false);
    }
  }
  async function refresh() {
    setPending(true);
    setNotice('');
    try {
      if (isExternal && external?.previewUrl) {
        const content = await bridge.refreshHtml(external.previewUrl);
        opened.set(identity, content);
        if (lifetime.current) setExternal(content);
      } else onRefresh();
      if (lifetime.current) setRevision((value) => value + 1);
    } catch (error) {
      if (lifetime.current) setNotice(String(error));
    } finally {
      if (lifetime.current) setPending(false);
    }
  }
  return (
    <VStack gap={3} padding={4} height="100%" style={{ minHeight: 0 }}>
      <HStack gap={3} wrap="wrap" vAlign="center">
        <Selector
          label={t('열린 문서', 'Open document')}
          isLabelHidden
          hasSearch
          searchPlaceholder={t('문서 검색', 'Find document')}
          emptyText={t('문서 없음', 'No documents')}
          emptySearchText={t('검색 결과 없음', 'No matches')}
          placeholder={t('문서 선택', 'Choose document')}
          value={isExternal ? '@opened' : (chosen?.id ?? '')}
          width="min(28rem, 100%)"
          options={[
            ...(external ? [{ value: '@opened', label: external.name }] : []),
            ...candidates.map((item) => ({
              value: item.id,
              label: `${item.name}${item.isUnbuiltSource ? t(' · 빌드 전 원본', ' · unbuilt source') : ''}${item.status === 'available' ? '' : t(' · 열 수 없음', ' · unavailable')}`,
              description: item.path,
            })),
          ]}
          onChange={(value) => {
            if (value) setSelected(value);
          }}
        />
        <Button
          label={t('HTML 열기', 'Open HTML')}
          size="sm"
          isDisabled={pending}
          onClick={() => void openHtml()}
        />
        <Button
          label={t('문서 새로고침', 'Refresh documents')}
          variant="ghost"
          size="sm"
          isDisabled={pending}
          onClick={() => void refresh()}
        />
      </HStack>
      {notice && <Text role="alert">{notice}</Text>}
      {issues.length > 0 && (
        <Text role="alert">
          {t(
            '화면 리소스를 열지 못했습니다. 파일 누락·크기·폴더 범위를 확인하세요:',
            'Some web assets could not load. Check missing files, size and folder scope:',
          )}{' '}
          {issues.join(', ')}
        </Text>
      )}
      {view.status === 'loading' && (
        <Text role="status">{t('문서를 여는 중…', 'Opening document…')}</Text>
      )}
      {view.status === 'error' && <Text role="alert">{view.message}</Text>}
      {view.status === 'empty' && (
        <VStack gap={3} padding={6}>
          <Heading level={2}>
            {t('시안과 도식을 여기서 직접 사용하세요', 'Explore designs and diagrams here')}
          </Heading>
          <Text>
            {t(
              '확인한 기록에서 HTML 문서 참조를 찾지 못했습니다. 다른 위치의 학습 자료나 시안은 HTML 열기로 선택하세요.',
              'No HTML references were found in the inspected records. Use Open HTML for learning material or designs saved elsewhere.',
            )}
          </Text>
        </VStack>
      )}
      {view.status === 'ready' && view.target === target && (
        <>
          <Text size="sm" color="secondary">
            {view.data.name} · {t('문서 버전', 'Document version')} {view.data.version.slice(0, 8)}
          </Text>
          {view.data.kind === 'html' && view.data.previewUrl ? (
            <>
              {/* eslint-disable-next-line no-restricted-syntax -- Astryx has no sandboxed frame; the Viewer must isolate agent HTML. */}
              <iframe
                title={`${t('뷰어', 'Viewer')}: ${view.data.name}`}
                src={view.data.previewUrl}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
                style={{
                  width: '100%',
                  flex: 1,
                  minHeight: '60vh',
                  border: 'var(--border-width) solid var(--color-border)',
                  borderRadius: 'var(--radius-container)',
                  background: 'var(--color-background-surface)',
                }}
              />
              <Text size="sm" color="secondary">
                {t(
                  'HTML과 같은 폴더 아래의 화면 리소스를 표시합니다. 외부 인터넷·개발 서버 연결은 지원하지 않습니다.',
                  'Displays HTML and local web assets within its folder. Internet and development server connections are not supported.',
                )}
              </Text>
            </>
          ) : view.data.kind === 'image' ? (
            // eslint-disable-next-line no-restricted-syntax -- Astryx has no plain image element; Thumbnail and Lightbox crop or cover the page.
            <img
              src={view.data.content}
              alt={view.data.name}
              style={{ maxWidth: '100%', maxHeight: '75vh', objectFit: 'contain' }}
            />
          ) : view.data.kind === 'pdf' ? (
            <Text>
              {t('PDF 미리보기는 아직 지원하지 않습니다.', 'PDF previews are not supported yet.')}
            </Text>
          ) : view.data.kind === 'html' ? (
            <Text role="alert">
              {t(
                '미리보기 주소를 받지 못했습니다. 다시 여세요.',
                'Preview address missing. Reopen the document.',
              )}
            </Text>
          ) : (
            <VStack isScrollable style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              <Text type="code">{view.data.content}</Text>
            </VStack>
          )}
        </>
      )}
    </VStack>
  );
}
