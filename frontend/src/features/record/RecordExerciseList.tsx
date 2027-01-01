import { memo, useCallback, type RefObject } from 'react';
import type { WorkoutRecord } from '../../../../shared/schemas';
import {
  findSupersetPartner,
  toggleSupersetPair,
  type SupersetPair,
} from '../../../../shared/superset';
import type { RecordDisplayBlock } from './displayBlocks';
import { ExercisePanel } from './ExercisePanel';
import { useRecordEditor } from './RecordEditorContext';
import type { RecordExercise } from './recordDay';

export const RecordExerciseList = memo(function RecordExerciseList({
  containerRef,
  displayBlocks,
  entries,
  workout,
  supersetPairs,
  currentLinkId,
  activeSetId,
  expandedSetId,
  swipedSetId,
  onActivateLink,
  onBeforeReorder,
  onJumpToExercise,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  displayBlocks: readonly RecordDisplayBlock[];
  entries: readonly RecordExercise[];
  workout?: WorkoutRecord;
  supersetPairs: readonly SupersetPair[];
  currentLinkId?: string;
  activeSetId: string | null;
  expandedSetId: string | null;
  swipedSetId: string | null;
  onActivateLink: (linkId: string) => void;
  onBeforeReorder: () => void;
  onJumpToExercise: (linkId: string) => void;
}) {
  const {
    actions: { update },
  } = useRecordEditor();
  const workoutId = workout?.id;
  // 各種目パネルへ安定したコールバックを渡すことで、無関係な種目の React.memo を維持する。
  const handleToggleSuperset = useCallback(
    (linkId: string, targetPartnerId: string) => {
      if (!workoutId) {
        return;
      }

      update((draft) => {
        toggleSupersetPair(draft.settings, workoutId, linkId, targetPartnerId);
      });
    },
    [workoutId, update],
  );

  const renderPanel = (
    entry: RecordExercise,
    linkIndex: number,
    options?: {
      partner?: RecordExercise;
      inSupersetGroup?: boolean;
    },
  ) => {
    const containsSet = (id: string | null) =>
      id !== null && entry.sets.some((set) => set.id === id) ? id : null;
    const nextEntry = entries[linkIndex + 1];
    const canPairNext =
      Boolean(workoutId) &&
      !options?.partner &&
      Boolean(nextEntry) &&
      !findSupersetPartner(supersetPairs, nextEntry.link.id);
    const partnerId = options?.partner?.link.id;

    return (
      <ExercisePanel
        key={entry.link.id}
        entry={entry}
        linkIndex={linkIndex}
        linkCount={entries.length}
        activeSetId={containsSet(activeSetId)}
        expandedSetId={containsSet(expandedSetId)}
        swipedSetId={containsSet(swipedSetId)}
        active={entry.link.id === currentLinkId}
        onActivate={onActivateLink}
        onBeforeReorder={onBeforeReorder}
        supersetPartnerId={partnerId}
        supersetPartnerName={options?.partner?.exercise.name}
        nextLinkId={canPairNext ? nextEntry?.link.id : undefined}
        inSupersetGroup={options?.inSupersetGroup}
        onToggleSuperset={workoutId ? handleToggleSuperset : undefined}
        onJumpToPartner={partnerId ? onJumpToExercise : undefined}
      />
    );
  };

  return (
    <div ref={containerRef} className="workout-list space-y-5">
      {displayBlocks.map((block) => {
        if (block.kind === 'single') {
          return renderPanel(block.item.entry, block.item.index);
        }

        const [first, second] = block.pair;
        const groupId = `superset-${first.entry.link.id}-${second.entry.link.id}`;

        return (
          <div
            key={groupId}
            data-flip-id={groupId}
            className="superset-group my-4 overflow-visible rounded-2xl border border-primary/25 bg-app-panel shadow-[0_2px_14px_rgba(0,0,0,0.04)] dark:border-primary/35 dark:shadow-none"
            role="group"
            aria-label={`スーパーセット：${first.entry.exercise.name}・${second.entry.exercise.name}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-2xl border-b border-primary/15 bg-primary/6 px-4 py-2 text-xs dark:bg-primary/12">
              <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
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
                スーパーセット
              </span>
              <div className="inline-flex items-center rounded-lg bg-app-surface/80 p-0.5 ring-1 ring-app-ink/8">
                {[first, second].map(({ entry: member }) => (
                  <button
                    key={member.link.id}
                    type="button"
                    className={`cursor-pointer rounded-md px-2 py-0.5 text-xs font-medium ${
                      member.link.id === currentLinkId
                        ? 'bg-primary text-white shadow-xs'
                        : 'text-app-ink/70'
                    }`}
                    onClick={() => onJumpToExercise(member.link.id)}
                  >
                    {member.exercise.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="divide-y divide-app-ink/10">
              {renderPanel(first.entry, first.index, {
                partner: second.entry,
                inSupersetGroup: true,
              })}
              {renderPanel(second.entry, second.index, {
                partner: first.entry,
                inSupersetGroup: true,
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
});
