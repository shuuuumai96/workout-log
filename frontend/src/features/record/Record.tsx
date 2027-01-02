import { Button } from 'konsta/react';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { DEFAULT_REST_SECONDS } from '../../../../shared/domain';
import { missingSetInput } from '../../../../shared/exerciseRules';
import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import { readSupersetPairs } from '../../../../shared/superset';
import { ArrowIcon } from '../../components/Icons';
import { RecordBodySkeleton } from '../../components/LoadingSkeleton';
import { RetryAlert } from '../../components/RetryAlert';
import {
  applyTemplateToDate,
  dayContextsAtom,
  dayLoadErrorsAtom,
  ensureExerciseContextAtom,
  ensureRecordDayAtom,
  journalDataAtom,
  journalRevisionAtom,
  loadedRecordDaysAtom,
  loadingRecordDaysAtom,
  recordPreviewAtom,
  scheduleIdleTask,
  showUndoToastAtom,
  stageRecordAtom,
  updateRecordAtom,
  updateSetAtom,
  updateWorkoutNotesAtom,
  type UpdateJournal,
  type UpdateSet,
} from '../../journal';
import { dateLabel, shiftDate } from '../../lib/dates';
import {
  readTimeUnit,
  readWeightUnit,
  writeTimeUnit,
  writeWeightUnit,
} from '../../lib/inputPreferences';
import { triggerHaptic } from '../../lib/nativeBridge';
import { useSwipePaging } from '../../lib/useSwipePaging';
import { groupRecordDisplayBlocks } from './displayBlocks';
import { RecordControls, type RecordTimerProps } from './RecordControls';
import { RecordDayFooter } from './RecordDayFooter';
import {
  RecordEditorContext,
  type ActiveRecordSheet,
} from './RecordEditorContext';
import { RecordEmptyState, RecordLoadErrorState } from './RecordEmptyState';
import { RecordExerciseList } from './RecordExerciseList';
import { RecordSheetHost } from './RecordSheetHost';
import {
  indexScopedRecordDay,
  recordDay,
  type RecordExercise,
} from './recordDay';
import {
  appendSetToLink,
  captureWorkoutExerciseSnapshot,
  captureWorkoutSessionSnapshot,
  deleteSetFromDraft,
  deleteWorkoutExercise,
  deleteWorkoutSession,
  restoreDeletedSet,
  restoreDeletedWorkoutExercise,
  restoreDeletedWorkoutSession,
  updateExerciseRestSeconds,
  type DeletedWorkoutExerciseSnapshot,
  type DeletedWorkoutSessionSnapshot,
} from './recordMutations';
import {
  WEIGHT_UNITS,
  type TimeUnit,
  type WeightUnit,
} from './setPresentation';
import { useFlipList } from './useFlipList';
import { useRecordTransition } from './useRecordTransition';

const SessionSummary = lazy(() =>
  import('./SessionSummary').then((module) => ({
    default: module.SessionSummary,
  })),
);

const RECORD_PATH = '/record';
const EXERCISE_HASH_PREFIX = '#exercise-';
const RECORD_SWIPE_IGNORE =
  '.set-swipe-content, .unit-switch, .time-unit-switch, .timer-notifications, .item-menu';
const PANEL_FALLBACK = <RecordBodySkeleton label="記録を読み込んでいます…" />;

export default function Record({
  date,
  visible = true,
  onDateChange,
  onPickExercise,
  onOpenExerciseAnalysis,
  renderTimer,
  renderMenuBoard,
}: {
  date: string;
  visible?: boolean;
  onDateChange: (date: string) => void;
  onPickExercise: () => void;
  onOpenExerciseAnalysis?: (exerciseId: string) => void;
  renderTimer?: (props: RecordTimerProps) => ReactNode;
  renderMenuBoard?: (props: {
    date: string;
    onApplied: (firstLinkId: string) => void;
    onClose: () => void;
  }) => ReactNode;
}) {
  const revision = useAtomValue(journalRevisionAtom);
  const ensureDay = useSetAtom(ensureRecordDayAtom);
  const ensureExerciseContext = useSetAtom(ensureExerciseContextAtom);
  // 対象日だけに購読を絞り、前日プリフェッチなど他日の読込状態変化で表示中の記録画面を再描画しない。
  const dayContextAtom = useMemo(
    () => atom((get) => get(dayContextsAtom).get(date)),
    [date],
  );
  const dayLoadErrorAtom = useMemo(
    () => atom((get) => get(dayLoadErrorsAtom).get(date)),
    [date],
  );
  const dayLoadedAtom = useMemo(
    () => atom((get) => get(loadedRecordDaysAtom).has(date)),
    [date],
  );
  const dayLoadingAtom = useMemo(
    () => atom((get) => get(loadingRecordDaysAtom).has(date)),
    [date],
  );
  const dayContext = useAtomValue(dayContextAtom);
  const dayLoadError = useAtomValue(dayLoadErrorAtom);
  const isDayLoaded = useAtomValue(dayLoadedAtom);
  const isDayLoading = useAtomValue(dayLoadingAtom);

  const dayDataAtom = useMemo(
    () =>
      atom((get) => {
        const preview = get(recordPreviewAtom);

        if (preview?.date === date) {
          return preview;
        }

        const data = get(journalDataAtom);

        return { data, historySource: data };
      }),
    [date],
  );
  const { data, historySource } = useAtomValue(dayDataAtom);
  const changeRecord = useSetAtom(updateRecordAtom);
  const stageRecord = useSetAtom(stageRecordAtom);
  const changeSet = useSetAtom(updateSetAtom);
  const changeWorkoutNotes = useSetAtom(updateWorkoutNotesAtom);
  const showUndoToast = useSetAtom(showUndoToastAtom);
  const update = useCallback<UpdateJournal>(
    (change) => changeRecord(date, change),
    [date, changeRecord],
  );

  const [summary, setSummary] = useState(false);
  const [activeSheet, setActiveSheet] = useState<ActiveRecordSheet | null>(
    null,
  );
  const [templateFeedback, setTemplateFeedback] = useState('');
  const [autoStartTrigger, setAutoStartTrigger] = useState<{
    id: number;
    seconds: number;
  } | null>(null);
  const [unit, setUnitState] = useState<WeightUnit>(readWeightUnit);
  const [timeUnit, setTimeUnitState] = useState<TimeUnit>(readTimeUnit);
  const [activeLinkId, setActiveLinkId] = useState<string | null>(null);
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [swipedSetId, setSwipedSetId] = useState<string | null>(null);

  const openSheet = useCallback((sheet: ActiveRecordSheet) => {
    setActiveSheet(sheet);
  }, []);
  const closeSheet = useCallback(() => {
    setActiveSheet(null);
  }, []);

  const setUnit = useCallback((next: WeightUnit) => {
    setUnitState(next);
    writeWeightUnit(next);
  }, []);

  const setTimeUnit = useCallback((next: TimeUnit) => {
    setTimeUnitState(next);
    writeTimeUnit(next);
  }, []);

  const autoStartIdRef = useRef(0);
  const entriesRef = useRef<readonly RecordExercise[]>([]);
  const viewContentRef = useRef<HTMLDivElement>(null);
  const previousEntriesRef = useRef<readonly RecordExercise[] | undefined>(
    undefined,
  );

  const updateSet = useCallback<UpdateSet>(
    (set, values, exercise) => {
      const wasCompleted = set.is_completed;
      const nowCompleted =
        missingSetInput({ ...set, ...values }, exercise) === undefined;

      changeSet(date, set, values, exercise);
      if (!wasCompleted && nowCompleted) {
        triggerHaptic('light');
        const entry = entriesRef.current.find(
          (item) => item.link.id === set.workout_exercise_id,
        );

        autoStartIdRef.current += 1;
        setAutoStartTrigger({
          id: autoStartIdRef.current,
          seconds: entry?.link.rest_seconds ?? DEFAULT_REST_SECONDS,
        });
      }
    },
    [date, changeSet],
  );

  const copySet = useCallback(
    (linkId: string, nextSetIndex: number, source?: SetData) => {
      update((draft) => {
        appendSetToLink(draft, linkId, nextSetIndex, source);
      });
    },
    [update],
  );

  const handleDeleteSet = useCallback(
    (set: SetData, exercise: ExerciseRecord) => {
      triggerHaptic('medium');
      const deletedDate = date;
      let snapshot: SetData | null = null;

      update((draft) => {
        const target = draft.sets.find((row) => row.id === set.id);

        if (!target) {
          return;
        }

        snapshot = { ...target };
        deleteSetFromDraft(draft, target.id);
      });

      if (!snapshot) {
        return;
      }

      const restored = snapshot;

      showUndoToast({
        message: `${exercise.name}のセットを削除しました`,
        onUndo: () => {
          triggerHaptic('selection');
          changeRecord(deletedDate, (draft) => {
            restoreDeletedSet(draft, restored);
          });
        },
      });
    },
    [date, update, changeRecord, showUndoToast],
  );

  const handleDeleteExercise = useCallback(
    (linkId: string) => {
      const entry = entriesRef.current.find((item) => item.link.id === linkId);

      if (!entry) {
        return;
      }

      const panelTitle = entry.occurrenceLabel
        ? `${entry.exercise.name}（${entry.occurrenceLabel}）`
        : entry.exercise.name;
      const deletedDate = date;
      let snapshot: DeletedWorkoutExerciseSnapshot | null = null;

      triggerHaptic('medium');
      update((draft) => {
        snapshot = captureWorkoutExerciseSnapshot(draft, linkId);
        if (snapshot) {
          deleteWorkoutExercise(draft, linkId);
        }
      });

      if (!snapshot) {
        return;
      }

      const captured = snapshot;

      showUndoToast({
        message: `${panelTitle}を削除しました`,
        onUndo: () => {
          triggerHaptic('selection');
          changeRecord(deletedDate, (draft) => {
            restoreDeletedWorkoutExercise(draft, captured);
          });
        },
      });
    },
    [date, update, changeRecord, showUndoToast],
  );

  const editorContextValue = useMemo(
    () => ({
      meta: {
        unit,
        timeUnit,
        factor: WEIGHT_UNITS[unit].factor,
      },
      actions: {
        update,
        updateSet,
        copySet,
        deleteSet: handleDeleteSet,
        deleteExercise: handleDeleteExercise,
        setActiveSetId,
        setSwipedSetId,
        openSheet,
        closeSheet,
      },
    }),
    [
      unit,
      timeUnit,
      update,
      updateSet,
      copySet,
      handleDeleteSet,
      handleDeleteExercise,
      openSheet,
      closeSheet,
    ],
  );

  const { hash, pathname } = useLocation();
  const activateLink = useCallback((linkId: string) => {
    setActiveLinkId(linkId);
  }, []);

  useEffect(() => {
    if (!visible) {
      return;
    }

    void ensureDay(date);

    return scheduleIdleTask(() => {
      void ensureDay(shiftDate(date, -1));
    });
  }, [date, revision, visible, ensureDay]);

  const dayIndex = useMemo(
    () =>
      visible
        ? indexScopedRecordDay(historySource, date, dayContext?.previous)
        : undefined,
    [visible, historySource, date, dayContext],
  );
  const { workout, entries } = useMemo(() => {
    if (!dayIndex) {
      return { workout: undefined, entries: [] as RecordExercise[] };
    }

    const next = recordDay(
      dayIndex,
      data.sets,
      data.workouts,
      previousEntriesRef.current,
    );

    previousEntriesRef.current = next.entries;

    return next;
  }, [dayIndex, data.sets, data.workouts]);

  useEffect(() => {
    if (!visible) {
      return;
    }

    for (const entry of entries) {
      if (!dayContext?.previous.has(entry.exercise.id)) {
        void ensureExerciseContext({ date, exerciseId: entry.exercise.id });
      }
    }
  }, [visible, date, entries, dayContext, ensureExerciseContext]);

  entriesRef.current = entries;

  const completeCount = entries.reduce(
    (sum, entry) => sum + entry.completeCount,
    0,
  );
  const hasExercises = entries.length > 0;
  const initialDayLoading =
    isDayLoading && !isDayLoaded && !hasExercises && !workout;
  const hasCardio = entries.some(
    ({ exercise }) => exercise.tracking_type === 'cardio',
  );
  const hasStrength = entries.some(
    ({ exercise }) => exercise.tracking_type === 'strength',
  );
  const currentLinkId = entries.some(({ link }) => link.id === activeLinkId)
    ? activeLinkId
    : (
        entries.find(({ sets, completeCount: count }) => count < sets.length) ??
        entries[0]
      )?.link.id;
  const currentEntry = entries.find(({ link }) => link.id === currentLinkId);
  const expandedSetId =
    activeSheet?.kind === 'setDetail' ? activeSheet.setId : null;

  const currentRestLinkId = currentEntry?.link.id;
  const currentRestExerciseId = currentEntry?.exercise.id;
  const handleChangeExerciseRestSeconds = useCallback(
    (seconds: number) => {
      if (!currentRestLinkId || !currentRestExerciseId) {
        return;
      }

      update((draft) => {
        updateExerciseRestSeconds(
          draft,
          currentRestLinkId,
          currentRestExerciseId,
          seconds,
        );
      });
    },
    [currentRestLinkId, currentRestExerciseId, update],
  );

  const currentRestExerciseName = currentEntry?.exercise.name;
  const currentRestSeconds = currentEntry?.link.rest_seconds;
  const timerShown = !summary && hasExercises;
  const timerSlot = useMemo(
    () =>
      renderTimer?.({
        shown: timerShown,
        exerciseId: currentRestExerciseId,
        exerciseName: currentRestExerciseName,
        exerciseRestSeconds: currentRestSeconds,
        onChangeExerciseRestSeconds: handleChangeExerciseRestSeconds,
        autoStartTrigger,
      }),
    [
      renderTimer,
      timerShown,
      currentRestExerciseId,
      currentRestExerciseName,
      currentRestSeconds,
      handleChangeExerciseRestSeconds,
      autoStartTrigger,
    ],
  );
  const handleOpenMenuBoard = useCallback(() => {
    openSheet({ kind: 'menuBoard' });
  }, [openSheet]);
  const handleOpenMoveWorkout = useCallback(() => {
    openSheet({ kind: 'moveWorkout' });
  }, [openSheet]);
  const handleOpenSaveTemplate = useCallback(() => {
    setTemplateFeedback('');
    openSheet({ kind: 'saveTemplate' });
  }, [openSheet]);
  const workoutId = workout?.id;
  const handleChangeWorkoutNotes = useCallback(
    (notes: string) => {
      if (workoutId) {
        changeWorkoutNotes(date, workoutId, notes);
      }
    },
    [changeWorkoutNotes, date, workoutId],
  );

  const supersetPairs = useMemo(
    () => (workout ? readSupersetPairs(data.settings, workout.id) : []),
    [data.settings, workout],
  );
  const displayBlocks = useMemo(
    () => groupRecordDisplayBlocks(entries, supersetPairs),
    [entries, supersetPairs],
  );

  const jumpToExercise = useCallback((linkId: string) => {
    setActiveLinkId(linkId);
    const target = document.getElementById(`exercise-${linkId}`);

    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const exerciseOrderKey = entries.map(({ link }) => link.id).join(',');
  const exerciseFlip = useFlipList(exerciseOrderKey);
  const dateSwipe = useSwipePaging({
    onPrevious: () => onDateChange(shiftDate(date, -1)),
    onNext: () => onDateChange(shiftDate(date, 1)),
    enabled: !summary && activeSheet === null,
    ignoreSelector: RECORD_SWIPE_IGNORE,
  });
  const setViewContentElement = useCallback(
    (element: HTMLDivElement | null) => {
      viewContentRef.current = element;
      dateSwipe.surfaceRef.current = element;
    },
    [dateSwipe.surfaceRef],
  );

  useRecordTransition(viewContentRef, date, summary);

  const handleDeleteWorkout = useCallback(() => {
    if (!workout) {
      return;
    }

    const targetWorkoutId = workout.id;
    const deletedDate = date;
    let snapshot: DeletedWorkoutSessionSnapshot | null = null;

    triggerHaptic('medium');
    update((draft) => {
      snapshot = captureWorkoutSessionSnapshot(draft, targetWorkoutId);
      if (snapshot) {
        deleteWorkoutSession(draft, targetWorkoutId);
      }
    });

    if (!snapshot) {
      return;
    }

    const captured = snapshot;

    showUndoToast({
      message: `${dateLabel(deletedDate)}の記録を削除しました`,
      onUndo: () => {
        triggerHaptic('selection');
        changeRecord(deletedDate, (draft) => {
          restoreDeletedWorkoutSession(draft, captured);
        });
      },
    });
  }, [workout, date, update, changeRecord, showUndoToast]);

  useEffect(() => {
    setActiveLinkId(
      hash.startsWith(EXERCISE_HASH_PREFIX)
        ? hash.slice(EXERCISE_HASH_PREFIX.length)
        : null,
    );
    setActiveSetId(null);
    setActiveSheet(null);
  }, [date, hash]);

  const showLoadError = Boolean(dayLoadError && !isDayLoaded && !workout);

  return (
    <RecordEditorContext value={editorContextValue}>
      <div
        className="record-page touch-pan-y touch-pinch-zoom"
        {...dateSwipe.handlers}
      >
        <RecordControls
          date={date}
          onDateChange={onDateChange}
          onPickExercise={onPickExercise}
          shown={!summary}
          recordVisible={visible && pathname === RECORD_PATH}
          exerciseCount={entries.length}
          completeCount={completeCount}
          hasStrength={hasStrength}
          hasCardio={hasCardio}
          unit={unit}
          timeUnit={timeUnit}
          setUnit={setUnit}
          setTimeUnit={setTimeUnit}
          onOpenMenuBoard={renderMenuBoard ? handleOpenMenuBoard : undefined}
          hasWorkout={Boolean(workout)}
          onMoveWorkout={workout ? handleOpenMoveWorkout : undefined}
          onSaveTemplate={workout ? handleOpenSaveTemplate : undefined}
          onDeleteWorkout={workout ? handleDeleteWorkout : undefined}
          timerSlot={timerSlot}
        />
        {visible && (
          <div ref={setViewContentElement} className="record-view-content">
            {summary ? (
              <Suspense fallback={PANEL_FALLBACK}>
                <SessionSummary
                  entries={entries}
                  date={date}
                  onBack={() => setSummary(false)}
                  unit={unit}
                  timeUnit={timeUnit}
                />
              </Suspense>
            ) : (
              <>
                {templateFeedback && (
                  <p
                    role="status"
                    className="my-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    {templateFeedback}
                  </p>
                )}
                {dayLoadError && (hasExercises || workout || isDayLoaded) && (
                  <RetryAlert
                    message={dayLoadError}
                    onRetry={() => void ensureDay(date)}
                  />
                )}
                {initialDayLoading ? (
                  PANEL_FALLBACK
                ) : !hasExercises ? (
                  showLoadError ? (
                    <RecordLoadErrorState
                      error={dayLoadError!}
                      onRetry={() => void ensureDay(date)}
                      onPickExercise={onPickExercise}
                    />
                  ) : (
                    <RecordEmptyState
                      templates={data.workout_templates}
                      templateExercises={data.template_exercises}
                      exercises={data.exercises}
                      onPickExercise={onPickExercise}
                      onApplyTemplate={(templateId) => {
                        let firstLinkId: string | undefined;

                        stageRecord(date, (draft) => {
                          firstLinkId = applyTemplateToDate(
                            draft,
                            templateId,
                            date,
                          );
                        });
                        if (firstLinkId) {
                          setActiveLinkId(firstLinkId);
                        }
                      }}
                    />
                  )
                ) : null}
                <RecordExerciseList
                  containerRef={exerciseFlip.containerRef}
                  displayBlocks={displayBlocks}
                  entries={entries}
                  workout={workout}
                  supersetPairs={supersetPairs}
                  currentLinkId={currentLinkId ?? undefined}
                  activeSetId={activeSetId}
                  expandedSetId={expandedSetId}
                  swipedSetId={swipedSetId}
                  onActivateLink={activateLink}
                  onBeforeReorder={exerciseFlip.capture}
                  onJumpToExercise={jumpToExercise}
                />
                {hasExercises && (
                  <Button
                    rounded
                    large
                    inline
                    clear
                    className="add-exercise-bottom my-2 h-12! w-full!"
                    onClick={onPickExercise}
                  >
                    <span aria-hidden="true">＋</span>種目を追加
                  </Button>
                )}
                {completeCount > 0 && (
                  <Button
                    rounded
                    large
                    inline
                    clear
                    className="session-finish mt-4 h-12! w-full! gap-1.5"
                    onClick={() => setSummary(true)}
                  >
                    <span>成果を見る</span>
                    <ArrowIcon direction="right" className="size-4" />
                  </Button>
                )}
                {workout && (
                  <RecordDayFooter
                    workout={workout}
                    onChangeNotes={handleChangeWorkoutNotes}
                  />
                )}
                <RecordSheetHost
                  activeSheet={activeSheet}
                  date={date}
                  data={data}
                  workout={workout}
                  entries={entries}
                  lastUsed={dayContext?.lastUsed ?? {}}
                  unit={unit}
                  timeUnit={timeUnit}
                  update={update}
                  updateSet={updateSet}
                  onDateChange={onDateChange}
                  onActivateLink={setActiveLinkId}
                  onOpenExerciseAnalysis={onOpenExerciseAnalysis}
                  onTemplateSaved={(name) =>
                    setTemplateFeedback(
                      `テンプレート「${name}」を保存しました。`,
                    )
                  }
                  renderMenuBoard={renderMenuBoard}
                  onClose={closeSheet}
                />
              </>
            )}
          </div>
        )}
      </div>
    </RecordEditorContext>
  );
}
