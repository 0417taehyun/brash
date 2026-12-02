import { t, useLocale } from './locale.js';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Markdown } from '@astryxdesign/core/Markdown';
import { Heading } from '@astryxdesign/core/Heading';
import { Card } from '@astryxdesign/core/Card';
import { Button } from '@astryxdesign/core/Button';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { parseA2uiText } from '../contracts/a2ui.js';
import type { A2uiComponent, A2uiReference, A2uiSurface } from '../contracts/a2ui.js';
import type { DesktopBridge, Run } from '../contracts/desktop.js';

type Flow = Extract<A2uiComponent, { component: 'FlowDiagram' }>;
type Choices = Extract<A2uiComponent, { component: 'ChoiceCards' }>;
type SelectedItem = Flow['nodes'][number];

function Explanation({
  component,
  onAction,
  canSend,
}: {
  component: Flow | Choices;
  onAction: (itemId: string) => Promise<void>;
  canSend: boolean;
}) {
  const [selected, setSelected] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const marker = useId();
  const svg = useRef<SVGSVGElement>(null);
  const [columns, setColumns] = useState(3);
  useEffect(() => {
    if (!svg.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setColumns(Math.max(1, Math.min(3, Math.floor(entry.contentRect.width / 240))));
    });
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, [component.component]);
  const items = component.component === 'FlowDiagram' ? component.nodes : component.choices;
  const item: SelectedItem | undefined = items.find((entry) => entry.id === selected);
  const send = async () => {
    if (!item?.action || sending || !canSend) return;
    setSending(true);
    setError('');
    try {
      await onAction(item.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  };
  return (
    <VStack gap={4}>
      <Heading level={3}>{component.title}</Heading>
      <Text type="supporting" color="secondary">
        {component.component === 'FlowDiagram'
          ? t('단계를 눌러 살펴보세요.', 'Select a step to explore.')
          : t('대안을 골라 비교해 보세요.', 'Select an option to compare.')}{' '}
        {t('선택만으로 요청이 전송되지는 않습니다.', 'Selecting does not send a request.')}{' '}
      </Text>
      {component.component === 'FlowDiagram' ? (
        <VStack gap={3}>
          <svg
            ref={svg}
            viewBox={`0 0 ${columns * 240} ${Math.ceil(items.length / columns) * 140}`}
            role="group"
            aria-label={component.title}
            style={{ width: '100%', height: 'auto', overflow: 'visible' }}
          >
            <defs>
              <marker
                id={marker}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--color-text-secondary)" />
              </marker>
            </defs>
            {component.edges.map((edge, index) => {
              const from = items.findIndex((node) => node.id === edge.from);
              const to = items.findIndex((node) => node.id === edge.to);
              const sameRow = Math.floor(from / columns) === Math.floor(to / columns);
              const forward = from < to;
              const sx = (from % columns) * 240 + (sameRow ? (forward ? 220 : 20) : 120);
              const sy = Math.floor(from / columns) * 140 + (sameRow ? 55 : forward ? 90 : 20);
              const tx = (to % columns) * 240 + (sameRow ? (forward ? 20 : 220) : 120);
              const ty = Math.floor(to / columns) * 140 + (sameRow ? 55 : forward ? 20 : 90);
              const fx = (from % columns) * 240;
              const fy = Math.floor(from / columns) * 140;
              const dx = (to % columns) * 240;
              const dy = Math.floor(to / columns) * 140;
              let path = sameRow
                ? `M ${sx} ${sy} L ${tx} ${ty}`
                : `M ${sx} ${sy} C ${sx} ${sy + (forward ? 55 : -55)}, ${tx} ${ty + (forward ? -55 : 55)}, ${tx} ${ty}`;
              if (from === to)
                path = `M ${fx + 80} ${fy + 90} C ${fx + 80} ${fy + 130}, ${fx + 160} ${fy + 130}, ${fx + 160} ${fy + 90}`;
              else if (sameRow && Math.abs(from - to) > 1)
                path = `M ${fx + 120} ${fy + 20} L ${fx + 120} ${fy + 5} L ${dx + 120} ${dy + 5} L ${dx + 120} ${dy + 20}`;
              else if (Math.abs(fy - dy) > 140)
                path = `M ${fx + 120} ${fy + 90} L ${fx + 120} ${fy + 115} L ${columns * 240 - 5} ${fy + 115} L ${columns * 240 - 5} ${dy + 115} L ${dx + 120} ${dy + 115} L ${dx + 120} ${dy + 90}`;
              return (
                <g key={`${edge.from}-${edge.to}-${index}`}>
                  <path
                    d={path}
                    fill="none"
                    stroke="var(--color-text-secondary)"
                    strokeWidth="2"
                    markerEnd={`url(#${marker})`}
                  />
                  <title>{`${items[from]?.label ?? edge.from} → ${items[to]?.label ?? edge.to}${edge.label ? `: ${edge.label}` : ''}`}</title>
                </g>
              );
            })}
            {component.nodes.map((node, index) => (
              <g
                key={node.id}
                transform={`translate(${(index % columns) * 240 + 20} ${Math.floor(index / columns) * 140 + 20})`}
                role="button"
                aria-label={node.label}
                aria-pressed={selected === node.id}
                tabIndex={0}
                onClick={() => setSelected(node.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelected(node.id);
                  }
                }}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  width="200"
                  height="70"
                  rx="12"
                  fill={
                    selected === node.id ? 'var(--color-accent)' : 'var(--color-background-card)'
                  }
                  stroke={
                    selected === node.id ? 'var(--color-accent)' : 'var(--color-border-emphasized)'
                  }
                  strokeWidth="2"
                />
                <text
                  x="100"
                  y="29"
                  textAnchor="middle"
                  fill={
                    selected === node.id ? 'var(--color-on-accent)' : 'var(--color-text-primary)'
                  }
                  style={{
                    fontSize: 'var(--text-body-size)',
                    fontWeight: 'var(--font-weight-semibold)',
                  }}
                >
                  <tspan x="100">{node.label.slice(0, 14)}</tspan>
                  <tspan x="100" dy="22">
                    {node.label.slice(14, 28)}
                  </tspan>
                </text>
                <title>{node.label}</title>
              </g>
            ))}
          </svg>
          <Collapsible
            trigger={<Text>{t('연결 관계 읽기', 'Read connections')}</Text>}
            defaultIsOpen={false}
          >
            <VStack gap={2}>
              {component.edges.map((edge, index) => (
                <Text key={index} type="supporting">
                  {items.find((node) => node.id === edge.from)?.label} →{' '}
                  {items.find((node) => node.id === edge.to)?.label}
                  {edge.label ? ` · ${edge.label}` : ''}
                </Text>
              ))}
            </VStack>
          </Collapsible>
        </VStack>
      ) : (
        <HStack gap={4} wrap="wrap" align="stretch">
          {component.choices.map((choice) => (
            <VStack
              key={choice.id}
              style={{ flex: '1 1 calc(var(--spacing-12) * 4)', minWidth: 0 }}
            >
              <Card>
                <VStack gap={3}>
                  <Button
                    label={choice.label}
                    variant={selected === choice.id ? 'primary' : 'secondary'}
                    aria-pressed={selected === choice.id}
                    onClick={() => setSelected(choice.id)}
                  />
                  <Text>{choice.detail}</Text>
                </VStack>
              </Card>
            </VStack>
          ))}
        </HStack>
      )}
      {item && (
        <Card variant="muted">
          <VStack gap={3}>
            <Text weight="semibold">{item.label}</Text>
            <Text>{item.detail}</Text>
            {item.action && (
              <>
                <Text type="supporting">
                  {t('보낼 질문:', 'Question to send:')}{' '}
                  {item.action.event.userMessage ?? `${item.label}: ${item.detail}`}
                </Text>
                <Button
                  label={t('이 선택으로 질문하기', 'Ask about this selection')}
                  variant="primary"
                  isDisabled={!canSend}
                  isLoading={sending}
                  onClick={() => {
                    void send();
                  }}
                />
                {!canSend && (
                  <Text type="supporting">
                    {t(
                      '이전 도식은 살펴볼 수 있습니다. 새 질문은 입력창에서 보내주세요.',
                      'Previous diagrams remain readable. Send new questions from the composer.',
                    )}{' '}
                  </Text>
                )}
              </>
            )}
            {error && (
              <Text role="alert">
                {t('앱·CLI 메시지:', 'App/CLI message:')} {error}
              </Text>
            )}
          </VStack>
        </Card>
      )}
    </VStack>
  );
}

function Surface({
  surface,
  canSend,
  onAction,
}: {
  surface: A2uiSurface;
  canSend: boolean;
  onAction: (reference: A2uiReference) => Promise<void>;
}) {
  const render = (id: string): ReactNode => {
    const component = surface.components.find((value) => value.id === id);
    if (!component) return null;
    if (component.component === 'Text') return <Text key={id}>{component.text}</Text>;
    if (component.component === 'Column')
      return (
        <VStack key={id} gap={5}>
          {component.children.map(render)}
        </VStack>
      );
    return (
      <Explanation
        key={id}
        component={component}
        canSend={canSend}
        onAction={(itemId) => onAction({ surfaceId: surface.id, componentId: id, itemId })}
      />
    );
  };
  return <VStack gap={4}>{render('root')}</VStack>;
}

export function A2uiReply({
  run,
  sessionId,
  bridge,
  canSend,
}: {
  run: Run;
  sessionId: string;
  bridge: DesktopBridge;
  canSend: boolean;
}) {
  useLocale();
  const final = !['running', 'waiting', 'stopping'].includes(run.status);
  const parsed = useMemo(() => parseA2uiText(run.text, final), [run.text, final]);
  return (
    <VStack gap={5}>
      {parsed.blocks.map((block, index) =>
        block.kind === 'text' ? (
          <VStack key={index} style={{ overflowWrap: 'anywhere' }}>
            <Markdown
              density="compact"
              headingLevelStart={3}
              contentWidth="100%"
              isStreaming={!final}
            >
              {block.text}
            </Markdown>
          </VStack>
        ) : (
          <Surface
            key={`${run.id}-${block.surface.id}`}
            surface={block.surface}
            canSend={canSend}
            onAction={async (reference) => {
              await bridge.send({
                sessionId,
                text: t('도식에서 선택한 질문', 'Question selected from diagram'),
                attachmentIds: [],
                a2ui: { ...reference, runId: run.id },
              });
            }}
          />
        ),
      )}
      {parsed.pending && (
        <Text role="status">{t('도식을 구성하고 있습니다…', 'Building diagram…')}</Text>
      )}
      {parsed.errors.map((error, index) => (
        <Text key={index} role="alert">
          {t('도식을 표시하지 못했습니다:', 'Could not display diagram:')} {error}
        </Text>
      ))}
    </VStack>
  );
}
