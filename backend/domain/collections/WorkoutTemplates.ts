import type { AppState } from '../../../shared/schemas.js';
import { validationError } from '../../errors.js';
import type { ExerciseCatalog } from './ExerciseCatalog.js';

type TemplateRecord = AppState['workout_templates'][number];
type TemplateExerciseRecord = AppState['template_exercises'][number];

/**
 * テンプレート本体とテンプレート種目の ID 一意性および参照整合をカプセル化するファーストクラスコレクション。
 */
export class WorkoutTemplates {
  readonly templates: readonly TemplateRecord[];

  readonly templateExercises: readonly TemplateExerciseRecord[];

  private readonly templateIds: ReadonlySet<string>;

  constructor(
    templates: readonly TemplateRecord[],
    templateExercises: readonly TemplateExerciseRecord[],
  ) {
    const templateIds = new Set<string>();

    for (const row of templates) {
      if (templateIds.has(row.id)) {
        throw validationError('IDが重複しています');
      }

      templateIds.add(row.id);
    }

    const templateExerciseIds = new Set<string>();

    for (const row of templateExercises) {
      if (templateExerciseIds.has(row.id)) {
        throw validationError('IDが重複しています');
      }

      templateExerciseIds.add(row.id);
    }

    this.templates = [...templates];
    this.templateExercises = [...templateExercises];
    this.templateIds = templateIds;
  }

  assertReferencesValid(catalog: ExerciseCatalog): void {
    for (const row of this.templateExercises) {
      if (
        !this.templateIds.has(row.template_id) ||
        !catalog.has(row.exercise_id)
      ) {
        throw validationError('テンプレートの参照が不正です');
      }
    }
  }

  toPlainTemplates(): TemplateRecord[] {
    return [...this.templates];
  }

  toPlainTemplateExercises(): TemplateExerciseRecord[] {
    return [...this.templateExercises];
  }
}
