import type { AppState } from '../../../shared/schemas.js';
import { validationError } from '../../errors.js';
import { LocalDate } from '../values/LocalDate.js';

type WorkoutRecord = AppState['workouts'][number];

/**
 * セッション一覧の ID 一意性・`LocalDate` 妥当性・同日一意性を保証するファーストクラスコレクション。
 */
export class WorkoutSessions {
  readonly items: readonly WorkoutRecord[];

  private readonly byId: ReadonlyMap<string, WorkoutRecord>;

  private readonly parsedDates: readonly LocalDate[];

  constructor(items: readonly WorkoutRecord[]) {
    const idMap = new Map<string, WorkoutRecord>();
    const seenDates = new Set<string>();
    const dates: LocalDate[] = [];

    for (const item of items) {
      if (idMap.has(item.id)) {
        throw validationError('IDが重複しています');
      }

      idMap.set(item.id, item);

      if (seenDates.has(item.local_date)) {
        throw validationError('同日の記録が重複しています');
      }

      seenDates.add(item.local_date);
      dates.push(new LocalDate(item.local_date));
    }

    this.items = [...items];
    this.byId = idMap;
    this.parsedDates = dates;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  dates(): readonly LocalDate[] {
    return this.parsedDates;
  }

  dateValues(): string[] {
    return this.parsedDates.map((date) => date.value);
  }

  toPlain(): WorkoutRecord[] {
    return [...this.items];
  }
}
