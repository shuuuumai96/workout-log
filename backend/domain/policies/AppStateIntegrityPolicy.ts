import type { ExerciseCatalog } from '../collections/ExerciseCatalog.js';
import type { WorkoutLinks } from '../collections/WorkoutLinks.js';
import type { WorkoutSessions } from '../collections/WorkoutSessions.js';
import type {
  PartitionedSets,
  WorkoutSets,
} from '../collections/WorkoutSets.js';
import type { WorkoutTemplates } from '../collections/WorkoutTemplates.js';

export interface AppStateIntegrityContext {
  readonly exercises: ExerciseCatalog;
  readonly workouts: WorkoutSessions;
  readonly links: WorkoutLinks;
  readonly sets: WorkoutSets;
  readonly templates: WorkoutTemplates;
}

export interface StateIntegrityRule {
  assertSatisfied(context: AppStateIntegrityContext): void;
}

const workoutLinkReferenceRule: StateIntegrityRule = {
  assertSatisfied({ links, workouts, exercises }) {
    links.assertReferencesValid(workouts, exercises);
  },
};

const templateReferenceRule: StateIntegrityRule = {
  assertSatisfied({ templates, exercises }) {
    templates.assertReferencesValid(exercises);
  },
};

/**
 * 状態全体の横断的な参照整合性とセット完了条件をルール合成（委譲）で検証するポリシー。
 */
export class AppStateIntegrityPolicy {
  static readonly DEFAULT = new AppStateIntegrityPolicy([
    workoutLinkReferenceRule,
    templateReferenceRule,
  ]);

  constructor(private readonly rules: readonly StateIntegrityRule[]) {}

  /** 全整合性ルールを検証し、検証済みの筋力／有酸素セット分類結果を返す。 */
  verifyAndPartitionSets(context: AppStateIntegrityContext): PartitionedSets {
    for (const rule of this.rules) {
      rule.assertSatisfied(context);
    }

    return context.sets.partitionByTracking((linkId) => {
      const link = context.links.find(linkId);

      return link ? context.exercises.find(link.exercise_id) : undefined;
    });
  }
}
