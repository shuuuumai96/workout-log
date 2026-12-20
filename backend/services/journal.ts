import type {
  AppState,
  BootstrapData,
  ExercisePreviousData,
  HistoryPageData,
  HomeOverviewData,
  MutationInspectPayload,
  MutationPayload,
  RecordDayData,
  WorkoutCalendarData,
} from '../../shared/schemas.js';

export interface MutationInspectResult {
  revision: number;
  current: AppState;
}

const MUTATION_CONFLICT_MESSAGE =
  '編集中の記録が別の端末で更新されています。下書きを保存して内容を確認してください。';

export interface HistoryQueryOptions {
  start?: string;
  end?: string;
  exercise_id?: string;
  muscle?: string;
  completion?: string;
  cursor?: string;
  until_date?: string;
  limit?: number;
}

/** 画面向けビュー取得と差分保存を担うリポジトリ境界。 */
export interface JournalRepository {
  readonly schemaVersion: number;
  revision(): number;
  bootstrap(): BootstrapData;
  homeOverview(today: string, month: string): HomeOverviewData;
  recordDay(date: string): RecordDayData;
  exerciseContext(date: string, exerciseId: string): ExercisePreviousData;
  workoutCalendar(month: string): WorkoutCalendarData;
  historyPage(options: HistoryQueryOptions): HistoryPageData;
  applyMutations(batch: MutationPayload, conflictMessage: string): number;
  inspectScope(scope: MutationInspectPayload): MutationInspectResult;
}

export interface JournalServicePort {
  health(): { status: 'ok'; schema_version: number };
  revision(): number;
  bootstrap(): BootstrapData;
  homeOverview(today: string, month: string): HomeOverviewData;
  recordDay(date: string): RecordDayData;
  exerciseContext(date: string, exerciseId: string): ExercisePreviousData;
  workoutCalendar(month: string): WorkoutCalendarData;
  historyPage(options: HistoryQueryOptions): HistoryPageData;
  applyMutations(batch: MutationPayload): { revision: number };
  inspectScope(scope: MutationInspectPayload): MutationInspectResult;
}

/** 画面向けビュー取得と行単位差分保存を統括するサービス。 */
export class JournalService implements JournalServicePort {
  constructor(private readonly repository: JournalRepository) {}

  health() {
    return {
      status: 'ok' as const,
      schema_version: this.repository.schemaVersion,
    };
  }

  revision() {
    return this.repository.revision();
  }

  bootstrap() {
    return this.repository.bootstrap();
  }

  homeOverview(today: string, month: string) {
    return this.repository.homeOverview(today, month);
  }

  recordDay(date: string) {
    return this.repository.recordDay(date);
  }

  exerciseContext(date: string, exerciseId: string) {
    return this.repository.exerciseContext(date, exerciseId);
  }

  workoutCalendar(month: string) {
    return this.repository.workoutCalendar(month);
  }

  historyPage(options: HistoryQueryOptions) {
    return this.repository.historyPage(options);
  }

  applyMutations(batch: MutationPayload) {
    return {
      revision: this.repository.applyMutations(
        batch,
        MUTATION_CONFLICT_MESSAGE,
      ),
    };
  }

  inspectScope(scope: MutationInspectPayload) {
    return this.repository.inspectScope(scope);
  }
}
