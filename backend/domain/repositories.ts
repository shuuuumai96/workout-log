import type {
  AnalyticsOverviewData,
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

export type ResourceKey = RecordCollection;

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

export interface MutationInspectResult {
  revision: number;
  current: AppState;
}

export interface AnalyticsQueryOptions {
  exercise_id?: string;
  start?: string;
  end?: string;
  muscle?: string;
  completion?: string;
}

export interface AnalyticsOverviewQueryOptions {
  start?: string;
  end?: string;
  muscle?: string;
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
  revision(): number;
  bootstrap(): BootstrapData;
  homeOverview(today: string, month: string): HomeOverviewData;
  recordDay(date: string): RecordDayData;
  exerciseContext(
    date: string,
    exerciseId: string,
  ): ExercisePreviousData | null;
  workoutCalendar(month: string): WorkoutCalendarData;
  historyPage(options: HistoryQueryOptions): HistoryPageData;
  applyMutations(batch: MutationPayload, conflictMessage: string): number;
  inspectScope(scope: MutationInspectPayload): MutationInspectResult;
}

/** 分析集計データの読み取りリポジトリ契約。 */
export interface AnalyticsRepository {
  analyticsSummary(options: AnalyticsQueryOptions): AnalyticsSummaryRow[];
  analyticsOverview(
    options: AnalyticsOverviewQueryOptions,
  ): AnalyticsOverviewData;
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
  revision(): number;
  readBackupState(): AppState;
  periodSlice(start?: string, end?: string): AppState;
  replaceBackupState(
    state: AppState,
    expectedRevision: number,
    conflictMessage?: string,
  ): number;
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
