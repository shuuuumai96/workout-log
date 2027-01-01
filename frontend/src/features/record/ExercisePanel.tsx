import { Block, Button } from 'konsta/react';
import { memo, useMemo } from 'react';
import { exerciseKind } from '../../../../shared/exerciseRules';
import {
  buildWarmupSets,
  resolveWarmupTargetWeight,
} from '../../../../shared/warmup';
import { ItemMenu } from '../../components/ItemMenu';
import { equipmentNames } from '../../lib/labels';
import { useRecordEditor } from './RecordEditorContext';
import { SetRow } from './SetRow';
import type { RecordExercise } from './recordDay';
import {
  copyPreviousSetsToLink,
  prependWarmupSets,
  reorderWorkoutExercises,
} from './recordMutations';
import { formatPersonalBestLabel, setColumns } from './setPresentation';
import { useFlipList } from './useFlipList';

export const ExercisePanel = memo(function ExercisePanel({
  entry,
  linkIndex,
  linkCount,
  activeSetId,
  expandedSetId,
  swipedSetId,
  active,
  onActivate,
  onBeforeReorder,
  supersetPartnerId,
  supersetPartnerName,
  nextLinkId,
  inSupersetGroup = false,
  onToggleSuperset,
  onJumpToPartner,
}: {
  entry: RecordExercise;
  linkIndex: number;
  linkCount: number;
  activeSetId: string | null;
  expandedSetId: string | null;
  swipedSetId: string | null;
  active: boolean;
  onActivate: (linkId: string) => void;
  onBeforeReorder?: () => void;
  supersetPartnerId?: string;
  supersetPartnerName?: string;
  nextLinkId?: string;
  inSupersetGroup?: boolean;
  onToggleSuperset?: (linkId: string, partnerId: string) => void;
  onJumpToPartner?: (partnerId: string) => void;
}) {
  const {
    meta: { unit, timeUnit },
    actions: { copySet, deleteExercise, update, openSheet },
  } = useRecordEditor();
  const {
    exercise,
    link,
    occurrenceLabel,
    previousBaseline,
    sets,
    previousDate,
    previousSets,
    bestKindsBySetId,
    bestKinds,
  } = entry;
  const panelTitle = occurrenceLabel
    ? `${exercise.name}（${occurrenceLabel}）`
    : exercise.name;
  const cardio = exercise.tracking_type === 'cardio';
  const warmupTargetWeight =
    exerciseKind(exercise) === 'weighted'
      ? resolveWarmupTargetWeight(
          sets,
          previousSets,
          previousBaseline?.previousMaximum,
        )
      : null;
  const warmupSteps =
    warmupTargetWeight !== null
      ? buildWarmupSets(warmupTargetWeight, unit)
      : [];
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
  const supersetToggleTargetId = supersetPartnerId ?? nextLinkId;
  const openNoteEditor = () =>
    openSheet({ kind: 'exerciseNote', linkId: link.id });

  function moveExercise(offset: -1 | 1) {
    onBeforeReorder?.();
    update((draft) => {
      reorderWorkoutExercises(draft, link.session_id, linkIndex, offset);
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
                : 'ring-1 ring-app-ink/6'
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
        } ${active ? 'bg-primary/[0.035] dark:bg-primary/9' : ''}`}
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
          </small>
          {exercise.setting_note.trim() && (
            <button
              type="button"
              className="exercise-setting-note mt-1.5 mb-0 inline-flex max-w-full cursor-pointer items-start gap-1.5 rounded-lg bg-app-ink/4.5 px-2.5 py-1 text-left text-xs leading-relaxed whitespace-pre-wrap text-app-ink/75 wrap-anywhere active:opacity-70"
              onClick={openNoteEditor}
            >
              <span
                aria-hidden="true"
                className="shrink-0 text-[11px] text-app-ink/50"
              >
                設定
              </span>
              <span className="min-w-0">{exercise.setting_note}</span>
              <span className="sr-only">（セッティングメモを編集）</span>
            </button>
          )}
          {link.notes.trim() && (
            <button
              type="button"
              className="exercise-target-note mt-2 mb-0 block w-full cursor-pointer border-l-2 border-primary/50 pl-2.5 text-left text-xs leading-relaxed whitespace-pre-wrap text-app-ink/70 wrap-anywhere active:opacity-70"
              onClick={openNoteEditor}
            >
              {link.notes}
              <span className="sr-only">（種目メモを編集）</span>
            </button>
          )}
          {bestKinds.length > 0 && (
            <span className="exercise-best mt-1 inline-block text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              ★ {formatPersonalBestLabel(bestKinds, exercise)}
            </span>
          )}
          {supersetPartnerId && supersetPartnerName && onJumpToPartner && (
            <button
              type="button"
              className="mt-1.5 inline-flex cursor-pointer items-center gap-1 rounded-lg bg-primary/10 px-2 py-1 text-xs font-medium text-primary active:bg-primary/18"
              onClick={() => onJumpToPartner(supersetPartnerId)}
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
          <Button rounded large inline clear onClick={openNoteEditor}>
            種目メモを編集
          </Button>
          <Button
            rounded
            large
            inline
            clear
            onClick={() => openSheet({ kind: 'exerciseHistory', exercise })}
          >
            過去の履歴を見る
          </Button>
          {warmupSteps.length > 0 && (
            <Button
              rounded
              large
              inline
              clear
              onClick={() =>
                update((draft) => {
                  prependWarmupSets(draft, link.id, exercise, warmupSteps);
                })
              }
            >
              ウォームアップを追加（{warmupSteps.length}セット）
            </Button>
          )}
          <Button
            rounded
            large
            inline
            clear
            onClick={() => openSheet({ kind: 'swapExercise', linkId: link.id })}
          >
            別の種目に差し替え
          </Button>
          {onToggleSuperset && supersetToggleTargetId && (
            <Button
              rounded
              large
              inline
              clear
              onClick={() => onToggleSuperset(link.id, supersetToggleTargetId)}
            >
              {supersetPartnerId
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
            onClick={() => deleteExercise(link.id)}
          >
            種目を削除
          </Button>
        </ItemMenu>
      </div>
      {previousDate && (
        <div className="previous-summary flex items-center justify-between gap-2 px-4 pt-1 pb-2 text-xs text-app-ink/60">
          <span className="tabular-nums">
            前回 {Number(previousDate.slice(5, 7))}/
            {Number(previousDate.slice(8, 10))}
          </span>
          <Button
            rounded
            large
            inline
            clear
            className="text-button h-8! text-xs!"
            onClick={() =>
              update((draft) => {
                copyPreviousSetsToLink(
                  draft,
                  link.id,
                  previousSets,
                  nextSetIndex,
                );
              })
            }
          >
            前回をコピー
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
            active={active && set.id === currentSetId}
            expanded={expandedSetId === set.id}
            swipeOpen={swipedSetId === set.id}
            isPersonalBest={bestKindsBySetId.has(set.id)}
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
