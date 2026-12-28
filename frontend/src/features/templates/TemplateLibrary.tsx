import { Block, Button } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useMemo, useState } from 'react';
import type { AppState } from '../../../../shared/schemas';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ItemMenu } from '../../components/ItemMenu';
import { PageHeading } from '../../components/PageHeading';
import {
  deleteTemplate,
  exercisesAtom,
  saveTemplate,
  templateExercisesAtom,
  updateJournalAtom,
  workoutTemplatesAtom,
} from '../../journal';
import {
  exerciseChoices,
  materializeExercise,
} from '../../lib/exerciseCatalog';
import { TemplateForm } from './TemplateForm';

type TemplateData = AppState['workout_templates'][number];
type TemplateExerciseData = AppState['template_exercises'][number];

export function TemplateLibrary() {
  const exercises = useAtomValue(exercisesAtom);
  const templates = useAtomValue(workoutTemplatesAtom);
  const templateExercises = useAtomValue(templateExercisesAtom);
  const update = useSetAtom(updateJournalAtom);
  const [editing, setEditing] = useState<TemplateData | 'new' | null>(null);
  const [deleting, setDeleting] = useState<TemplateData | null>(null);
  const exercisesById = useMemo(
    () => new Map(exercises.map((row) => [row.id, row])),
    [exercises],
  );
  const choices = useMemo(() => exerciseChoices({ exercises }), [exercises]);
  const itemsByTemplate = useMemo(() => {
    const grouped = new Map<string, TemplateExerciseData[]>();

    for (const item of templateExercises) {
      const list = grouped.get(item.template_id) ?? [];

      list.push(item);
      grouped.set(item.template_id, list);
    }

    for (const list of grouped.values()) {
      list.sort((a, b) => a.order_index - b.order_index);
    }

    return grouped;
  }, [templateExercises]);

  return (
    <>
      <PageHeading title="テンプレートの管理">
        <Button
          rounded
          large
          inline
          className="primary px-4!"
          onClick={() => setEditing('new')}
        >
          ＋ 新規作成
        </Button>
      </PageHeading>

      {editing && (
        <TemplateForm
          key={editing === 'new' ? 'new' : editing.id}
          initial={editing === 'new' ? undefined : editing}
          initialItems={
            editing === 'new' ? [] : (itemsByTemplate.get(editing.id) ?? [])
          }
          choices={choices}
          exercisesById={exercisesById}
          onCancel={() => setEditing(null)}
          onSubmit={(input) => {
            update((draft) => {
              const resolved = input.items.map((item) => {
                const exercise = materializeExercise(draft, item.choice);

                return {
                  exercise_id: exercise.id,
                  target_sets: item.target_sets,
                  target_reps: item.target_reps,
                  notes: item.notes,
                };
              });

              saveTemplate(draft, {
                id: input.id,
                name: input.name,
                description: input.description,
                exercises: resolved,
              });
            });
            setEditing(null);
          }}
        />
      )}

      {templates.length === 0 ? (
        <Block
          component="section"
          strong
          inset
          className="panel mx-0! my-5! py-8! text-center text-sm text-app-ink/60"
        >
          テンプレートはまだありません
        </Block>
      ) : (
        <Block
          component="section"
          strong
          inset
          className="panel template-library mx-0! my-5! space-y-0! overflow-visible! p-0!"
        >
          {templates.map((template) => {
            const items = itemsByTemplate.get(template.id) ?? [];

            return (
              <div
                key={template.id}
                className="template-item flex items-center gap-2 border-b border-app-ink/5 px-4 py-3 last:border-b-0"
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 cursor-pointer space-y-1 text-left"
                  onClick={() => setEditing(template)}
                >
                  <strong className="block text-base">{template.name}</strong>
                  {template.description.trim() && (
                    <p className="m-0 text-xs text-app-ink/60">
                      {template.description}
                    </p>
                  )}
                  <small className="block text-xs text-app-ink/55">
                    {items.length > 0
                      ? items
                          .map((item) => {
                            const name =
                              exercisesById.get(item.exercise_id)?.name ??
                              '不明な種目';

                            return `${name} × ${Math.max(1, item.target_sets)}セット`;
                          })
                          .join(' / ')
                      : '種目なし'}
                  </small>
                </button>
                <ItemMenu label={`${template.name}の操作`}>
                  <Button
                    rounded
                    large
                    inline
                    clear
                    onClick={() => setEditing(template)}
                  >
                    編集
                  </Button>
                  <Button
                    rounded
                    large
                    inline
                    clear
                    className="danger-text text-red-600! dark:text-red-300!"
                    onClick={() => setDeleting(template)}
                  >
                    削除
                  </Button>
                </ItemMenu>
              </div>
            );
          })}
        </Block>
      )}
      {deleting && (
        <ConfirmSheet
          title="テンプレートを削除"
          message={`「${deleting.name}」を削除します。`}
          confirmLabel="削除する"
          onConfirm={() => {
            const targetId = deleting.id;

            update((draft) => {
              deleteTemplate(draft, targetId);
            });
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}
