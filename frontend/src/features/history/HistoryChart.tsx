import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  createSpringAnimator,
  stepSpring,
  type SpringParams,
} from '../../components/springPhysics';
import { triggerHaptic } from '../../lib/nativeBridge';
import { useReducedMotion } from '../../lib/useReducedMotion';
import type { MetricAccent } from './analyticsModel';
import {
  buildAreaPath,
  buildMonotoneLinePath,
  cascadeDelayMs,
  computeNiceAxis,
  formatYAxisTick,
  mapValueToY,
  roundedTopBarPath,
  selectVisibleXTickIndices,
  type ChartDatum,
  type Point2D,
} from './chartGeometry';

export type { ChartDatum } from './chartGeometry';

const SCRUB_START_PX = 8;
const DEFAULT_CHART_WIDTH = 320;
const DEFAULT_CHART_HEIGHT = 224;
const X_AXIS_HEIGHT = 22;
const BAR_MARGIN = { top: 12, right: 48, bottom: X_AXIS_HEIGHT, left: 6 };
const AREA_MARGIN = { top: 14, right: 52, bottom: X_AXIS_HEIGHT, left: 10 };
const MAX_BAR_WIDTH = 28;
const BAR_CATEGORY_GAP_RATIO = 0.22;

const MORPH_SPRING: SpringParams = {
  dampingRatio: 1.0,
  response: 0.34,
};

const CURSOR_SPRING: SpringParams = {
  dampingRatio: 1.0,
  response: 0.16,
};

type AccentPalette = {
  stroke: string;
  fill: string;
  fillDeep: string;
  areaGradientId: string;
  barGradientId: string;
  clipId: string;
};

const ACCENT_COLORS: Record<MetricAccent, AccentPalette> = {
  blue: {
    stroke: '#007aff',
    fill: '#0a84ff',
    fillDeep: '#0062cc',
    areaGradientId: 'analytics-area-blue',
    barGradientId: 'analytics-bar-blue',
    clipId: 'analytics-clip-blue',
  },
  emerald: {
    stroke: '#10b981',
    fill: '#10b981',
    fillDeep: '#059669',
    areaGradientId: 'analytics-area-emerald',
    barGradientId: 'analytics-bar-emerald',
    clipId: 'analytics-clip-emerald',
  },
  cyan: {
    stroke: '#0891b2',
    fill: '#06b6d4',
    fillDeep: '#0e7490',
    areaGradientId: 'analytics-area-cyan',
    barGradientId: 'analytics-bar-cyan',
    clipId: 'analytics-clip-cyan',
  },
};

const GRID_STROKE = 'color-mix(in srgb, var(--app-ink) 9%, transparent)';
const BASELINE_STROKE = 'color-mix(in srgb, var(--app-ink) 16%, transparent)';
const AVERAGE_LINE_STROKE =
  'color-mix(in srgb, var(--app-ink) 34%, transparent)';
const CURSOR_LINE_STROKE =
  'color-mix(in srgb, var(--app-ink) 24%, transparent)';
const CURSOR_BAR_FILL = 'color-mix(in srgb, var(--app-ink) 5.5%, transparent)';
const X_AXIS_TEXT_FILL = 'color-mix(in srgb, var(--app-ink) 55%, transparent)';
const Y_AXIS_TEXT_FILL = 'color-mix(in srgb, var(--app-ink) 50%, transparent)';

/**
 * コンテナの実寸を `ResizeObserver` で追従する。
 * 初回レイアウト直後に実寸を同期測定し、ゼロ待ちで正しい座標系へ描画する。
 */
function useChartSize(containerRef: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({
    width: DEFAULT_CHART_WIDTH,
    height: DEFAULT_CHART_HEIGHT,
  });

  useLayoutEffect(() => {
    const element = containerRef.current;

    if (!element) {
      return;
    }

    const measure = () => {
      const rect = element.getBoundingClientRect();
      const width = Math.max(120, Math.round(rect.width));
      const height = Math.max(120, Math.round(rect.height));

      setSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height },
      );
    };

    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(measure);

    observer.observe(element);

    return () => observer.disconnect();
  }, [containerRef]);

  return size;
}

/**
 * チャート全域でのタッチスクラブ（左右なぞり）とPCマウスホバー追従を共通化する。
 * バケットを跨いだときのみ触覚フィードバックを返し、指を離しても選択を維持する。
 */
function useChartScrub(
  data: readonly ChartDatum[],
  leftInset: number,
  rightInset: number,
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
    const plotWidth = Math.max(1, rect.width - leftInset - rightInset);
    const ratio = Math.min(
      1,
      Math.max(0, (clientX - rect.left - leftInset) / plotWidth),
    );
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

/**
 * 同一バケット構造のまま数値配列が変化したとき、現在描画中の Y 座標・速度から
 * 物理スプリングで割り込み可能にモーフィングし、SVG 要素を React 非経由で 120fps 直接更新する。
 */
function useVectorSpringMorph(
  structureKey: string,
  targetValues: readonly number[],
  reducedMotion: boolean,
  applyFrame: (currentValues: readonly number[]) => void,
) {
  const applyRef = useRef(applyFrame);
  const stateRef = useRef<{
    structureKey: string;
    values: number[];
    velocities: number[];
    rafId: number | null;
  }>({
    structureKey: '',
    values: [],
    velocities: [],
    rafId: null,
  });

  applyRef.current = applyFrame;

  useLayoutEffect(() => {
    const state = stateRef.current;

    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }

    const canMorph =
      !reducedMotion &&
      state.structureKey === structureKey &&
      state.values.length === targetValues.length &&
      targetValues.length > 0 &&
      typeof requestAnimationFrame === 'function';

    if (!canMorph) {
      state.structureKey = structureKey;
      state.values = [...targetValues];
      state.velocities = targetValues.map(() => 0);
      applyRef.current(state.values);

      return;
    }

    // 座標変化が微小なら無駄な rAF を起動しない
    const hasMovement = targetValues.some(
      (target, index) => Math.abs(target - state.values[index]) > 0.25,
    );

    if (!hasMovement) {
      state.values = [...targetValues];
      state.velocities = targetValues.map(() => 0);
      applyRef.current(state.values);

      return;
    }

    // 初回描画は現在表示中の値を維持し、次フレームからスプリングで滑らかに目標へ収束させる
    applyRef.current(state.values);

    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastTime) / 1000;

      lastTime = now;
      let allSettled = true;

      for (let i = 0; i < targetValues.length; i += 1) {
        const next = stepSpring(
          state.values[i],
          targetValues[i],
          state.velocities[i],
          dt,
          MORPH_SPRING,
        );

        state.values[i] = next.value;
        state.velocities[i] = next.velocity;
        if (!next.settled) {
          allSettled = false;
        }
      }

      applyRef.current(state.values);

      if (allSettled) {
        state.rafId = null;

        return;
      }

      state.rafId = requestAnimationFrame(tick);
    };

    state.rafId = requestAnimationFrame(tick);

    return () => {
      if (state.rafId !== null) {
        cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }
    };
  }, [structureKey, targetValues, reducedMotion]);
}

/** 全体ビュー用の明示バーチャートバリアント（カスケード出現・物理スプリング変形・滑走カーソル付き）。 */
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
  const barGradientId = `${palette.barGradientId}-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const scrub = useChartScrub(
    data,
    BAR_MARGIN.left,
    BAR_MARGIN.right,
    activeKey,
    onSelectKey,
  );
  const { width, height } = useChartSize(scrub.containerRef);
  const plotWidth = Math.max(1, width - BAR_MARGIN.left - BAR_MARGIN.right);
  const plotHeight = Math.max(1, height - BAR_MARGIN.top - BAR_MARGIN.bottom);
  const plotBottom = BAR_MARGIN.top + plotHeight;
  const plotRight = BAR_MARGIN.left + plotWidth;

  const axis = useMemo(() => {
    const values = data.map((item) => item.value);

    if (averageValue != null && averageValue > 0) {
      values.push(averageValue);
    }

    return computeNiceAxis(values, {
      forceZeroMin: true,
      integerOnly: true,
    });
  }, [data, averageValue]);

  const slotWidth = data.length > 0 ? plotWidth / data.length : plotWidth;
  const barWidth = Math.min(
    MAX_BAR_WIDTH,
    Math.max(3, slotWidth * (1 - BAR_CATEGORY_GAP_RATIO)),
  );
  const visibleXIndices = useMemo(
    () => selectVisibleXTickIndices(data.length, plotWidth, 44),
    [data.length, plotWidth],
  );
  const structureKey = useMemo(
    () => `${width}x${height}:${data.map((item) => item.key).join('|')}`,
    [data, width, height],
  );

  const barGeometry = useMemo(
    () =>
      data.map((item, index) => {
        const slotX = BAR_MARGIN.left + index * slotWidth;
        const barX = slotX + (slotWidth - barWidth) / 2;
        const barY = mapValueToY(
          item.value,
          axis.min,
          axis.max,
          BAR_MARGIN.top,
          plotHeight,
          false,
        );

        return {
          key: item.key,
          slotX,
          barX,
          barY,
          barHeight: Math.max(0, plotBottom - barY),
        };
      }),
    [data, slotWidth, barWidth, axis.min, axis.max, plotHeight, plotBottom],
  );

  const averageY =
    averageValue != null && averageValue > 0
      ? mapValueToY(
          averageValue,
          axis.min,
          axis.max,
          BAR_MARGIN.top,
          plotHeight,
          false,
        )
      : null;

  // 各バーの現在 Y 座標と平均ライン Y 座標を 1 本の物理スプリング配列で連続モーフィングする
  const morphTargets = useMemo(() => {
    const targets = barGeometry.map((bar) => bar.barY);

    targets.push(averageY ?? plotBottom);

    return targets;
  }, [barGeometry, averageY, plotBottom]);

  const barPathRefs = useRef<(SVGPathElement | null)[]>([]);
  const avgLineRef = useRef<SVGLineElement | null>(null);

  useVectorSpringMorph(structureKey, morphTargets, reducedMotion, (values) => {
    for (let i = 0; i < barGeometry.length; i += 1) {
      const pathEl = barPathRefs.current[i];

      if (!pathEl) {
        continue;
      }

      const y = values[i] ?? barGeometry[i].barY;
      const barH = Math.max(0, plotBottom - y);

      pathEl.setAttribute(
        'd',
        roundedTopBarPath(barGeometry[i].barX, y, barWidth, barH, 5),
      );
    }

    const avgEl = avgLineRef.current;

    if (avgEl && averageY !== null) {
      const y = values[barGeometry.length] ?? averageY;

      avgEl.setAttribute('y1', y.toFixed(2));
      avgEl.setAttribute('y2', y.toFixed(2));
    }
  });

  // スクラブ時のハイライト帯をバー間でスプリング滑走させる
  const activeIndex = activeKey
    ? data.findIndex((item) => item.key === activeKey)
    : -1;
  const targetCursorX =
    activeIndex >= 0 ? BAR_MARGIN.left + activeIndex * slotWidth + 1 : null;
  const cursorRectRef = useRef<SVGRectElement | null>(null);
  const cursorXRef = useRef<number | null>(null);
  const cursorAnimatorRef = useRef<ReturnType<
    typeof createSpringAnimator
  > | null>(null);

  useEffect(() => {
    const el = cursorRectRef.current;

    if (!el || targetCursorX === null) {
      cursorAnimatorRef.current?.stop();
      cursorXRef.current = null;

      return;
    }

    cursorAnimatorRef.current ??= createSpringAnimator({
      isReducedMotion: () => reducedMotion,
    });

    const fromX = cursorXRef.current;

    if (fromX === null || reducedMotion) {
      cursorXRef.current = targetCursorX;
      el.setAttribute('x', targetCursorX.toFixed(2));

      return;
    }

    const animator = cursorAnimatorRef.current;

    animator.animateTo({
      from: fromX,
      target: targetCursorX,
      initialVelocity: animator.getVelocity(),
      params: CURSOR_SPRING,
      onFrame: (nextX) => {
        cursorXRef.current = nextX;
        cursorRectRef.current?.setAttribute('x', nextX.toFixed(2));
      },
    });
  }, [targetCursorX, reducedMotion]);

  useEffect(() => () => cursorAnimatorRef.current?.stop(), []);

  return (
    <div
      ref={scrub.containerRef}
      className="h-full w-full touch-pan-y select-none"
      {...scrub.handlers}
    >
      <svg
        className="chart-surface block h-full w-full overflow-visible"
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={barGradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.fill} stopOpacity={1} />
            <stop
              offset="100%"
              stopColor={palette.fillDeep}
              stopOpacity={0.84}
            />
          </linearGradient>
        </defs>

        <g>
          {axis.ticks.map((tick, tickIndex) => {
            const y = mapValueToY(
              tick,
              axis.min,
              axis.max,
              BAR_MARGIN.top,
              plotHeight,
              false,
            );
            const isBaseline = tickIndex === 0;

            return (
              <g key={tick}>
                <line
                  x1={BAR_MARGIN.left}
                  x2={plotRight}
                  y1={y}
                  y2={y}
                  stroke={isBaseline ? BASELINE_STROKE : GRID_STROKE}
                  strokeDasharray={isBaseline ? undefined : '3 3'}
                />
                <text
                  x={plotRight + 8}
                  y={y}
                  dy="0.35em"
                  fontSize={11}
                  fill={Y_AXIS_TEXT_FILL}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatYAxisTick(tick, false)}
                </text>
              </g>
            );
          })}
        </g>

        {targetCursorX !== null && (
          <rect
            ref={cursorRectRef}
            x={targetCursorX}
            y={BAR_MARGIN.top}
            width={Math.max(2, slotWidth - 2)}
            height={plotHeight}
            rx={6}
            fill={CURSOR_BAR_FILL}
          />
        )}

        {averageY !== null && (
          <line
            key={`avg-${structureKey}`}
            ref={avgLineRef}
            x1={BAR_MARGIN.left}
            x2={plotRight}
            y1={averageY}
            y2={averageY}
            stroke={AVERAGE_LINE_STROKE}
            strokeDasharray="4 4"
            strokeWidth={1.25}
            style={
              reducedMotion
                ? undefined
                : { transformOrigin: `${BAR_MARGIN.left}px 0px` }
            }
            className={reducedMotion ? undefined : 'chart-ref-line-enter'}
          />
        )}

        <g key={`bars-${structureKey}`}>
          {barGeometry.map((bar, index) => {
            const isSelected = activeKey === bar.key;
            const dimmed = activeKey !== null && !isSelected;
            const delayMs = cascadeDelayMs(index, barGeometry.length);
            const barStyle: CSSProperties = {
              transformOrigin: `${(bar.barX + barWidth / 2).toFixed(1)}px ${plotBottom.toFixed(1)}px`,
              animationDelay: `${delayMs}ms`,
            };

            return (
              <path
                key={bar.key}
                ref={(el) => {
                  barPathRefs.current[index] = el;
                }}
                d={roundedTopBarPath(
                  bar.barX,
                  bar.barY,
                  barWidth,
                  bar.barHeight,
                  5,
                )}
                fill={`url(#${barGradientId})`}
                fillOpacity={dimmed ? 0.24 : isSelected ? 1 : 0.94}
                style={reducedMotion ? undefined : barStyle}
                className={`cursor-pointer transition-opacity duration-150 ${
                  reducedMotion ? '' : 'chart-bar-cascade'
                }`}
                onClick={(event) => {
                  event.stopPropagation();
                  scrub.togglePinnedKey(bar.key);
                }}
              />
            );
          })}
        </g>

        <g>
          {data.map((item, index) => {
            if (!visibleXIndices.has(index) || !item.axisLabel) {
              return null;
            }

            const centerX = BAR_MARGIN.left + (index + 0.5) * slotWidth;
            const isSelected = activeKey === item.key;

            return (
              <text
                key={item.key}
                x={centerX}
                y={plotBottom + 15}
                textAnchor="middle"
                fontSize={11}
                fontWeight={isSelected ? 600 : 400}
                fill={isSelected ? 'var(--app-ink)' : X_AXIS_TEXT_FILL}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {item.axisLabel}
              </text>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

/** 種目別詳細ビュー用の明示エリア推移チャートバリアント（ストローク描画・曲線モーフィング・吸い付くクロスヘア付き）。 */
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
  const rawClipBaseId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const areaGradientId = `${palette.areaGradientId}-${rawClipBaseId}`;
  const clipGenerationRef = useRef({ key: '', count: 0 });
  const scrub = useChartScrub(
    data,
    AREA_MARGIN.left,
    AREA_MARGIN.right,
    activeKey,
    onSelectKey,
  );
  const { width, height } = useChartSize(scrub.containerRef);
  const plotWidth = Math.max(1, width - AREA_MARGIN.left - AREA_MARGIN.right);
  const plotHeight = Math.max(1, height - AREA_MARGIN.top - AREA_MARGIN.bottom);
  const plotBottom = AREA_MARGIN.top + plotHeight;
  const plotRight = AREA_MARGIN.left + plotWidth;

  const axis = useMemo(
    () =>
      computeNiceAxis(
        data.map((item) => item.value),
        { forceZeroMin: false, integerOnly: false },
      ),
    [data],
  );

  const structureKey = useMemo(
    () => `${width}x${height}:${data.map((item) => item.key).join('|')}`,
    [data, width, height],
  );

  if (clipGenerationRef.current.key !== structureKey) {
    clipGenerationRef.current = {
      key: structureKey,
      count: clipGenerationRef.current.count + 1,
    };
  }

  const clipPathId = `${palette.clipId}-${rawClipBaseId}-${clipGenerationRef.current.count}`;

  const points = useMemo(() => {
    if (data.length === 0) {
      return [];
    }

    if (data.length === 1) {
      return [
        {
          item: data[0],
          x: AREA_MARGIN.left + plotWidth / 2,
          y: mapValueToY(
            data[0].value,
            axis.min,
            axis.max,
            AREA_MARGIN.top,
            plotHeight,
            isPace,
          ),
        },
      ];
    }

    const stepX = plotWidth / (data.length - 1);

    return data.map((item, index) => ({
      item,
      x: AREA_MARGIN.left + index * stepX,
      y: mapValueToY(
        item.value,
        axis.min,
        axis.max,
        AREA_MARGIN.top,
        plotHeight,
        isPace,
      ),
    }));
  }, [data, plotWidth, plotHeight, axis.min, axis.max, isPace]);

  const { linePath, areaPath } = useMemo(() => {
    if (points.length === 0) {
      return { linePath: '', areaPath: '' };
    }

    const line = buildMonotoneLinePath(points);

    return {
      linePath: line,
      areaPath: buildAreaPath(line, points, plotBottom),
    };
  }, [points, plotBottom]);

  // 同一期間・同種目で指標のみ切り替えたときは全データ点の Y 座標を物理スプリングで滑らかに変形させる
  const morphTargets = useMemo(() => points.map((p) => p.y), [points]);
  const linePathRef = useRef<SVGPathElement | null>(null);
  const glowPathRef = useRef<SVGPathElement | null>(null);
  const areaPathRef = useRef<SVGPathElement | null>(null);
  const dotGroupRefs = useRef<(SVGGElement | null)[]>([]);

  useVectorSpringMorph(structureKey, morphTargets, reducedMotion, (ys) => {
    if (points.length === 0) {
      return;
    }

    const framePoints = points.map((point, index) => ({
      x: point.x,
      y: ys[index] ?? point.y,
    }));
    const nextLine = buildMonotoneLinePath(framePoints);
    const nextArea = buildAreaPath(nextLine, framePoints, plotBottom);

    linePathRef.current?.setAttribute('d', nextLine);
    glowPathRef.current?.setAttribute('d', nextLine);
    areaPathRef.current?.setAttribute('d', nextArea);

    for (let i = 0; i < framePoints.length; i += 1) {
      const group = dotGroupRefs.current[i];

      if (group) {
        group.setAttribute(
          'transform',
          `translate(${framePoints[i].x.toFixed(2)}, ${framePoints[i].y.toFixed(2)})`,
        );
      }
    }
  });

  // スクラブ／ホバー時のクロスヘア＆光るアクティブマーカーを物理スプリングで滑らかに追従させる
  const activePoint = activeKey
    ? points.find((point) => point.item.key === activeKey)
    : undefined;
  const cursorLineRef = useRef<SVGLineElement | null>(null);
  const cursorDotRef = useRef<SVGGElement | null>(null);
  const cursorPosRef = useRef<Point2D | null>(null);
  const cursorAnimXRef = useRef<ReturnType<typeof createSpringAnimator> | null>(
    null,
  );
  const cursorAnimYRef = useRef<ReturnType<typeof createSpringAnimator> | null>(
    null,
  );

  useEffect(() => {
    if (!activePoint) {
      cursorAnimXRef.current?.stop();
      cursorAnimYRef.current?.stop();
      cursorPosRef.current = null;

      return;
    }

    const applyCursor = (x: number, y: number) => {
      cursorLineRef.current?.setAttribute('x1', x.toFixed(2));
      cursorLineRef.current?.setAttribute('x2', x.toFixed(2));
      cursorDotRef.current?.setAttribute(
        'transform',
        `translate(${x.toFixed(2)}, ${y.toFixed(2)})`,
      );
    };

    const prev = cursorPosRef.current;

    if (!prev || reducedMotion) {
      cursorPosRef.current = { x: activePoint.x, y: activePoint.y };
      applyCursor(activePoint.x, activePoint.y);

      return;
    }

    cursorAnimXRef.current ??= createSpringAnimator({
      isReducedMotion: () => reducedMotion,
    });
    cursorAnimYRef.current ??= createSpringAnimator({
      isReducedMotion: () => reducedMotion,
    });

    const animX = cursorAnimXRef.current;
    const animY = cursorAnimYRef.current;

    animX.animateTo({
      from: prev.x,
      target: activePoint.x,
      initialVelocity: animX.getVelocity(),
      params: CURSOR_SPRING,
      onFrame: (nextX) => {
        const currentY = cursorPosRef.current?.y ?? activePoint.y;

        cursorPosRef.current = { x: nextX, y: currentY };
        applyCursor(nextX, currentY);
      },
    });
    animY.animateTo({
      from: prev.y,
      target: activePoint.y,
      initialVelocity: animY.getVelocity(),
      params: CURSOR_SPRING,
      onFrame: (nextY) => {
        const currentX = cursorPosRef.current?.x ?? activePoint.x;

        cursorPosRef.current = { x: currentX, y: nextY };
        applyCursor(currentX, nextY);
      },
    });
  }, [activePoint, reducedMotion]);

  useEffect(
    () => () => {
      cursorAnimXRef.current?.stop();
      cursorAnimYRef.current?.stop();
    },
    [],
  );

  const visibleXIndices = useMemo(
    () => selectVisibleXTickIndices(data.length, plotWidth, 48),
    [data.length, plotWidth],
  );

  return (
    <div
      ref={scrub.containerRef}
      className="h-full w-full touch-pan-y select-none"
      {...scrub.handlers}
    >
      <svg
        className="chart-surface block h-full w-full overflow-visible"
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={areaGradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.fill} stopOpacity={0.28} />
            <stop offset="65%" stopColor={palette.fill} stopOpacity={0.07} />
            <stop offset="100%" stopColor={palette.fill} stopOpacity={0.0} />
          </linearGradient>
          <clipPath id={clipPathId}>
            <rect
              key={`clip-${structureKey}`}
              x={AREA_MARGIN.left}
              y={0}
              width={plotWidth}
              height={plotBottom + 2}
              className={reducedMotion ? undefined : 'chart-area-reveal-clip'}
              style={
                reducedMotion
                  ? undefined
                  : {
                      transformOrigin: `${AREA_MARGIN.left}px 0px`,
                    }
              }
            />
          </clipPath>
        </defs>

        <g>
          {axis.ticks.map((tick, tickIndex) => {
            const y = mapValueToY(
              tick,
              axis.min,
              axis.max,
              AREA_MARGIN.top,
              plotHeight,
              isPace,
            );
            const isBaseline = isPace
              ? tickIndex === axis.ticks.length - 1
              : tickIndex === 0;

            return (
              <g key={tick}>
                <line
                  x1={AREA_MARGIN.left}
                  x2={plotRight}
                  y1={y}
                  y2={y}
                  stroke={isBaseline ? BASELINE_STROKE : GRID_STROKE}
                  strokeDasharray={isBaseline ? undefined : '3 3'}
                />
                <text
                  x={plotRight + 8}
                  y={y}
                  dy="0.35em"
                  fontSize={11}
                  fill={Y_AXIS_TEXT_FILL}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatYAxisTick(tick, isPace)}
                </text>
              </g>
            );
          })}
        </g>

        <g key={`trend-${structureKey}`}>
          {areaPath && (
            <path
              ref={areaPathRef}
              d={areaPath}
              fill={`url(#${areaGradientId})`}
              clipPath={reducedMotion ? undefined : `url(#${clipPathId})`}
              className={reducedMotion ? undefined : 'chart-area-fade'}
            />
          )}
          {linePath && points.length > 1 && (
            <>
              <path
                ref={glowPathRef}
                d={linePath}
                pathLength={1}
                fill="none"
                stroke={palette.stroke}
                strokeOpacity={0.16}
                strokeWidth={6}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={reducedMotion ? undefined : 'chart-line-draw'}
              />
              <path
                ref={linePathRef}
                d={linePath}
                pathLength={1}
                fill="none"
                stroke={palette.stroke}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={reducedMotion ? undefined : 'chart-line-draw'}
              />
            </>
          )}
          {points.map(({ item, x, y }, index) => {
            const isSelected = activeKey === item.key;
            const isBest = bestKey === item.key && data.length > 1;
            const dotRadius = isBest ? 4.5 : data.length <= 15 ? 3.5 : 2.5;
            const dotDelayMs = 120 + cascadeDelayMs(index, points.length);

            return (
              <g
                key={item.key}
                ref={(el) => {
                  dotGroupRefs.current[index] = el;
                }}
                transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`}
                className="cursor-pointer"
                onClick={(event) => {
                  event.stopPropagation();
                  scrub.togglePinnedKey(item.key);
                }}
              >
                <g
                  className={reducedMotion ? undefined : 'chart-dot-pop'}
                  style={
                    reducedMotion
                      ? undefined
                      : { animationDelay: `${dotDelayMs}ms` }
                  }
                >
                  <circle cx={0} cy={0} r={14} fill="transparent" />
                  {isBest && (
                    <circle
                      cx={0}
                      cy={0}
                      r={9}
                      fill={palette.fill}
                      fillOpacity={0.16}
                      className={reducedMotion ? undefined : 'chart-best-halo'}
                    />
                  )}
                  <circle
                    cx={0}
                    cy={0}
                    r={dotRadius}
                    fill={isBest ? palette.fill : 'var(--app-panel)'}
                    stroke={palette.stroke}
                    strokeWidth={2}
                    opacity={isSelected ? 0 : 1}
                  />
                </g>
              </g>
            );
          })}
        </g>

        {activePoint && (
          <g pointerEvents="none">
            <line
              ref={cursorLineRef}
              x1={activePoint.x}
              x2={activePoint.x}
              y1={AREA_MARGIN.top}
              y2={plotBottom}
              stroke={CURSOR_LINE_STROKE}
              strokeWidth={1.25}
              strokeDasharray="3 3"
            />
            <g
              ref={cursorDotRef}
              transform={`translate(${activePoint.x.toFixed(2)}, ${activePoint.y.toFixed(2)})`}
            >
              <circle
                cx={0}
                cy={0}
                r={11}
                fill={palette.fill}
                fillOpacity={0.18}
              />
              <circle
                cx={0}
                cy={0}
                r={5.5}
                fill={palette.fill}
                stroke="var(--app-panel)"
                strokeWidth={2.5}
              />
            </g>
          </g>
        )}

        <g>
          {points.map(({ item, x }, index) => {
            if (!visibleXIndices.has(index) || !item.axisLabel) {
              return null;
            }

            const anchor =
              index === 0
                ? 'start'
                : index === points.length - 1
                  ? 'end'
                  : 'middle';
            const isSelected = activeKey === item.key;

            return (
              <text
                key={item.key}
                x={x}
                y={plotBottom + 15}
                textAnchor={anchor}
                fontSize={11}
                fontWeight={isSelected ? 600 : 400}
                fill={isSelected ? 'var(--app-ink)' : X_AXIS_TEXT_FILL}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {item.axisLabel}
              </text>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
