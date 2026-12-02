import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Breadcrumbs, BreadcrumbItem } from '@astryxdesign/core/Breadcrumbs';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { useLocale } from './locale.js';
import {
  axisFrame,
  clampRange,
  clock,
  duration,
  layoutLanes,
  showRange,
  tickStep,
  zoomInto,
} from './swimlane-model.js';
import type { AxisRange, LaneItem, LaneKind, LaneStatus, ZoomState } from './swimlane-model.js';
import { SwimlaneOverview } from './swimlane-overview.js';
import {
  axis,
  band,
  BandBox,
  border,
  edge,
  ink,
  isPointMark,
  kindColor,
  labelWidth,
  LaneMark,
  muted,
  pad,
  pointerX,
  row,
} from './swimlane-parts.js';

// Pixels per tick when the user picks a tick unit.
const cell = 96;
const units = [
  [600000, '10분', '10m'],
  [60000, '1분', '1m'],
  [10000, '10초', '10s'],
  [1000, '1초', '1s'],
  [100, '0.1초', '0.1s'],
  [10, '10ms', '10ms'],
] as const;
const fitted: ZoomState = { steps: [], view: null };
type Drag = { kind: 'pan' | 'zoom'; x0: number; from: AxisRange; moved: boolean };

export function Swimlane({
  scope,
  items,
  matches,
  selected,
  onSelect,
  laneTitle,
  itemLabel,
  statusLabel,
}: {
  /** The range shown (a request, a run or all); zoom starts over when it changes. */
  scope: string;
  items: readonly LaneItem[];
  matches: (item: LaneItem) => boolean;
  selected: string;
  onSelect: (id: string) => void;
  laneTitle: (lane: { key: string; kind: LaneKind }) => string;
  itemLabel: (item: LaneItem) => string;
  statusLabel: (status: LaneStatus) => string;
}) {
  const { t, locale } = useLocale();
  const [fit, setFit] = useState(640);
  const frame = useMemo(() => axisFrame(items), [items]);
  // Another range or axis starts unzoomed; a live run that grows keeps its zoom.
  const key = `${scope}:${frame.axis}`;
  const [zoom, setZoom] = useState<ZoomState & { key: string }>({ key, ...fitted });
  const [drawing, setBand] = useState<{ x0: number; x1: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const plot = useRef<HTMLElement>(null);
  const surface = useRef<SVGSVGElement>(null);
  // Forget the old zoom when the range changes, so coming back to a range starts unzoomed too.
  if (zoom.key !== key) setZoom({ key, ...fitted });
  const state: ZoomState = zoom.key === key ? zoom : fitted;
  const update = (next: (current: ZoomState) => ZoomState) =>
    setZoom((previous) => ({ key, ...next(previous.key === key ? previous : fitted) }));
  const root = { a: 0, b: frame.span };
  const min = frame.axis === 'time' ? 10 : 1;
  const bounds = state.steps.at(-1) ?? root;
  const view = state.view ?? bounds;
  const length = view.b - view.a;
  const inner = Math.max(1, fit - edge * 2);
  // Pack rows by drawn size at this zoom, so a 14-unit point never overlaps its neighbour in one row.
  const layout = useMemo(
    () => layoutLanes(items, 2000, (16 * length) / (inner * Math.max(1, frame.span))),
    [items, length, inner, frame.span],
  );
  const total = layout.lanes.reduce((sum, lane) => sum + lane.items.length, 0);
  const empty = total === 0;
  useEffect(() => {
    const element = plot.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFit(Math.max(320, Math.floor(entry.contentRect.width)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [empty]);
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const whole = { a: 0, b: frame.span };
    // Native listener: React's wheel listener is passive and cannot stop the page from scrolling or zooming.
    const wheel = (event: WheelEvent) => {
      const zooming = event.ctrlKey || event.metaKey;
      if (!zooming && !event.shiftKey && Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      const x = event.clientX - element.getBoundingClientRect().left;
      setZoom((previous) => {
        const current = previous.key === key ? previous : fitted;
        const step = current.steps.at(-1) ?? whole;
        const shown = current.view ?? step;
        const size = shown.b - shown.a;
        if (zooming) {
          const at = shown.a + ((x - edge) / inner) * size;
          const next = Math.max(min, size * (event.deltaY > 0 ? 1.25 : 0.8));
          const range = {
            a: at - ((at - shown.a) * next) / size,
            b: at + ((shown.b - at) * next) / size,
          };
          return { key, ...showRange(current, clampRange(range, step, min), whole, min) };
        }
        const moved = ((event.deltaX || event.deltaY) / inner) * size;
        return {
          key,
          ...showRange(current, { a: shown.a + moved, b: shown.b + moved }, whole, min),
        };
      });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [key, frame.span, min, inner, empty]);

  const span = frame.span;
  const toX = (u: number) => edge + ((u - view.a) / length) * inner;
  const placed = layout.lanes.flatMap((lane, laneIndex) =>
    lane.items.map((entry) => ({
      ...entry,
      lane,
      laneIndex,
      u0: entry.x0 * span,
      u1: entry.x1 * span,
    })),
  );
  const visible = (entry: { u0: number; u1: number }) =>
    toX(entry.u1) + 14 >= 0 && toX(entry.u0) <= fit;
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
    sorted.forEach((entry, i) => {
      const after = sorted[i + 1];
      if (after?.row === entry.row) nextStart.set(entry.item.id, after.x0 * span);
    });
  }
  const keyboardOrder = placed
    .filter((entry) => matches(entry.item))
    .sort((a, b) => a.x0 - b.x0 || a.laneIndex - b.laneIndex);
  const shownOrder = keyboardOrder.filter(visible);
  const focusId =
    shownOrder.find((entry) => entry.item.id === selected)?.item.id ?? shownOrder[0]?.item.id;
  const matched = keyboardOrder.length;
  const untimed = placed.filter((entry) => entry.item.start === null).length;
  const chosen = placed.find((entry) => entry.item.id === selected);
  const middle = () =>
    chosen && visible(chosen) ? (chosen.u0 + chosen.u1) / 2 : (view.a + view.b) / 2;
  // Failures and waits outside the view would otherwise vanish while zoomed in.
  const offscreen = keyboardOrder.filter((entry) => !visible(entry));
  const offFailed = offscreen.filter((entry) => entry.item.status === 'failed').length;
  const offWaiting = offscreen.filter((entry) =>
    ['waiting', 'requested'].includes(entry.item.status),
  ).length;
  const fitsChosen =
    !!chosen &&
    chosen.item.end !== null &&
    chosen.u1 - chosen.u0 >= min &&
    !(chosen.u0 <= view.a && chosen.u1 >= view.b);
  const zoomToItem = (entry: { u0: number; u1: number }) => {
    const margin = Math.max((entry.u1 - entry.u0) * 0.1, min / 2);
    update((current) =>
      zoomInto(current, { a: entry.u0 - margin, b: entry.u1 + margin }, root, min),
    );
  };
  const measure = (amount: number) =>
    frame.axis === 'time'
      ? duration(amount)
      : t(
          `기록 ${Math.max(1, Math.round(amount))}개`,
          `${Math.max(1, Math.round(amount))} records`,
        );
  const step = tickStep(length, inner, frame.axis);
  const ticks: number[] = [];
  for (let u = Math.ceil(view.a / step) * step; u <= view.b + 1e-9 && ticks.length < 200; u += step)
    ticks.push(u);
  const tickLabel = (u: number) =>
    frame.axis === 'time' ? clock(u, step) : `#${Math.floor(u) + 1}`;
  const unitChoices =
    frame.axis === 'time'
      ? units.filter(([unit]) => {
          const size = (inner / cell) * unit;
          return size >= min && size < (bounds.b - bounds.a) * 0.999;
        })
      : [];
  const unitValue =
    state.view === null
      ? 'fit'
      : String(
          unitChoices.find(
            ([unit]) => Math.abs((inner / cell) * unit - length) < length * 0.01,
          )?.[0] ?? '',
        );

  const when = (item: LaneItem) =>
    item.start === null
      ? t('시각 미기록', 'Time not recorded')
      : `${new Date(item.start).toLocaleTimeString(locale)}${item.end !== null && item.end > item.start ? ` · ${duration(item.end - item.start)}` : ''}${item.endBeforeStart ? ` · ${t('종료가 시작보다 이른 기록', 'End recorded before start')}` : ''}`;
  const keyDown = (event: KeyboardEvent<SVGGElement>, id: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(id);
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const index = keyboardOrder.findIndex((entry) => entry.item.id === id);
    const next = keyboardOrder[index + (event.key === 'ArrowRight' ? 1 : -1)];
    if (!next) return;
    onSelect(next.item.id);
    const owner = event.currentTarget.ownerSVGElement;
    const focus = () =>
      owner?.querySelector<SVGGElement>(`[data-lane-item="${CSS.escape(next.item.id)}"]`)?.focus();
    if (visible(next)) {
      focus();
      return;
    }
    // Bring an item outside the view into it at the same zoom, then move focus once it is drawn.
    const half = length / 2;
    const center = (next.u0 + next.u1) / 2;
    update((current) => showRange(current, { a: center - half, b: center + half }, root, min));
    requestAnimationFrame(focus);
  };
  const plotKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    // Physical keys, so W/S/A/D also work while a Korean input source is on.
    const pressed = event.key === 'Escape' ? 'escape' : event.code;
    const center = middle();
    if (pressed === 'KeyW' || pressed === 'KeyS')
      update((current) => {
        const limit = current.steps.at(-1) ?? root;
        const shown = current.view ?? limit;
        const next = (shown.b - shown.a) * (pressed === 'KeyW' ? 0.5 : 2);
        return showRange(
          current,
          clampRange({ a: center - next / 2, b: center + next / 2 }, limit, min),
          root,
          min,
        );
      });
    else if (pressed === 'KeyA' || pressed === 'KeyD')
      update((current) => {
        const shown = current.view ?? current.steps.at(-1) ?? root;
        const moved = ((pressed === 'KeyA' ? -1 : 1) * (shown.b - shown.a)) / 3;
        return showRange(current, { a: shown.a + moved, b: shown.b + moved }, root, min);
      });
    else if (pressed === 'Digit0' || pressed === 'Numpad0')
      update((current) => ({ steps: current.steps, view: null }));
    else if (pressed === 'escape' && state.steps.length)
      update((current) => ({ steps: current.steps.slice(0, -1), view: null }));
    else return;
    event.preventDefault();
    // The focused item may leave the view; keep focus on the plot so the next key still works.
    event.currentTarget.focus({ preventScroll: true });
  };
  const plotDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
    suppressClick.current = false;
    drag.current = {
      // Position decides the drag: the tick ruler (or Shift) pans, the lanes zoom.
      kind: y < axis || event.shiftKey ? 'pan' : 'zoom',
      x0: pointerX(event, fit),
      from: view,
      moved: false,
    };
  };
  const plotMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current) return;
    const x = pointerX(event, fit);
    if (!current.moved) {
      // Under 5px it stays a click on the item below the pointer.
      if (Math.abs(x - current.x0) <= 4) return;
      current.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (current.kind === 'pan') {
      const moved = -((x - current.x0) / inner) * (current.from.b - current.from.a);
      update((zoomed) =>
        showRange(zoomed, { a: current.from.a + moved, b: current.from.b + moved }, root, min),
      );
    } else setBand({ x0: current.x0, x1: x });
  };
  const plotUp = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setBand(null);
    if (!current.moved) return;
    // Ignore only the click this drag produces, not a later one without a pointerdown.
    suppressClick.current = true;
    setTimeout(() => {
      suppressClick.current = false;
    });
    if (current.kind !== 'zoom') return;
    // Kept inside the view, so a drag into the side margin never leaves the current zoom step.
    const at = (x: number) =>
      Math.max(
        current.from.a,
        Math.min(
          current.from.b,
          current.from.a + ((x - edge) / inner) * (current.from.b - current.from.a),
        ),
      );
    const x = pointerX(event, fit);
    update((zoomed) => zoomInto(zoomed, { a: at(current.x0), b: at(x) }, root, min));
  };
  const cancel = () => {
    drag.current = null;
    setBand(null);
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
        <Breadcrumbs label={t('확대 경로', 'Zoom path')} variant="supporting" separator="›">
          {[root, ...state.steps].map((range, index) => {
            const current = index === state.steps.length;
            return (
              <BreadcrumbItem
                key={index}
                isCurrent={current}
                {...(current && state.view === null
                  ? {}
                  : {
                      onClick: () =>
                        update((zoomed) => ({ steps: zoomed.steps.slice(0, index), view: null })),
                    })}
              >
                {index
                  ? measure(range.b - range.a)
                  : t(
                      `전체 · ${measure(range.b - range.a)}`,
                      `All · ${measure(range.b - range.a)}`,
                    )}
              </BreadcrumbItem>
            );
          })}
        </Breadcrumbs>
        {frame.axis === 'time' && (
          <HStack gap={2} vAlign="center">
            <Text type="supporting">{t('눈금 한 칸', 'One tick')}</Text>
            <SegmentedControl
              size="sm"
              label={t('눈금 한 칸 단위', 'Tick unit')}
              value={unitValue}
              onChange={(value) => {
                if (value === 'fit') {
                  update((current) => ({ steps: current.steps, view: null }));
                  return;
                }
                const size = (inner / cell) * Number(value);
                const center = middle();
                update((current) =>
                  showRange(
                    current,
                    clampRange(
                      { a: center - size / 2, b: center + size / 2 },
                      current.steps.at(-1) ?? root,
                      min,
                    ),
                    root,
                    min,
                  ),
                );
              }}
            >
              <SegmentedControlItem value="fit" label={t('맞춤', 'Fit')} />
              {unitChoices.map(([unit, ko, en]) => (
                <SegmentedControlItem key={unit} value={String(unit)} label={t(ko, en)} />
              ))}
            </SegmentedControl>
          </HStack>
        )}
      </HStack>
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
      {layout.truncated > 0 && (
        <Text role="status">
          {t(
            `표시 상한: 앞 ${total}개만 그렸습니다(${layout.truncated}개 생략). 생략된 항목은 확대해도 보이지 않습니다. 범위에서 더 짧은 요청이나 실행을 고르세요. 일치 수도 그린 항목 기준입니다.`,
            `Display limit: drew the first ${total} items (${layout.truncated} omitted). Omitted items do not appear when you zoom; pick a shorter request or run in Range. Match counts cover drawn items only.`,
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
      <VStack
        gap={0}
        style={{
          minWidth: 0,
          border: `var(--border-width) solid ${border}`,
          borderRadius: 'var(--radius-container)',
          overflow: 'hidden',
        }}
      >
        <SwimlaneOverview
          fit={fit}
          view={view}
          root={root}
          bounds={bounds}
          showBounds={state.view !== null && state.steps.length > 0}
          min={min}
          placed={placed}
          laneCount={layout.lanes.length}
          selected={selected}
          update={update}
          onReset={() => setZoom({ key, ...fitted })}
          tickLabel={tickLabel}
          measure={measure}
        />
        <HStack gap={0} vAlign="start" style={{ minWidth: 0 }}>
          <svg
            width={labelWidth}
            height={height}
            role="presentation"
            style={{ flex: 'none', display: 'block', fontFamily: 'inherit' }}
          >
            <text
              x={14}
              y={axis - 11}
              fill={muted}
              style={{ fontSize: 'var(--text-supporting-size)' }}
            >
              {t(`한 칸 = ${measure(step)}`, `Tick = ${measure(step)}`)}
            </text>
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
          <VStack ref={plot} style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden' }}>
            <svg
              ref={surface}
              width={fit}
              height={height}
              role="group"
              tabIndex={shownOrder.length ? -1 : 0}
              aria-label={t(
                '주체별 타임라인 · ←/→로 항목 이동, Enter로 선택 · 끌어서 구간 확대 · W/S 확대·축소 · A/D 좌우 이동 · 0 맞춤 · Esc 한 단계 위',
                'Swimlane timeline · ←/→ to move between items, Enter to select · drag to zoom into a range · W/S zoom · A/D pan · 0 fit · Esc up one level',
              )}
              onKeyDown={plotKey}
              onPointerDown={plotDown}
              onPointerMove={plotMove}
              onPointerUp={plotUp}
              onPointerCancel={cancel}
              onLostPointerCapture={cancel}
              onPointerLeave={() => {
                if (drag.current && !drag.current.moved) drag.current = null;
              }}
              style={{
                display: 'block',
                fontFamily: 'inherit',
                cursor: 'crosshair',
                touchAction: 'none',
                userSelect: 'none',
                // Only reached by pointer or code (tabIndex -1); keyboard focus lands on the items, which keep their outline.
                outline: 'none',
              }}
            >
              {layout.lanes.map((lane, index) => (
                <rect
                  key={lane.key}
                  x={0}
                  y={tops[index]}
                  width={fit}
                  height={lane.rows * row + pad * 2}
                  fill={index % 2 ? 'transparent' : band}
                />
              ))}
              <rect
                x={0}
                y={0}
                width={fit}
                height={axis}
                fill="transparent"
                style={{ cursor: 'grab' }}
              />
              <line x1={0} x2={fit} y1={axis} y2={axis} stroke={border} pointerEvents="none" />
              {ticks.map((u) => (
                <g key={u} pointerEvents="none">
                  <line x1={toX(u)} x2={toX(u)} y1={axis - 6} y2={height} stroke={border} />
                  <text
                    x={toX(u) + 3}
                    y={axis - 12}
                    fill={muted}
                    style={{ fontSize: 'var(--text-supporting-size)' }}
                  >
                    {tickLabel(u)}
                  </text>
                </g>
              ))}
              {placed.filter(visible).map((entry) => (
                <LaneMark
                  key={entry.item.id}
                  entry={entry}
                  axisKind={layout.axis}
                  toX={toX}
                  top={tops[entry.laneIndex] ?? 0}
                  fit={fit}
                  nextStart={nextStart.get(entry.item.id)}
                  isMatch={matches(entry.item)}
                  isSelected={entry.item.id === selected}
                  isFocusable={matches(entry.item) && entry.item.id === focusId}
                  label={itemLabel(entry.item)}
                  runningLabel={statusLabel('running')}
                  ariaLabel={`${laneTitle(entry.lane)} · ${itemLabel(entry.item)} · ${statusLabel(entry.item.status)} · ${when(entry.item)}${entry.item.derived ? ` · ${t('계산값', 'derived')}` : ''}`}
                  title={`${itemLabel(entry.item)} · ${statusLabel(entry.item.status)} · ${when(entry.item)}`}
                  onClick={() => {
                    if (suppressClick.current) return;
                    if (matches(entry.item)) onSelect(entry.item.id);
                  }}
                  onDoubleClick={() => {
                    if (!isPointMark(entry, layout.axis) && entry.u1 - entry.u0 >= min)
                      zoomToItem(entry);
                  }}
                  onKeyDown={(event) => keyDown(event, entry.item.id)}
                />
              ))}
              {drawing && Math.abs(drawing.x1 - drawing.x0) > 4 && (
                <BandBox
                  x0={drawing.x0}
                  x1={drawing.x1}
                  height={height}
                  labelY={axis + 14}
                  fit={fit}
                  label={measure((Math.abs(drawing.x1 - drawing.x0) / inner) * length)}
                />
              )}
            </svg>
          </VStack>
        </HStack>
      </VStack>
      <HStack gap={2} wrap="wrap" vAlign="center" hAlign="between">
        <Text type="supporting">
          {t(
            '레인에서 끌면 그 구간으로 확대 · 눈금 줄을 끌거나 Shift+끌기로 이동 · 막대를 두 번 누르면 맞춰 확대 · Ctrl/⌘+휠 확대',
            'Drag on the lanes to zoom into that range · drag the tick ruler or Shift+drag to pan · double-click a bar to zoom to it · Ctrl/⌘+wheel to zoom',
          )}
        </Text>
        <HStack gap={1} vAlign="center">
          {(offFailed > 0 || offWaiting > 0) && (
            <Text type="supporting" role="status">
              {t(
                `보는 구간 밖 · 실패 ${offFailed}개 · 대기 ${offWaiting}개`,
                `Outside the view · ${offFailed} failed · ${offWaiting} waiting`,
              )}
            </Text>
          )}
          <Button
            size="sm"
            variant="ghost"
            label={t('항목에 맞춰 확대', 'Zoom to item')}
            isDisabled={!fitsChosen}
            onClick={() => {
              if (chosen) zoomToItem(chosen);
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            label={t('한 단계 위로 (Esc)', 'Up one level (Esc)')}
            isDisabled={!state.steps.length}
            onClick={() => update((current) => ({ steps: current.steps.slice(0, -1), view: null }))}
          />
        </HStack>
      </HStack>
    </VStack>
  );
}
