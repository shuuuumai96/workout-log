import type {
  AnalyticsExerciseDetailData,
  AnalyticsOverviewData,
  AnalyticsSummaryRow,
} from '../../shared/schemas.js';
import type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  AnalyticsRepository,
} from '../domain/repositories.js';

export interface AnalyticsServicePort {
  revision(): number;
  summary(options: AnalyticsQueryOptions): AnalyticsSummaryRow[];
  overview(options: AnalyticsOverviewQueryOptions): AnalyticsOverviewData;
  exerciseDetail(exerciseId: string): AnalyticsExerciseDetailData;
  exerciseSummary(exerciseId: string): AnalyticsSummaryRow[];
}

/** トレーニング実績のSQL集計を提供するサービス。 */
export class AnalyticsService implements AnalyticsServicePort {
  constructor(private readonly repository: AnalyticsRepository) {}

  revision() {
    return this.repository.revision();
  }

  summary(options: AnalyticsQueryOptions) {
    return this.repository.analyticsSummary(options);
  }

  overview(options: AnalyticsOverviewQueryOptions) {
    return this.repository.analyticsOverview(options);
  }

  exerciseDetail(exerciseId: string) {
    return this.repository.analyticsExerciseDetail(exerciseId);
  }

  exerciseSummary(exerciseId: string) {
    return this.repository.analyticsSummary({ exercise_id: exerciseId });
  }
}
