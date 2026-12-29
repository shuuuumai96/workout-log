import type {
  BootstrapData,
  ExercisePreviousData,
  HistoryPageData,
  HomeOverviewData,
  MutationInspectPayload,
  MutationPayload,
  RecordDayData,
  WorkoutCalendarData,
} from '../../shared/schemas.js';
import type {
  HistoryQueryOptions,
  JournalRepository,
  MutationInspectResult,
} from '../domain/repositories.js';
import { LocalDate } from '../domain/values/LocalDate.js';
import type { Revision } from '../domain/values/Revision.js';
import { YearMonth } from '../domain/values/YearMonth.js';

const MUTATION_CONFLICT_MESSAGE =
  '編集中の記録が別の端末で更新されています。下書きを保存して内容を確認してください。';

/** 画面向けビュー取得と行単位差分保存を統括するサービス。 */
export class JournalService {
  constructor(private readonly repository: JournalRepository) {}

  health(): { status: 'ok'; schema_version: number } {
    return {
      status: 'ok',
      schema_version: this.repository.schemaVersion,
    };
  }

  revision(): Revision {
    return this.repository.revision();
  }

  bootstrap(): BootstrapData {
    return this.repository.bootstrap();
  }

  resolveHomeRange(
    today?: string,
    month?: string,
  ): { today: LocalDate; month: YearMonth } {
    const resolvedToday = LocalDate.fromOptional(today);

    return {
      today: resolvedToday,
      month: month ? new YearMonth(month) : resolvedToday.toYearMonth(),
    };
  }

  homeOverview(today: LocalDate, month: YearMonth): HomeOverviewData {
    return this.repository.homeOverview(today, month);
  }

  recordDay(date: LocalDate): RecordDayData {
    return this.repository.recordDay(date);
  }

  exerciseContext(date: LocalDate, exerciseId: string): ExercisePreviousData {
    return (
      this.repository.exerciseContext(date, exerciseId) ?? {
        exercise_id: exerciseId,
        previousDate: null,
        links: [],
        sets: [],
        previousMaximum: null,
        previousMaxEstimated1rm: null,
        previousMaxRepsByWeight: {},
      }
    );
  }

  workoutCalendar(month: YearMonth): WorkoutCalendarData {
    return this.repository.workoutCalendar(month);
  }

  historyPage(options: HistoryQueryOptions): HistoryPageData {
    return this.repository.historyPage(options);
  }

  applyMutations(batch: MutationPayload): { revision: number } {
    return {
      revision: this.repository.applyMutations(batch, MUTATION_CONFLICT_MESSAGE)
        .value,
    };
  }

  inspectScope(scope: MutationInspectPayload): MutationInspectResult {
    return this.repository.inspectScope(scope);
  }
}
