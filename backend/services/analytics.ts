import {
  buildExerciseAnalyticsSessions,
  reduceAnalyticsOverview,
} from '../../shared/analytics.js';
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

/** トレーニング実績のSQL集計と種目別詳細セッションの組み立てを提供するサービス。 */
export class AnalyticsService {
  constructor(private readonly repository: AnalyticsRepository) {}

  summary(options: AnalyticsQueryOptions): AnalyticsSummaryRow[] {
    return this.repository.analyticsSummary(options);
  }

  overview(options: AnalyticsOverviewQueryOptions): AnalyticsOverviewData {
    const source = this.repository.analyticsOverviewSource(options);

    return reduceAnalyticsOverview(source, { muscle: options.muscle });
  }

  exerciseDetail(exerciseId: string): AnalyticsExerciseDetailData {
    const { revision, exercise, links } =
      this.repository.exerciseAnalyticsSource(exerciseId);

    if (!exercise || links.length === 0) {
      return {
        revision,
        exercise_id: exerciseId,
        sessions: [],
      };
    }

    return {
      revision,
      exercise_id: exerciseId,
      sessions: buildExerciseAnalyticsSessions(exercise, links),
    };
  }

  exerciseSummary(exerciseId: string): AnalyticsSummaryRow[] {
    return this.repository.analyticsSummary({ exercise_id: exerciseId });
  }
}
