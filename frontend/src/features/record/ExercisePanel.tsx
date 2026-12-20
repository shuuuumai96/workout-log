import { ItemMenu } from '../../components/ItemMenu';
import { Block, Button } from 'konsta/react';
import { memo, useMemo } from 'react';
import { removeLinkFromSupersets } from '../../../../shared/superset';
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
  supersetPartnerName,
  canPairNext = false,
  inSupersetGroup = false,
  onToggleSuperset,
  onJumpToPartner,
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
  supersetPartnerName?: string;
  canPairNext?: boolean;
  inSupersetGroup?: boolean;
  onToggleSuperset?: () => void;
  onJumpToPartner?: () => void;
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
      strong={!inSupersetGroup}
      inset={!inSupersetGroup}
      className={`workout-panel mx-0! overflow-visible! p-0! ${
        inSupersetGroup
          ? 'my-0! rounded-none! border-0 bg-app-panel'
          : `my-4! rounded-2xl! border-0 ${
              active
                ? 'ring-1 ring-primary/35 dark:ring-primary/40'
                : 'ring-1 ring-app-ink/[0.06]'
            }`
      }`}
      id={`exercise-${link.id}`}
      data-flip-id={link.id}
      aria-label={panelTitle}
      data-active={active}
      onFocusCapture={() => onActivate(link.id)}
    >
      <div
        className={`workout-heading flex items-center justify-between gap-2 px-4 pt-3.5 pb-3 [&_h2]:text-lg [&_h2]:leading-snug [&_h2]:tracking-tight [&_small]:mt-0.5 [&_small]:block ${
          inSupersetGroup ? '' : 'rounded-t-2xl'
        } ${active ? 'bg-primary/[0.035] dark:bg-primary/[0.09]' : ''}`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2>{exercise.name}</h2>
            {occurrenceLabel && (
              <span className="text-xs font-normal text-app-ink/55">
                {occurrenceLabel}
              </span>
            )}
          </div>
          <small className="text-app-ink/55!">
            {exercise.muscle_group} · {equipmentNames[exercise.equipment]}
            {completeCount > 0 ? ` · ${completeCount}セット記録` : ''}
          </small>
          {link.notes.trim() && (
            <p className="exercise-target-note mt-2 mb-0 border-l-2 border-primary/50 pl-2.5 text-xs leading-relaxed whitespace-pre-wrap text-app-ink/70 [overflow-wrap:anywhere]">
              {link.notes}
            </p>
          )}
          {bestSetIds.size > 0 && (
            <span className="exercise-best mt-1 inline-block text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              ★ 過去最高重量
            </span>
          )}
          {supersetPartnerName && onJumpToPartner && (
            <button
              type="button"
              className="mt-1.5 inline-flex cursor-pointer items-center gap-1 rounded-lg bg-primary/10 px-2 py-1 text-xs font-medium text-primary active:bg-primary/18"
              onClick={onJumpToPartner}
            >
              <svg
                viewBox="0 0 16 16"
                aria-hidden="true"
                className="size-3.5 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 5h10M10 2.5 13 5l-3 2.5M13 11H3M6 8.5 3 11l3 2.5" />
              </svg>
              <span>{supersetPartnerName}へ切替</span>
            </button>
          )}
        </div>
        <ItemMenu label={`${panelTitle}の操作`}>
          {onToggleSuperset && (supersetPartnerName || canPairNext) && (
            <Button rounded large inline clear onClick={onToggleSuperset}>
              {supersetPartnerName
                ? 'スーパーセットを解除'
                : '次の種目とスーパーセット'}
            </Button>
          )}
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
                  removeLinkFromSupersets(d.settings, link.session_id, link.id);
                });
              }
            }}
          >
            この日の記録から削除
          </Button>
        </ItemMenu>
      </div>
      {previousDate && (
        <div className="previous-summary flex items-center justify-between gap-2 px-4 pt-1 pb-2 text-xs text-app-ink/60">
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
          className="set-grid grid grid-cols-[1.75rem_3rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2 px-3 set-head h-8 text-center text-xs font-medium text-app-ink/60 [&>span:first-child]:whitespace-nowrap"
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
