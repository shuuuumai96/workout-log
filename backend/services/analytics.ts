import type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  Store,
} from '../db/store.js';

/** トレーニング実績のSQL集計を提供するサービス。 */
export class AnalyticsService {
  constructor(private readonly store: Store) {}

  revision() {
    return this.store.revision();
  }

  summary(options: AnalyticsQueryOptions) {
    return this.store.analyticsSummary(options);
  }

  overview(options: AnalyticsOverviewQueryOptions) {
    return this.store.analyticsOverview(options);
  }

  exerciseDetail(exerciseId: string) {
    return this.store.analyticsExerciseDetail(exerciseId);
  }

  exerciseSummary(exerciseId: string) {
    return this.store.analyticsSummary({ exercise_id: exerciseId });
  }
}
