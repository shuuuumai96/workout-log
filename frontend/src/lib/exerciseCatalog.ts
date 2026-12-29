import { trackingForEquipment } from '../../../shared/exerciseRules';
import { hasSetInput } from '../../../shared/recordContent';
import type { AppState, ExerciseRecord } from '../../../shared/schemas';
import { identity } from './identity';

export type StandardExercise = Readonly<
  Pick<ExerciseRecord, 'name' | 'muscle_group' | 'equipment'>
>;

/** 初回表示用の候補。実際に選んだ種目だけを記録データへ追加する。 */
export const DEFAULT_EXERCISES: readonly StandardExercise[] = Object.freeze(
  (
    [
      { name: 'ベンチプレス', muscle_group: '胸', equipment: 'barbell' },
      {
        name: 'ダンベルベンチプレス',
        muscle_group: '胸',
        equipment: 'dumbbell',
      },
      {
        name: 'スミスマシンベンチプレス',
        muscle_group: '胸',
        equipment: 'smith_machine',
      },
      {
        name: 'インクラインベンチプレス',
        muscle_group: '胸',
        equipment: 'barbell',
      },
      {
        name: 'スミスマシンインクラインベンチプレス',
        muscle_group: '胸',
        equipment: 'smith_machine',
      },
      { name: 'チェストプレス', muscle_group: '胸', equipment: 'machine' },
      { name: '腕立て伏せ', muscle_group: '胸', equipment: 'bodyweight' },
      { name: 'ラットプルダウン', muscle_group: '背中', equipment: 'machine' },
      { name: 'アシスト懸垂', muscle_group: '背中', equipment: 'assisted' },
      { name: '懸垂', muscle_group: '背中', equipment: 'bodyweight' },
      { name: 'シーテッドロー', muscle_group: '背中', equipment: 'machine' },
      { name: 'デッドリフト', muscle_group: '背中', equipment: 'barbell' },
      {
        name: 'ワンハンドダンベルロー',
        muscle_group: '背中',
        equipment: 'dumbbell',
      },
      { name: 'サイドレイズ', muscle_group: '肩', equipment: 'dumbbell' },
      { name: 'ショルダープレス', muscle_group: '肩', equipment: 'machine' },
      {
        name: 'ダンベルショルダープレス',
        muscle_group: '肩',
        equipment: 'dumbbell',
      },
      { name: 'リアレイズ', muscle_group: '肩', equipment: 'dumbbell' },
      { name: 'スクワット', muscle_group: '脚', equipment: 'barbell' },
      {
        name: 'スミスマシンスクワット',
        muscle_group: '脚',
        equipment: 'smith_machine',
      },
      { name: 'レッグプレス', muscle_group: '脚', equipment: 'machine' },
      {
        name: 'レッグエクステンション',
        muscle_group: '脚',
        equipment: 'machine',
      },
      { name: 'レッグカール', muscle_group: '脚', equipment: 'machine' },
      { name: 'カーフレイズ', muscle_group: '脚', equipment: 'machine' },
      { name: 'ダンベルカール', muscle_group: '腕', equipment: 'dumbbell' },
      { name: 'バーベルカール', muscle_group: '腕', equipment: 'barbell' },
      { name: 'ハンマーカール', muscle_group: '腕', equipment: 'dumbbell' },
      {
        name: 'トライセプスプレスダウン',
        muscle_group: '腕',
        equipment: 'cable',
      },
      { name: 'クランチ', muscle_group: '腹筋', equipment: 'bodyweight' },
      { name: 'レッグレイズ', muscle_group: '腹筋', equipment: 'bodyweight' },
      {
        name: 'アブドミナルクランチ',
        muscle_group: '腹筋',
        equipment: 'machine',
      },
      { name: 'ケーブルクランチ', muscle_group: '腹筋', equipment: 'cable' },
      { name: 'ヒップスラスト', muscle_group: 'お尻', equipment: 'barbell' },
      {
        name: 'ヒップアブダクション',
        muscle_group: 'お尻',
        equipment: 'machine',
      },
      {
        name: 'グルートブリッジ',
        muscle_group: 'お尻',
        equipment: 'bodyweight',
      },
      {
        name: 'ケーブルキックバック',
        muscle_group: 'お尻',
        equipment: 'cable',
      },
      { name: 'バーピー', muscle_group: '全身', equipment: 'bodyweight' },
      { name: 'スラスター', muscle_group: '全身', equipment: 'barbell' },
      {
        name: 'ダンベルスラスター',
        muscle_group: '全身',
        equipment: 'dumbbell',
      },
      { name: 'トレッドミル', muscle_group: '有酸素', equipment: 'cardio' },
      { name: 'ウォーキング', muscle_group: '有酸素', equipment: 'cardio' },
      { name: 'ランニング', muscle_group: '有酸素', equipment: 'cardio' },
      { name: 'エアロバイク', muscle_group: '有酸素', equipment: 'cardio' },
    ] satisfies StandardExercise[]
  ).map((exercise) => Object.freeze(exercise)),
);

export type ExerciseChoice = {
  key: string;
  name: string;
  muscle_group: string;
  equipment: ExerciseRecord['equipment'];
  existing?: ExerciseRecord;
};

const exerciseKey = (exercise: StandardExercise) =>
  JSON.stringify([exercise.name, exercise.equipment]);

export function exerciseActivity(data: AppState, date: string) {
  const days = new Map(data.workouts.map((row) => [row.id, row.local_date]));
  const links = new Map<string, { exercise: string; day: string }>();
  const lastUsed = new Map<string, string>();
  const completedOnDate = new Map<string, number>();

  for (const link of data.workout_exercises) {
    const day = days.get(link.session_id);

    if (day && day <= date) {
      links.set(link.id, { exercise: link.exercise_id, day });
      if (day === date && link.notes.trim()) {
        completedOnDate.set(link.exercise_id, 0);
      }
    }
  }

  for (const row of data.sets) {
    const link = links.get(row.workout_exercise_id);

    if (!link) {
      continue;
    }

    const { exercise, day } = link;

    if (row.is_completed && day > (lastUsed.get(exercise) ?? '')) {
      lastUsed.set(exercise, day);
    }

    if (day === date && hasSetInput(row)) {
      completedOnDate.set(
        exercise,
        (completedOnDate.get(exercise) ?? 0) + Number(row.is_completed),
      );
    }
  }

  return { lastUsed, completedOnDate };
}

/** 登録済みの分類・名前を優先し、非表示の種目を標準候補から復活させない。 */
export function exerciseChoices(
  data: Pick<AppState, 'exercises'>,
): ExerciseChoice[] {
  const savedKeys = new Set(data.exercises.map(exerciseKey));

  return [
    ...data.exercises
      .filter((exercise) => !exercise.is_archived)
      .map((exercise) => ({
        key: `saved:${exercise.id}`,
        name: exercise.name,
        muscle_group: exercise.muscle_group,
        equipment: exercise.equipment,
        existing: exercise,
      })),
    ...DEFAULT_EXERCISES.filter(
      (exercise) => !savedKeys.has(exerciseKey(exercise)),
    ).map((exercise) => ({
      key: `default:${exerciseKey(exercise)}`,
      ...exercise,
    })),
  ];
}

/** 選択した候補だけを登録する。繰り返し選択しても登録済みIDを再利用する。 */
export function materializeExercise(
  draft: AppState,
  choice: ExerciseChoice,
): ExerciseRecord {
  const existing =
    draft.exercises.find((exercise) => exercise.id === choice.existing?.id) ||
    draft.exercises.find(
      (exercise) => exerciseKey(exercise) === exerciseKey(choice),
    );

  if (existing) {
    if (existing.is_archived) {
      throw new Error(
        'この種目は非表示です。種目の管理から再表示してください。',
      );
    }

    return existing;
  }

  const exercise: ExerciseRecord = {
    ...identity(),
    name: choice.name,
    muscle_group: choice.muscle_group,
    equipment: choice.equipment,
    ...trackingForEquipment(choice.equipment),
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };

  draft.exercises.push(exercise);

  return exercise;
}
