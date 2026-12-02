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
  contextRange,
  layoutLanes,
  showRange,
  tickStep,
  zoomInto,
} from './swimlane-model.js';
import type { AxisRange, LaneItem, LaneKind, LaneStatus, ZoomState } from './swimlane-model.js';

const ink = 'var(--color-text-primary)';
const muted = 'var(--color-text-secondary)';
const border = 'var(--color-border)';
const band = 'var(--color-background-muted)';
const accent = 'var(--color-accent)';
const accentSoft = 'var(--color-accent-muted)';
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
const row = 30;
const pad = 8;
const axis = 30;
const labelWidth = 190;
const edge = 12;
const overviewHeight = 56;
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
type Drag = {
  where: 'plot' | 'overview';
  kind: 'pan' | 'zoom' | 'draw' | 'start' | 'end';
  x0: number;
  from: AxisRange;
  /** The range the strip mapped to pixels when the drag began, so the scale holds still while dragging. */
  scale: AxisRange;
  moved: boolean;
};

function duration(ms: number) {
  if (ms > 0 && ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  if (ms > 0 && ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** An offset from the range start, as precise as the tick step needs. */
function clock(ms: number, step: number) {
  const digits = step < 10 ? 3 : step < 100 ? 2 : step < 1000 ? 1 : 0;
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = ((ms % 60000) / 1000).toFixed(digits);
  if (hours)
    return `${hours}h ${String(minutes).padStart(2, '0')}m${step < 60000 ? ` ${seconds}s` : ''}`;
  if (minutes) return step >= 60000 ? `${minutes}m` : `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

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
  const [drawing, setBand] = useState<{ where: Drag['where']; x0: number; x1: number } | null>(
    null,
  );
  const [frozen, setFrozen] = useState<AxisRange | null>(null);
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
  // Overview strip: eight views around the view, frozen while a drag on it is under way.
  const overview = frozen ?? contextRange(view, root);
  const overviewSize = overview.b - overview.a;
  const ox = (u: number) => ((u - overview.a) / overviewSize) * fit;
  const pitch = Math.min(10, 34 / Math.max(1, layout.lanes.length));
  const windowWide = ox(view.b) - ox(view.a) >= fit * 0.99;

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
  const offset = (event: PointerEvent<SVGSVGElement>) =>
    Math.max(0, Math.min(fit, event.clientX - event.currentTarget.getBoundingClientRect().left));
  const overviewDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const part = event.target instanceof Element ? event.target.getAttribute('data-part') : null;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      where: 'overview',
      kind: part === 'start' || part === 'end' ? part : part === 'window' ? 'pan' : 'draw',
      x0: offset(event),
      from: view,
      scale: overview,
      moved: false,
    };
    setFrozen(overview);
  };
  const overviewMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (current?.where !== 'overview') return;
    const x = offset(event);
    const perPixel = (current.scale.b - current.scale.a) / fit;
    current.moved ||= Math.abs(x - current.x0) > 4;
    if (current.kind === 'pan') {
      const moved = (x - current.x0) * perPixel;
      update((zoomed) =>
        showRange(zoomed, { a: current.from.a + moved, b: current.from.b + moved }, root, min),
      );
    } else if (current.kind === 'start' || current.kind === 'end') {
      const at = Math.max(root.a, Math.min(root.b, current.scale.a + x * perPixel));
      const side = current.kind;
      update((zoomed) => {
        const shown = zoomed.view ?? zoomed.steps.at(-1) ?? root;
        return showRange(
          zoomed,
          side === 'start'
            ? { a: Math.min(at, shown.b - min), b: shown.b }
            : { a: shown.a, b: Math.max(at, shown.a + min) },
          root,
          min,
        );
      });
    } else setBand({ where: 'overview', x0: current.x0, x1: x });
  };
  const overviewUp = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (current?.where !== 'overview') return;
    drag.current = null;
    setFrozen(null);
    setBand(null);
    if (current.kind !== 'draw') return;
    const at = (x: number) => current.scale.a + (x / fit) * (current.scale.b - current.scale.a);
    if (!current.moved) {
      // A click moves the view to that point at the same zoom.
      const half = length / 2;
      const center = at(current.x0);
      update((zoomed) => showRange(zoomed, { a: center - half, b: center + half }, root, min));
    } else {
      const x = offset(event);
      update((zoomed) => zoomInto(zoomed, { a: at(current.x0), b: at(x) }, root, min));
    }
  };
  const plotDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
    suppressClick.current = false;
    drag.current = {
      where: 'plot',
      // Position decides the drag: the tick ruler (or Shift) pans, the lanes zoom.
      kind: y < axis || event.shiftKey ? 'pan' : 'zoom',
      x0: offset(event),
      from: view,
      scale: view,
      moved: false,
    };
  };
  const plotMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (current?.where !== 'plot') return;
    const x = offset(event);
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
    } else setBand({ where: 'plot', x0: current.x0, x1: x });
  };
  const plotUp = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (current?.where !== 'plot') return;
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
    const x = offset(event);
    update((zoomed) => zoomInto(zoomed, { a: at(current.x0), b: at(x) }, root, min));
  };
  const cancel = () => {
    drag.current = null;
    setFrozen(null);
    setBand(null);
  };
  const bandBox = (where: Drag['where'], boxHeight: number, toRange: (x: number) => number) => {
    if (drawing?.where !== where || Math.abs(drawing.x1 - drawing.x0) <= 4) return null;
    const left = Math.min(drawing.x0, drawing.x1);
    const width = Math.abs(drawing.x1 - drawing.x0);
    return (
      <g pointerEvents="none">
        <rect
          x={left}
          y={0}
          width={width}
          height={boxHeight}
          fill={accentSoft}
          fillOpacity={0.45}
          stroke={accent}
          strokeWidth={1.5}
        />
        <text
          x={width > 70 ? left + 6 : Math.min(left + width + 4, fit - 60)}
          y={where === 'plot' ? axis + 14 : 14}
          fill={accent}
          style={{ fontSize: 'var(--text-supporting-size)' }}
        >
          {measure(Math.abs(toRange(drawing.x1) - toRange(drawing.x0)))}
        </text>
      </g>
    );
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
        <HStack
          gap={0}
          vAlign="start"
          style={{ minWidth: 0, borderBottom: `var(--border-width) solid ${border}` }}
        >
          <svg
            width={labelWidth}
            height={overviewHeight}
            role="presentation"
            style={{ flex: 'none', display: 'block', fontFamily: 'inherit' }}
          >
            <text x={14} y={22} fill={ink} style={{ fontSize: 'var(--text-supporting-size)' }}>
              {t('개요', 'Overview')}
            </text>
            <text x={14} y={40} fill={muted} style={{ fontSize: 'var(--text-supporting-size)' }}>
              {t('파란 박스를 끌어 이동', 'Drag the box to move')}
            </text>
          </svg>
          <svg
            width={fit}
            height={overviewHeight}
            role="img"
            aria-label={t(
              `개요 · 보는 구간 ${tickLabel(view.a)} ~ ${tickLabel(view.b)}`,
              `Overview · showing ${tickLabel(view.a)} to ${tickLabel(view.b)}`,
            )}
            onPointerDown={overviewDown}
            onPointerMove={overviewMove}
            onPointerUp={overviewUp}
            onPointerCancel={cancel}
            onLostPointerCapture={cancel}
            onDoubleClick={() => setZoom({ key, ...fitted })}
            style={{
              flex: 'none',
              display: 'block',
              fontFamily: 'inherit',
              cursor: 'crosshair',
              touchAction: 'none',
              userSelect: 'none',
            }}
          >
            <rect x={0} y={0} width={fit} height={overviewHeight} fill="transparent" />
            {(overview.a > root.a || overview.b < root.b) && (
              // Where the strip sits in the whole range, when it shows only part of it.
              <g pointerEvents="none">
                <rect x={0} y={0} width={fit} height={3} fill={border} />
                <rect
                  x={(overview.a / root.b) * fit}
                  y={0}
                  width={Math.max(3, (overviewSize / root.b) * fit)}
                  height={3}
                  fill={accent}
                />
              </g>
            )}
            {placed
              .filter((entry) => entry.u1 >= overview.a && entry.u0 <= overview.b)
              .map((entry) => ({
                entry,
                x: ox(Math.max(overview.a, entry.u0)),
                width: Math.max(
                  2,
                  ox(Math.min(overview.b, entry.u1)) - ox(Math.max(overview.a, entry.u0)),
                ),
              }))
              // Long bars first, so short ones stay visible on top.
              .sort((a, b) => b.width - a.width)
              .map(({ entry, x, width }) => {
                const short = width < fit * 0.02;
                return (
                  <rect
                    key={entry.item.id}
                    x={x}
                    y={8 + entry.laneIndex * pitch + (short ? 0 : pitch * 0.2)}
                    width={width}
                    height={Math.max(2, short ? pitch - 1 : pitch * 0.5)}
                    rx={1}
                    fill={
                      entry.item.status === 'failed'
                        ? 'var(--color-error)'
                        : kindColor[entry.item.kind]
                    }
                    opacity={short || entry.item.id === selected ? 1 : 0.45}
                    pointerEvents="none"
                  />
                );
              })}
            {state.view !== null && state.steps.length > 0 && (
              <rect
                x={ox(bounds.a)}
                y={1}
                width={Math.max(2, ox(bounds.b) - ox(bounds.a))}
                height={overviewHeight - 2}
                fill="none"
                stroke={muted}
                strokeDasharray="2 3"
                pointerEvents="none"
              />
            )}
            {!windowWide && (
              <>
                <rect
                  data-part="window"
                  x={ox(view.a)}
                  y={1}
                  width={Math.max(6, ox(view.b) - ox(view.a))}
                  height={overviewHeight - 2}
                  rx={3}
                  fill={accentSoft}
                  fillOpacity={0.3}
                  stroke={accent}
                  strokeWidth={2}
                  style={{ cursor: 'grab' }}
                />
                {(['start', 'end'] as const).map((side) => (
                  <rect
                    key={side}
                    data-part={side}
                    x={ox(side === 'start' ? view.a : view.b) - 4}
                    y={overviewHeight / 2 - 12}
                    width={8}
                    height={24}
                    rx={2}
                    fill={accent}
                    style={{ cursor: 'ew-resize' }}
                  />
                ))}
              </>
            )}
            {bandBox('overview', overviewHeight, (x) => overview.a + (x / fit) * overviewSize)}
            <text
              x={4}
              y={overviewHeight - 4}
              fill={muted}
              pointerEvents="none"
              style={{ fontSize: 'var(--text-supporting-size)' }}
            >
              {tickLabel(overview.a)}
            </text>
            <text
              x={fit - 4}
              y={overviewHeight - 4}
              fill={muted}
              textAnchor="end"
              pointerEvents="none"
              style={{ fontSize: 'var(--text-supporting-size)' }}
            >
              {tickLabel(overview.b)}
            </text>
          </svg>
        </HStack>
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
                if (drag.current?.where === 'plot' && !drag.current.moved) drag.current = null;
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
              {placed.filter(visible).map((entry) => {
                const { item, lane, laneIndex, row: line } = entry;
                const isMatch = matches(item);
                const isSelected = item.id === selected;
                const color =
                  item.status === 'failed' ? 'var(--color-error)' : kindColor[lane.kind];
                const x = toX(entry.u0);
                const y = (tops[laneIndex] ?? 0) + pad + line * row;
                const barWidth = Math.max(6, toX(entry.u1) - x - (layout.axis === 'order' ? 2 : 0));
                // No recorded end is drawn as a start point only, never as an invented length.
                const isPoint =
                  item.end === null || (layout.axis === 'time' && entry.x1 === entry.x0);
                const isOpen = ['requested', 'running', 'waiting', 'unknown'].includes(item.status);
                const endMissing = item.end === null && item.kind !== 'user';
                const isFailed = item.status === 'failed' || item.status === 'cancelled';
                const isRunning = isPoint && item.status === 'running';
                const name = isRunning
                  ? `${statusLabel('running')} · ${itemLabel(item)}`
                  : `${item.endBeforeStart ? '! ' : (glyph[item.status] ?? '')}${itemLabel(item)}`;
                // Bars running past the view are cut at its edges and marked ◂ ▸.
                const cutLeft = !isPoint && x < 0;
                const cutRight = !isPoint && x + barWidth > fit;
                const left = isPoint ? x : Math.max(x, -8);
                const right = isPoint ? x + 14 : Math.min(x + barWidth, fit + 8);
                const shownLeft = Math.max(x, 0) + (cutLeft ? 10 : 0);
                const markEnd = isPoint ? x + (isRunning ? 38 : 14) : x + barWidth;
                const next = nextStart.get(item.id);
                const room = (next === undefined ? fit : toX(next)) - markEnd - 10;
                const outside = Math.min(22, Math.floor(room / 7));
                const inside = Math.min(right, fit) - shownLeft - (isFailed ? 22 : 12);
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
                      if (suppressClick.current) return;
                      if (isMatch) onSelect(item.id);
                    }}
                    onDoubleClick={() => {
                      if (!isPoint && entry.u1 - entry.u0 >= min) zoomToItem(entry);
                    }}
                    onKeyDown={(event) => keyDown(event, item.id)}
                    style={{
                      cursor: isMatch ? 'pointer' : 'default',
                      outlineColor: accent,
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
                        x={left}
                        y={y + 4}
                        width={Math.max(1, right - left)}
                        height={row - 8}
                        rx={4}
                        fill={item.derived ? 'transparent' : color}
                        fillOpacity={0.22}
                        stroke={isSelected ? ink : color}
                        strokeWidth={isSelected ? 2 : 1.5}
                        strokeDasharray={item.derived || isOpen ? '4 3' : undefined}
                      />
                    )}
                    {cutLeft && (
                      <path
                        d={`M 7 ${y + row / 2 - 4} l -4 4 l 4 4`}
                        fill="none"
                        stroke={ink}
                        strokeWidth={1.5}
                      />
                    )}
                    {cutRight && (
                      <path
                        d={`M ${fit - 7} ${y + row / 2 - 4} l 4 4 l -4 4`}
                        fill="none"
                        stroke={ink}
                        strokeWidth={1.5}
                      />
                    )}
                    {isFailed && (
                      // Shape cue as well as colour, for when the label has no room.
                      <path
                        d={`M ${(isPoint ? x : shownLeft) + 4} ${y + row / 2 - 3} l 6 6 m 0 -6 l -6 6`}
                        stroke={ink}
                        strokeWidth={1.5}
                      />
                    )}
                    {(isPoint || inside < 78) && !cutRight && outside >= 3 && (
                      <text
                        x={markEnd + 4}
                        y={y + row / 2 + 4}
                        fill={muted}
                        style={{ fontSize: 'var(--text-supporting-size)' }}
                      >
                        {name.length > outside ? `${name.slice(0, outside - 1)}…` : name}
                      </text>
                    )}
                    {!isPoint && inside >= 78 && (
                      <text
                        x={shownLeft + (isFailed ? 18 : 8)}
                        y={y + row / 2 + 4}
                        fill={ink}
                        style={{ fontSize: 'var(--text-supporting-size)' }}
                      >
                        {name.slice(0, Math.floor(inside / 8))}
                      </text>
                    )}
                  </g>
                );
              })}
              {bandBox('plot', height, (x) => view.a + ((x - edge) / inner) * length)}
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
