import { POUNDS_PER_KG, SECONDS_PER_MINUTE } from '../../../shared/domain';
import { exerciseKind } from '../../../shared/exerciseRules';
import type { ExerciseRecord, SetData } from '../../../shared/schemas';
import { INCLINE_UNITS } from '../../../shared/setFields';

const SUMMARY_FRACTION_DIGITS = 3;
const DISPLAY_WEIGHT_PRECISION = 10;

const numberFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: SUMMARY_FRACTION_DIGITS,
});

export type SetSummaryOptions = {
  unit?: 'kg' | 'lbs';
  timeUnit?: 'minutes' | 'seconds';
};

function formatNumber(value: number | null): string {
  return value === null ? '—' : numberFormat.format(value);
}

function formatWeight(weightKg: number | null, unit: 'kg' | 'lbs'): string {
  if (weightKg === null) {
    return `— ${unit}`;
  }

  const display =
    unit === 'lbs'
      ? Math.round(weightKg * POUNDS_PER_KG * DISPLAY_WEIGHT_PRECISION) /
        DISPLAY_WEIGHT_PRECISION
      : weightKg;

  return `${formatNumber(display)} ${unit}`;
}

function formatReps(set: SetData): string {
  return `${formatNumber(set.reps)}回`;
}

function formatCardio(set: SetData, timeUnit: 'minutes' | 'seconds'): string {
  const seconds = set.duration_seconds;
  const time =
    seconds === null
      ? '—'
      : timeUnit === 'seconds'
        ? `${formatNumber(seconds)}秒`
        : `${Math.floor(seconds / SECONDS_PER_MINUTE)}分${seconds % SECONDS_PER_MINUTE}秒`;
  const incline =
    set.incline_value === null
      ? ''
      : ` · 傾斜${formatNumber(set.incline_value)}${set.incline_unit === INCLINE_UNITS.PERCENT ? INCLINE_UNITS.PERCENT : '°'}`;

  return `${formatNumber(set.distance_km)} km · ${time}${incline}`;
}

/**
 * 履歴ノート・種目履歴シートで共通使用する 1 セットの要約文字列を整形する。
 * 種目区分（通常重量 / アシスト / 自重＋加重 / 有酸素＋傾斜）と表示単位を正確に反映する。
 */
export function formatSetSummary(
  set: SetData,
  exercise: Pick<
    ExerciseRecord,
    'tracking_type' | 'equipment' | 'uses_assistance'
  >,
  options: SetSummaryOptions = {},
): string {
  const unit = options.unit ?? 'kg';
  const timeUnit = options.timeUnit ?? 'minutes';
  const kind = exerciseKind(exercise);

  if (kind === 'weighted') {
    return `${formatWeight(set.weight_kg, unit)} × ${formatReps(set)}`;
  }

  if (kind === 'assisted') {
    return `補助 ${formatWeight(set.assistance_kg, unit)} × ${formatReps(set)}`;
  }

  if (kind === 'bodyweight') {
    return `${formatReps(set)}${set.weight_kg === null ? '' : ` · 加重 ${formatWeight(set.weight_kg, unit)}`}`;
  }

  return formatCardio(set, timeUnit);
}
