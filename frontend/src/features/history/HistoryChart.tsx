import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useReducedMotion } from '../../lib/useReducedMotion';

const DRAW_DURATION_MS = 420;

export default function HistoryChart({
  chartRows,
  metric,
  metricInfo,
}: {
  chartRows: { date: string }[];
  metric: string;
  metricInfo: { label: string; unit: string };
}) {
  const reducedMotion = useReducedMotion();

  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart
        data={chartRows}
        margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
      >
        <CartesianGrid
          stroke="color-mix(in srgb, var(--app-ink) 12%, transparent)"
          vertical={false}
        />
        <XAxis
          dataKey="date"
          tickFormatter={(date: string) => date.slice(5).replace('-', '/')}
          tick={{
            fontSize: 12,
            fill: 'color-mix(in srgb, var(--app-ink) 65%, transparent)',
          }}
          tickLine={false}
          axisLine={false}
          minTickGap={24}
        />
        <YAxis
          tick={{
            fontSize: 12,
            fill: 'color-mix(in srgb, var(--app-ink) 65%, transparent)',
          }}
          tickLine={false}
          axisLine={false}
          width={56}
        />
        <Tooltip
          labelFormatter={(label) => String(label)}
          formatter={(value) => [
            `${Number(value).toLocaleString('ja-JP', { maximumFractionDigits: 2 })} ${metricInfo.unit}`,
            metricInfo.label,
          ]}
        />
        <Line
          type="linear"
          dataKey={metric}
          name={metricInfo.label}
          stroke="var(--color-primary)"
          strokeWidth={2}
          dot={{ r: 3 }}
          activeDot={{ r: 5 }}
          isAnimationActive={!reducedMotion}
          animationDuration={DRAW_DURATION_MS}
          animationEasing="ease-out"
        />
      </LineChart>
    </ResponsiveContainer>
  );
}
