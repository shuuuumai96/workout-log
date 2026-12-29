import { ANALYSIS_FORMAT } from '../../../shared/analysisExport';
import { BACKUP_SCHEMA_VERSION } from '../../../shared/domain';
import {
  EQUIPMENT,
  missingSetInput,
  TRACKING_TYPES,
} from '../../../shared/exerciseRules';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import type {
  AppState,
  ExerciseRecord,
  SetData,
  TemplateExerciseRecord,
  TemplateRecord,
  WorkoutExerciseRecord,
  WorkoutRecord,
} from '../../../shared/schemas';
import {
  INCLINE_UNITS,
  REST_SECONDS,
  SET_FIELDS,
  SET_TYPES,
  TEXT_MAX_LENGTH,
  type SetField,
} from '../../../shared/setFields';
import { emptyState } from '../../../shared/state';
import { normalizePatch } from '../../../shared/storagePrecision';
import { ApiError } from './apiErrors';
import { parseValidIsoDate } from './earlyFetch';

export type LocalSnapshot = {
  revision: number;
  state: AppState;
};

type IntegrityResult =
  { ok: true; state: AppState } | { ok: false; message: string };

const EQUIPMENT_VALUES = new Set<string>([
  'barbell',
  'dumbbell',
  'smith_machine',
  'machine',
  'cable',
  EQUIPMENT.BODYWEIGHT,
  EQUIPMENT.ASSISTED,
  EQUIPMENT.CARDIO,
]);
const TRACKING_TYPE_VALUES = new Set<string>(TRACKING_TYPES);
const SET_TYPE_VALUES = new Set<string>(Object.values(SET_TYPES));
const INCLINE_UNIT_VALUES = new Set<string>(Object.values(INCLINE_UNITS));
const SETTING_KEY_MAX_LENGTH = 120;
const FORBIDDEN_SETTING_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);
const SET_NUMERIC_FIELDS: readonly SetField[] = [
  'weight_kg',
  'reps',
  'assistance_kg',
  'rir',
  'duration_seconds',
  'distance_km',
  'incline_value',
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown, maxLength?: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    (maxLength === undefined || [...value].length <= maxLength)
  );
}

function isBoundedText(value: unknown): value is string {
  return typeof value === 'string' && [...value].length <= TEXT_MAX_LENGTH;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidNullableSetNumber(value: unknown, field: SetField): boolean {
  if (value === null) {
    return true;
  }

  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return false;
  }

  const limits = SET_FIELDS[field];

  if (value > limits.maximum) {
    return false;
  }

  return !limits.integer || Number.isInteger(value);
}

function isValidExercise(value: unknown): value is ExerciseRecord {
  if (!isPlainRecord(value)) {
    return false;
  }

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.name, 120) &&
    isNonEmptyString(value.muscle_group, 40) &&
    typeof value.equipment === 'string' &&
    EQUIPMENT_VALUES.has(value.equipment) &&
    typeof value.tracking_type === 'string' &&
    TRACKING_TYPE_VALUES.has(value.tracking_type) &&
    typeof value.uses_assistance === 'boolean' &&
    typeof value.is_favorite === 'boolean' &&
    typeof value.is_archived === 'boolean' &&
    isBoundedText(value.setting_note) &&
    typeof value.created_at === 'string' &&
    typeof value.updated_at === 'string'
  );
}

function isValidWorkout(value: unknown): value is WorkoutRecord {
  if (!isPlainRecord(value)) {
    return false;
  }

  return (
    isNonEmptyString(value.id) &&
    typeof value.local_date === 'string' &&
    parseValidIsoDate(value.local_date) !== null &&
    isBoundedText(value.notes) &&
    typeof value.created_at === 'string' &&
    typeof value.updated_at === 'string'
  );
}

function isValidWorkoutExercise(
  value: unknown,
): value is WorkoutExerciseRecord {
  if (!isPlainRecord(value)) {
    return false;
  }

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.session_id) &&
    isNonEmptyString(value.exercise_id) &&
    isNonNegativeInt(value.order_index) &&
    typeof value.rest_seconds === 'number' &&
    Number.isInteger(value.rest_seconds) &&
    value.rest_seconds >= REST_SECONDS.minimum &&
    value.rest_seconds <= REST_SECONDS.maximum &&
    isBoundedText(value.notes) &&
    typeof value.created_at === 'string' &&
    typeof value.updated_at === 'string'
  );
}

function isValidSet(value: unknown): value is SetData {
  if (!isPlainRecord(value)) {
    return false;
  }

  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workout_exercise_id) ||
    !isNonNegativeInt(value.set_index) ||
    typeof value.set_type !== 'string' ||
    !SET_TYPE_VALUES.has(value.set_type) ||
    typeof value.is_completed !== 'boolean' ||
    typeof value.incline_unit !== 'string' ||
    !INCLINE_UNIT_VALUES.has(value.incline_unit) ||
    !isBoundedText(value.notes) ||
    typeof value.created_at !== 'string' ||
    typeof value.updated_at !== 'string'
  ) {
    return false;
  }

  return SET_NUMERIC_FIELDS.every((field) =>
    isValidNullableSetNumber(value[field], field),
  );
}

function isValidTemplate(value: unknown): value is TemplateRecord {
  if (!isPlainRecord(value)) {
    return false;
  }

  return (
    isNonEmptyString(value.id) &&
    isBoundedText(value.name) &&
    isBoundedText(value.description) &&
    typeof value.created_at === 'string' &&
    typeof value.updated_at === 'string'
  );
}

function isValidTemplateExercise(
  value: unknown,
): value is TemplateExerciseRecord {
  if (!isPlainRecord(value)) {
    return false;
  }

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.template_id) &&
    isNonEmptyString(value.exercise_id) &&
    isNonNegativeInt(value.order_index) &&
    isNonNegativeInt(value.target_sets) &&
    isNonNegativeInt(value.target_reps) &&
    isBoundedText(value.notes)
  );
}

function isValidSettings(value: unknown): value is Record<string, string> {
  if (!isPlainRecord(value)) {
    return false;
  }

  for (const key of Object.keys(value)) {
    if (
      FORBIDDEN_SETTING_KEYS.has(key) ||
      [...key].length > SETTING_KEY_MAX_LENGTH ||
      !isBoundedText(value[key])
    ) {
      return false;
    }
  }

  return true;
}

function indexUniqueById<T extends { id: string }>(
  items: readonly T[],
): Map<string, T> | null {
  const byId = new Map<string, T>();

  for (const item of items) {
    if (byId.has(item.id)) {
      return null;
    }

    byId.set(item.id, item);
  }

  return byId;
}

/**
 * 全件スナップショットの構造・ID一意性・日付一意性・参照整合性・完了条件を単一箇所で検証する。
 * バックアップ復元・ローカル永続化読込・インメモリ差分反映のすべてがこの不変条件を共有する。
 */
export function validateAppStateIntegrity(value: unknown): IntegrityResult {
  if (!isPlainRecord(value)) {
    return { ok: false, message: 'データ形式が不正です。' };
  }

  if (
    !Array.isArray(value.exercises) ||
    !Array.isArray(value.workouts) ||
    !Array.isArray(value.workout_exercises) ||
    !Array.isArray(value.sets) ||
    !Array.isArray(value.workout_templates) ||
    !Array.isArray(value.template_exercises) ||
    !isValidSettings(value.settings)
  ) {
    return { ok: false, message: 'データの必須コレクションが不正です。' };
  }

  if (!value.exercises.every(isValidExercise)) {
    return { ok: false, message: '種目データに不正な値が含まれています。' };
  }

  if (!value.workouts.every(isValidWorkout)) {
    return { ok: false, message: 'トレーニング日データが不正です。' };
  }

  if (!value.workout_exercises.every(isValidWorkoutExercise)) {
    return { ok: false, message: '実施種目データに不正な値が含まれています。' };
  }

  if (!value.sets.every(isValidSet)) {
    return { ok: false, message: 'セットデータに不正な値が含まれています。' };
  }

  if (!value.workout_templates.every(isValidTemplate)) {
    return {
      ok: false,
      message: 'テンプレートデータに不正な値が含まれています。',
    };
  }

  if (!value.template_exercises.every(isValidTemplateExercise)) {
    return {
      ok: false,
      message: 'テンプレート種目データに不正な値が含まれています。',
    };
  }

  const exercisesById = indexUniqueById(value.exercises);
  const workoutsById = indexUniqueById(value.workouts);
  const linksById = indexUniqueById(value.workout_exercises);
  const setsById = indexUniqueById(value.sets);
  const templatesById = indexUniqueById(value.workout_templates);
  const templateExercisesById = indexUniqueById(value.template_exercises);

  if (
    !exercisesById ||
    !workoutsById ||
    !linksById ||
    !setsById ||
    !templatesById ||
    !templateExercisesById
  ) {
    return { ok: false, message: 'IDが重複しています。' };
  }

  const seenDates = new Set<string>();

  for (const workout of value.workouts) {
    if (seenDates.has(workout.local_date)) {
      return { ok: false, message: '同日の記録が重複しています。' };
    }

    seenDates.add(workout.local_date);
  }

  for (const link of value.workout_exercises) {
    if (
      !workoutsById.has(link.session_id) ||
      !exercisesById.has(link.exercise_id)
    ) {
      return { ok: false, message: '実施種目の参照先が存在しません。' };
    }
  }

  for (const set of value.sets) {
    const link = linksById.get(set.workout_exercise_id);
    const exercise = link ? exercisesById.get(link.exercise_id) : undefined;

    if (!link || !exercise) {
      return { ok: false, message: 'セットの参照先が存在しません。' };
    }

    if (set.is_completed) {
      const missing = missingSetInput(set, exercise);

      if (missing) {
        return { ok: false, message: missing };
      }
    }
  }

  for (const item of value.template_exercises) {
    if (
      !templatesById.has(item.template_id) ||
      !exercisesById.has(item.exercise_id)
    ) {
      return { ok: false, message: 'テンプレート種目の参照先が存在しません。' };
    }
  }

  const safeSettings: Record<string, string> = {};

  for (const [key, settingVal] of Object.entries(value.settings)) {
    safeSettings[key] = settingVal;
  }

  return {
    ok: true,
    state: {
      exercises: value.exercises,
      workouts: value.workouts,
      workout_exercises: value.workout_exercises,
      sets: value.sets,
      workout_templates: value.workout_templates,
      template_exercises: value.template_exercises,
      settings: safeSettings,
    },
  };
}

export function assertAppStateIntegrity(value: unknown): AppState {
  const result = validateAppStateIntegrity(value);

  if (!result.ok) {
    throw new ApiError(result.message, HTTP_STATUS.BAD_REQUEST);
  }

  return result.state;
}

export function isValidLocalSnapshot(value: unknown): value is LocalSnapshot {
  if (!isPlainRecord(value) || !isNonNegativeInt(value.revision)) {
    return false;
  }

  return validateAppStateIntegrity(value.state).ok;
}

/**
 * バックアップJSONの形式・バージョン・精度正規化・参照整合性を入口で完全検証する。
 * 不正データを保存前に拒否し、ローカルDB再読込時のデータ消失を構造的に防ぐ。
 */
export function parseBackupImportState(backup: unknown): AppState {
  if (!isPlainRecord(backup) || !('schema_version' in backup)) {
    throw new ApiError(
      'バックアップJSONの形式が正しくありません。',
      HTTP_STATUS.BAD_REQUEST,
    );
  }

  if (backup.format === ANALYSIS_FORMAT) {
    throw new ApiError(
      '分析用JSONは復元できません。全期間バックアップJSONを選択してください。',
      HTTP_STATUS.BAD_REQUEST,
    );
  }

  if (
    backup.schema_version !== BACKUP_SCHEMA_VERSION ||
    !isPlainRecord(backup.data) ||
    !Array.isArray(backup.data.exercises) ||
    !Array.isArray(backup.data.workouts) ||
    !Array.isArray(backup.data.workout_exercises) ||
    !Array.isArray(backup.data.sets)
  ) {
    throw new ApiError(
      '対応していないバックアップ形式です。',
      HTTP_STATUS.BAD_REQUEST,
    );
  }

  const candidate = {
    exercises: backup.data.exercises,
    workouts: backup.data.workouts,
    workout_exercises: backup.data.workout_exercises,
    sets: backup.data.sets,
    workout_templates: backup.data.workout_templates ?? [],
    template_exercises: backup.data.template_exercises ?? [],
    settings: backup.data.settings ?? {},
  };

  const validated = assertAppStateIntegrity(candidate);

  return normalizePatch({
    before: emptyState(),
    after: validated,
  }).after;
}
