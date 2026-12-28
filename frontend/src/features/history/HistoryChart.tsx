import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { SECONDS_PER_MINUTE } from '../../../../shared/domain';
import { useReducedMotion } from '../../lib/useReducedMotion';
import type { MetricAccent } from './analyticsModel';

const DRAW_DURATION_MS = 380;

type AccentPalette = {
  stroke: string;
  fill: string;
  gradientId: string;
};

const ACCENT_COLORS: Record<MetricAccent, AccentPalette> = {
  pink: {
    stroke: '#ec4899',
    fill: '#ec4899',
    gradientId: 'analytics-grad-pink',
  },
  violet: {
    stroke: '#8b5cf6',
    fill: '#8b5cf6',
    gradientId: 'analytics-grad-violet',
  },
  cyan: {
    stroke: '#06b6d4',
    fill: '#06b6d4',
    gradientId: 'analytics-grad-cyan',
  },
};

const GRID_PROPS = {
  stroke: 'color-mix(in srgb, var(--app-ink) 10%, transparent)',
  strokeDasharray: '3 3',
  vertical: false,
} as const;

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

/** 全体ビュー用の明示バーチャートバリアント（ペース反転軸など無効な prop の混入を型で防ぐ）。 */
export function OverviewBarChart({
  data,
  accent,
  activeKey,
  onSelectKey,
}: {
  data: ChartDatum[];
  accent: MetricAccent;
  activeKey: string | null;
  onSelectKey: (key: string | null) => void;
}) {
  const reducedMotion = useReducedMotion();
  const palette = ACCENT_COLORS[accent];

  function toggleKey(key: string) {
    onSelectKey(activeKey === key ? null : key);
  }

  return (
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
                fillOpacity={dimmed ? 0.28 : 0.92}
                className="cursor-pointer transition-opacity duration-150"
                onClick={(event) => {
                  event.stopPropagation();
                  if (itemKey) {
                    toggleKey(itemKey);
                  }
                }}
              />
            );
          }}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** 種目別詳細ビュー用の明示エリア推移チャートバリアント。 */
export function ExerciseTrendChart({
  data,
  accent,
  activeKey,
  isPace = false,
  onSelectKey,
}: {
  data: ChartDatum[];
  accent: MetricAccent;
  activeKey: string | null;
  isPace?: boolean;
  onSelectKey: (key: string | null) => void;
}) {
  const reducedMotion = useReducedMotion();
  const palette = ACCENT_COLORS[accent];

  function toggleKey(key: string) {
    onSelectKey(activeKey === key ? null : key);
  }

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart
        data={data}
        margin={{ top: 12, right: 8, left: -10, bottom: 0 }}
      >
        <defs>
          <linearGradient id={palette.gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.fill} stopOpacity={0.28} />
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
            const dotRadius = isSelected ? 6 : data.length <= 15 ? 4 : 2.5;

            return (
              <g
                key={itemKey}
                className="cursor-pointer"
                onClick={(event) => {
                  event.stopPropagation();
                  if (itemKey) {
                    toggleKey(itemKey);
                  }
                }}
              >
                <circle cx={cx} cy={cy} r={14} fill="transparent" />
                <circle
                  cx={cx}
                  cy={cy}
                  r={dotRadius}
                  fill={isSelected ? palette.fill : 'var(--app-panel)'}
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
  );
}
