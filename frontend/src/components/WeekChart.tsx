// Line charts on the hidden 0–4 scale. WeekChart (topic detail only) has plain-word labels;
// Sparkline is the bare line for cards and rows: no axes, gridlines or labels.
// Lines come from the CDS chart package.
import { LineChart } from '@coinbase/cds-web-visualization/chart';
import { useReducedMotion } from 'framer-motion';
import { colors } from '../brand/tokens';

export const INSET = 12; // px, same on every side of the chart
export const Y_LABEL_WIDTH = 64;

/** Left offset of week i across n weeks, inside the plot area. */
export const weekX = (i: number, n: number) =>
  n <= 1 ? '50%' : `calc(${INSET}px + ${i} * (100% - ${2 * INSET}px) / ${n - 1})`;

export type ChartLine = { id: string; label: string; data: (number | null)[]; color: string; dashed?: boolean };

const fullTicks = [
  { v: 4, label: 'Extremely' },
  { v: 2, label: 'Some' },
  { v: 0, label: 'Not at all' },
];

export function WeekChart({
  lines,
  height = 132,
  title,
}: {
  lines: ChartLine[];
  height?: number;
  title: string; // for screen readers
}) {
  const yTicks = fullTicks;
  const reduce = useReducedMotion();
  const yTop = (v: number) => `calc(${INSET}px + ${(4 - v) / 4} * (100% - ${2 * INSET}px))`;

  return (
    <div role="img" aria-label={title} style={{ display: 'grid', gridTemplateColumns: `${Y_LABEL_WIDTH}px 1fr` }}>
      {/* Plain-word scale */}
      <div style={{ position: 'relative', height }} aria-hidden="true">
        {yTicks.map((t) => (
          <span
            key={t.v}
            style={{
              position: 'absolute',
              top: yTop(t.v),
              transform: 'translateY(-50%)',
              fontSize: 12,
              color: colors.muted,
              whiteSpace: 'nowrap',
            }}
          >
            {t.label}
          </span>
        ))}
      </div>

      <div style={{ position: 'relative', height }}>
        {/* Gridlines */}
        {yTicks.map((t) => (
          <span
            key={t.v}
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: INSET,
              right: INSET,
              top: yTop(t.v),
              borderTop: `1px ${t.v === 0 ? 'solid' : 'dashed'} rgba(17,17,17,${t.v === 0 ? 0.18 : 0.1})`,
            }}
          />
        ))}
        <LineChart
          height={height}
          inset={INSET}
          animate={!reduce}
          showXAxis={false}
          showYAxis={false}
          yAxis={{ domain: { min: 0, max: 4 } }}
          curve="monotone"
          points
          connectNulls
          strokeWidth={2.5}
          series={lines.map((l) => ({
            id: l.id,
            label: l.label,
            data: l.data,
            color: l.color,
            type: l.dashed ? 'dotted' : 'solid',
          }))}
          style={{ position: 'relative' }}
        />
      </div>

    </div>
  );
}

/** Week dates under one or more charts, on the same positions as the points. */
export function WeekAxis({ weeks }: { weeks: string[] }) {
  const n = weeks.length;
  const labelEvery = Math.max(1, Math.ceil(n / 4));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `${Y_LABEL_WIDTH}px 1fr` }} aria-hidden="true">
      <div />
      <div style={{ position: 'relative', height: 18 }}>
        {weeks.map((w, i) =>
          i % labelEvery === 0 || i === n - 1 ? (
            <span
              key={i}
              style={{
                position: 'absolute',
                left: weekX(i, n),
                transform: i === 0 ? 'none' : i === n - 1 ? 'translateX(-100%)' : 'translateX(-50%)',
                fontSize: 12,
                color: colors.muted,
                whiteSpace: 'nowrap',
              }}
            >
              {w}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}

/** Bare trend line: no axes, gridlines or labels. Hidden from screen readers (the text says it). */
export function Sparkline({
  data,
  width = '100%',
  height = 40,
  color = colors.accent,
}: {
  data: (number | null)[];
  width?: number | string;
  height?: number;
  color?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <div aria-hidden="true" style={{ width, height, flexShrink: 0 }}>
      <LineChart
        height={height}
        inset={4}
        animate={!reduce}
        showXAxis={false}
        showYAxis={false}
        yAxis={{ domain: { min: 0, max: 4 } }}
        curve="monotone"
        connectNulls
        strokeWidth={2}
        series={[{ id: 'line', data, color }]}
      />
    </div>
  );
}
