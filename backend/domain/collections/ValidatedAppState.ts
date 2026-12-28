import type { AppState } from '../../../shared/schemas.js';
import { emptyState } from '../../../shared/state.js';
import { normalizePatch } from '../../../shared/storagePrecision.js';
import { AppStateIntegrityPolicy } from '../policies/AppStateIntegrityPolicy.js';
import { ExerciseCatalog } from './ExerciseCatalog.js';
import { WorkoutLinks } from './WorkoutLinks.js';
import { WorkoutSessions } from './WorkoutSessions.js';
import { WorkoutSets, type PartitionedSets } from './WorkoutSets.js';
import { WorkoutTemplates } from './WorkoutTemplates.js';

/**
 * 精度正規化・ID 一意性・日付妥当性・参照整合・セット完了条件をすべて満たした不変な全件状態。
 * コンストラクタ（`fromRaw`）を通過した時点でデータ完全性が保証されるため、下流層での再検証を不要にする。
 */
export class ValidatedAppState {
  readonly exercises: ExerciseCatalog;

  readonly workouts: WorkoutSessions;

  readonly links: WorkoutLinks;

  readonly sets: WorkoutSets;

  readonly templates: WorkoutTemplates;

  readonly settings: Readonly<Record<string, string>>;

  readonly partitionedSets: PartitionedSets;

  private constructor(normalized: AppState, policy: AppStateIntegrityPolicy) {
    this.exercises = new ExerciseCatalog(normalized.exercises);
    this.workouts = new WorkoutSessions(normalized.workouts);
    this.links = new WorkoutLinks(normalized.workout_exercises);
    this.sets = new WorkoutSets(normalized.sets);
    this.templates = new WorkoutTemplates(
      normalized.workout_templates,
      normalized.template_exercises,
    );
    this.settings = { ...normalized.settings };
    this.partitionedSets = policy.verifyAndPartitionSets({
      exercises: this.exercises,
      workouts: this.workouts,
      links: this.links,
      sets: this.sets,
      templates: this.templates,
    });
  }

  static fromRaw(
    raw: AppState,
    policy: AppStateIntegrityPolicy = AppStateIntegrityPolicy.DEFAULT,
  ): ValidatedAppState {
    const normalized = normalizePatch({
      before: emptyState(),
      after: raw,
    }).after;

    return new ValidatedAppState(normalized, policy);
  }

  counts(): Record<string, number> {
    return {
      exercises: this.exercises.items.length,
      workouts: this.workouts.items.length,
      workout_exercises: this.links.items.length,
      sets: this.sets.items.length,
      workout_templates: this.templates.templates.length,
      template_exercises: this.templates.templateExercises.length,
      settings: Object.keys(this.settings).length,
    };
  }

  toPlain(): AppState {
    return {
      exercises: this.exercises.toPlain(),
      workouts: this.workouts.toPlain(),
      workout_exercises: this.links.toPlain(),
      sets: this.sets.toPlain(),
      workout_templates: this.templates.toPlainTemplates(),
      template_exercises: this.templates.toPlainTemplateExercises(),
      settings: { ...this.settings },
    };
  }
}
