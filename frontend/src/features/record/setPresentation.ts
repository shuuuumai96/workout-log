import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import { POUNDS_PER_KG, SECONDS_PER_MINUTE } from '../../../../shared/domain';
import { EQUIPMENT, exerciseKind } from '../../../../shared/exerciseRules';
import type { PersonalBestKind } from '../../../../shared/personalBest';
import type { SetField } from '../../../../shared/setFields';

const EMPTY_VALUE = '—';
const PREVIOUS_WEIGHT_SCALE = 10;

export const WEIGHT_UNITS = {
  kg: { label: 'kg', factor: 1 },
  lbs: { label: 'lbs', factor: POUNDS_PER_KG },
} as const;

export type WeightUnit = keyof typeof WEIGHT_UNITS;

export const TIME_UNITS = {
  minutes: {
    label: '分',
    secondsPerUnit: SECONDS_PER_MINUTE,
    displayPrecision: 100,
    integer: false,
  },
  seconds: {
    label: '秒',
    secondsPerUnit: 1,
    displayPrecision: undefined,
    integer: true,
  },
} as const;

export type TimeUnit = keyof typeof TIME_UNITS;

export type InputColumn = { field: SetField; heading: string; label: string };

const repetitions: InputColumn = {
  field: 'reps',
  heading: '回数',
  label: '回数',
};

const COLUMNS = {
  weighted: (unit) => [
    { field: 'weight_kg', heading: unit, label: `重量 ${unit}` },
    repetitions,
  ],
  bodyweight: (unit) => [
    { field: 'weight_kg', heading: '負荷（任意）', label: `重量 ${unit}` },
    repetitions,
  ],
  assisted: (unit) => [
    {
      field: 'assistance_kg',
      heading: `補助 ${unit}`,
      label: `補助重量 ${unit}`,
    },
    repetitions,
  ],
  cardio: (_unit, timeUnit) => {
    const time = `時間 ${TIME_UNITS[timeUnit].label}`;

    return [
      { field: 'distance_km', heading: '距離 km', label: '距離 km' },
      { field: 'duration_seconds', heading: time, label: time },
    ];
  },
} satisfies Record<
  ReturnType<typeof exerciseKind>,
  (unit: string, timeUnit: TimeUnit) => InputColumn[]
>;

export function setColumns(
  exercise: ExerciseRecord,
  unit: string,
  timeUnit: TimeUnit,
) {
  return COLUMNS[exerciseKind(exercise)](unit, timeUnit);
}

export function durationValue(seconds: number, unit: TimeUnit) {
  const { label, secondsPerUnit } = TIME_UNITS[unit];
  const value = seconds / secondsPerUnit;

  return `${unit === 'minutes' ? value.toLocaleString('ja-JP', { maximumFractionDigits: 2 }) : value}${label}`;
}

function previousWeight(
  set: SetData,
  field: 'weight_kg' | 'assistance_kg',
  factor: number,
) {
  const weight = set[field];

  return `${weight === null ? EMPTY_VALUE : Math.round(weight * factor * PREVIOUS_WEIGHT_SCALE) / PREVIOUS_WEIGHT_SCALE} × ${set.reps ?? EMPTY_VALUE}`;
}

const PREVIOUS_LABELS = {
  weighted: (set, factor) => previousWeight(set, 'weight_kg', factor),
  assisted: (set, factor) => previousWeight(set, 'assistance_kg', factor),
  bodyweight: (set) => `${set.reps ?? EMPTY_VALUE}回`,
  cardio: (set, _factor, timeUnit) =>
    `${set.distance_km ?? EMPTY_VALUE} km / ${set.duration_seconds === null ? EMPTY_VALUE : durationValue(set.duration_seconds, timeUnit)}`,
} satisfies Record<
  ReturnType<typeof exerciseKind>,
  (set: SetData, factor: number, timeUnit: TimeUnit) => string
>;

export function previousLabel(
  set: SetData | undefined,
  exercise: ExerciseRecord,
  factor: number,
  timeUnit: TimeUnit = 'minutes',
) {
  if (!set) {
    return EMPTY_VALUE;
  }

  // 前回欄では自重の表示を優先する。有酸素は器具にかかわらず時間・距離を表示する。
  const kind =
    exercise.tracking_type === 'strength' &&
    exercise.equipment === EQUIPMENT.BODYWEIGHT
      ? 'bodyweight'
      : exerciseKind(exercise);

  return PREVIOUS_LABELS[kind](set, factor, timeUnit);
}

/** PR 種別配列を種目区分に合わせた日本語ラベルへ整形する。 */
export function formatPersonalBestLabel(
  kinds: readonly PersonalBestKind[],
  exercise: Pick<
    ExerciseRecord,
    'tracking_type' | 'equipment' | 'uses_assistance'
  >,
): string {
  const isBodyweight = exerciseKind(exercise) === 'bodyweight';

  return kinds
    .map((kind) => {
      if (kind === 'weight') {
        return '過去最高重量';
      }

      if (kind === 'estimated_1rm') {
        return '推定1RM更新';
      }

      return isBodyweight ? '最多回数更新' : '同重量最多回数';
    })
    .join(' · ');
}
