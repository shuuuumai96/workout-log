import type { AppState } from '../../../shared/schemas.js';
import { validationError } from '../../errors.js';
import type { ExerciseCatalog } from './ExerciseCatalog.js';
import type { WorkoutSessions } from './WorkoutSessions.js';

type WorkoutLinkRecord = AppState['workout_exercises'][number];

/**
 * 実施種目（`workout_exercises`）の ID 一意性と参照整合をカプセル化するファーストクラスコレクション。
 */
export class WorkoutLinks {
  readonly items: readonly WorkoutLinkRecord[];

  private readonly byId: ReadonlyMap<string, WorkoutLinkRecord>;

  constructor(items: readonly WorkoutLinkRecord[]) {
    const map = new Map<string, WorkoutLinkRecord>();

    for (const item of items) {
      if (map.has(item.id)) {
        throw validationError('IDが重複しています');
      }

      map.set(item.id, item);
    }

    this.items = [...items];
    this.byId = map;
  }

  find(id: string): WorkoutLinkRecord | undefined {
    return this.byId.get(id);
  }

  assertReferencesValid(
    sessions: WorkoutSessions,
    catalog: ExerciseCatalog,
  ): void {
    for (const link of this.items) {
      if (!sessions.has(link.session_id) || !catalog.has(link.exercise_id)) {
        throw validationError('種目またはセッションの参照が不正です');
      }
    }
  }

  toPlain(): WorkoutLinkRecord[] {
    return [...this.items];
  }
}
