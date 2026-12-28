import { Button } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppState } from '../../../../shared/schemas';
import {
  ensureRecordDayAtom,
  fetchWorkoutCalendar,
  loadedRecordDaysAtom,
  loadingRecordDaysAtom,
  type UpdateJournal,
} from '../../journal';
import { BottomSheet } from '../../components/BottomSheet';
import { dateLabel } from '../../lib/dates';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import { moveWorkout } from './moveWorkout';
import { DateCalendar } from './DateCalendar';

export function MoveWorkoutSheet({
  data,
  workout,
  update,
  onMoved,
  onClose,
}: {
  data: AppState;
  workout: AppState['workouts'][number];
  update: UpdateJournal;
  onMoved: (date: string) => void;
  onClose: () => void;
}) {
  const ensureDay = useSetAtom(ensureRecordDayAtom);
  const loadedDays = useAtomValue(loadedRecordDaysAtom);
  const loadingDays = useAtomValue(loadingRecordDaysAtom);
  const [date, setDate] = useState(workout.local_date);
  const [error, setError] = useState('');
  const [serverRecordedDates, setServerRecordedDates] = useState<string[]>(() =>
    data.workouts.map((row) => row.local_date),
  );
  const loadedMonthsRef = useRef(new Set<string>());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadCalendarMonth = useCallback((targetMonth: string) => {
    if (loadedMonthsRef.current.has(targetMonth)) {
      return;
    }

    loadedMonthsRef.current.add(targetMonth);
    void fetchWorkoutCalendar(targetMonth)
      .then((calendar) => {
        if (!mountedRef.current) {
          return;
        }

        setServerRecordedDates((current) => [
          ...new Set([...current, ...calendar.recordedDates]),
        ]);
      })
      .catch((error) => {
        loadedMonthsRef.current.delete(targetMonth);
        logClassifiedError(
          '移動先カレンダーの記録日取得に失敗しました',
          error,
          isExpectedRequestError,
        );
      });
  }, []);

  useEffect(() => {
    loadCalendarMonth(workout.local_date.slice(0, 7));
  }, [workout.local_date, loadCalendarMonth]);

  useEffect(() => {
    if (date !== workout.local_date && !loadedDays.has(date)) {
      void ensureDay(date);
    }
  }, [date, workout.local_date, loadedDays, ensureDay]);

  const targetLoading =
    date !== workout.local_date &&
    serverRecordedDates.includes(date) &&
    !loadedDays.has(date) &&
    loadingDays.has(date);

  const target = data.workouts.find(
    (row) => row.local_date === date && row.id !== workout.id,
  );
  const links = data.workout_exercises.filter(
    (row) => row.session_id === target?.id,
  );
  const linkIds = new Set(links.map((link) => link.id));
  const setCount =
    links.length &&
    data.sets.reduce(
      (count, row) => count + Number(linkIds.has(row.workout_exercise_id)),
      0,
    );

  return (
    <BottomSheet title="記録日を変更" onClose={onClose}>
      <div className="grid gap-5">
        <p className="m-0! text-sm text-app-ink/60">
          {dateLabel(workout.local_date)}の全種目・セット・メモを移動します。
        </p>
        <DateCalendar
          value={date}
          recordedDates={serverRecordedDates}
          onMonthChange={loadCalendarMonth}
          onChange={(value) => {
            setDate(value);
            setError('');
          }}
        />
        {target && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950 p-4 text-sm text-amber-900 dark:text-amber-300">
            <h3>移動先に記録があります</h3>
            <p>
              {dateLabel(date)}：{links.length}種目・{setCount}セット
            </p>
            <p className="mb-0!">
              既存の記録を残して統合します。同じ種目はセットを末尾に追加し、両日のメモも残します。
            </p>
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="m-0! text-sm text-red-700 dark:text-red-300"
          >
            {error}
          </p>
        )}
        <Button
          rounded
          large
          disabled={!date || date === workout.local_date || targetLoading}
          onClick={() => {
            try {
              update((draft) => moveWorkout(draft, workout.id, date));
              onClose();
              onMoved(date);
            } catch (e) {
              setError(
                e instanceof Error ? e.message : '日付を変更できませんでした。',
              );
            }
          }}
        >
          {target ? '既存の記録と統合して移動' : 'この日へ移動'}
        </Button>
      </div>
    </BottomSheet>
  );
}
