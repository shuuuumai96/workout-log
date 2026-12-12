import type {
  MutationInspectPayload,
  MutationPayload,
} from '../../shared/schemas.js';
import type { HistoryQueryOptions, Store } from '../db/store.js';

const MUTATION_CONFLICT_MESSAGE =
  '編集中の記録が別の端末で更新されています。下書きを保存して内容を確認してください。';

/** 画面向けビュー取得と行単位差分保存を統括するサービス。 */
export class JournalService {
  constructor(private readonly store: Store) {}

  health() {
    return {
      status: 'ok' as const,
      schema_version: this.store.schemaVersion,
    };
  }

  revision() {
    return this.store.revision();
  }

  bootstrap() {
    return this.store.bootstrap();
  }

  homeOverview(today: string, month: string) {
    return this.store.homeOverview(today, month);
  }

  recordDay(date: string) {
    return this.store.recordDay(date);
  }

  exerciseContext(date: string, exerciseId: string) {
    return this.store.exerciseContext(date, exerciseId);
  }

  workoutCalendar(month: string) {
    return this.store.workoutCalendar(month);
  }

  historyPage(options: HistoryQueryOptions) {
    return this.store.historyPage(options);
  }

  applyMutations(batch: MutationPayload) {
    return {
      revision: this.store.applyMutations(batch, MUTATION_CONFLICT_MESSAGE),
    };
  }

  inspectScope(scope: MutationInspectPayload) {
    return this.store.inspectScope(scope);
  }
}
