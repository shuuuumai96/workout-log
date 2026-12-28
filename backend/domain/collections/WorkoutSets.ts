import { missingSetInput } from '../../../shared/exerciseRules.js';
import type { ExerciseRecord, SetData } from '../../../shared/schemas.js';
import { validationError } from '../../errors.js';

export type PartitionedSets = {
  readonly strength: readonly SetData[];
  readonly cardio: readonly SetData[];
};

/**
 * セット群の ID 一意性・種目参照および完了条件検証・記録方式別の分類をカプセル化するファーストクラスコレクション。
 */
export class WorkoutSets {
  readonly items: readonly SetData[];

  constructor(items: readonly SetData[]) {
    const seen = new Set<string>();

    for (const item of items) {
      if (seen.has(item.id)) {
        throw validationError('IDが重複しています');
      }

      seen.add(item.id);
    }

    this.items = [...items];
  }

  /**
   * 各セットの参照種目と完了時必須入力を検証しながら、筋力／有酸素へ振り分ける。
   */
  partitionByTracking(
    resolveExercise: (workoutExerciseId: string) => ExerciseRecord | undefined,
  ): PartitionedSets {
    const strength: SetData[] = [];
    const cardio: SetData[] = [];

    for (const set of this.items) {
      const exercise = resolveExercise(set.workout_exercise_id);

      if (!exercise) {
        throw validationError('セットの参照が不正です');
      }

      if (set.is_completed) {
        const missing = missingSetInput(set, exercise);

        if (missing) {
          throw validationError(missing);
        }
      }

      if (exercise.tracking_type === 'cardio') {
        cardio.push(set);
      } else {
        strength.push(set);
      }
    }

    return { strength, cardio };
  }

  toPlain(): SetData[] {
    return [...this.items];
  }
}
