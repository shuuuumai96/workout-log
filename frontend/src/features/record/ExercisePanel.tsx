import { ItemMenu } from '../../components/ItemMenu';
import { Block, Button } from 'konsta/react';
import { memo, useMemo } from 'react';
import { SetRow } from './SetRow';
import { dateLabel } from '../../lib/dates';
import { equipmentNames } from '../../lib/labels';
import { clonedSet } from '../../journal';
import { useFlipList } from './useFlipList';
import type { SetEditor } from './useSetEditor';
import { setColumns } from './setPresentation';
import type { RecordExercise } from './recordDay';

export const ExercisePanel = memo(function ExercisePanel({
  entry,
  linkIndex,
  linkCount,
  editor,
  activeSetId,
  expandedSetId,
  swipedSetId,
  active,
  onActivate,
  onBeforeReorder,
}: {
  entry: RecordExercise;
  linkIndex: number;
  linkCount: number;
  editor: SetEditor;
  activeSetId: string | null;
  expandedSetId: string | null;
  swipedSetId: string | null;
  active: boolean;
  onActivate: (linkId: string) => void;
  onBeforeReorder?: () => void;
}) {
  const { copySet, update, timeUnit, unit } = editor;
  const {
    exercise,
    link,
    occurrenceLabel,
    sets,
    completeCount,
    previousDate,
    previousSets,
    bestSetIds,
  } = entry;
  const panelTitle = occurrenceLabel
    ? `${exercise.name}（${occurrenceLabel}）`
    : exercise.name;
  const cardio = exercise.tracking_type === 'cardio';
  const columns = useMemo(
    () => setColumns(exercise, unit, timeUnit),
    [exercise, unit, timeUnit],
  );
  const lastSet = sets.at(-1);
  const nextSetIndex = (lastSet?.set_index ?? -1) + 1;
  const currentSetId = (
    sets.find((set) => set.id === activeSetId) ??
    sets.find((set) => !set.is_completed) ??
    lastSet
  )?.id;

  const setOrderKey = sets.map((set) => set.id).join(',');
  const setFlip = useFlipList(setOrderKey);

  function moveExercise(offset: number) {
    onBeforeReorder?.();
    update((draft) => {
      const links = draft.workout_exercises
        .filter((row) => row.session_id === link.session_id)
        .sort((a, b) => a.order_index - b.order_index);
      const neighbor = linkIndex + offset;

      [links[neighbor], links[linkIndex]] = [links[linkIndex], links[neighbor]];
      links.forEach((row, index) => {
        row.order_index = index;
      });
    });
  }

  return (
    <Block
      component="section"
      strong
      inset
      className="workout-panel mx-0! my-5! overflow-visible! p-0!"
      id={`exercise-${link.id}`}
      data-flip-id={link.id}
      aria-label={panelTitle}
      data-active={active}
      onFocusCapture={() => onActivate(link.id)}
    >
      <div
        className={`workout-heading flex items-center justify-between gap-2 rounded-t-2xl px-4 pt-4 pb-3 [&_h2]:text-xl [&_h2]:leading-snug [&_small]:mt-1 [&_small]:block ${active ? 'bg-slate-950 text-white' : ''}`}
      >
        <div>
          <span
            className={`mb-1 block text-xs font-medium ${active ? 'text-pink-400' : 'text-app-ink/55'}`}
          >
            {active ? '入力中の種目' : `${completeCount}セット記録`}
          </span>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2>{exercise.name}</h2>
            {occurrenceLabel && (
              <span
                className={`text-xs font-normal ${active ? 'text-slate-300' : 'text-app-ink/55'}`}
              >
                {occurrenceLabel}
              </span>
            )}
          </div>
          <small className={active ? 'text-slate-300!' : ''}>
            {exercise.muscle_group} · {equipmentNames[exercise.equipment]}
          </small>
          {bestSetIds.size > 0 && (
            <span
              className={`exercise-best mt-1 inline-block text-xs font-medium ${active ? 'text-lime-400' : 'text-green-700 dark:text-green-300'}`}
            >
              ★ 過去最高重量
            </span>
          )}
        </div>
        <ItemMenu label={`${panelTitle}の操作`} inverse={active}>
          <Button
            rounded
            large
            inline
            clear
            disabled={linkIndex === 0}
            onClick={() => moveExercise(-1)}
          >
            上へ移動
          </Button>
          <Button
            rounded
            large
            inline
            clear
            disabled={linkIndex === linkCount - 1}
            onClick={() => moveExercise(1)}
          >
            下へ移動
          </Button>
          <Button
            rounded
            large
            inline
            clear
            className="danger-text text-red-600! dark:text-red-300!"
            onClick={() => {
              if (confirm('この日の種目とセットを削除しますか？')) {
                update((d) => {
                  d.workout_exercises = d.workout_exercises.filter(
                    (x) => x.id !== link.id,
                  );
                  d.sets = d.sets.filter(
                    (x) => x.workout_exercise_id !== link.id,
                  );
                });
              }
            }}
          >
            この日の記録から削除
          </Button>
        </ItemMenu>
      </div>
      {previousDate && (
        <div className="previous-summary flex items-center justify-between gap-2 px-4 pb-2 text-xs text-app-ink/55">
          <span>前回 {dateLabel(previousDate)}</span>
          <Button
            rounded
            large
            inline
            clear
            className="text-button"
            onClick={() =>
              update((d) => {
                d.sets.push(
                  ...previousSets.map((s, i) =>
                    clonedSet(link.id, nextSetIndex + i, s),
                  ),
                );
              })
            }
          >
            前回の全セットを追加
          </Button>
        </div>
      )}
      <div
        ref={setFlip.containerRef}
        className={`set-table ${cardio ? 'cardio-table' : ''}`}
      >
        <div
          className="set-grid grid grid-cols-[1.75rem_3rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2 px-3 set-head h-8 text-center text-xs text-app-ink/55 [&>span:first-child]:whitespace-nowrap"
          aria-hidden="true"
        >
          <span>セット</span>
          <span>前回</span>
          {columns.map(({ field, heading }) => (
            <span key={field}>{heading}</span>
          ))}

          <span />
        </div>
        {sets.map((set, index) => (
          <SetRow
            key={set.id}
            exercise={exercise}
            columns={columns}
            previous={previousSets[index]}
            set={set}
            index={index}
            count={sets.length}
            nextSetIndex={nextSetIndex}
            editor={editor}
            active={active && set.id === currentSetId}
            best={bestSetIds.has(set.id)}
            expanded={expandedSetId === set.id}
            swipeOpen={swipedSetId === set.id}
            onBeforeReorder={setFlip.capture}
          />
        ))}
      </div>
      <Button
        rounded
        large
        inline
        clear
        className="add-set h-12! w-full!"
        colors={{ textIos: 'text-app-action' }}
        onClick={() => copySet(link.id, nextSetIndex, lastSet)}
      >
        <span aria-hidden="true">＋</span>セット追加
      </Button>
    </Block>
  );
});
