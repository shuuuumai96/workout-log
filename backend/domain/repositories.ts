import type {
  AnalyticsActiveExerciseData,
  AnalyticsSummaryRow,
  AppState,
  BootstrapData,
  ExercisePreviousData,
  ExerciseRecord,
  HistoryPageData,
  HomeOverviewData,
  MutationInspectPayload,
  MutationPayload,
  RecordCollection,
  RecordDayData,
  SetData,
  WorkoutCalendarData,
} from '../../shared/schemas.js';
import type { ValidatedAppState } from './collections/ValidatedAppState.js';
import type { DateRange } from './values/DateRange.js';
import type { LocalDate } from './values/LocalDate.js';
import type { Revision } from './values/Revision.js';
import type { YearMonth } from './values/YearMonth.js';

export type ResourceKey = RecordCollection;

export interface HistoryQueryOptions {
  range?: DateRange;
  exercise_id?: string;
  muscle?: string;
  completion?: string;
  query?: string;
  cursor?: LocalDate;
  until_date?: LocalDate;
  limit?: number;
}

export interface MutationInspectResult {
  revision: number;
  current: AppState;
}

export interface AnalyticsQueryOptions {
  exercise_id?: string;
  range?: DateRange;
  muscle?: string;
  completion?: string;
}

export interface AnalyticsOverviewQueryOptions {
  range?: DateRange;
  muscle?: string;
}

export interface AnalyticsOverviewMetricRow {
  local_date: string;
  exercise_id: string;
  sets: number;
  volume_g: number;
  max_weight_g: number | null;
  max_1rm_x40g: number;
  reps: number;
  distance_m: number;
  duration_s: number;
}

export interface AnalyticsOverviewSource {
  revision: number;
  active_exercises: AnalyticsActiveExerciseData[];
  exercise_meta: Array<{
    id: string;
    muscle_group: string;
    tracking_type: ExerciseRecord['tracking_type'];
  }>;
  metric_rows: AnalyticsOverviewMetricRow[];
}

export interface ExerciseAnalyticsLinkSource {
  date: string;
  order_index: number;
  sets: SetData[];
}

export interface ExerciseAnalyticsSource {
  revision: number;
  exercise: ExerciseRecord | null;
  links: ExerciseAnalyticsLinkSource[];
}

export interface PushTimerRecord {
  endpoint: string;
  fire_at_ms: number;
}

/** 画面向けビュー取得と差分保存を担うリポジトリ契約。 */
export interface JournalRepository {
  readonly schemaVersion: number;
  revision(): Revision;
  bootstrap(): BootstrapData;
  homeOverview(today: LocalDate, month: YearMonth): HomeOverviewData;
  recordDay(date: LocalDate): RecordDayData;
  exerciseContext(
    date: LocalDate,
    exerciseId: string,
  ): ExercisePreviousData | null;
  workoutCalendar(month: YearMonth): WorkoutCalendarData;
  historyPage(options: HistoryQueryOptions): HistoryPageData;
  applyMutations(batch: MutationPayload, conflictMessage: string): Revision;
  inspectScope(scope: MutationInspectPayload): MutationInspectResult;
}

/** 分析集計データの読み取りリポジトリ契約。 */
export interface AnalyticsRepository {
  analyticsSummary(options: AnalyticsQueryOptions): AnalyticsSummaryRow[];
  analyticsOverviewSource(
    options: AnalyticsOverviewQueryOptions,
  ): AnalyticsOverviewSource;
  exerciseAnalyticsSource(exerciseId: string): ExerciseAnalyticsSource;
}

/** 個別リソースCRUDのための永続化リポジトリ契約。 */
export interface ResourceRepository {
  readCollection<K extends ResourceKey>(key: K): AppState[K];
  readById<K extends ResourceKey>(
    key: K,
    id: string,
  ): AppState[K][number] | undefined;
  readSetsByLink(workoutExerciseId: string): SetData[];
  createResource<K extends ResourceKey>(
    key: K,
    item: AppState[K][number],
    messages: { duplicateId: string; conflict: string },
  ): AppState[K][number];
  updateResource<K extends ResourceKey>(
    key: K,
    id: string,
    buildNext: (current: AppState[K][number]) => AppState[K][number],
    messages: { notFound: string; conflict: string },
  ): AppState[K][number];
  deleteResource(key: ResourceKey, id: string): { ok: boolean };
}

/** バックアップと期間エクスポートのためのリポジトリ契約。 */
export interface TransferRepository {
  revision(): Revision;
  readBackupState(): AppState;
  periodSlice(range: DateRange): AppState;
  replaceBackupState(
    state: ValidatedAppState,
    expectedRevision: Revision,
    conflictMessage?: string,
  ): Revision;
}

/** Web Push 鍵と予約タイマーの永続化リポジトリ契約。 */
export interface PushTimerRepository {
  readMeta(key: string): string | undefined;
  upsertMeta(key: string, value: string): void;
  listPushTimers(): PushTimerRecord[];
  upsertPushTimer(endpoint: string, fireAtMs: number): void;
  deletePushTimer(endpoint: string): void;
  deletePushTimers(endpoints: string[]): void;
}

/** バックエンド永続化実装が満たすべき統合リポジトリ契約。 */
export interface BackendStore
  extends
    JournalRepository,
    AnalyticsRepository,
    ResourceRepository,
    TransferRepository,
    PushTimerRepository {
  close(): void;
}
