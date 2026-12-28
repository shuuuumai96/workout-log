import type {
  ExerciseRecord,
  TemplateExerciseRecord,
  TemplateRecord,
} from '../../../shared/schemas';

export type TemplateSummaryItem = {
  item: TemplateExerciseRecord;
  exercise?: ExerciseRecord;
};

export type TemplateSummary = {
  template: TemplateRecord;
  items: TemplateSummaryItem[];
  exerciseNames: string[];
  subtitle: string;
};

const TEMPLATE_NAME_SEPARATOR = ' · ';
const EMPTY_TEMPLATE_SUBTITLE = '種目なし';

/**
 * テンプレート一覧・明細・種目マスタを O(N + M) で結合・並び替えし、
 * 各画面で共有する表示用サマリー（種目順・名称一覧・区切り表記統一）を返す。
 */
export function summarizeTemplates(
  templates: readonly TemplateRecord[],
  templateExercises: readonly TemplateExerciseRecord[],
  exercises: readonly ExerciseRecord[],
): TemplateSummary[] {
  const exercisesById = new Map(exercises.map((row) => [row.id, row]));
  const itemsByTemplate = new Map<string, TemplateExerciseRecord[]>();

  for (const item of templateExercises) {
    const list = itemsByTemplate.get(item.template_id);

    if (list) {
      list.push(item);
    } else {
      itemsByTemplate.set(item.template_id, [item]);
    }
  }

  return templates.map((template) => {
    const ordered = [...(itemsByTemplate.get(template.id) ?? [])].sort(
      (a, b) => a.order_index - b.order_index,
    );
    const items = ordered.map((item) => ({
      item,
      exercise: exercisesById.get(item.exercise_id),
    }));
    const exerciseNames = items
      .map(({ exercise }) => exercise?.name)
      .filter((name): name is string => Boolean(name));

    return {
      template,
      items,
      exerciseNames,
      subtitle:
        exerciseNames.length > 0
          ? exerciseNames.join(TEMPLATE_NAME_SEPARATOR)
          : EMPTY_TEMPLATE_SUBTITLE,
    };
  });
}
