import { SECONDS_PER_MINUTE } from '../../../../shared/domain';

const MAX_CASCADE_DELAY_MS = 120;
const NICE_STEPS = [1, 2, 2.5, 5, 10] as const;

export type ChartDatum = {
  key: string;
  axisLabel: string;
  value: number;
};

export type Point2D = {
  x: number;
  y: number;
};

const compactAxisNumber = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: 1,
});

export function roundedTopBarPath(
  x: number,
  y: number,
  width: number,
  height: number,
  topRadius: number,
): string {
  if (height <= 0.1 || width <= 0.1) {
    return '';
  }

  const r = Math.max(0, Math.min(topRadius, width / 2, height));
  const right = x + width;
  const bottom = y + height;

  return [
    `M ${x.toFixed(2)},${bottom.toFixed(2)}`,
    `L ${x.toFixed(2)},${(y + r).toFixed(2)}`,
    `Q ${x.toFixed(2)},${y.toFixed(2)} ${(x + r).toFixed(2)},${y.toFixed(2)}`,
    `L ${(right - r).toFixed(2)},${y.toFixed(2)}`,
    `Q ${right.toFixed(2)},${y.toFixed(2)} ${right.toFixed(2)},${(y + r).toFixed(2)}`,
    `L ${right.toFixed(2)},${bottom.toFixed(2)}`,
    'Z',
  ].join(' ');
}

export function buildAreaPath(
  linePath: string,
  points: readonly Point2D[],
  plotBottom: number,
): string {
  if (!linePath || points.length < 2) {
    return '';
  }

  const first = points[0];
  const last = points[points.length - 1];

  return `${linePath} L ${last.x.toFixed(2)},${plotBottom.toFixed(2)} L ${first.x.toFixed(2)},${plotBottom.toFixed(2)} Z`;
}

export function formatYAxisTick(value: number, isPace: boolean): string {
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
 * Heckbert 法で読みやすい Y 軸ドメインと目盛り配列（4〜5 本）を算出する。
 * ゼロ基点（棒グラフ）とオートレンジ（推移グラフ）を共通アルゴリズムで扱う。
 */
export function computeNiceAxis(
  values: readonly number[],
  options: {
    forceZeroMin?: boolean;
    integerOnly?: boolean;
    targetTicks?: number;
  } = {},
): { min: number; max: number; ticks: number[] } {
  const {
    forceZeroMin = false,
    integerOnly = false,
    targetTicks = 4,
  } = options;
  const finite = values.filter(Number.isFinite);

  if (finite.length === 0) {
    return { min: 0, max: 1, ticks: [0, 1] };
  }

  let rawMin = forceZeroMin ? 0 : Math.min(...finite);
  let rawMax = Math.max(...finite);

  if (forceZeroMin) {
    rawMin = Math.min(0, rawMin);
    rawMax = Math.max(rawMax, 0);
  }

  if (rawMax === rawMin) {
    const pad =
      rawMax === 0
        ? 1
        : integerOnly
          ? Math.max(1, Math.ceil(Math.abs(rawMax) * 0.2))
          : Math.abs(rawMax) * 0.15;

    rawMin = forceZeroMin ? 0 : Math.max(0, rawMin - pad);
    rawMax += pad;
  } else if (!forceZeroMin) {
    const span = rawMax - rawMin;

    rawMin = Math.max(0, rawMin - span * 0.08);
    rawMax += span * 0.08;
  }

  const rawStep = (rawMax - rawMin) / Math.max(1, targetTicks);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const niceFactor =
    NICE_STEPS.find((candidate) => candidate >= normalized) ?? 10;
  let step = niceFactor * magnitude;

  if (integerOnly) {
    step = Math.max(1, Math.ceil(step));
  }

  const min = forceZeroMin ? 0 : Math.floor(rawMin / step) * step;
  const max = Math.ceil(rawMax / step) * step;
  const safeMax = max <= min ? min + step : max;
  const ticks: number[] = [];
  const count = Math.min(8, Math.round((safeMax - min) / step));

  for (let index = 0; index <= count; index += 1) {
    const tick = Number((min + step * index).toPrecision(12));

    ticks.push(tick);
  }

  return { min, max: safeMax, ticks };
}

/**
 * Fritsch-Carlson の単調 3 次エルミート補間で滑らかな折れ線 SVG パスを生成する。
 * データ点の上下を超えるオーバーシュートを起こさないため、重量・ペース推移の誤読を防ぐ。
 */
export function buildMonotoneLinePath(points: readonly Point2D[]): string {
  if (points.length === 0) {
    return '';
  }

  if (points.length === 1) {
    return `M ${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`;
  }

  if (points.length === 2) {
    return `M ${points[0].x.toFixed(2)},${points[0].y.toFixed(2)} L ${points[1].x.toFixed(2)},${points[1].y.toFixed(2)}`;
  }

  const n = points.length;
  const dx = new Array<number>(n - 1);
  const slope = new Array<number>(n - 1);

  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = points[i + 1].x - points[i].x;
    slope[i] = dx[i] === 0 ? 0 : (points[i + 1].y - points[i].y) / dx[i];
  }

  const tangent = new Array<number>(n);

  tangent[0] = slope[0];
  tangent[n - 1] = slope[n - 2];

  for (let i = 1; i < n - 1; i += 1) {
    if (slope[i - 1] * slope[i] <= 0) {
      tangent[i] = 0;
    } else {
      tangent[i] = (slope[i - 1] + slope[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    if (slope[i] === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }

    const alpha = tangent[i] / slope[i];
    const beta = tangent[i + 1] / slope[i];
    const magnitudeSquared = alpha * alpha + beta * beta;

    if (magnitudeSquared > 9) {
      const scale = 3 / Math.sqrt(magnitudeSquared);

      tangent[i] = scale * alpha * slope[i];
      tangent[i + 1] = scale * beta * slope[i];
    }
  }

  let path = `M ${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`;

  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const segmentDx = dx[i] / 3;
    const cp1x = p0.x + segmentDx;
    const cp1y = p0.y + tangent[i] * segmentDx;
    const cp2x = p1.x - segmentDx;
    const cp2y = p1.y - tangent[i + 1] * segmentDx;

    path += ` C ${cp1x.toFixed(2)},${cp1y.toFixed(2)} ${cp2x.toFixed(2)},${cp2y.toFixed(2)} ${p1.x.toFixed(2)},${p1.y.toFixed(2)}`;
  }

  return path;
}

export function mapValueToY(
  value: number,
  min: number,
  max: number,
  top: number,
  height: number,
  inverted: boolean,
): number {
  const ratio = (value - min) / Math.max(1e-9, max - min);
  const clamped = Math.min(1, Math.max(0, ratio));

  return inverted ? top + clamped * height : top + height - clamped * height;
}

export function selectVisibleXTickIndices(
  count: number,
  plotWidth: number,
  minTickSpacingPx: number,
): Set<number> {
  const visible = new Set<number>();

  if (count <= 0) {
    return visible;
  }

  const maxTicks = Math.max(2, Math.floor(plotWidth / minTickSpacingPx));

  if (count <= maxTicks) {
    for (let i = 0; i < count; i += 1) {
      visible.add(i);
    }

    return visible;
  }

  const step = Math.ceil((count - 1) / (maxTicks - 1));

  for (let i = 0; i < count; i += step) {
    visible.add(i);
  }

  return visible;
}

export function cascadeDelayMs(index: number, total: number): number {
  if (total <= 1) {
    return 0;
  }

  return Math.round((index / (total - 1)) * MAX_CASCADE_DELAY_MS);
}
