// Adapted from Astryx canvas-editor template: header, canvas and inspector regions.
// Synthetic design artifact only. Deliberately disconnected from desktop IPC and Providers.
import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes.js';
import { AppShell } from '@astryxdesign/core/AppShell';
import { SideNav, SideNavHeading, SideNavSection, SideNavItem } from '@astryxdesign/core/SideNav';
import { Layout, LayoutHeader, LayoutContent } from '@astryxdesign/core/Layout';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Heading } from '@astryxdesign/core/Heading';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { useLocale } from './locale.js';
import { LanguageSettingsPreview } from './language-settings-preview.js';
import {
  nodes,
  views,
  kindLabels,
  statusLabels,
  routeEdges,
  dependencyEdges,
  evidenceEdges,
  replayNode,
  stressCalls,
} from './observability-preview-data.js';
import type { SampleNode, View, Edge, Words } from './observability-preview-data.js';
import { productShortName } from './product.js';

const ink = 'var(--color-text-primary)';
const muted = 'var(--color-text-secondary)';
const surface = 'var(--color-background-surface)';
const border = 'var(--color-border)';
const colors: Record<SampleNode['provider'], string> = {
  Claude: 'var(--color-data-categorical-orange)',
  Codex: 'var(--color-data-categorical-blue)',
  Human: 'var(--color-data-categorical-purple)',
  Host: 'var(--color-data-categorical-teal)',
};
type Point = { x: number; y: number };
const routePositions: Record<string, Point> = {
  task: { x: 70, y: 100 },
  run: { x: 265, y: 100 },
  skill: { x: 460, y: 100 },
  read: { x: 655, y: 100 },
  approval: { x: 655, y: 235 },
  edit: { x: 460, y: 235 },
  'test-fail': { x: 265, y: 235 },
  retry: { x: 70, y: 235 },
  'test-pass': { x: 70, y: 370 },
  artifact: { x: 265, y: 370 },
  review: { x: 460, y: 370 },
  agent: { x: 655, y: 370 },
  finding: { x: 655, y: 505 },
  feedback: { x: 460, y: 505 },
  next: { x: 265, y: 505 },
  hidden: { x: 850, y: 100 },
};
const dagPositions: Record<string, Point> = {
  task: { x: 65, y: 105 },
  skill: { x: 265, y: 105 },
  read: { x: 465, y: 105 },
  approval: { x: 665, y: 105 },
  edit: { x: 665, y: 245 },
  'test-fail': { x: 465, y: 245 },
  retry: { x: 265, y: 245 },
  'test-pass': { x: 65, y: 385 },
  artifact: { x: 265, y: 385 },
  review: { x: 465, y: 385 },
  feedback: { x: 665, y: 385 },
  next: { x: 665, y: 525 },
};
const evidencePositions: Record<string, Point> = {
  skill: { x: 75, y: 100 },
  edit: { x: 75, y: 250 },
  retry: { x: 285, y: 250 },
  artifact: { x: 495, y: 250 },
  'test-fail': { x: 285, y: 100 },
  'test-pass': { x: 495, y: 100 },
  review: { x: 705, y: 100 },
  finding: { x: 705, y: 250 },
  feedback: { x: 495, y: 420 },
  next: { x: 705, y: 420 },
};
const architecture = [
  { label: 'Renderer', detail: 'Interaction', x: 60 },
  { label: 'Host', detail: 'Run + approval', x: 270 },
  { label: 'Adapter', detail: 'SDK / App Server', x: 480 },
  { label: 'Native CLI', detail: 'Skill / tools', x: 690 },
];

function statusSymbol(node: SampleNode, phase: number): string {
  if (node.id === 'approval' && phase === 1) return 'Ⅱ';
  if (
    node.kind === 'run' &&
    ((node.id === 'run' && phase < 3) || (node.id === 'review' && phase < 4))
  )
    return '◷';
  return node.status === 'running'
    ? '◷'
    : node.status === 'failed'
      ? '×'
      : node.status === 'pending'
        ? 'Ⅱ'
        : node.status === 'unknown'
          ? '?'
          : '✓';
}

function NodeGraphic({
  node,
  point,
  selected,
  dimmed,
  phase,
  tr,
  choose,
}: {
  node: SampleNode;
  point: Point;
  selected: boolean;
  dimmed: boolean;
  phase: number;
  tr: (words: Words) => string;
  choose: (id: string) => void;
}) {
  const color = node.status === 'failed' ? 'var(--color-error)' : colors[node.provider];
  return (
    <g
      transform={`translate(${point.x},${point.y})`}
      opacity={dimmed ? 0.25 : 1}
      role="button"
      tabIndex={dimmed ? -1 : 0}
      aria-label={`${tr(node.label)} · ${tr(kindLabels[node.kind])}`}
      aria-pressed={selected}
      aria-disabled={dimmed}
      onClick={() => {
        if (!dimmed) choose(node.id);
      }}
      onKeyDown={(event) => {
        if (!dimmed && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          choose(node.id);
        }
      }}
      style={{ cursor: 'pointer', outlineColor: 'var(--color-accent)' }}
    >
      <title>{`${tr(node.label)} — ${tr(node.detail)}`}</title>
      <rect
        x={-25}
        y={-30}
        width={180}
        height={83}
        rx={12}
        fill={surface}
        stroke={selected ? ink : border}
        strokeWidth={selected ? 2.5 : 1}
      />
      <circle cx={0} cy={0} r={13} fill={surface} stroke={color} strokeWidth={3} />
      <text
        x={0}
        y={5}
        textAnchor="middle"
        fill={ink}
        style={{ fontSize: 'var(--text-body-size)' }}
      >
        {statusSymbol(node, phase)}
      </text>
      <text x={23} y={-3} fill={muted} style={{ fontSize: 'var(--text-supporting-size)' }}>
        {node.provider} · {tr(kindLabels[node.kind])}
      </text>
      <text
        x={-10}
        y={32}
        fill={ink}
        style={{ fontSize: 'var(--text-body-size)', fontWeight: 'var(--font-weight-semibold)' }}
      >
        {tr(node.label)}
      </text>
    </g>
  );
}

function Graph({
  view,
  visible,
  selected,
  phase,
  matches,
  tr,
  choose,
  zoom,
}: {
  view: View;
  visible: SampleNode[];
  selected: string;
  phase: number;
  matches: (node: SampleNode) => boolean;
  tr: (words: Words) => string;
  choose: (id: string) => void;
  zoom: number;
}) {
  const positions =
    view === 'evidence' ? evidencePositions : view === 'dag' ? dagPositions : routePositions;
  const edges = view === 'evidence' ? evidenceEdges : view === 'dag' ? dependencyEdges : routeEdges;
  const present = new Set(visible.map((node) => node.id));
  const lines = edges.filter((edge) => present.has(edge.from) && present.has(edge.to));
  return (
    <svg
      viewBox="0 0 1030 600"
      width={(1030 * zoom) / 100}
      style={{ minWidth: (1030 * zoom) / 100, display: 'block' }}
      aria-label={tr(
        views.find((item) => item.id === view)?.title ?? {
          en: 'Execution graph',
          ko: '실행 그래프',
        },
      )}
      role="group"
    >
      <defs>
        <pattern id="observability-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.7" fill={border} />
        </pattern>
        <marker
          id="observability-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill={muted} />
        </marker>
      </defs>
      <rect width="1030" height="600" fill="url(#observability-grid)" />
      {lines.map((edge: Edge) => {
        const from = positions[edge.from];
        const to = positions[edge.to];
        if (!from || !to) return null;
        return (
          <g key={`${edge.from}-${edge.to}`}>
            <path
              d={`M ${from.x + 65} ${from.y + 10} L ${to.x + 65} ${to.y + 10}`}
              fill="none"
              stroke={
                view === 'route'
                  ? colors[nodes.find((node) => node.id === edge.from)?.provider ?? 'Host']
                  : muted
              }
              strokeWidth={view === 'route' ? 5 : 2}
              strokeDasharray={edge.derived ? '7 5' : undefined}
              markerEnd="url(#observability-arrow)"
            />
            {edge.label && (
              <text
                x={(from.x + to.x) / 2 + 65}
                y={from.y === to.y ? from.y - 45 : (from.y + to.y) / 2 - 5}
                textAnchor="middle"
                fill={muted}
                paintOrder="stroke"
                stroke={surface}
                strokeWidth={5}
                style={{ fontSize: 'var(--text-supporting-size)' }}
              >
                {tr(edge.label)}
                {edge.derived ? ' · DERIVED' : ''}
              </text>
            )}
          </g>
        );
      })}
      {visible.map((node) => {
        const point = positions[node.id];
        return point ? (
          <NodeGraphic
            key={node.id}
            node={node}
            point={point}
            selected={selected === node.id}
            dimmed={!matches(node)}
            phase={phase}
            tr={tr}
            choose={choose}
          />
        ) : null;
      })}
    </svg>
  );
}

function Timeline({
  tree,
  visible,
  selected,
  matches,
  tr,
  choose,
}: {
  tree: boolean;
  visible: SampleNode[];
  selected: string;
  matches: (node: SampleNode) => boolean;
  tr: (words: Words) => string;
  choose: (id: string) => void;
}) {
  const order = tree
    ? [
        'task',
        'run',
        'skill',
        'read',
        'hidden',
        'edit',
        'retry',
        'approval',
        'test-fail',
        'test-pass',
        'artifact',
        'review',
        'agent',
        'finding',
        'feedback',
        'next',
      ]
    : [
        'task',
        'approval',
        'feedback',
        'next',
        'run',
        'skill',
        'read',
        'edit',
        'retry',
        'hidden',
        'test-fail',
        'test-pass',
        'artifact',
        'review',
        'agent',
        'finding',
      ];
  const sorted = order.flatMap((id) => visible.filter((node) => node.id === id));
  return (
    <svg
      viewBox={`0 0 1030 ${sorted.length * 44 + 70}`}
      width="100%"
      style={{ minWidth: 'calc(var(--spacing-12) * 24)', display: 'block' }}
      role="group"
      aria-label={tree ? 'Trace waterfall' : 'Provider lanes'}
    >
      {[0, 40, 80, 120, 160, 200].map((second) => (
        <g key={second}>
          <line
            x1={365 + second * 3}
            x2={365 + second * 3}
            y1={30}
            y2={sorted.length * 44 + 60}
            stroke={border}
          />
          <text
            x={365 + second * 3}
            y={20}
            fill={muted}
            style={{ fontSize: 'var(--text-supporting-size)' }}
          >
            {second}s
          </text>
        </g>
      ))}
      {sorted.map((node, index) => {
        const depth = tree
          ? node.parent === 'skill'
            ? 3
            : node.parent === 'run' || node.parent === 'review'
              ? 2
              : node.parent
                ? 1
                : 0
          : 0;
        const y = 52 + index * 44;
        return (
          <g
            key={node.id}
            role="button"
            tabIndex={matches(node) ? 0 : -1}
            aria-disabled={!matches(node)}
            aria-label={`${tr(node.label)} · ${node.duration === null ? '?' : `${node.duration}s`}`}
            aria-pressed={selected === node.id}
            opacity={matches(node) ? 1 : 0.25}
            onClick={() => {
              if (matches(node)) choose(node.id);
            }}
            onKeyDown={(event) => {
              if (matches(node) && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                choose(node.id);
              }
            }}
            style={{ cursor: 'pointer', outlineColor: 'var(--color-accent)' }}
          >
            <rect
              x={0}
              y={y - 21}
              width={1025}
              height={40}
              rx={5}
              fill={selected === node.id ? 'var(--color-background-muted)' : surface}
              stroke={selected === node.id ? ink : border}
            />
            <circle cx={12 + depth * 14} cy={y} r={4} fill={colors[node.provider]} />
            <text
              x={25 + depth * 14}
              y={y + 5}
              fill={ink}
              style={{ fontSize: 'var(--text-body-size)' }}
            >
              {tr(node.label)}
            </text>
            <text
              x={265}
              y={y + 5}
              fill={muted}
              style={{ fontSize: 'var(--text-supporting-size)' }}
            >
              {tree ? tr(kindLabels[node.kind]) : node.provider}
            </text>
            {node.id !== 'hidden' && (
              <rect
                x={365 + node.start * 3}
                y={y - 10}
                width={Math.max(4, (node.duration ?? 0) * 3)}
                height={20}
                rx={4}
                fill={node.duration === null ? 'none' : colors[node.provider]}
                stroke={node.status === 'failed' ? 'var(--color-error)' : colors[node.provider]}
                strokeDasharray={node.duration === null ? '3 3' : undefined}
              />
            )}
            <text
              x={Math.min(995, 375 + (node.start + (node.duration ?? 0)) * 3)}
              y={y + 5}
              fill={muted}
              style={{ fontSize: 'var(--text-supporting-size)' }}
            >
              {node.id === 'hidden'
                ? 'UNKNOWN · not emitted'
                : node.duration === null
                  ? '?'
                  : `${node.duration}s`}
              {node.status === 'failed' ? ' ×' : ''}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Swimlanes({
  visible,
  selected,
  matches,
  tr,
  choose,
  filterKey,
  hasFilter,
}: {
  visible: SampleNode[];
  selected: string;
  matches: (node: SampleNode) => boolean;
  tr: (words: Words) => string;
  choose: (id: string) => void;
  filterKey: string;
  hasFilter: boolean;
}) {
  const [manualGroup, setManualGroup] = useState('Host');
  const [temporaryGroup, setTemporaryGroup] = useState({ key: '', id: '' });
  const [pageState, setPageState] = useState({ key: '', page: 0 });
  const providers: SampleNode['provider'][] = ['Human', 'Claude', 'Host', 'Codex'];
  const groups = providers
    .map((provider) => ({
      id: provider,
      all: visible.filter((node) => node.provider === provider),
      events: visible
        .filter((node) => node.provider === provider && matches(node))
        .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)),
    }))
    .filter((group) => group.all.length > 0);
  const matchedGroups = groups.filter((group) => group.events.length > 0);
  const expanded = hasFilter
    ? temporaryGroup.key === filterKey
      ? temporaryGroup.id
      : (matchedGroups.find((group) => group.id === manualGroup)?.id ?? matchedGroups[0]?.id ?? '')
    : manualGroup;
  const pageKey = `${filterKey}:${expanded}:${visible.length}`;
  const expandedEvents = groups.find((group) => group.id === expanded)?.events ?? [];
  const pageCount = Math.max(1, Math.ceil(expandedEvents.length / 8));
  const page = Math.min(pageState.key === pageKey ? pageState.page : 0, pageCount - 1);
  const pageEvents = expandedEvents.slice(page * 8, page * 8 + 8);
  const totalMatches = matchedGroups.reduce((total, group) => total + group.events.length, 0);
  const rows: (
    { type: 'group'; group: (typeof groups)[number] } | { type: 'event'; node: SampleNode }
  )[] = [];
  for (const group of groups) {
    if (hasFilter && group.events.length === 0) continue;
    rows.push({ type: 'group', group });
    if (expanded === group.id) for (const node of pageEvents) rows.push({ type: 'event', node });
  }
  const toggle = (id: string) => {
    const next = expanded === id ? '' : id;
    if (hasFilter) setTemporaryGroup({ key: filterKey, id: next });
    else setManualGroup(next);
    if (next) {
      const first = groups.find((group) => group.id === next)?.events[0];
      if (first) choose(first.id);
    }
  };
  const keyboard = (event: KeyboardEvent<SVGGElement>, action: () => void) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      action();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const controls = Array.from(
      event.currentTarget.ownerSVGElement?.querySelectorAll<SVGGElement>(
        '[data-timeline-control]',
      ) ?? [],
    );
    const index = controls.indexOf(event.currentTarget);
    const target =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? controls.length - 1
          : Math.max(
              0,
              Math.min(controls.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)),
            );
    event.preventDefault();
    controls[target]?.focus();
  };
  return (
    <VStack gap={3} padding={3}>
      <HStack gap={3} wrap="wrap" hAlign="between">
        <Text weight="semibold">
          {tr({ en: 'Task → run / actor → exact call', ko: '작업 → 실행 / 주체 → 개별 호출' })}
        </Text>
        <Text type="supporting">
          {tr({
            en: `${totalMatches} matching / ${visible.length} events in this replay · ${pageEvents.length} detail rows shown`,
            ko: `이 재생의 이벤트 ${visible.length}개 중 ${totalMatches}개 일치 · 상세 ${pageEvents.length}행 표시`,
          })}
        </Text>
      </HStack>
      <Text type="supporting">
        {tr({
          en: 'One group opens at a time, up to 8 calls per page. Search covers all fixture metadata before paging. Enter selects; ↑ ↓ moves focus.',
          ko: '한 번에 한 그룹, 페이지당 최대 8개 호출을 펼칩니다. 페이지를 나누기 전에 전체 시안 메타데이터를 검색합니다. Enter로 선택, ↑ ↓로 이동합니다.',
        })}
      </Text>
      {totalMatches === 0 ? (
        <Text>
          {tr({
            en: 'No matching fixture events. This is a search result, not a claim that native activity did not happen.',
            ko: '일치하는 시안 이벤트가 없습니다. 검색 결과이며 네이티브 동작이 없었다는 뜻은 아닙니다.',
          })}
        </Text>
      ) : (
        <VStack isScrollable>
          <svg
            viewBox={`0 0 1100 ${rows.length * 64 + 65}`}
            width="100%"
            style={{ minWidth: 'calc(var(--spacing-12) * 26)', display: 'block' }}
            role="group"
            aria-label={tr({ en: 'Grouped execution timeline', ko: '그룹 실행 타임라인' })}
          >
            {[0, 40, 80, 120, 160, 200].map((second) => (
              <g key={second}>
                <line
                  x1={330 + second * 3.5}
                  x2={330 + second * 3.5}
                  y1={35}
                  y2={rows.length * 64 + 50}
                  stroke={border}
                />
                <text
                  x={330 + second * 3.5}
                  y={23}
                  fill={muted}
                  style={{ fontSize: 'var(--text-body-size)' }}
                >
                  {second}s
                </text>
              </g>
            ))}
            {rows.map((row, index) => {
              const y = 50 + index * 64;
              if (row.type === 'group') {
                const { group } = row;
                const timed = group.events.filter((node) => node.id !== 'hidden');
                const start = timed.length ? Math.min(...timed.map((node) => node.start)) : 0;
                const knownEnds = timed
                  .filter((node) => node.duration !== null)
                  .map((node) => node.start + (node.duration ?? 0));
                const end = knownEnds.length ? Math.max(...knownEnds) : start;
                const unknown = group.events.filter((node) => node.duration === null).length;
                const problems = group.events.filter(
                  (node) => node.status === 'failed' || node.status === 'pending',
                ).length;
                return (
                  <g
                    key={group.id}
                    data-timeline-control="group"
                    tabIndex={0}
                    role="button"
                    aria-expanded={expanded === group.id}
                    aria-label={`${expanded === group.id ? tr({ en: 'Collapse', ko: '접기' }) : tr({ en: 'Expand', ko: '펼치기' })} ${group.id} · ${group.events.length}`}
                    onClick={() => toggle(group.id)}
                    onKeyDown={(event) => keyboard(event, () => toggle(group.id))}
                    style={{ cursor: 'pointer', outlineColor: 'var(--color-accent)' }}
                  >
                    <rect
                      x={0}
                      y={y - 8}
                      width={1090}
                      height={60}
                      rx={6}
                      fill="var(--color-background-muted)"
                      stroke={group.events.some((node) => node.id === selected) ? ink : border}
                    />
                    <text
                      x={12}
                      y={y + 12}
                      fill={ink}
                      style={{
                        fontSize: 'var(--text-body-size)',
                        fontWeight: 'var(--font-weight-semibold)',
                      }}
                    >
                      {expanded === group.id ? '▾' : '▸'} {group.id}
                      {group.id === 'Claude'
                        ? ' · run 01'
                        : group.id === 'Codex'
                          ? ' · run 02'
                          : ''}
                    </text>
                    <text
                      x={28}
                      y={y + 35}
                      fill={muted}
                      style={{ fontSize: 'var(--text-supporting-size)' }}
                    >
                      {group.events.length}/{group.all.length} {tr({ en: 'events', ko: '이벤트' })}{' '}
                      · {problems} {tr({ en: 'need attention', ko: '확인 필요' })}
                    </text>
                    <rect
                      x={330 + start * 3.5}
                      y={y + 12}
                      width={Math.max(5, (end - start) * 3.5)}
                      height={10}
                      rx={4}
                      fill={colors[group.id]}
                      opacity={0.6}
                      strokeDasharray={unknown ? '4 3' : undefined}
                    />
                    <text
                      x={330}
                      y={y + 43}
                      fill={muted}
                      style={{ fontSize: 'var(--text-supporting-size)' }}
                    >
                      DERIVED · {knownEnds.length ? `${start.toFixed(1)}–${end.toFixed(1)}s` : '?'}{' '}
                      {unknown ? ` · ? ${unknown}` : ''}
                    </text>
                  </g>
                );
              }
              const { node } = row;
              const x = 330 + node.start * 3.5;
              const color = node.status === 'failed' ? 'var(--color-error)' : colors[node.provider];
              return (
                <g
                  key={node.id}
                  data-timeline-control="event"
                  tabIndex={0}
                  role="button"
                  aria-pressed={selected === node.id}
                  aria-label={`${tr(node.label)} · ${tr(statusLabels[node.status])}`}
                  onClick={() => choose(node.id)}
                  onKeyDown={(event) => keyboard(event, () => choose(node.id))}
                  style={{ cursor: 'pointer', outlineColor: 'var(--color-accent)' }}
                >
                  <title>{`${tr(node.label)} · ${node.duration === null ? '?' : `${node.duration}s`} · ${node.source}`}</title>
                  <rect
                    x={0}
                    y={y - 8}
                    width={1090}
                    height={60}
                    rx={6}
                    fill={surface}
                    stroke={selected === node.id ? ink : border}
                    strokeWidth={selected === node.id ? 2 : 1}
                  />
                  <text x={30} y={y + 12} fill={ink} style={{ fontSize: 'var(--text-body-size)' }}>
                    {node.status === 'failed' ? '× ' : node.status === 'pending' ? 'Ⅱ ' : ''}
                    {tr(node.label)}
                  </text>
                  <text
                    x={30}
                    y={y + 36}
                    fill={muted}
                    style={{ fontSize: 'var(--text-supporting-size)' }}
                  >
                    {tr(kindLabels[node.kind])} · {node.evidence}
                  </text>
                  {node.id === 'hidden' ? (
                    <text
                      x={340}
                      y={y + 25}
                      fill={muted}
                      style={{ fontSize: 'var(--text-body-size)' }}
                    >
                      UNKNOWN · {tr({ en: 'not emitted', ko: '제공되지 않음' })}
                    </text>
                  ) : (
                    <>
                      {node.duration === 0 ? (
                        <path d={`M ${x} ${y + 8} l 8 10 l -8 10 l -8 -10 Z`} fill={color} />
                      ) : node.duration === null ? (
                        <circle
                          cx={x + 6}
                          cy={y + 18}
                          r={8}
                          fill={surface}
                          stroke={color}
                          strokeDasharray="3 3"
                        />
                      ) : (
                        <rect
                          x={x}
                          y={y + 8}
                          width={node.duration * 3.5}
                          height={20}
                          rx={4}
                          fill={color}
                        />
                      )}
                      <text
                        x={Math.min(1050, x + (node.duration ?? 0) * 3.5 + 10)}
                        y={y + 24}
                        fill={muted}
                        style={{ fontSize: 'var(--text-body-size)' }}
                      >
                        {node.duration === null ? '?' : `${node.duration}s`}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        </VStack>
      )}
      {expandedEvents.length > 0 && (
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Text>
            {expanded} · {page * 8 + 1}–{Math.min((page + 1) * 8, expandedEvents.length)} /{' '}
            {expandedEvents.length}
          </Text>
          <Button
            size="sm"
            label={tr({ en: 'Previous calls', ko: '이전 호출' })}
            isDisabled={page === 0}
            onClick={() => {
              setPageState({ key: pageKey, page: page - 1 });
              const first = expandedEvents[(page - 1) * 8];
              if (first) choose(first.id);
            }}
          />
          <Button
            size="sm"
            label={tr({ en: 'More calls', ko: '다음 호출' })}
            isDisabled={page + 1 >= pageCount}
            onClick={() => {
              setPageState({ key: pageKey, page: page + 1 });
              const first = expandedEvents[(page + 1) * 8];
              if (first) choose(first.id);
            }}
          />
        </HStack>
      )}
      <Text type="supporting">
        {tr({
          en: 'Summary = envelope of known event times, not summed CPU time. ? means missing end times. The entire row is selectable, including very short calls. No private reasoning is inferred.',
          ko: '요약은 알려진 이벤트 시각의 범위이며 CPU 시간의 합이 아닙니다. ?는 종료 시각 누락입니다. 아주 짧은 호출도 행 전체를 눌러 선택할 수 있습니다. 비공개 추론은 추정하지 않습니다.',
        })}
      </Text>
    </VStack>
  );
}

export default function ObservabilityPreview() {
  const { locale, t } = useLocale();
  const tr = (value: Words) => value[locale];
  const [view, setView] = useState<View>('lanes');
  const [mode, setMode] = useState<'light' | 'dark'>('light');
  const [selected, setSelected] = useState('test-fail');
  const [phase, setPhase] = useState(5);
  const [provider, setProvider] = useState('all');
  const [status, setStatus] = useState('all');
  const [execution, setExecution] = useState('all');
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [stressCount, setStressCount] = useState<0 | 100 | 300>(0);
  const [architectureView, setArchitectureView] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [topTab, setTopTab] = useState('observability');
  const activeView = views.find((item) => item.id === view) ?? views[0];
  const phaseLabels = [
    t('계획과 읽기', 'Plan & read'),
    t('승인 대기', 'Await approval'),
    t('첫 테스트 실패', 'First test fails'),
    t('재시도와 검증', 'Retry & verify'),
    t('Codex 리뷰', 'Codex review'),
    t('의견과 다음 승인', 'Feedback & next approval'),
  ];
  const fixture = view === 'lanes' ? [...nodes, ...stressCalls(stressCount)] : nodes;
  const visible = fixture
    .filter(
      (node) =>
        node.phase <= phase &&
        (execution === 'all' ||
          (execution === 'implementation'
            ? !['review', 'agent', 'finding', 'feedback', 'next'].includes(node.id)
            : ['task', 'artifact', 'review', 'agent', 'finding', 'feedback', 'next'].includes(
                node.id,
              ))),
    )
    .map((node) => replayNode(node, phase));
  const positionsForView =
    view === 'evidence'
      ? evidencePositions
      : view === 'dag'
        ? dagPositions
        : view === 'route'
          ? routePositions
          : null;
  const normalizedQuery =
    view === 'lanes' ? query.trim().normalize('NFKC').toLocaleLowerCase(locale) : '';
  const matches = (node: SampleNode) =>
    (provider === 'all' || node.provider === provider) &&
    (status === 'all' || node.status === status) &&
    (view !== 'lanes' || !attentionOnly || node.status === 'failed' || node.status === 'pending') &&
    (!normalizedQuery ||
      [node.id, tr(node.label), node.source, node.provider, tr(kindLabels[node.kind])]
        .join(' ')
        .normalize('NFKC')
        .toLocaleLowerCase(locale)
        .includes(normalizedQuery));
  const represented = visible.filter(
    (node) => (!positionsForView || positionsForView[node.id]) && matches(node),
  );
  const selection = represented.find((node) => node.id === selected) ?? represented[0];
  const selectedInView = selection?.id ?? '';
  const filterKey = `${normalizedQuery}:${provider}:${status}:${attentionOnly}:${execution}:${phase}:${stressCount}`;
  const hasFilter = !!normalizedQuery || provider !== 'all' || status !== 'all' || attentionOnly;
  const currentVisible = selection && visible.some((node) => node.id === selection.id);
  const choose = (id: string) => setSelected(id);
  const detailStatus =
    selection?.id === 'approval' && phase === 1
      ? t('승인 대기', 'Awaiting approval')
      : selection
        ? tr(statusLabels[selection.status])
        : '';
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      <AppShell
        variant="wash"
        height="fill"
        sideNav={
          <SideNav
            header={
              <SideNavHeading heading={productShortName} subheading="Classic · Observability" />
            }
            footer={
              <VStack gap={2} padding={3}>
                <Text type="supporting">
                  {t('시안 · 실제 실행 없음', 'MOCK · No real execution')}
                </Text>
                <LanguageSettingsPreview />
              </VStack>
            }
            collapsible
          >
            <SideNavSection title={t('프로젝트', 'Projects')}>
              <SideNavItem label="brash" collapsible>
                <SideNavItem label={t('오늘 · 12월 1일', 'Today · Dec 1')} collapsible>
                  <SideNavItem
                    label={t('로그인 리다이렉트 수정', 'Fix login redirect')}
                    isSelected={execution !== 'review'}
                    onClick={() => {
                      setExecution('all');
                      setTopTab('observability');
                    }}
                  />
                  <SideNavItem
                    label={t('인증 흐름 리뷰', 'Auth flow review')}
                    isSelected={execution === 'review'}
                    onClick={() => {
                      setExecution('review');
                      setTopTab('observability');
                    }}
                  />
                </SideNavItem>
              </SideNavItem>
              <SideNavItem label="auth-service" isDisabled />
              <SideNavItem label="atlas-notes" isDisabled />
            </SideNavSection>
          </SideNav>
        }
      >
        <Layout
          header={
            <LayoutHeader padding={4} hasDivider>
              <VStack gap={3}>
                <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
                  <Heading level={2}>{t('로그인 리다이렉트 수정', 'Fix login redirect')}</Heading>
                  <HStack gap={2} vAlign="center">
                    <Text type="supporting">
                      {t('인터랙티브 시안 · 가상 데이터', 'Interactive mock · Synthetic data')}
                    </Text>
                    <Button
                      size="sm"
                      variant="ghost"
                      label={
                        mode === 'light'
                          ? t('다크 모드', 'Dark mode')
                          : t('라이트 모드', 'Light mode')
                      }
                      onClick={() => setMode(mode === 'light' ? 'dark' : 'light')}
                    />
                  </HStack>
                </HStack>
                <TabList value={topTab} onChange={setTopTab} hasDivider>
                  <Tab value="conversation" label={t('대화', 'Conversation')} />
                  <Tab value="artifact" label={t('산출물', 'Artifacts')} />
                  <Tab value="observability" label={t('실행 관찰', 'Observability')} />
                </TabList>
              </VStack>
            </LayoutHeader>
          }
          content={
            <LayoutContent padding={0}>
              {topTab !== 'observability' ? (
                <VStack padding={6} gap={4}>
                  <Text type="supporting">
                    {t(
                      '완료 후 가상 요약 · 재생 시점과 별개',
                      'Post-run mock summary · outside replay time',
                    )}
                  </Text>
                  <Heading level={2}>
                    {topTab === 'conversation'
                      ? t('요청과 피드백', 'Request & feedback')
                      : t('리뷰 대상 · v2', 'Review target · v2')}
                  </Heading>
                  <Text>
                    {topTab === 'conversation'
                      ? t(
                          '로그인 후 리다이렉트 반복을 고쳐 주세요. → 재인증 후에도 원래 경로를 유지해 주세요.',
                          'Fix the redirect loop after login. → Keep the destination after reauthentication.',
                        )
                      : t(
                          'auth.ts · v2 · 상대 경로 정규화 · 테스트 12개 통과 · Codex 리뷰 의견 1개',
                          'auth.ts · v2 · Normalize relative paths · 12 tests passed · 1 Codex review suggestion',
                        )}
                  </Text>
                  <Button
                    label={t('실행 관찰로 돌아가기', 'Back to observability')}
                    onClick={() => setTopTab('observability')}
                  />
                </VStack>
              ) : (
                <VStack gap={4} padding={4}>
                  <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
                    <VStack gap={1}>
                      <Text type="supporting">
                        {t('선택한 방향 · 주체별 타임라인', 'CHOSEN DIRECTION · GROUPED SWIMLANES')}
                      </Text>
                      <Heading level={2}>{activeView ? tr(activeView.question) : ''}</Heading>
                    </VStack>
                    <Button
                      size="sm"
                      label={
                        architectureView
                          ? t('실행 기록 보기', 'Execution record')
                          : t('정적 구조 비교', 'Compare architecture')
                      }
                      onClick={() => setArchitectureView(!architectureView)}
                    />
                  </HStack>
                  <HStack gap={3} wrap="wrap" vAlign="center">
                    <Button
                      label={t('타임라인', 'Timeline')}
                      variant={view === 'lanes' ? 'primary' : 'secondary'}
                      onClick={() => setView('lanes')}
                    />
                    <Button
                      variant="ghost"
                      label={
                        archiveOpen
                          ? t('이전 시안 접기', 'Hide archived concepts')
                          : t('이전 4개 시안 비교', 'Compare 4 archived concepts')
                      }
                      onClick={() => {
                        setArchiveOpen(!archiveOpen);
                        if (archiveOpen) setView('lanes');
                      }}
                    />
                    <Text type="supporting">
                      {t(
                        '호출마다 행을 늘리지 않고 실행을 묶어 살펴봅니다.',
                        'Review grouped work before opening individual calls.',
                      )}
                    </Text>
                  </HStack>
                  {archiveOpen && (
                    <TabList
                      value={view}
                      onChange={(value) => {
                        const next = views.find((item) => item.id === value);
                        if (next) setView(next.id);
                      }}
                      hasDivider
                    >
                      {views
                        .filter((item) => item.id !== 'lanes')
                        .map((item) => (
                          <Tab key={item.id} value={item.id} label={tr(item.title)} />
                        ))}
                    </TabList>
                  )}
                  {view === 'lanes' && (
                    <HStack gap={3} wrap="wrap" vAlign="end">
                      <TextInput
                        label={t(
                          '이 실행의 전체 이벤트 검색',
                          'Search all events in this execution',
                        )}
                        value={query}
                        onChange={setQuery}
                        placeholder="fixture-201.ts"
                      />
                      <Selector
                        label={t('시안 데이터', 'Fixture size')}
                        value={String(stressCount)}
                        onChange={(value) => {
                          if (value === '0' || value === '100' || value === '300')
                            setStressCount(
                              Number(value) === 100 ? 100 : Number(value) === 300 ? 300 : 0,
                            );
                        }}
                        options={[
                          { value: '0', label: t('기본 작업', 'Original task') },
                          {
                            value: '100',
                            label: t('같은 실행 · 호출 100개 추가', 'Same run · 100 extra calls'),
                          },
                          {
                            value: '300',
                            label: t('같은 실행 · 호출 300개 추가', 'Same run · 300 extra calls'),
                          },
                        ]}
                      />
                      <Button
                        label={
                          attentionOnly
                            ? t('전체 상태로 돌아가기', 'Show all states')
                            : t('실패·승인 대기만', 'Focus failures & waits')
                        }
                        variant={attentionOnly ? 'primary' : 'secondary'}
                        onClick={() => setAttentionOnly(!attentionOnly)}
                      />
                    </HStack>
                  )}
                  {view !== 'lanes' && (
                    <Text type="supporting">
                      {t(
                        '이전 비교 시안 · 기본 작업만 표시합니다.',
                        'Archived comparison · shows the original task only.',
                      )}
                    </Text>
                  )}
                  <HStack gap={3} wrap="wrap" vAlign="end">
                    <Selector
                      label={t('실행 범위', 'Execution')}
                      value={execution}
                      onChange={(value) => setExecution(value ?? 'all')}
                      options={[
                        { value: 'all', label: t('작업 전체 · 실행 2개', 'Whole task · 2 runs') },
                        { value: 'implementation', label: 'Claude · run 01' },
                        { value: 'review', label: 'Codex · run 02' },
                      ]}
                    />
                    <Selector
                      label={t('주체 필터', 'Actor filter')}
                      value={provider}
                      onChange={(value) => setProvider(value ?? 'all')}
                      options={[
                        { value: 'all', label: t('모든 주체', 'All actors') },
                        ...Object.keys(colors),
                      ]}
                    />
                    <Selector
                      label={t('상태 필터', 'Status filter')}
                      value={status}
                      onChange={(value) => setStatus(value ?? 'all')}
                      options={[
                        { value: 'all', label: t('모든 상태', 'All states') },
                        ...Object.entries(statusLabels).map(([value, label]) => ({
                          value,
                          label: tr(label),
                        })),
                      ]}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      label={t('필터 초기화', 'Clear filters')}
                      onClick={() => {
                        setProvider('all');
                        setStatus('all');
                        setQuery('');
                        setAttentionOnly(false);
                      }}
                    />
                  </HStack>
                  <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Text weight="semibold">{t('가상 재생', 'Simulated replay')}</Text>
                      <Button
                        size="sm"
                        label="←"
                        tooltip={t('이전 단계', 'Previous phase')}
                        isDisabled={phase === 0}
                        onClick={() => setPhase(Math.max(0, phase - 1))}
                      />
                      <Text>
                        {phase + 1}/6 · {phaseLabels[phase]}
                      </Text>
                      <Button
                        size="sm"
                        label="→"
                        tooltip={t('다음 단계', 'Next phase')}
                        isDisabled={phase === 5}
                        onClick={() => setPhase(Math.min(5, phase + 1))}
                      />
                    </HStack>
                    <HStack gap={2}>
                      <Button
                        size="sm"
                        label="−"
                        tooltip={t('축소', 'Zoom out')}
                        isDisabled={zoom <= 75 || view === 'trace' || view === 'lanes'}
                        onClick={() => setZoom(Math.max(75, zoom - 25))}
                      />
                      <Button
                        size="sm"
                        label={`${zoom}%`}
                        tooltip={t('배율 초기화', 'Reset zoom')}
                        onClick={() => setZoom(100)}
                      />
                      <Button
                        size="sm"
                        label="+"
                        tooltip={t('확대', 'Zoom in')}
                        isDisabled={zoom >= 150 || view === 'trace' || view === 'lanes'}
                        onClick={() => setZoom(Math.min(150, zoom + 25))}
                      />
                    </HStack>
                  </HStack>
                  <HStack gap={3} vAlign="start" wrap="wrap">
                    <VStack
                      gap={3}
                      style={{ flex: '1 1 calc(var(--spacing-10) * 18)', minWidth: 0 }}
                    >
                      <Text type="supporting">
                        {architectureView
                          ? t(
                              '정적 구성 요소 지도 · 호출 기록이나 인과 관계가 아닙니다.',
                              'Static component map · Not a call record or causal trace.',
                            )
                          : activeView
                            ? tr(activeView.limit)
                            : ''}
                      </Text>
                      <VStack
                        isScrollable
                        style={{
                          border: `var(--border-width) solid ${border}`,
                          borderRadius: 'var(--radius-container)',
                          background: 'var(--color-background-muted)',
                        }}
                      >
                        {architectureView ? (
                          <svg
                            viewBox="0 0 940 380"
                            width="100%"
                            style={{ minWidth: 'calc(var(--spacing-12) * 17)' }}
                            role="img"
                            aria-label={t('정적 아키텍처', 'Static architecture')}
                          >
                            <text
                              x="50"
                              y="65"
                              fill={muted}
                              style={{ fontSize: 'var(--text-body-size)' }}
                            >
                              ARCHITECTURE · NOT EXECUTION
                            </text>
                            {architecture.map((item, index) => (
                              <g key={item.label}>
                                {index < architecture.length - 1 && (
                                  <path
                                    d={`M ${item.x + 160} 180 H ${item.x + 210}`}
                                    stroke={muted}
                                    strokeWidth={2}
                                  />
                                )}
                                <rect
                                  x={item.x}
                                  y={135}
                                  width={160}
                                  height={90}
                                  rx={12}
                                  fill={surface}
                                  stroke={border}
                                />
                                <text
                                  x={item.x + 20}
                                  y={170}
                                  fill={ink}
                                  style={{ fontSize: 'var(--text-body-size)' }}
                                >
                                  {item.label}
                                </text>
                                <text
                                  x={item.x + 20}
                                  y={200}
                                  fill={muted}
                                  style={{ fontSize: 'var(--text-supporting-size)' }}
                                >
                                  {item.detail}
                                </text>
                              </g>
                            ))}
                          </svg>
                        ) : view === 'lanes' ? (
                          <Swimlanes
                            visible={visible}
                            selected={selectedInView}
                            matches={matches}
                            tr={tr}
                            choose={choose}
                            filterKey={filterKey}
                            hasFilter={hasFilter}
                          />
                        ) : view === 'trace' ? (
                          <Timeline
                            tree={view === 'trace'}
                            visible={visible}
                            selected={selectedInView}
                            matches={matches}
                            tr={tr}
                            choose={choose}
                          />
                        ) : (
                          <Graph
                            view={view}
                            visible={visible}
                            selected={selectedInView}
                            phase={phase}
                            matches={matches}
                            tr={tr}
                            choose={choose}
                            zoom={zoom}
                          />
                        )}
                      </VStack>
                      <HStack gap={4} wrap="wrap">
                        <Text type="supporting">
                          {t('실선: 시안에 명시된 연결', 'Solid: explicit fixture link')}
                        </Text>
                        <Text type="supporting">
                          {t(
                            '점선: DERIVED 관계 / UNKNOWN 구간',
                            'Dashed: DERIVED relation / UNKNOWN span',
                          )}
                        </Text>
                        <Text type="supporting">
                          {t(
                            view === 'lanes'
                              ? '검색·필터에 맞는 이벤트만 그룹 안에서 표시'
                              : '필터 불일치는 문맥 유지를 위해 흐리게 표시',
                            view === 'lanes'
                              ? 'Only matching events appear inside groups'
                              : 'Filter mismatches are dimmed to preserve context',
                          )}
                        </Text>
                      </HStack>
                      <Text type="supporting">
                        {t(
                          '이 화면은 가상 예시입니다. 실제 실행 기록은 Electron 앱의 Observability 탭에서 확인하세요.',
                          'This screen uses simulated examples. View real execution records in the Electron app’s Observability tab.',
                        )}
                      </Text>
                    </VStack>
                    <VStack
                      gap={4}
                      padding={4}
                      style={{
                        flex: '1 1 calc(var(--spacing-10) * 6.5)',
                        maxWidth: 'calc(var(--spacing-10) * 8.5)',
                        border: `var(--border-width) solid ${border}`,
                        borderRadius: 'var(--radius-container)',
                        background: surface,
                      }}
                    >
                      <Text type="supporting">
                        {t('선택한 이벤트 · 가상 근거', 'SELECTED EVENT · MOCK EVIDENCE')}
                      </Text>
                      {!selection && (
                        <Text>
                          {t(
                            '현재 검색·필터·재생에 맞는 이벤트가 없습니다.',
                            'No event matches the current search, filters and replay.',
                          )}
                        </Text>
                      )}
                      {selection && (
                        <>
                          <Heading level={3}>{tr(selection.label)}</Heading>
                          <Text>
                            {selection.provider} · {tr(kindLabels[selection.kind])}
                          </Text>
                          <Text weight="semibold">
                            {currentVisible
                              ? detailStatus
                              : t(
                                  '현재 실행 범위 또는 재생 단계 밖',
                                  'Outside current execution or replay phase',
                                )}
                          </Text>
                          <Text>{tr(selection.detail)}</Text>
                          <VStack gap={2}>
                            <Text type="code">{selection.evidence}</Text>
                            <Text type="supporting">
                              {t('가상 이벤트 출처', 'Synthetic source')}: {selection.source}
                            </Text>
                            <Text type="supporting">
                              ID: {selection.id} · {t('부모', 'Parent')}: {selection.parent ?? '—'}
                            </Text>
                          </VStack>
                          <HStack gap={5}>
                            <VStack gap={1}>
                              <Text type="supporting">{t('소요 시간', 'Duration')}</Text>
                              <Text weight="semibold">
                                {selection.duration === null
                                  ? t('알 수 없음', 'Unknown')
                                  : `${selection.duration}s`}
                              </Text>
                            </VStack>
                            <VStack gap={1}>
                              <Text type="supporting">{t('토큰', 'Tokens')}</Text>
                              <Text weight="semibold">
                                {selection.tokens === null
                                  ? t('알 수 없음', 'Unknown')
                                  : selection.tokens.toLocaleString(locale)}
                              </Text>
                            </VStack>
                          </HStack>
                          <Text type="supporting">
                            {t(
                              '알 수 없음은 0이 아닙니다. 부모와 자식의 사용량을 합산하지 않습니다.',
                              'Unknown is not zero. Parent and child usage must not be added together.',
                            )}
                          </Text>
                          {selection.id === 'next' && (
                            <Text weight="semibold">
                              {t('의견 접수 ≠ 수정 승인', 'Feedback received ≠ edit approved')}
                            </Text>
                          )}
                        </>
                      )}
                      <VStack gap={2}>
                        <Text weight="semibold">{t('관찰 수준', 'Evidence levels')}</Text>
                        <Text type="supporting">
                          OBSERVED ·{' '}
                          {t('직접 이벤트 (이 화면에서는 가상)', 'Direct event (synthetic here)')}
                        </Text>
                        <Text type="supporting">
                          DERIVED ·{' '}
                          {t(
                            '출처가 명시된 계산 또는 관계',
                            'Calculation or relation with sources',
                          )}
                        </Text>
                        <Text type="supporting">
                          UNKNOWN · {t('내보내지 않은 내부 동작', 'Internal detail not emitted')}
                        </Text>
                      </VStack>
                    </VStack>
                  </HStack>
                </VStack>
              )}
            </LayoutContent>
          }
        />
      </AppShell>
    </Theme>
  );
}
