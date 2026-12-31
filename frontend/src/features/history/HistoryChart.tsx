import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { SECONDS_PER_MINUTE } from '../../../../shared/domain';
import { triggerHaptic } from '../../lib/nativeBridge';
import { useReducedMotion } from '../../lib/useReducedMotion';
import type { MetricAccent } from './analyticsModel';

const DRAW_DURATION_MS = 380;
const SCRUB_START_PX = 8;

type AccentPalette = {
  stroke: string;
  fill: string;
  gradientId: string;
};

const ACCENT_COLORS: Record<MetricAccent, AccentPalette> = {
  blue: {
    stroke: '#007aff',
    fill: '#007aff',
    gradientId: 'analytics-grad-blue',
  },
  emerald: {
    stroke: '#10b981',
    fill: '#10b981',
    gradientId: 'analytics-grad-emerald',
  },
  cyan: {
    stroke: '#0891b2',
    fill: '#0891b2',
    gradientId: 'analytics-grad-cyan',
  },
};

const GRID_PROPS = {
  stroke: 'color-mix(in srgb, var(--app-ink) 10%, transparent)',
  strokeDasharray: '3 3',
  vertical: false,
} as const;

const AVERAGE_LINE_STROKE =
  'color-mix(in srgb, var(--app-ink) 32%, transparent)';

const X_AXIS_TICK = {
  fontSize: 11,
  fill: 'color-mix(in srgb, var(--app-ink) 55%, transparent)',
} as const;

const Y_AXIS_TICK = {
  fontSize: 11,
  fill: 'color-mix(in srgb, var(--app-ink) 50%, transparent)',
} as const;

const EMPTY_TOOLTIP = () => null;

export type ChartDatum = {
  key: string;
  axisLabel: string;
  value: number;
};

type BarShapeProps = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: ChartDatum;
};

type DotProps = {
  cx?: number;
  cy?: number;
  payload?: ChartDatum;
};

const compactAxisNumber = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: 1,
});

function roundedTopBarPath(
  x: number,
  y: number,
  width: number,
  height: number,
  topRadius: number,
): string {
  const r = Math.max(0, Math.min(topRadius, width / 2, height));
  const right = x + width;
  const bottom = y + height;

  return [
    `M ${x},${bottom}`,
    `L ${x},${y + r}`,
    `Q ${x},${y} ${x + r},${y}`,
    `L ${right - r},${y}`,
    `Q ${right},${y} ${right},${y + r}`,
    `L ${right},${bottom}`,
    'Z',
  ].join(' ');
}

function formatYAxisTick(value: number, isPace: boolean): string {
  if (!Number.isFinite(value)) {
    return '';
  }

  if (isPace) {
    const totalSec = Math.max(0, Math.round(value * SECONDS_PER_MINUTE));
    const mins = Math.floor(totalSec / SECONDS_PER_MINUTE);
    const secs = totalSec % SECONDS_PER_MINUTE;

    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  if (value >= 10_000) {
    return `${compactAxisNumber.format(value / 1000)}k`;
  }

  return compactAxisNumber.format(value);
}

/**
 * チャート全域でのタッチスクラブ（左右なぞり）とPCマウスホバー追従を共通化する。
 * バケットを跨いだときのみ触覚フィードバックを返し、指を離しても選択を維持する。
 */
function useChartScrub(
  data: readonly ChartDatum[],
  rightAxisWidth: number,
  activeKey: string | null,
  onSelectKey: (key: string | null) => void,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(false);
  const lastKeyRef = useRef<string | null>(activeKey);
  const touchStartRef = useRef<{
    id: number;
    x: number;
    y: number;
    scrubbing: boolean;
  } | null>(null);

  lastKeyRef.current = activeKey;

  function resolveKeyAtClientX(clientX: number): string | null {
    const el = containerRef.current;

    if (!el || data.length === 0) {
      return null;
    }

    const rect = el.getBoundingClientRect();
    const plotWidth = Math.max(1, rect.width - rightAxisWidth);
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / plotWidth));
    const index = Math.min(
      data.length - 1,
      Math.max(0, Math.floor(ratio * data.length)),
    );

    return data[index]?.key ?? null;
  }

  function selectWithHaptic(nextKey: string | null) {
    if (nextKey === lastKeyRef.current) {
      return;
    }

    lastKeyRef.current = nextKey;
    if (nextKey !== null) {
      triggerHaptic('selection');
    }

    onSelectKey(nextKey);
  }

  function togglePinnedKey(key: string) {
    if (pinnedRef.current && activeKey === key) {
      pinnedRef.current = false;
      onSelectKey(null);
    } else {
      pinnedRef.current = true;
      selectWithHaptic(key);
    }
  }

  const handlers = {
    onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
      if (event.pointerType === 'mouse' || data.length === 0) {
        return;
      }

      touchStartRef.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scrubbing: false,
      };
    },
    onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
      if (event.pointerType === 'mouse') {
        if (!pinnedRef.current) {
          const hovered = resolveKeyAtClientX(event.clientX);

          if (hovered && hovered !== lastKeyRef.current) {
            lastKeyRef.current = hovered;
            onSelectKey(hovered);
          }
        }

        return;
      }

      const session = touchStartRef.current;

      if (!session || session.id !== event.pointerId) {
        return;
      }

      const dx = event.clientX - session.x;
      const dy = event.clientY - session.y;

      if (!session.scrubbing) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SCRUB_START_PX) {
          return;
        }

        if (Math.abs(dx) <= Math.abs(dy)) {
          touchStartRef.current = null;

          return;
        }

        session.scrubbing = true;
        pinnedRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      const key = resolveKeyAtClientX(event.clientX);

      if (key) {
        selectWithHaptic(key);
      }
    },
    onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
      const session = touchStartRef.current;

      if (!session || session.id !== event.pointerId) {
        return;
      }

      touchStartRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    onPointerCancel() {
      touchStartRef.current = null;
    },
    onPointerLeave(event: ReactPointerEvent<HTMLDivElement>) {
      if (event.pointerType === 'mouse' && !pinnedRef.current) {
        lastKeyRef.current = null;
        onSelectKey(null);
      }
    },
  };

  return { containerRef, handlers, togglePinnedKey };
}

/** 全体ビュー用の明示バーチャートバリアント（期間平均ライン・スクラブ追従付き）。 */
export function OverviewBarChart({
  data,
  accent,
  activeKey,
  averageValue,
  onSelectKey,
}: {
  data: ChartDatum[];
  accent: MetricAccent;
  activeKey: string | null;
  averageValue?: number | null;
  onSelectKey: (key: string | null) => void;
}) {
  const reducedMotion = useReducedMotion();
  const palette = ACCENT_COLORS[accent];
  const scrub = useChartScrub(data, 44, activeKey, onSelectKey);

  return (
    <div
      ref={scrub.containerRef}
      className="h-full w-full touch-pan-y select-none"
      {...scrub.handlers}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 10, right: 6, left: -14, bottom: 0 }}
          barCategoryGap="22%"
        >
          <CartesianGrid {...GRID_PROPS} />
          <XAxis
            dataKey="axisLabel"
            tick={X_AXIS_TICK}
            tickLine={false}
            axisLine={false}
            minTickGap={20}
          />
          <YAxis
            orientation="right"
            tickFormatter={(val: number) => formatYAxisTick(val, false)}
            tick={Y_AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={44}
            allowDecimals={false}
          />
          {averageValue != null && averageValue > 0 && (
            <ReferenceLine
              y={averageValue}
              stroke={AVERAGE_LINE_STROKE}
              strokeDasharray="4 4"
              strokeWidth={1.25}
            />
          )}
          <Tooltip
            cursor={{
              fill: 'color-mix(in srgb, var(--app-ink) 5%, transparent)',
              radius: 6,
            }}
            content={EMPTY_TOOLTIP}
          />
          <Bar
            dataKey="value"
            fill={palette.fill}
            maxBarSize={28}
            isAnimationActive={!reducedMotion}
            animationDuration={DRAW_DURATION_MS}
            animationEasing="ease-out"
            shape={(rawProps: unknown) => {
              const props = rawProps as BarShapeProps;
              const x = props.x ?? 0;
              const y = props.y ?? 0;
              const width = Math.max(0, props.width ?? 0);
              const height = Math.max(0, props.height ?? 0);
              const itemKey = props.payload?.key ?? '';
              const isSelected = activeKey === itemKey;
              const dimmed = activeKey !== null && !isSelected;

              if (height <= 0 || width <= 0) {
                return <g />;
              }

              return (
                <path
                  d={roundedTopBarPath(x, y, width, height, 5)}
                  fill={palette.fill}
                  fillOpacity={dimmed ? 0.26 : 0.92}
                  className="cursor-pointer transition-opacity duration-150"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (itemKey) {
                      scrub.togglePinnedKey(itemKey);
                    }
                  }}
                />
              );
            }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** 種目別詳細ビュー用の明示エリア推移チャートバリアント（ベスト点強調・スクラブ追従付き）。 */
export function ExerciseTrendChart({
  data,
  accent,
  activeKey,
  bestKey,
  isPace = false,
  onSelectKey,
}: {
  data: ChartDatum[];
  accent: MetricAccent;
  activeKey: string | null;
  bestKey?: string | null;
  isPace?: boolean;
  onSelectKey: (key: string | null) => void;
}) {
  const reducedMotion = useReducedMotion();
  const palette = ACCENT_COLORS[accent];
  const scrub = useChartScrub(data, 48, activeKey, onSelectKey);

  return (
    <div
      ref={scrub.containerRef}
      className="h-full w-full touch-pan-y select-none"
      {...scrub.handlers}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          margin={{ top: 12, right: 8, left: -10, bottom: 0 }}
        >
          <defs>
            <linearGradient id={palette.gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={palette.fill} stopOpacity={0.24} />
              <stop offset="95%" stopColor={palette.fill} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis
            dataKey="axisLabel"
            tick={X_AXIS_TICK}
            tickLine={false}
            axisLine={false}
            minTickGap={22}
          />
          <YAxis
            orientation="right"
            reversed={isPace}
            domain={['auto', 'auto']}
            tickFormatter={(val: number) => formatYAxisTick(val, isPace)}
            tick={Y_AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <Tooltip
            cursor={{
              stroke: 'color-mix(in srgb, var(--app-ink) 22%, transparent)',
              strokeWidth: 1,
              strokeDasharray: '3 3',
            }}
            content={EMPTY_TOOLTIP}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke={palette.stroke}
            strokeWidth={2.5}
            fill={`url(#${palette.gradientId})`}
            isAnimationActive={!reducedMotion}
            animationDuration={DRAW_DURATION_MS}
            animationEasing="ease-out"
            dot={(rawProps: unknown) => {
              const props = rawProps as DotProps;
              const cx = props.cx;
              const cy = props.cy;
              const itemKey = props.payload?.key ?? '';

              if (cx === undefined || cy === undefined) {
                return <g key={itemKey} />;
              }

              const isSelected = activeKey === itemKey;
              const isBest = bestKey === itemKey && data.length > 1;
              const dotRadius = isSelected
                ? 6
                : isBest
                  ? 4.5
                  : data.length <= 15
                    ? 3.5
                    : 2.5;

              return (
                <g
                  key={itemKey}
                  className="cursor-pointer"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (itemKey) {
                      scrub.togglePinnedKey(itemKey);
                    }
                  }}
                >
                  <circle cx={cx} cy={cy} r={14} fill="transparent" />
                  {isBest && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={8.5}
                      fill={palette.fill}
                      fillOpacity={0.16}
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={dotRadius}
                    fill={
                      isSelected || isBest ? palette.fill : 'var(--app-panel)'
                    }
                    stroke={palette.stroke}
                    strokeWidth={isSelected ? 2.5 : 2}
                  />
                </g>
              );
            }}
            activeDot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
