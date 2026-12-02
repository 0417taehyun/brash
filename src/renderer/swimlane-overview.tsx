import { useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { HStack } from '@astryxdesign/core/Stack';
import { useLocale } from './locale.js';
import { contextRange, showRange, zoomInto } from './swimlane-model.js';
import type { AxisRange, ZoomState } from './swimlane-model.js';
import {
  accent,
  accentSoft,
  BandBox,
  border,
  ink,
  kindColor,
  labelWidth,
  muted,
  overviewHeight,
  pointerX,
} from './swimlane-parts.js';
import type { PlacedEntry } from './swimlane-parts.js';

type Drag = {
  kind: 'pan' | 'draw' | 'start' | 'end';
  x0: number;
  from: AxisRange;
  /** The range the strip mapped to pixels when the drag began, so the scale holds still while dragging. */
  scale: AxisRange;
  moved: boolean;
};

/**
 * The strip above the lanes: eight views around the view. Drag the box to move, its handles to
 * resize, empty space to zoom; a click jumps there and a double-click shows everything.
 */
export function SwimlaneOverview({
  fit,
  view,
  root,
  bounds,
  showBounds,
  min,
  placed,
  laneCount,
  selected,
  update,
  onReset,
  tickLabel,
  measure,
}: {
  fit: number;
  view: AxisRange;
  root: AxisRange;
  /** The current zoom step, outlined when the view is narrower than it. */
  bounds: AxisRange;
  showBounds: boolean;
  min: number;
  placed: readonly PlacedEntry[];
  laneCount: number;
  selected: string;
  update: (next: (current: ZoomState) => ZoomState) => void;
  onReset: () => void;
  tickLabel: (u: number) => string;
  measure: (amount: number) => string;
}) {
  const { t } = useLocale();
  const [frozen, setFrozen] = useState<AxisRange | null>(null);
  const [band, setBand] = useState<{ x0: number; x1: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const length = view.b - view.a;
  // Frozen while a drag on it is under way.
  const overview = frozen ?? contextRange(view, root);
  const overviewSize = overview.b - overview.a;
  const ox = (u: number) => ((u - overview.a) / overviewSize) * fit;
  const pitch = Math.min(10, 34 / Math.max(1, laneCount));
  const windowWide = ox(view.b) - ox(view.a) >= fit * 0.99;

  const down = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const part = event.target instanceof Element ? event.target.getAttribute('data-part') : null;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      kind: part === 'start' || part === 'end' ? part : part === 'window' ? 'pan' : 'draw',
      x0: pointerX(event, fit),
      from: view,
      scale: overview,
      moved: false,
    };
    setFrozen(overview);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current) return;
    const x = pointerX(event, fit);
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
    } else setBand({ x0: current.x0, x1: x });
  };
  const up = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current) return;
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
      const x = pointerX(event, fit);
      update((zoomed) => zoomInto(zoomed, { a: at(current.x0), b: at(x) }, root, min));
    }
  };
  const cancel = () => {
    drag.current = null;
    setFrozen(null);
    setBand(null);
  };

  return (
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
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onDoubleClick={onReset}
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
                  entry.item.status === 'failed' ? 'var(--color-error)' : kindColor[entry.item.kind]
                }
                opacity={short || entry.item.id === selected ? 1 : 0.45}
                pointerEvents="none"
              />
            );
          })}
        {showBounds && (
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
        {band && Math.abs(band.x1 - band.x0) > 4 && (
          <BandBox
            x0={band.x0}
            x1={band.x1}
            height={overviewHeight}
            labelY={14}
            fit={fit}
            label={measure((Math.abs(band.x1 - band.x0) / fit) * overviewSize)}
          />
        )}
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
  );
}
