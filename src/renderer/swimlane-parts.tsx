import type { KeyboardEvent, PointerEvent } from 'react';
import type { LaneItem, LaneKind, LaneStatus } from './swimlane-model.js';

export const ink = 'var(--color-text-primary)';
export const muted = 'var(--color-text-secondary)';
export const border = 'var(--color-border)';
export const band = 'var(--color-background-muted)';
export const accent = 'var(--color-accent)';
export const accentSoft = 'var(--color-accent-muted)';
export const kindColor: Record<LaneKind, string> = {
  user: 'var(--color-data-categorical-purple)',
  wait: 'var(--color-data-categorical-purple)',
  agent: 'var(--color-data-categorical-blue)',
  skill: 'var(--color-data-categorical-teal)',
  tool: 'var(--color-data-categorical-orange)',
  host: 'var(--color-data-categorical-green)',
  unknown: 'var(--color-text-secondary)',
};
// Failed and cancelled items carry a drawn × on the mark instead of a text glyph.
const glyph: Partial<Record<LaneStatus, string>> = {
  waiting: 'Ⅱ ',
  running: '… ',
  requested: '? ',
  unknown: '? ',
};
export const row = 30;
export const pad = 8;
export const axis = 30;
export const labelWidth = 190;
export const edge = 12;
export const overviewHeight = 56;

/** A lane item with its lane, its row and its range in axis units (u0, u1). */
export type PlacedEntry = {
  item: LaneItem;
  lane: { key: string; kind: LaneKind };
  laneIndex: number;
  row: number;
  x0: number;
  x1: number;
  u0: number;
  u1: number;
};

/** No recorded end is drawn as a start point only, never as an invented length. */
export const isPointMark = (entry: PlacedEntry, axisKind: 'time' | 'order') =>
  entry.item.end === null || (axisKind === 'time' && entry.x1 === entry.x0);

/** Pointer x inside an svg of the given width. */
export const pointerX = (event: PointerEvent<SVGSVGElement>, width: number) =>
  Math.max(0, Math.min(width, event.clientX - event.currentTarget.getBoundingClientRect().left));

/** The box drawn while dragging out a range, with the length it covers. */
export function BandBox({
  x0,
  x1,
  height,
  labelY,
  fit,
  label,
}: {
  x0: number;
  x1: number;
  height: number;
  labelY: number;
  fit: number;
  label: string;
}) {
  const left = Math.min(x0, x1);
  const width = Math.abs(x1 - x0);
  return (
    <g pointerEvents="none">
      <rect
        x={left}
        y={0}
        width={width}
        height={height}
        fill={accentSoft}
        fillOpacity={0.45}
        stroke={accent}
        strokeWidth={1.5}
      />
      <text
        x={width > 70 ? left + 6 : Math.min(left + width + 4, fit - 60)}
        y={labelY}
        fill={accent}
        style={{ fontSize: 'var(--text-supporting-size)' }}
      >
        {label}
      </text>
    </g>
  );
}

/** One item on the plot: a bar, or a point when it has no recorded length, with its name. */
export function LaneMark({
  entry,
  axisKind,
  toX,
  top,
  fit,
  nextStart,
  isMatch,
  isSelected,
  isFocusable,
  label,
  runningLabel,
  ariaLabel,
  title,
  onClick,
  onDoubleClick,
  onKeyDown,
}: {
  entry: PlacedEntry;
  axisKind: 'time' | 'order';
  toX: (u: number) => number;
  top: number;
  fit: number;
  /** Where the next mark in the same row starts, so an outside name never runs into it. */
  nextStart: number | undefined;
  isMatch: boolean;
  isSelected: boolean;
  isFocusable: boolean;
  label: string;
  runningLabel: string;
  ariaLabel: string;
  title: string;
  onClick: () => void;
  onDoubleClick: () => void;
  onKeyDown: (event: KeyboardEvent<SVGGElement>) => void;
}) {
  const { item, lane, row: line } = entry;
  const color = item.status === 'failed' ? 'var(--color-error)' : kindColor[lane.kind];
  const x = toX(entry.u0);
  const y = top + pad + line * row;
  const barWidth = Math.max(6, toX(entry.u1) - x - (axisKind === 'order' ? 2 : 0));
  const isPoint = isPointMark(entry, axisKind);
  const isOpen = ['requested', 'running', 'waiting', 'unknown'].includes(item.status);
  const endMissing = item.end === null && item.kind !== 'user';
  const isFailed = item.status === 'failed' || item.status === 'cancelled';
  const isRunning = isPoint && item.status === 'running';
  const name = isRunning
    ? `${runningLabel} · ${label}`
    : `${item.endBeforeStart ? '! ' : (glyph[item.status] ?? '')}${label}`;
  // Bars running past the view are cut at its edges and marked ◂ ▸.
  const cutLeft = !isPoint && x < 0;
  const cutRight = !isPoint && x + barWidth > fit;
  const left = isPoint ? x : Math.max(x, -8);
  const right = isPoint ? x + 14 : Math.min(x + barWidth, fit + 8);
  const shownLeft = Math.max(x, 0) + (cutLeft ? 10 : 0);
  const markEnd = isPoint ? x + (isRunning ? 38 : 14) : x + barWidth;
  const room = (nextStart === undefined ? fit : toX(nextStart)) - markEnd - 10;
  const outside = Math.min(22, Math.floor(room / 7));
  const inside = Math.min(right, fit) - shownLeft - (isFailed ? 22 : 12);
  return (
    <g
      data-lane-item={item.id}
      role="button"
      tabIndex={isFocusable ? 0 : -1}
      aria-disabled={!isMatch}
      aria-pressed={isSelected}
      aria-label={ariaLabel}
      opacity={isMatch ? 1 : 0.25}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      style={{
        cursor: isMatch ? 'pointer' : 'default',
        outlineColor: accent,
      }}
    >
      <title>{title}</title>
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
}
