export type PlateUnit = 'kg' | 'lbs';

export type PlateCount = {
  weight: number;
  count: number;
};

export type PlateBreakdown = {
  barWeight: number;
  perSide: PlateCount[];
  achievableTotal: number;
  remainderPerSide: number;
  underBar: boolean;
  capped: boolean;
};

/** 標準オリンピックバーベルのスリーブ長を踏まえた片側最大積載枚数。 */
export const MAX_PLATES_PER_SIDE = 12;

export const PLATE_PRESETS: Record<
  PlateUnit,
  {
    defaultBar: number;
    barOptions: readonly number[];
    plates: readonly number[];
  }
> = {
  kg: {
    defaultBar: 20,
    barOptions: [20, 15, 10],
    plates: [25, 20, 15, 10, 5, 2.5, 1.25],
  },
  lbs: {
    defaultBar: 45,
    barOptions: [45, 35, 15],
    plates: [45, 35, 25, 10, 5, 2.5],
  },
};

const PRECISION_SCALE = 100;
const SIDES_PER_BAR = 2;

const toUnits = (value: number) => Math.round(value * PRECISION_SCALE);
const fromUnits = (units: number) => units / PRECISION_SCALE;
const safePositive = (value: number) =>
  Number.isFinite(value) ? Math.max(0, value) : 0;

export function totalPlatesPerSide(perSide: readonly PlateCount[]): number {
  return perSide.reduce((sum, item) => sum + item.count, 0);
}

type PlateLoadState = {
  remainingPerSide: number;
  loadedPerSide: number;
  loadedCount: number;
  perSide: PlateCount[];
  capped: boolean;
};

function loadPlateWeight(
  state: PlateLoadState,
  plate: number,
  maxPlatesPerSide: number,
): void {
  const plateUnits = toUnits(plate);

  if (plateUnits <= 0 || state.remainingPerSide < plateUnits) {
    return;
  }

  const slotsLeft = maxPlatesPerSide - state.loadedCount;

  if (slotsLeft <= 0) {
    state.capped = true;

    return;
  }

  const needed = Math.floor(state.remainingPerSide / plateUnits);
  const count = Math.min(needed, slotsLeft);

  state.capped ||= count < needed;
  state.perSide.push({ weight: plate, count });
  state.loadedPerSide += plateUnits * count;
  state.loadedCount += count;
  state.remainingPerSide -= plateUnits * count;
}

/**
 * 合計重量からバー重量を除き、片側に積む標準プレート枚数を大きい順に算出する。
 * 浮動小数点誤差を避けるため 0.01 単位の整数で計算し、片側最大枚数を超えない範囲で積む。
 */
export function calculatePlates(
  totalWeight: number,
  barWeight: number,
  plates: readonly number[],
  maxPlatesPerSide = MAX_PLATES_PER_SIDE,
): PlateBreakdown {
  const safeTotal = safePositive(totalWeight);
  const safeBar = safePositive(barWeight);
  const safeMaxPlates = Math.max(0, Math.floor(maxPlatesPerSide));
  const totalUnits = toUnits(safeTotal);
  const barUnits = toUnits(safeBar);

  if (totalUnits < barUnits) {
    return {
      barWeight: safeBar,
      perSide: [],
      achievableTotal: safeBar,
      remainderPerSide: 0,
      underBar: true,
      capped: false,
    };
  }

  const state: PlateLoadState = {
    remainingPerSide: Math.floor((totalUnits - barUnits) / SIDES_PER_BAR),
    loadedPerSide: 0,
    loadedCount: 0,
    perSide: [],
    capped: false,
  };

  for (const plate of plates) {
    loadPlateWeight(state, plate, safeMaxPlates);
  }

  return {
    barWeight: safeBar,
    perSide: state.perSide,
    achievableTotal: fromUnits(barUnits + state.loadedPerSide * SIDES_PER_BAR),
    remainderPerSide: fromUnits(state.remainingPerSide),
    underBar: false,
    capped: state.capped,
  };
}

/** バー重量と片側プレート構成から合計重量を算出する。 */
export function totalWeightFromPlates(
  barWeight: number,
  perSide: readonly PlateCount[],
): number {
  const plateUnits = perSide.reduce(
    (sum, item) => sum + toUnits(item.weight) * item.count,
    0,
  );

  return fromUnits(toUnits(barWeight) + plateUnits * SIDES_PER_BAR);
}
