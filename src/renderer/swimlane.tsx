import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { useLocale } from './locale.js';
import { layoutLanes } from './swimlane-model.js';
import type { LaneItem, LaneKind, LaneStatus } from './swimlane-model.js';

const ink = 'var(--color-text-primary)';
const muted = 'var(--color-text-secondary)';
const border = 'var(--color-border)';
const band = 'var(--color-background-muted)';
const kindColor: Record<LaneKind, string> = {
  user: 'var(--color-data-categorical-purple)',
  wait: 'var(--color-data-categorical-purple)',
  agent: 'var(--color-data-categorical-blue)',
  skill: 'var(--color-data-categorical-teal)',
  tool: 'var(--color-data-categorical-orange)',
  host: 'var(--color-data-categorical-green)',
};
// Failed and cancelled items carry a drawn × on the mark instead of a text glyph.
const glyph: Partial<Record<LaneStatus, string>> = {
  waiting: 'Ⅱ ',
  running: '… ',
  requested: '? ',
  unknown: '? ',
};
const zooms = [1, 2, 4, 8, 16];
const row = 30;
const pad = 8;
const axis = 30;
const labelWidth = 190;

function duration(ms: number) {
  if (ms > 0 && ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

export function Swimlane({
  items,
  matches,
  selected,
  onSelect,
  laneTitle,
  itemLabel,
  statusLabel,
}: {
  items: readonly LaneItem[];
  matches: (item: LaneItem) => boolean;
  selected: string;
  onSelect: (id: string) => void;
  laneTitle: (lane: { key: string; kind: LaneKind }) => string;
  itemLabel: (item: LaneItem) => string;
  statusLabel: (status: LaneStatus) => string;
}) {
  const { t, locale } = useLocale();
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(640);
  const plot = useRef<HTMLElement>(null);
  const width = fit * zoom;
  // Pack rows by drawn size, so a 14-unit point never overlaps its neighbour in one row.
  const layout = useMemo(() => layoutLanes(items, 2000, 16 / width), [items, width]);
  const total = layout.lanes.reduce((sum, lane) => sum + lane.items.length, 0);
  const empty = total === 0;
  useEffect(() => {
    const element = plot.current;
    if (!element) return;
    // 100% means "fit the visible plot"; zoom multiplies the measured width.
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFit(Math.max(320, Math.floor(entry.contentRect.width) - 56));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [empty]);
  const tops: number[] = [];
  let height = axis;
  for (const lane of layout.lanes) {
    tops.push(height);
    height += lane.rows * row + pad * 2;
  }
  // Where the next mark in the same lane row starts, so outside labels never run into it.
  const nextStart = new Map<string, number>();
  for (const lane of layout.lanes) {
    const sorted = [...lane.items].sort((a, b) => a.row - b.row || a.x0 - b.x0);
    sorted.forEach((placed, i) => {
      const after = sorted[i + 1];
      if (after?.row === placed.row) nextStart.set(placed.item.id, after.x0);
    });
  }
  const keyboardOrder = layout.lanes
    .flatMap((lane, laneIndex) => lane.items.map((placed) => ({ ...placed, laneIndex })))
    .filter((placed) => matches(placed.item))
    .sort((a, b) => a.x0 - b.x0 || a.laneIndex - b.laneIndex);
  const focusId =
    keyboardOrder.find((placed) => placed.item.id === selected)?.item.id ??
    keyboardOrder[0]?.item.id;
  const matched = keyboardOrder.length;
  const untimed = layout.lanes.reduce(
    (sum, lane) => sum + lane.items.filter((placed) => placed.item.start === null).length,
    0,
  );
  const tick = (fraction: number) =>
    layout.axis === 'time'
      ? duration(fraction * layout.span)
      : `#${Math.max(1, Math.round(fraction * layout.span))}`;
  const when = (item: LaneItem) =>
    item.start === null
      ? t('시각 미기록', 'Time not recorded')
      : `${new Date(item.start).toLocaleTimeString(locale)}${item.end !== null && item.end > item.start ? ` · ${duration(item.end - item.start)}` : ''}`;
  const keyDown = (event: KeyboardEvent<SVGGElement>, id: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(id);
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const index = keyboardOrder.findIndex((placed) => placed.item.id === id);
    const next = keyboardOrder[index + (event.key === 'ArrowRight' ? 1 : -1)];
    if (!next) return;
    onSelect(next.item.id);
    event.currentTarget.ownerSVGElement
      ?.querySelector<SVGGElement>(`[data-lane-item="${CSS.escape(next.item.id)}"]`)
      ?.focus();
  };
  if (empty)
    return (
      <Text>
        {t(
          '이 범위에 표시할 항목이 없습니다. 관측되지 않은 동작이 없었다는 뜻은 아닙니다.',
          'Nothing to show in this range. This does not mean unobserved activity did not happen.',
        )}
      </Text>
    );
  return (
    <VStack gap={2} style={{ minWidth: 0 }}>
      <HStack gap={2} wrap="wrap" vAlign="center" hAlign="between">
        <Text type="supporting">
          {layout.axis === 'time'
            ? t(
                `시간축 · ${layout.origin === null ? '' : new Date(layout.origin).toLocaleString(locale)} 시작 · 전체 ${duration(layout.span)}`,
                `Time axis · starts ${layout.origin === null ? '' : new Date(layout.origin).toLocaleString(locale)} · ${duration(layout.span)} total`,
              )
            : t(
                `순서축 · 시각이 없는 항목 ${untimed}개 · 기록 순서로 표시합니다. 막대 길이는 시간이 아닙니다.`,
                `Order axis · ${untimed} items have no time · shown in record order. Bar length is not duration.`,
              )}{' '}
          · {t(`일치 ${matched} / ${total}`, `${matched} of ${total} match`)}
        </Text>
        <HStack gap={1} vAlign="center">
          <Button
            size="sm"
            variant="ghost"
            label={t('축소', 'Zoom out')}
            isDisabled={zoom === zooms[0]}
            onClick={() => setZoom(zooms[Math.max(0, zooms.indexOf(zoom) - 1)] ?? 1)}
          />
          <Text type="supporting">{zoom * 100}%</Text>
          <Button
            size="sm"
            variant="ghost"
            label={t('확대', 'Zoom in')}
            isDisabled={zoom === zooms.at(-1)}
            onClick={() => setZoom(zooms[Math.min(zooms.length - 1, zooms.indexOf(zoom) + 1)] ?? 1)}
          />
          <Button
            size="sm"
            variant="ghost"
            label={t('맞춤', 'Fit')}
            onClick={() => {
              setZoom(1);
              plot.current?.scrollTo({ left: 0 });
            }}
          />
        </HStack>
      </HStack>
      {layout.truncated > 0 && (
        <Text role="status">
          {t(
            `표시 상한: 앞 ${total}개만 그렸습니다(${layout.truncated}개 생략). 범위를 좁히세요. 일치 수도 그린 항목 기준입니다.`,
            `Display limit: drew the first ${total} items (${layout.truncated} omitted). Narrow the range; match counts cover drawn items only.`,
          )}
        </Text>
      )}
      {total > 0 && matched === 0 && (
        <Text>
          {t(
            '일치하는 항목이 없습니다. 관측되지 않은 동작이 없었다는 뜻은 아닙니다.',
            'No matching items. This does not mean unobserved activity did not happen.',
          )}
        </Text>
      )}
      <HStack
        gap={0}
        vAlign="start"
        style={{
          minWidth: 0,
          border: `var(--border-width) solid ${border}`,
          borderRadius: 'var(--radius-container)',
          overflow: 'hidden',
        }}
      >
        <svg
          width={labelWidth}
          height={height}
          role="presentation"
          style={{ flex: 'none', display: 'block', fontFamily: 'inherit' }}
        >
          {layout.lanes.map((lane, index) => (
            <g key={lane.key}>
              <rect
                x={0}
                y={tops[index]}
                width={labelWidth}
                height={lane.rows * row + pad * 2}
                fill={index % 2 ? 'transparent' : band}
              />
              <circle
                cx={14}
                cy={(tops[index] ?? 0) + pad + row / 2}
                r={4}
                fill={kindColor[lane.kind]}
              />
              <text
                x={26}
                y={(tops[index] ?? 0) + pad + row / 2 + 4}
                fill={ink}
                style={{ fontSize: 'var(--text-supporting-size)' }}
              >
                {laneTitle(lane).slice(0, 24)}
              </text>
            </g>
          ))}
        </svg>
        <VStack
          ref={plot}
          isScrollable
          style={{ flex: '1 1 auto', minWidth: 0, overflowY: 'hidden' }}
        >
          <svg
            width={width + 56}
            height={height}
            role="group"
            aria-label={t(
              '주체별 타임라인 · ←/→로 항목 이동, Enter로 선택',
              'Swimlane timeline · ←/→ to move between items, Enter to select',
            )}
            style={{ display: 'block', fontFamily: 'inherit' }}
          >
            {layout.lanes.map((lane, index) => (
              <rect
                key={lane.key}
                x={0}
                y={tops[index]}
                width={width + 56}
                height={lane.rows * row + pad * 2}
                fill={index % 2 ? 'transparent' : band}
              />
            ))}
            {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
              <g key={fraction}>
                <line
                  x1={12 + fraction * width}
                  x2={12 + fraction * width}
                  y1={axis - 6}
                  y2={height}
                  stroke={border}
                />
                <text
                  x={12 + fraction * width}
                  y={axis - 12}
                  fill={muted}
                  textAnchor={fraction === 1 ? 'end' : fraction === 0 ? 'start' : 'middle'}
                  style={{ fontSize: 'var(--text-supporting-size)' }}
                >
                  {tick(fraction)}
                </text>
              </g>
            ))}
            {layout.lanes.flatMap((lane, index) =>
              lane.items.map(({ item, x0, x1, row: line }) => {
                const isMatch = matches(item);
                const isSelected = item.id === selected;
                const color =
                  item.status === 'failed' ? 'var(--color-error)' : kindColor[lane.kind];
                const x = 12 + x0 * width;
                const y = (tops[index] ?? 0) + pad + line * row;
                const barWidth = Math.max(6, (x1 - x0) * width - (layout.axis === 'order' ? 2 : 0));
                // No recorded end is drawn as a start point only, never as an invented length.
                const isPoint = item.end === null || (layout.axis === 'time' && x1 === x0);
                const isOpen = ['requested', 'running', 'waiting', 'unknown'].includes(item.status);
                const endMissing = item.end === null && item.kind !== 'user';
                const isFailed = item.status === 'failed' || item.status === 'cancelled';
                const isRunning = isPoint && item.status === 'running';
                const name = isRunning
                  ? `${statusLabel('running')} · ${itemLabel(item)}`
                  : `${glyph[item.status] ?? ''}${itemLabel(item)}`;
                const markEnd = x + (isPoint ? (isRunning ? 38 : 14) : barWidth);
                const next = nextStart.get(item.id);
                const room = (next === undefined ? width + 56 : 12 + next * width) - markEnd - 10;
                const outside = Math.min(22, Math.floor(room / 7));
                return (
                  <g
                    key={item.id}
                    data-lane-item={item.id}
                    role="button"
                    tabIndex={isMatch && item.id === focusId ? 0 : -1}
                    aria-disabled={!isMatch}
                    aria-pressed={isSelected}
                    aria-label={`${laneTitle(lane)} · ${itemLabel(item)} · ${statusLabel(item.status)} · ${when(item)}${item.derived ? ` · ${t('계산값', 'derived')}` : ''}`}
                    opacity={isMatch ? 1 : 0.25}
                    onClick={() => {
                      if (isMatch) onSelect(item.id);
                    }}
                    onKeyDown={(event) => keyDown(event, item.id)}
                    style={{
                      cursor: isMatch ? 'pointer' : 'default',
                      outlineColor: 'var(--color-accent)',
                    }}
                  >
                    <title>{`${itemLabel(item)} · ${statusLabel(item.status)} · ${when(item)}`}</title>
                    {isRunning && (
                      <path
                        d={`M ${x + 14} ${y + row / 2} h 20 m -5 -4 l 5 4 l -5 4`}
                        fill="none"
                        stroke={color}
                        strokeWidth={1.5}
                        strokeDasharray="3 2"
                      />
                    )}
                    {isPoint ? (
                      isOpen ? (
                        <circle
                          cx={x + 7}
                          cy={y + row / 2}
                          r={7}
                          fill="var(--color-background-surface)"
                          stroke={color}
                          strokeWidth={isSelected ? 3 : 1.5}
                          strokeDasharray="3 2"
                        />
                      ) : (
                        <path
                          d={`M ${x} ${y + row / 2} l 7 -8 l 7 8 l -7 8 Z`}
                          fill={endMissing ? 'var(--color-background-surface)' : color}
                          stroke={isSelected ? ink : endMissing ? color : 'none'}
                          strokeWidth={isSelected ? 2 : 1.5}
                          strokeDasharray={endMissing ? '3 2' : undefined}
                        />
                      )
                    ) : (
                      <rect
                        x={x}
                        y={y + 4}
                        width={barWidth}
                        height={row - 8}
                        rx={4}
                        fill={item.derived ? 'transparent' : color}
                        fillOpacity={0.22}
                        stroke={isSelected ? ink : color}
                        strokeWidth={isSelected ? 2 : 1.5}
                        strokeDasharray={item.derived || isOpen ? '4 3' : undefined}
                      />
                    )}
                    {isFailed && (
                      // Shape cue as well as colour, for when the label has no room.
                      <path
                        d={`M ${x + 4} ${y + row / 2 - 3} l 6 6 m 0 -6 l -6 6`}
                        stroke={ink}
                        strokeWidth={1.5}
                      />
                    )}
                    {(isPoint || barWidth < 90) && outside >= 3 && (
                      <text
                        x={markEnd + 4}
                        y={y + row / 2 + 4}
                        fill={muted}
                        style={{ fontSize: 'var(--text-supporting-size)' }}
                      >
                        {name.length > outside ? `${name.slice(0, outside - 1)}…` : name}
                      </text>
                    )}
                    {!isPoint && barWidth >= 90 && (
                      <text
                        x={x + 8}
                        y={y + row / 2 + 4}
                        fill={ink}
                        style={{ fontSize: 'var(--text-supporting-size)' }}
                      >
                        {name.slice(0, Math.floor(barWidth / 8))}
                      </text>
                    )}
                  </g>
                );
              }),
            )}
          </svg>
        </VStack>
      </HStack>
    </VStack>
  );
}
