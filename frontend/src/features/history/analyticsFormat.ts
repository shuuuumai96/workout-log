import {
  OPEN_DATE_END,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
} from '../../../../shared/domain';
import {
  exerciseKind,
  type ExerciseKind,
} from '../../../../shared/exerciseRules';
import type {
  AnalyticsExerciseHighlightData,
  AnalyticsPerformedSetData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { SET_TYPES } from '../../../../shared/setFields';
import { dateLabel } from '../../lib/dates';

const TONNE_THRESHOLD_KG = 10_000;
const KG_PER_TONNE = 1000;

export const integerFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: 0,
});

export const oneDecimalFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: 1,
});

export const twoDecimalFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: 2,
});

const NUMBER_FORMATTERS: Record<0 | 1 | 2, (value: number) => string> = {
  0: (value) => integerFormat.format(Math.round(value)),
  1: (value) => oneDecimalFormat.format(value),
  2: (value) => twoDecimalFormat.format(value),
};

export const formatNumber = (value: number, digits: 0 | 1 | 2 = 1) =>
  NUMBER_FORMATTERS[digits](value);

export function formatCompactVolume(volumeKg: number): {
  value: string;
  unit: string;
} {
  if (volumeKg >= TONNE_THRESHOLD_KG) {
    return {
      value: twoDecimalFormat.format(volumeKg / KG_PER_TONNE),
      unit: 't',
    };
  }

  return {
    value: oneDecimalFormat.format(volumeKg),
    unit: 'kg',
  };
}

export function formatDurationSummary(totalSeconds: number): string {
  if (totalSeconds <= 0) {
    return '0分';
  }

  const hours = Math.floor(totalSeconds / SECONDS_PER_HOUR);
  const minutes = Math.round(
    (totalSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE,
  );

  if (hours > 0) {
    return minutes > 0 ? `${hours}時間${minutes}分` : `${hours}時間`;
  }

  if (totalSeconds < SECONDS_PER_MINUTE) {
    return `${totalSeconds}秒`;
  }

  return `${Math.round(totalSeconds / SECONDS_PER_MINUTE)}分`;
}

export function formatDurationClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const secs = totalSeconds % SECONDS_PER_MINUTE;

  return secs > 0 ? `${mins}分${String(secs).padStart(2, '0')}秒` : `${mins}分`;
}

export function shortMonthDay(date: string): string {
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));

  return `${month}/${day}`;
}

export function formatRangeCaption(start: string, end: string): string {
  if (!start || end === OPEN_DATE_END) {
    return '全期間';
  }

  if (start === end) {
    return dateLabel(start);
  }

  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const startYear = Number(start.slice(0, 4));
  const endYear = Number(end.slice(0, 4));
  const startLabel = `${Number(start.slice(5, 7))}月${Number(start.slice(8, 10))}日`;
  const endLabel = `${Number(end.slice(5, 7))}月${Number(end.slice(8, 10))}日`;

  return sameYear
    ? `${startYear}年 ${startLabel}〜${endLabel}`
    : `${startYear}年${startLabel}〜${endYear}年${endLabel}`;
}

const PERFORMED_SET_CHIP_FORMATTERS: Record<
  ExerciseKind,
  (set: AnalyticsPerformedSetData, dropPrefix: string) => string
> = {
  weighted: (set, dropPrefix) =>
    `${dropPrefix}${twoDecimalFormat.format(set.weight_kg ?? 0)}kg × ${set.reps ?? 0}`,
  assisted: (set, dropPrefix) => {
    const assist =
      set.assistance_kg === null
        ? ''
        : `補助${twoDecimalFormat.format(set.assistance_kg)}kg × `;

    return `${dropPrefix}${assist}${set.reps ?? 0}回`;
  },
  bodyweight: (set, dropPrefix) => {
    const added =
      set.weight_kg !== null && set.weight_kg > 0
        ? `+${twoDecimalFormat.format(set.weight_kg)}kg × `
        : '';

    return `${dropPrefix}${added}${set.reps ?? 0}回`;
  },
  cardio: (set) => {
    const time = formatDurationClock(set.duration_seconds ?? 0);

    return set.distance_km !== null && set.distance_km > 0
      ? `${twoDecimalFormat.format(set.distance_km)}km · ${time}`
      : time;
  },
};

export function formatPerformedSetChip(
  set: AnalyticsPerformedSetData,
  exercise: ExerciseRecord,
): string {
  const dropPrefix = set.set_type === SET_TYPES.DROP ? 'D ' : '';

  return PERFORMED_SET_CHIP_FORMATTERS[exerciseKind(exercise)](set, dropPrefix);
}

const formatRepsOrSetsBadge = (highlight: AnalyticsExerciseHighlightData) =>
  highlight.reps > 0
    ? `合計 ${integerFormat.format(highlight.reps)} 回`
    : `${highlight.sets} セット`;

const HIGHLIGHT_BADGE_FORMATTERS: Record<
  ExerciseKind,
  (highlight: AnalyticsExerciseHighlightData) => string
> = {
  weighted: (highlight) =>
    highlight.max_weight > 0
      ? `最高 ${twoDecimalFormat.format(highlight.max_weight)} kg`
      : formatRepsOrSetsBadge(highlight),
  cardio: (highlight) =>
    highlight.distance_km > 0
      ? `${twoDecimalFormat.format(highlight.distance_km)} km`
      : formatDurationSummary(highlight.duration_seconds),
  bodyweight: formatRepsOrSetsBadge,
  assisted: formatRepsOrSetsBadge,
};

export function formatExerciseHighlightBadge(
  highlight: AnalyticsExerciseHighlightData,
  exercise: ExerciseRecord,
): string {
  return HIGHLIGHT_BADGE_FORMATTERS[exerciseKind(exercise)](highlight);
}
