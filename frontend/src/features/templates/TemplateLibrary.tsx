import { Block, Button } from 'konsta/react';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useMemo, useState } from 'react';
import type { AppState, ExerciseRecord } from '../../../../shared/schemas';

type TemplateData = AppState['workout_templates'][number];
type TemplateExerciseData = AppState['template_exercises'][number];
import { ItemMenu } from '../../components/ItemMenu';
import { PageHeading } from '../../components/PageHeading';
import {
  deleteTemplate,
  journalDataAtom,
  saveTemplate,
  updateJournalAtom,
  type TemplateExerciseDraft,
} from '../../journal';
import { equipmentNames } from '../../lib/labels';

const MAX_TEMPLATE_SETS = 20;
const DEFAULT_TEMPLATE_SETS = 3;

const templatesViewAtom = atom((get) => {
  const data = get(journalDataAtom);

  return {
    exercises: data.exercises,
    templates: data.workout_templates,
    templateExercises: data.template_exercises,
  };
});

export function TemplateLibrary() {
  const { exercises, templates, templateExercises } =
    useAtomValue(templatesViewAtom);
  const update = useSetAtom(updateJournalAtom);
  const [editing, setEditing] = useState<TemplateData | 'new' | null>(null);
  const exercisesById = useMemo(
    () => new Map(exercises.map((row) => [row.id, row])),
    [exercises],
  );
  const activeExercises = useMemo(
    () => exercises.filter((row) => !row.is_archived),
    [exercises],
  );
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
          className="primary"
          onClick={() => setEditing('new')}
        >
          ＋ 新しいテンプレート
        </Button>
      </PageHeading>
      <p className="muted text-sm text-app-ink/55">
        よく行うメニューを登録すると、記録画面や種目選択から1タップでまとめて追加できます。
      </p>

      {editing && (
        <TemplateForm
          key={editing === 'new' ? 'new' : editing.id}
          initial={editing === 'new' ? undefined : editing}
          initialItems={
            editing === 'new' ? [] : (itemsByTemplate.get(editing.id) ?? [])
          }
          exercises={activeExercises}
          exercisesById={exercisesById}
          onCancel={() => setEditing(null)}
          onSubmit={(input) => {
            update((draft) => {
              saveTemplate(draft, input);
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
          登録されたテンプレートはまだありません。上のボタン、または記録画面下部の「テンプレートとして保存」から作成できます。
        </Block>
      ) : (
        <Block
          component="section"
          strong
          inset
          className="panel template-library mx-0! my-5! space-y-0! p-0!"
        >
          {templates.map((template) => {
            const items = itemsByTemplate.get(template.id) ?? [];

            return (
              <div
                key={template.id}
                className="template-item flex items-start gap-2 border-b border-app-ink/5 px-4 py-3 last:border-b-0"
              >
                <div className="min-w-0 flex-1 space-y-1">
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
                </div>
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
                    onClick={() => {
                      if (
                        confirm(
                          `テンプレート「${template.name}」を削除しますか？`,
                        )
                      ) {
                        update((draft) => {
                          deleteTemplate(draft, template.id);
                        });
                      }
                    }}
                  >
                    削除
                  </Button>
                </ItemMenu>
              </div>
            );
          })}
        </Block>
      )}
    </>
  );
}

function TemplateForm({
  initial,
  initialItems,
  exercises,
  exercisesById,
  onCancel,
  onSubmit,
}: {
  initial?: TemplateData;
  initialItems: readonly TemplateExerciseData[];
  exercises: readonly ExerciseRecord[];
  exercisesById: ReadonlyMap<string, ExerciseRecord>;
  onCancel: () => void;
  onSubmit: (input: {
    id?: string;
    name: string;
    description: string;
    exercises: TemplateExerciseDraft[];
  }) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [items, setItems] = useState<TemplateExerciseDraft[]>(() =>
    initialItems.map((item) => ({
      exercise_id: item.exercise_id,
      target_sets: Math.max(1, item.target_sets),
      target_reps: item.target_reps,
      notes: item.notes,
    })),
  );
  const [selectedExerciseId, setSelectedExerciseId] = useState(
    exercises[0]?.id ?? '',
  );
  const [error, setError] = useState('');

  function addExercise() {
    if (!selectedExerciseId) {
      return;
    }

    setItems((current) => [
      ...current,
      {
        exercise_id: selectedExerciseId,
        target_sets: DEFAULT_TEMPLATE_SETS,
        target_reps: 0,
        notes: '',
      },
    ]);
    setError('');
  }

  function moveItem(index: number, offset: number) {
    setItems((current) => {
      const target = index + offset;

      if (target < 0 || target >= current.length) {
        return current;
      }

      const next = [...current];

      [next[index], next[target]] = [next[target], next[index]];

      return next;
    });
  }

  function stepSets(index: number, delta: number) {
    setItems((current) =>
      current.map((item, idx) =>
        idx === index
          ? {
              ...item,
              target_sets: Math.max(
                1,
                Math.min(MAX_TEMPLATE_SETS, item.target_sets + delta),
              ),
            }
          : item,
      ),
    );
  }

  return (
    <Block
      component="section"
      strong
      inset
      className="panel mx-0! my-5! space-y-4"
    >
      <h2>{initial ? 'テンプレートを編集' : '新しいテンプレート'}</h2>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError('テンプレート名を入力してください。');

            return;
          }

          if (items.length === 0) {
            setError('1つ以上の種目を追加してください。');

            return;
          }

          onSubmit({
            id: initial?.id,
            name,
            description,
            exercises: items,
          });
        }}
      >
        <label>
          テンプレート名
          <input
            type="text"
            value={name}
            placeholder="例：胸・肩の日 / Push Day"
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
          />
        </label>
        <label>
          メモ（任意）
          <input
            type="text"
            value={description}
            placeholder="例：高重量メイン"
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        <div className="space-y-2">
          <div className="text-sm font-medium text-app-ink/75">種目リスト</div>
          {exercises.length === 0 ? (
            <p className="m-0 text-xs text-app-ink/55">
              登録済みの種目がありません。先に記録画面または「種目の管理」から種目を登録してください。
            </p>
          ) : (
            <div className="flex items-center gap-2">
              <select
                aria-label="追加する種目"
                className="min-w-0 flex-1"
                value={selectedExerciseId}
                onChange={(event) => setSelectedExerciseId(event.target.value)}
              >
                {exercises.map((exercise) => (
                  <option key={exercise.id} value={exercise.id}>
                    {exercise.name}（{exercise.muscle_group}・
                    {equipmentNames[exercise.equipment]}）
                  </option>
                ))}
              </select>
              <Button
                type="button"
                rounded
                large
                inline
                clear
                className="shrink-0"
                colors={{ textIos: 'text-app-action' }}
                onClick={addExercise}
              >
                ＋ 追加
              </Button>
            </div>
          )}

          {items.length > 0 && (
            <ul className="m-0 list-none divide-y divide-app-ink/[0.06] overflow-hidden rounded-2xl bg-app-surface p-0 ring-1 ring-app-ink/[0.07]">
              {items.map((item, index) => {
                const exercise = exercisesById.get(item.exercise_id);

                return (
                  <li
                    key={`${item.exercise_id}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                  >
                    <span className="min-w-0 flex-1 text-sm font-medium">
                      {exercise?.name ?? '不明な種目'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex h-8 items-center divide-x divide-app-ink/10 overflow-hidden rounded-lg bg-app-panel ring-1 ring-app-ink/[0.08]">
                        <button
                          type="button"
                          aria-label={`${exercise?.name ?? '種目'}のセット数を減らす`}
                          className="grid h-full w-8 cursor-pointer place-items-center text-sm font-semibold active:bg-app-ink/[0.08]"
                          onClick={() => stepSets(index, -1)}
                        >
                          −
                        </button>
                        <span className="px-2 text-xs font-semibold tabular-nums">
                          {item.target_sets}セット
                        </span>
                        <button
                          type="button"
                          aria-label={`${exercise?.name ?? '種目'}のセット数を増やす`}
                          className="grid h-full w-8 cursor-pointer place-items-center text-sm font-semibold active:bg-app-ink/[0.08]"
                          onClick={() => stepSets(index, 1)}
                        >
                          ＋
                        </button>
                      </div>
                      <button
                        type="button"
                        aria-label="上へ"
                        disabled={index === 0}
                        className="grid size-8 cursor-pointer place-items-center rounded-lg text-xs text-app-ink/60 active:bg-app-ink/[0.08] disabled:opacity-25"
                        onClick={() => moveItem(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label="下へ"
                        disabled={index === items.length - 1}
                        className="grid size-8 cursor-pointer place-items-center rounded-lg text-xs text-app-ink/60 active:bg-app-ink/[0.08] disabled:opacity-25"
                        onClick={() => moveItem(index, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        aria-label="削除"
                        className="grid size-8 cursor-pointer place-items-center rounded-lg text-xs text-red-600 active:bg-red-500/10 dark:text-red-300"
                        onClick={() =>
                          setItems((current) =>
                            current.filter((_, idx) => idx !== index),
                          )
                        }
                      >
                        ✕
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && (
          <p
            className="m-0 text-xs text-red-700 dark:text-red-300"
            role="alert"
          >
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" rounded large inline className="primary">
            保存
          </Button>
          <Button type="button" rounded large inline clear onClick={onCancel}>
            キャンセル
          </Button>
        </div>
      </form>
    </Block>
  );
}
