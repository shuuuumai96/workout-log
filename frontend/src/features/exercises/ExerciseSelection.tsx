import { Block, Button, Chip, List, ListItem } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useMemo, useState } from 'react';
import type { ExerciseRecord } from '../../../../shared/schemas';
import { ChevronIcon } from '../../components/Icons';
import { PageHeading } from '../../components/PageHeading';
import { ExerciseForm } from './ExerciseForm';
import {
  exerciseActivity,
  exerciseChoices,
  materializeExercise,
  type ExerciseChoice,
} from './exerciseCatalog';
import { dateLabel } from '../../lib/dates';
import {
  equipmentNames,
  muscleGroups,
  normalizeSearchText,
} from '../../lib/labels';
import {
  applyTemplateToDate,
  dayContextsAtom,
  ensureRecordDayAtom,
  journalDataAtom,
  journalRevisionAtom,
  recordPreviewAtom,
  selectExerciseOnDate,
  stageRecordAtom,
} from '../../journal';

const COLLAPSED_EXERCISE_COUNT = 3;
const DEFAULT_SELECTION_MODE = 'all';
const SELECTION_MODES = {
  [DEFAULT_SELECTION_MODE]: { label: 'すべての種目', matches: () => true },
  recent: {
    label: '最近使った種目',
    matches: (choice, lastUsed) =>
      choice.existing !== undefined && lastUsed.has(choice.existing.id),
  },
  favorite: {
    label: 'お気に入り',
    matches: (choice) => Boolean(choice.existing?.is_favorite),
  },
} satisfies Record<
  string,
  {
    label: string;
    matches: (
      choice: ExerciseChoice,
      lastUsed: ReadonlyMap<string, string>,
    ) => boolean;
  }
>;

type SelectionMode = keyof typeof SELECTION_MODES;
const selectionModes = Object.keys(SELECTION_MODES) as SelectionMode[];

const LOCALE_JA = 'ja-JP';
const NOON_SUFFIX = 'T12:00:00';
const recentDateFormat = new Intl.DateTimeFormat(LOCALE_JA, {
  month: 'numeric',
  day: 'numeric',
});
const recentDateLabel = (date: string) =>
  recentDateFormat.format(new Date(`${date}${NOON_SUFFIX}`));

export default function ExerciseSelection({
  date,
  onBack,
  onSelected,
}: {
  date: string;
  onBack: () => void;
  onSelected: (linkId: string) => void;
}) {
  const baseData = useAtomValue(journalDataAtom);
  const preview = useAtomValue(recordPreviewAtom);
  const data = preview?.date === date ? preview.data : baseData;
  const revision = useAtomValue(journalRevisionAtom);
  const ensureDay = useSetAtom(ensureRecordDayAtom);
  const dayContexts = useAtomValue(dayContextsAtom);
  const stageRecord = useSetAtom(stageRecordAtom);

  useEffect(() => {
    void ensureDay(date);
  }, [date, revision, ensureDay]);
  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState('');
  const [expanded, setExpanded] = useState(() => new Set<string>());
  const [creating, setCreating] = useState<string | null>(null);
  const [mode, setMode] = useState<SelectionMode>(DEFAULT_SELECTION_MODE);
  const [selectionError, setSelectionError] = useState('');
  const indexedChoices = useMemo(
    () =>
      exerciseChoices({ exercises: data.exercises }).map((choice) => ({
        choice,
        searchText: normalizeSearchText(
          `${choice.name} ${choice.muscle_group} ${equipmentNames[choice.equipment]}`,
        ),
      })),
    [data.exercises],
  );
  const serverLastUsed = dayContexts.get(date)?.lastUsed;
  const { lastUsed, completedOnDate } = useMemo(() => {
    const local = exerciseActivity(data, date);
    const mergedLastUsed = new Map<string, string>(
      serverLastUsed ? Object.entries(serverLastUsed) : [],
    );

    for (const [exerciseId, lastDate] of local.lastUsed) {
      if (lastDate > (mergedLastUsed.get(exerciseId) ?? '')) {
        mergedLastUsed.set(exerciseId, lastDate);
      }
    }

    return {
      lastUsed: mergedLastUsed,
      completedOnDate: local.completedOnDate,
    };
  }, [data, date, serverLastUsed]);

  const normalizedQuery = normalizeSearchText(query);
  const filtering = Boolean(
    normalizedQuery || muscle || mode !== DEFAULT_SELECTION_MODE,
  );
  const groups = useMemo(() => {
    const { matches } = SELECTION_MODES[mode];
    const byGroup = new Map<string, ExerciseChoice[]>(
      muscleGroups.map((group) => [group, []]),
    );
    const lastUsedDate = (choice: ExerciseChoice) =>
      lastUsed.get(choice.existing?.id ?? '') ?? '';

    for (const { choice, searchText } of indexedChoices) {
      const group = choice.muscle_group;
      const groupChoices = byGroup.get(group) ?? [];

      // 絞り込み中も、独自の部位は元の候補に現れた順に並べる。
      byGroup.set(group, groupChoices);
      if (
        (!muscle || choice.muscle_group === muscle) &&
        matches(choice, lastUsed) &&
        (!normalizedQuery || searchText.includes(normalizedQuery))
      ) {
        groupChoices.push(choice);
      }
    }

    return Array.from(byGroup).flatMap(([group, groupChoices]) => {
      if (groupChoices.length === 0) {
        return [];
      }

      const last = groupChoices.reduce((latest, choice) => {
        const used = lastUsedDate(choice);

        return used > latest ? used : latest;
      }, '');

      groupChoices.sort(
        (a, b) =>
          Number(Boolean(b.existing?.is_favorite)) -
            Number(Boolean(a.existing?.is_favorite)) ||
          lastUsedDate(b).localeCompare(lastUsedDate(a)),
      );

      return [{ group, groupChoices, last }];
    });
  }, [indexedChoices, lastUsed, mode, muscle, normalizedQuery]);

  function select(choice: ExerciseChoice, register = false) {
    let linkId = '';

    try {
      stageRecord(
        date,
        (d) => {
          const exercise = materializeExercise(d, choice);

          linkId = selectExerciseOnDate(d, exercise, date);
        },
        register,
      );
    } catch (error) {
      setSelectionError(
        error instanceof Error ? error.message : '種目を追加できませんでした。',
      );

      return;
    }

    onSelected(linkId);
  }

  function applyTemplate(templateId: string) {
    setSelectionError('');
    let firstLinkId: string | undefined;

    try {
      stageRecord(date, (d) => {
        firstLinkId = applyTemplateToDate(d, templateId, date);
      });
    } catch (error) {
      setSelectionError(
        error instanceof Error
          ? error.message
          : 'テンプレートを適用できませんでした。',
      );

      return;
    }

    if (firstLinkId) {
      onSelected(firstLinkId);
    } else {
      setSelectionError('このテンプレートには有効な種目がありません。');
    }
  }

  function register(exercise: ExerciseRecord) {
    select(
      {
        key: exercise.id,
        name: exercise.name,
        muscle_group: exercise.muscle_group,
        equipment: exercise.equipment,
        existing: exercise,
      },
      true,
    );
  }

  return (
    <div className="selection-page">
      <div className="selection-context mb-3 flex items-center justify-between gap-2 text-xs text-app-ink/55">
        <Button
          rounded
          large
          inline
          clear
          className="back-link mb-3 gap-0.5"
          onClick={onBack}
          aria-label="日別の記録に戻る"
        >
          <ChevronIcon direction="left" className="size-4" />
          <span>日別の記録</span>
        </Button>
        <span>{dateLabel(date)}</span>
      </div>
      <PageHeading title="種目を選択">
        {creating === null && (
          <Button
            rounded
            large
            inline
            className="primary"
            onClick={() => setCreating(muscle || '胸')}
          >
            <span aria-hidden="true">＋</span>種目を登録
          </Button>
        )}
      </PageHeading>
      {selectionError && (
        <p
          role="alert"
          className="field-error my-2 text-sm text-red-600 dark:text-red-300"
        >
          {selectionError}
        </p>
      )}
      {creating !== null ? (
        <Block
          component="section"
          strong
          inset
          className="panel mx-0! my-5! space-y-4"
        >
          <h2>{creating}の種目を登録</h2>
          <ExerciseForm
            key={creating}
            record
            muscleGroup={creating}
            onSubmit={register}
            onCancel={() => setCreating(null)}
          />
        </Block>
      ) : (
        <>
          {data.workout_templates.length > 0 && !normalizedQuery && !muscle && (
            <section
              aria-label="テンプレートからまとめて追加"
              className="template-quick-apply mb-4 space-y-2"
            >
              <h2 className="px-1 text-xs font-semibold text-app-ink/60">
                テンプレートからまとめて追加
              </h2>
              <List
                strong
                inset
                className="mx-0! my-0! overflow-hidden rounded-2xl! border border-app-ink/6"
              >
                {data.workout_templates.map((template) => {
                  const items = data.template_exercises
                    .filter((item) => item.template_id === template.id)
                    .sort((a, b) => a.order_index - b.order_index);
                  const names = items
                    .map(
                      (item) =>
                        data.exercises.find((e) => e.id === item.exercise_id)
                          ?.name,
                    )
                    .filter((name): name is string => Boolean(name));

                  return (
                    <ListItem
                      key={template.id}
                      link
                      linkComponent="button"
                      linkProps={{ type: 'button' }}
                      contentClassName="w-full text-left"
                      title={template.name}
                      subtitle={
                        names.length > 0 ? names.join('・') : '種目なし'
                      }
                      after={
                        <span className="text-xs text-app-ink/50">
                          {names.length}種目
                        </span>
                      }
                      onClick={() => applyTemplate(template.id)}
                    />
                  );
                })}
              </List>
            </section>
          )}
          <input
            type="search"
            aria-label="種目検索"
            placeholder="種目名で検索"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="selection-filters my-4 space-y-3">
            <div
              className="chip-list flex gap-1 overflow-x-auto pb-1"
              aria-label="部位で絞り込み"
            >
              <Chip
                component="button"
                className="shrink-0 whitespace-nowrap"
                outline={!!muscle}
                aria-pressed={!muscle}
                onClick={() => setMuscle('')}
              >
                すべて
              </Chip>
              {muscleGroups.map((group) => (
                <Chip
                  component="button"
                  className="shrink-0 whitespace-nowrap"
                  outline={!(muscle === group)}
                  aria-pressed={muscle === group}
                  key={group}
                  onClick={() => setMuscle(group)}
                >
                  {group}
                </Chip>
              ))}
            </div>
            <label className="selection-mode max-w-xs">
              <span className="sr-only">種目の表示</span>
              <select
                aria-label="種目の表示"
                value={mode}
                onChange={(e) => setMode(e.target.value as SelectionMode)}
              >
                {selectionModes.map((value) => (
                  <option key={value} value={value}>
                    {SELECTION_MODES[value].label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="selection-groups space-y-5">
            {groups.map(({ group, groupChoices, last }) => {
              const showAll = filtering || expanded.has(group);

              return (
                <Block
                  component="section"
                  strong
                  inset
                  className="selection-group mx-0! my-5! p-0!"
                  key={group}
                  aria-label={`${group}の種目`}
                >
                  <div className="selection-group-heading flex items-center justify-between px-4 py-3 [&>span]:text-xs [&>span]:text-app-ink/55">
                    <h2>{group}</h2>
                    <span>
                      {last
                        ? `最終記録 ${recentDateLabel(last)}`
                        : `${groupChoices.length}種目`}
                    </span>
                  </div>
                  <List strong className="m-0!">
                    {(showAll
                      ? groupChoices
                      : groupChoices.slice(0, COLLAPSED_EXERCISE_COUNT)
                    ).map((choice) => {
                      const completed = completedOnDate.get(
                        choice.existing?.id ?? '',
                      );

                      return (
                        <ListItem
                          key={choice.key}
                          link
                          linkComponent="button"
                          contentClassName="w-full text-left"
                          linkProps={{
                            type: 'button',
                            'aria-label': choice.name,
                          }}
                          title={
                            choice.existing?.is_favorite ? (
                              <span className="inline-flex items-center gap-1.5">
                                <span>{choice.name}</span>
                                <span
                                  className="text-xs text-amber-500"
                                  aria-hidden="true"
                                >
                                  ★
                                </span>
                              </span>
                            ) : (
                              choice.name
                            )
                          }
                          after={
                            completed
                              ? completed + 'セット完了'
                              : completed === 0
                                ? '入力途中'
                                : equipmentNames[choice.equipment]
                          }
                          onClick={() => select(choice)}
                        />
                      );
                    })}
                  </List>
                  <div className="selection-group-actions flex justify-between border-t border-app-ink/5 px-2 py-1">
                    <Button
                      rounded
                      large
                      inline
                      clear
                      onClick={() => setCreating(group)}
                    >
                      <span aria-hidden="true">＋</span>種目を追加
                    </Button>
                    {groupChoices.length > COLLAPSED_EXERCISE_COUNT &&
                      !filtering && (
                        <Button
                          rounded
                          large
                          inline
                          clear
                          aria-expanded={showAll}
                          onClick={() => {
                            const next = new Set(expanded);

                            if (!next.delete(group)) {
                              next.add(group);
                            }

                            setExpanded(next);
                          }}
                        >
                          {showAll
                            ? '閉じる'
                            : `すべて表示（${groupChoices.length}）`}
                        </Button>
                      )}
                  </div>
                </Block>
              );
            })}
          </div>
          {groups.length === 0 && (
            <div className="selection-empty space-y-4 py-10 text-center">
              <h2>該当する種目がありません</h2>
              <p>検索条件を変えるか、新しい種目を登録してください。</p>
              <Button
                rounded
                large
                inline
                clear
                onClick={() => {
                  setQuery('');
                  setMuscle('');
                  setMode(DEFAULT_SELECTION_MODE);
                }}
              >
                すべての種目を表示
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
