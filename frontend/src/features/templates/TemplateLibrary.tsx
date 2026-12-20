import { Block, Button } from 'konsta/react';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useMemo, useState } from 'react';
import type { AppState, ExerciseRecord } from '../../../../shared/schemas';
import { BottomSheet } from '../../components/BottomSheet';
import { ItemMenu } from '../../components/ItemMenu';
import { PageHeading } from '../../components/PageHeading';
import {
  deleteTemplate,
  journalDataAtom,
  saveTemplate,
  updateJournalAtom,
} from '../../journal';
import {
  exerciseChoices,
  materializeExercise,
  type ExerciseChoice,
} from '../../lib/exerciseCatalog';
import { equipmentNames, muscleGroups } from '../../lib/labels';

type TemplateData = AppState['workout_templates'][number];
type TemplateExerciseData = AppState['template_exercises'][number];

const MAX_TEMPLATE_SETS = 20;
const DEFAULT_TEMPLATE_SETS = 3;
const LOCALE_JA = 'ja-JP';
const NORMALIZATION_FORM = 'NFKC';

const normalizeSearchText = (value: string) =>
  value.trim().normalize(NORMALIZATION_FORM).toLocaleLowerCase(LOCALE_JA);

type EditableTemplateItem = {
  key: string;
  choice: ExerciseChoice;
  target_sets: number;
  target_reps: number;
  notes: string;
};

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
      <p className="muted text-sm text-app-ink/55">
        作成したテンプレートは、ホームのメニュー表や記録画面から1タップで追加できます。
      </p>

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
          テンプレートはまだありません。右上の「＋
          新規作成」、または記録画面下部の「テンプレートとして保存」から作成できます。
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
  choices,
  exercisesById,
  onCancel,
  onSubmit,
}: {
  initial?: TemplateData;
  initialItems: readonly TemplateExerciseData[];
  choices: readonly ExerciseChoice[];
  exercisesById: ReadonlyMap<string, ExerciseRecord>;
  onCancel: () => void;
  onSubmit: (input: {
    id?: string;
    name: string;
    description: string;
    items: EditableTemplateItem[];
  }) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [items, setItems] = useState<EditableTemplateItem[]>(() =>
    initialItems.flatMap((item, index) => {
      const existing = exercisesById.get(item.exercise_id);

      if (!existing) {
        return [];
      }

      return [
        {
          key: `${item.id}-${index}`,
          choice: {
            key: `saved:${existing.id}`,
            name: existing.name,
            muscle_group: existing.muscle_group,
            equipment: existing.equipment,
            existing,
          },
          target_sets: Math.max(1, item.target_sets),
          target_reps: item.target_reps,
          notes: item.notes,
        },
      ];
    }),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState('');

  function addChoice(choice: ExerciseChoice) {
    setItems((current) => [
      ...current,
      {
        key: `${choice.key}-${Date.now()}-${current.length}`,
        choice,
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

  function updateItemNotes(index: number, notes: string) {
    setItems((current) =>
      current.map((item, idx) => (idx === index ? { ...item, notes } : item)),
    );
  }

  const addedCountByKey = useMemo(() => {
    const counts = new Map<string, number>();

    for (const item of items) {
      counts.set(item.choice.key, (counts.get(item.choice.key) ?? 0) + 1);
    }

    return counts;
  }, [items]);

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
            items,
          });
        }}
      >
        <label>
          テンプレート名
          <input
            type="text"
            value={name}
            placeholder="テンプレート名を入力"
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
            placeholder="メモを入力"
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-app-ink/75">
              種目（{items.length}）
            </span>
            <button
              type="button"
              className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full bg-primary/12 px-3.5 text-sm font-semibold text-primary active:bg-primary/20"
              onClick={() => setPickerOpen(true)}
            >
              <span aria-hidden="true">＋</span>
              <span>種目を追加</span>
            </button>
          </div>

          {items.length === 0 ? (
            <button
              type="button"
              className="flex w-full cursor-pointer items-center justify-center rounded-2xl border border-dashed border-app-ink/15 py-6 text-sm font-medium text-app-ink/60 active:bg-app-ink/[0.04]"
              onClick={() => setPickerOpen(true)}
            >
              ＋ 種目を選んで追加
            </button>
          ) : (
            <ul className="m-0 list-none divide-y divide-app-ink/[0.06] overflow-hidden rounded-2xl bg-app-surface p-0 ring-1 ring-app-ink/[0.07]">
              {items.map((item, index) => (
                <li key={item.key} className="space-y-2 px-3.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">
                        {item.choice.name}
                      </span>
                      <small className="text-app-ink/50!">
                        {item.choice.muscle_group} ·{' '}
                        {equipmentNames[item.choice.equipment]}
                      </small>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex h-8 items-center divide-x divide-app-ink/10 overflow-hidden rounded-lg bg-app-panel ring-1 ring-app-ink/[0.08]">
                        <button
                          type="button"
                          aria-label={`${item.choice.name}のセット数を減らす`}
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
                          aria-label={`${item.choice.name}のセット数を増やす`}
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
                  </div>
                  <input
                    type="text"
                    aria-label={`${item.choice.name}の目標メモ`}
                    className="m-0! py-2! text-xs!"
                    placeholder="目標やメモ（任意）"
                    value={item.notes}
                    onChange={(event) =>
                      updateItemNotes(index, event.target.value)
                    }
                  />
                </li>
              ))}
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

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            rounded
            large
            inline
            clear
            className="px-4!"
            onClick={onCancel}
          >
            キャンセル
          </Button>
          <Button
            type="submit"
            rounded
            large
            inline
            className="primary min-w-28 px-6!"
          >
            {initial ? '変更を保存' : '保存する'}
          </Button>
        </div>
      </form>

      {pickerOpen && (
        <TemplateExercisePickerSheet
          choices={choices}
          addedCountByKey={addedCountByKey}
          onAdd={addChoice}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </Block>
  );
}

function TemplateExercisePickerSheet({
  choices,
  addedCountByKey,
  onAdd,
  onClose,
}: {
  choices: readonly ExerciseChoice[];
  addedCountByKey: ReadonlyMap<string, number>;
  onAdd: (choice: ExerciseChoice) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState('');
  const normalizedQuery = normalizeSearchText(query);

  const filtered = useMemo(
    () =>
      choices.filter((choice) => {
        if (muscle && choice.muscle_group !== muscle) {
          return false;
        }

        if (!normalizedQuery) {
          return true;
        }

        return normalizeSearchText(
          `${choice.name} ${choice.muscle_group} ${equipmentNames[choice.equipment]}`,
        ).includes(normalizedQuery);
      }),
    [choices, muscle, normalizedQuery],
  );

  return (
    <BottomSheet title="種目を追加" closeLabel="完了" onClose={onClose}>
      <div className="space-y-3">
        <input
          type="search"
          aria-label="種目を検索"
          placeholder="種目名・部位・器具で検索"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div
          role="group"
          aria-label="部位で絞り込み"
          className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <button
            type="button"
            aria-pressed={muscle === ''}
            className={`shrink-0 cursor-pointer rounded-full px-3 py-1 text-xs font-medium ${
              muscle === ''
                ? 'bg-primary text-white'
                : 'bg-app-ink/[0.06] text-app-ink/70'
            }`}
            onClick={() => setMuscle('')}
          >
            すべて
          </button>
          {muscleGroups.map((group) => (
            <button
              key={group}
              type="button"
              aria-pressed={muscle === group}
              className={`shrink-0 cursor-pointer rounded-full px-3 py-1 text-xs font-medium ${
                muscle === group
                  ? 'bg-primary text-white'
                  : 'bg-app-ink/[0.06] text-app-ink/70'
              }`}
              onClick={() => setMuscle(group)}
            >
              {group}
            </button>
          ))}
        </div>

        <ul className="m-0 max-h-[48dvh] list-none divide-y divide-app-ink/[0.06] overflow-y-auto rounded-2xl bg-app-panel p-0 ring-1 ring-app-ink/[0.06]">
          {filtered.length === 0 ? (
            <li className="px-4 py-6 text-center text-sm text-app-ink/55">
              一致する種目がありません
            </li>
          ) : (
            filtered.map((choice) => {
              const count = addedCountByKey.get(choice.key) ?? 0;

              return (
                <li key={choice.key}>
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left active:bg-app-ink/[0.06]"
                    onClick={() => onAdd(choice)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-app-ink">
                        {choice.name}
                      </span>
                      <small className="text-app-ink/55!">
                        {choice.muscle_group} ·{' '}
                        {equipmentNames[choice.equipment]}
                      </small>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-primary tabular-nums">
                      {count > 0 ? `＋ 追加（${count}）` : '＋ 追加'}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </BottomSheet>
  );
}
