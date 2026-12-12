import type { AnalyticsQueryOptions, Store } from '../db/store.js';

/** トレーニング実績のSQL集計を提供するサービス。 */
export class AnalyticsService {
  constructor(private readonly store: Store) {}

  revision() {
    return this.store.revision();
  }

  summary(options: AnalyticsQueryOptions) {
    return this.store.analyticsSummary(options);
  }

  exerciseSummary(exerciseId: string) {
    return this.store.analyticsSummary({ exercise_id: exerciseId });
  }
}
