import type { SetField } from './setFields.js';

export const TRACKING_TYPES = ['strength', 'cardio'] as const;

export type TrackingType = (typeof TRACKING_TYPES)[number];

export const EQUIPMENT = {
  BODYWEIGHT: 'bodyweight',
  ASSISTED: 'assisted',
  CARDIO: 'cardio',
} as const;

/**
 * 入力欄・完了判定・分析集計のすべてで共通利用する4分類。
 * 自重・アシスト・有酸素を通常重量（`weighted`）の総負荷量へ誤加算しないための基準になる。
 */
export type ExerciseKind = 'weighted' | 'assisted' | 'bodyweight' | 'cardio';

type ExerciseTraits = {
  tracking_type: TrackingType;
  uses_assistance: boolean;
  equipment: string;
};

type SetInput = Record<SetField, number | null>;

type Requirement = {
  field: SetField;
  valid: (value: number | null) => boolean;
  message: string;
};

const reps: Requirement = {
  field: 'reps',
  valid: (value) => value !== null && value > 0,
  message: '完了には回数が必要です',
};

const SET_REQUIREMENTS: Record<ExerciseKind, readonly Requirement[]> = {
  weighted: [
    reps,
    {
      field: 'weight_kg',
      valid: (value) => value !== null,
      message: '重量が必要です',
    },
  ],
  assisted: [
    reps,
    {
      field: 'assistance_kg',
      valid: (value) => value !== null,
      message: '補助重量が必要です',
    },
  ],
  bodyweight: [reps],
  cardio: [
    {
      field: 'duration_seconds',
      valid: (value) => value !== null && value > 0,
      message: '完了には運動時間が必要です',
    },
  ],
};

const EXERCISE_KINDS: readonly {
  kind: ExerciseKind;
  matches: (exercise: ExerciseTraits) => boolean;
}[] = [
  {
    kind: 'cardio',
    matches: (exercise) => exercise.tracking_type === 'cardio',
  },
  { kind: 'assisted', matches: (exercise) => exercise.uses_assistance },
  {
    kind: 'bodyweight',
    matches: (exercise) => exercise.equipment === EQUIPMENT.BODYWEIGHT,
  },
];

/**
 * 種目属性から4分類を判定する。
 * `tracking_type` と `uses_assistance` を優先し、既存種目の保存済み記録方式を尊重する。
 */
export function exerciseKind(exercise: ExerciseTraits): ExerciseKind {
  return (
    EXERCISE_KINDS.find(({ matches }) => matches(exercise))?.kind ?? 'weighted'
  );
}

/** 新規種目の記録方式を器具から決める。既存種目は保存済みの属性を使う。 */
export function trackingForEquipment(equipment: string) {
  return {
    tracking_type: equipment === EQUIPMENT.CARDIO ? 'cardio' : 'strength',
    uses_assistance: equipment === EQUIPMENT.ASSISTED,
  } satisfies Pick<ExerciseTraits, 'tracking_type' | 'uses_assistance'>;
}

/**
 * セットが「実施済み」になるために不足している必須項目のメッセージを返す。
 * すべて揃っていれば `undefined` を返し、画面・サーバー・分析で完了判定を一致させる。
 * 重量・補助重量は `0` を有効値（自重相当・バーのみ等）として許可し、`null` のみ未入力とみなす。
 */
export function missingSetInput(set: SetInput, exercise: ExerciseTraits) {
  return SET_REQUIREMENTS[exerciseKind(exercise)].find(
    ({ field, valid }) => !valid(set[field]),
  )?.message;
}
