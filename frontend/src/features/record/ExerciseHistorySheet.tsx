import { Button } from 'konsta/react';
import { useMemo } from 'react';
import { useAtomValue } from 'jotai';
import { groupBy } from '../../../../shared/recordIndex';
import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import { SET_TYPES } from '../../../../shared/setFields';
import { BottomSheet } from '../../components/BottomSheet';
import { ChevronIcon } from '../../components/Icons';
import { InlineListSkeleton } from '../../components/LoadingSkeleton';
import { RetryAlert } from '../../components/RetryAlert';
import {
  EMPTY_HISTORY_PAGE,
  historyPageResource,
  journalRevisionAtom,
  useViewResource,
} from '../../journal';
import { dateLabel } from '../../lib/dates';
import { equipmentNames, SET_TYPE_LABELS } from '../../lib/labels';
import { formatSetSummary } from '../../lib/setSummary';
import type { TimeUnit, WeightUnit } from './setPresentation';

const MINI_HISTORY_LIMIT = '10';

export function ExerciseHistorySheet({
  exercise,
  currentDate,
  unit,
  timeUnit,
  onOpenAnalysis,
  onClose,
}: {
  exercise: ExerciseRecord;
  currentDate: string;
  unit: WeightUnit;
  timeUnit: TimeUnit;
  onOpenAnalysis?: (exerciseId: string) => void;
  onClose: () => void;
}) {
  const revision = useAtomValue(journalRevisionAtom);
  const params = useMemo(
    () => ({
      exercise_id: exercise.id,
      completion: 'all',
      limit: MINI_HISTORY_LIMIT,
    }),
    [exercise.id],
  );
  const resource = useViewResource(historyPageResource, params, {
    revision,
    fallback: EMPTY_HISTORY_PAGE,
    errorMessage: '過去の履歴を読み込めませんでした。',
    logLabel: '種目の直近履歴の取得に失敗しました',
  });

  const sessions = useMemo(() => {
    const setsByLink = groupBy(
      resource.data.sets,
      (set) => set.workout_exercise_id,
    );
    const linksBySession = groupBy(
      resource.data.workout_exercises,
      (link) => link.session_id,
    );

    return resource.data.workouts
      .filter((workout) => workout.local_date !== currentDate)
      .map((workout) => {
        const links = (linksBySession.get(workout.id) ?? []).filter(
          (link) => link.exercise_id === exercise.id,
        );
        const notes = links
          .map((link) => link.notes.trim())
          .filter(Boolean)
          .join('\n');
        const sets: SetData[] = links.flatMap((link) =>
          (setsByLink.get(link.id) ?? []).sort(
            (a, b) => a.set_index - b.set_index,
          ),
        );

        return {
          date: workout.local_date,
          linkNotes: notes,
          sets,
        };
      })
      .filter((entry) => entry.sets.length > 0 || entry.linkNotes.length > 0);
  }, [currentDate, exercise.id, resource.data]);

  return (
    <BottomSheet
      title={`${exercise.name}の履歴`}
      closeLabel="閉じる"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 text-xs text-app-ink/55">
            {exercise.muscle_group} · {equipmentNames[exercise.equipment]}
            {exercise.setting_note.trim()
              ? ` · 設定: ${exercise.setting_note}`
              : ''}
          </p>
          {onOpenAnalysis && (
            <Button
              rounded
              inline
              clear
              className="h-8! shrink-0 gap-0.5 px-2! text-xs! font-semibold!"
              colors={{ textIos: 'text-app-action' }}
              onClick={() => {
                onClose();
                onOpenAnalysis(exercise.id);
              }}
            >
              <span>推移グラフを見る</span>
              <ChevronIcon direction="right" className="size-3.5" />
            </Button>
          )}
        </div>

        {resource.error && (
          <RetryAlert message={resource.error} onRetry={resource.reload} />
        )}

        {!resource.loaded && !resource.error ? (
          <InlineListSkeleton rows={3} label="履歴を読み込んでいます…" />
        ) : sessions.length === 0 ? (
          <p className="py-6 text-center text-sm text-app-ink/55">
            過去の記録はまだありません。
          </p>
        ) : (
          <div className="max-h-[56dvh] divide-y divide-app-ink/10 overflow-y-auto pr-0.5">
            {sessions.map((session) => (
              <section key={session.date} className="py-3 first:pt-0 last:pb-0">
                <h3 className="m-0 mb-1.5 text-sm font-semibold text-app-ink tabular-nums">
                  {dateLabel(session.date)}
                </h3>
                {session.linkNotes && (
                  <p className="m-0 mb-2 text-xs leading-relaxed whitespace-pre-wrap text-app-ink/65 wrap-anywhere">
                    {session.linkNotes}
                  </p>
                )}
                <ol className="m-0 list-none space-y-1.5 p-0">
                  {session.sets.map((set, index) => (
                    <li
                      key={set.id}
                      className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-1.5 text-sm"
                    >
                      <span className="text-xs leading-5 text-app-ink/45 tabular-nums">
                        {index + 1}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="font-medium text-app-ink tabular-nums">
                            {formatSetSummary(set, exercise, {
                              unit,
                              timeUnit,
                            })}
                          </span>
                          {set.set_type !== SET_TYPES.NORMAL && (
                            <span className="text-xs text-app-ink/55">
                              {SET_TYPE_LABELS[set.set_type].badge}
                            </span>
                          )}
                          {set.rir !== null && (
                            <span className="text-xs text-app-ink/55">
                              RIR {set.rir}
                            </span>
                          )}
                          {!set.is_completed && (
                            <span className="text-xs text-amber-700 dark:text-amber-300">
                              入力途中
                            </span>
                          )}
                        </div>
                        {set.notes.trim() && (
                          <p className="m-0 mt-0.5 text-xs leading-relaxed whitespace-pre-wrap text-app-ink/60 wrap-anywhere">
                            {set.notes}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
