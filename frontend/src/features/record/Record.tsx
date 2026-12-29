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
import { BottomSheet } from '../../components/BottomSheet';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ArrowIcon } from '../../components/Icons';
import { RetryAlert } from '../../components/RetryAlert';
import { UndoToast } from '../../components/UndoToast';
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
  saveSessionAsTemplate,
  scheduleIdleTask,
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
import { PlateCalculatorSheet } from './PlateCalculatorSheet';
import { RecordControls, type RecordTimerProps } from './RecordControls';
import { RecordDayFooter } from './RecordDayFooter';
import { RecordEditorContext } from './RecordEditorContext';
import { RecordEmptyState, RecordLoadErrorState } from './RecordEmptyState';
import { RecordExerciseList } from './RecordExerciseList';
import { SetDetailSheet } from './SetDetailSheet';
import {
  indexScopedRecordDay,
  recordDay,
  type RecordExercise,
} from './recordDay';
import {
  appendSetToLink,
  deleteSetFromDraft,
  deleteWorkoutSession,
  restoreDeletedSet,
  updateExerciseRestSeconds,
} from './recordMutations';
import {
  WEIGHT_UNITS,
  type TimeUnit,
  type WeightUnit,
} from './setPresentation';
import { useFlipList } from './useFlipList';
import { useRecordTransition } from './useRecordTransition';

const MoveWorkoutSheet = lazy(() =>
  import('./MoveWorkoutSheet').then((module) => ({
    default: module.MoveWorkoutSheet,
  })),
);
const SaveTemplateSheet = lazy(() =>
  import('./SaveTemplateSheet').then((module) => ({
    default: module.SaveTemplateSheet,
  })),
);
const SessionSummary = lazy(() =>
  import('./SessionSummary').then((module) => ({
    default: module.SessionSummary,
  })),
);

const RECORD_PATH = '/record';
const EXERCISE_HASH_PREFIX = '#exercise-';
const RECORD_SWIPE_IGNORE =
  '.set-swipe-content, .unit-switch, .time-unit-switch, .timer-notifications, .item-menu';
const PANEL_FALLBACK = (
  <p className="py-8 text-center text-app-ink/55" role="status">
    読み込み中…
  </p>
);

function findSetContext(
  entries: readonly RecordExercise[],
  setId: string | null,
) {
  if (!setId) {
    return null;
  }

  for (const entry of entries) {
    const index = entry.sets.findIndex((row) => row.id === setId);

    if (index >= 0) {
      const lastSet = entry.sets.at(-1);

      return {
        entry,
        set: entry.sets[index],
        index,
        nextSetIndex: (lastSet?.set_index ?? -1) + 1,
      };
    }
  }

  return null;
}

export default function Record({
  date,
  visible = true,
  onDateChange,
  onPickExercise,
  renderTimer,
  renderMenuBoard,
}: {
  date: string;
  visible?: boolean;
  onDateChange: (date: string) => void;
  onPickExercise: () => void;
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
  const dayContexts = useAtomValue(dayContextsAtom);
  const dayLoadErrors = useAtomValue(dayLoadErrorsAtom);
  const loadedDays = useAtomValue(loadedRecordDaysAtom);
  const loadingDays = useAtomValue(loadingRecordDaysAtom);
  const dayLoadError = dayLoadErrors.get(date);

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
  const update = useCallback<UpdateJournal>(
    (change) => changeRecord(date, change),
    [date, changeRecord],
  );

  const [summary, setSummary] = useState(false);
  const [moving, setMoving] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [deletingWorkout, setDeletingWorkout] = useState(false);
  const [deletedSet, setDeletedSet] = useState<{
    set: SetData;
    exerciseName: string;
  } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [templateFeedback, setTemplateFeedback] = useState('');
  const [autoStartTrigger, setAutoStartTrigger] = useState<{
    id: number;
    seconds: number;
  } | null>(null);
  const [unit, setUnitState] = useState<WeightUnit>(readWeightUnit);
  const [timeUnit, setTimeUnitState] = useState<TimeUnit>(readTimeUnit);
  const [activeLinkId, setActiveLinkId] = useState<string | null>(null);
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const [expandedSetId, setExpandedSetId] = useState<string | null>(null);
  const [swipedSetId, setSwipedSetId] = useState<string | null>(null);
  const [plateCalcSetId, setPlateCalcSetId] = useState<string | null>(null);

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
      const snapshot = { ...set };

      update((draft) => {
        deleteSetFromDraft(draft, snapshot.id);
      });
      setDeletedSet({ set: snapshot, exerciseName: exercise.name });
    },
    [update],
  );

  const handleUndoDeleteSet = useCallback(() => {
    if (!deletedSet) {
      return;
    }

    triggerHaptic('selection');
    const restored = deletedSet.set;

    update((draft) => {
      restoreDeletedSet(draft, restored);
    });
    setDeletedSet(null);
  }, [deletedSet, update]);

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
        setActiveSetId,
        setExpandedSetId,
        setSwipedSetId,
        openPlateCalc: setPlateCalcSetId,
      },
    }),
    [unit, timeUnit, update, updateSet, copySet, handleDeleteSet],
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

  const dayContext = dayContexts.get(date);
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
    loadingDays.has(date) && !loadedDays.has(date) && !hasExercises && !workout;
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
  const expandedSetContext = useMemo(
    () => findSetContext(entries, expandedSetId),
    [entries, expandedSetId],
  );
  const plateCalcContext = useMemo(
    () => findSetContext(entries, plateCalcSetId),
    [entries, plateCalcSetId],
  );

  const handleChangeExerciseRestSeconds = useCallback(
    (seconds: number) => {
      if (!currentEntry) {
        return;
      }

      const targetLinkId = currentEntry.link.id;
      const targetExerciseId = currentEntry.exercise.id;

      update((draft) => {
        updateExerciseRestSeconds(
          draft,
          targetLinkId,
          targetExerciseId,
          seconds,
        );
      });
    },
    [currentEntry, update],
  );

  const timerSlot = renderTimer?.({
    shown: !summary && hasExercises,
    exerciseId: currentEntry?.exercise.id,
    exerciseName: currentEntry?.exercise.name,
    exerciseRestSeconds: currentEntry?.link.rest_seconds,
    onChangeExerciseRestSeconds: handleChangeExerciseRestSeconds,
    autoStartTrigger,
  });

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
    enabled:
      !summary &&
      !moving &&
      !savingTemplate &&
      !menuOpen &&
      !expandedSetContext &&
      !plateCalcContext,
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

  useEffect(() => {
    setActiveLinkId(
      hash.startsWith(EXERCISE_HASH_PREFIX)
        ? hash.slice(EXERCISE_HASH_PREFIX.length)
        : null,
    );
    setActiveSetId(null);
    setExpandedSetId(null);
    setPlateCalcSetId(null);
    setDeletedSet(null);
  }, [date, hash]);

  const showLoadError = Boolean(
    dayLoadError && !loadedDays.has(date) && !workout,
  );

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
          onOpenMenuBoard={
            renderMenuBoard ? () => setMenuOpen(true) : undefined
          }
          hasWorkout={Boolean(workout)}
          onMoveWorkout={workout ? () => setMoving(true) : undefined}
          onSaveTemplate={
            workout
              ? () => {
                  setTemplateFeedback('');
                  setSavingTemplate(true);
                }
              : undefined
          }
          onDeleteWorkout={workout ? () => setDeletingWorkout(true) : undefined}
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
                {menuOpen && renderMenuBoard && (
                  <BottomSheet
                    title="メニュー表"
                    closeLabel="閉じる"
                    onClose={() => setMenuOpen(false)}
                  >
                    {renderMenuBoard({
                      date,
                      onApplied: (firstLinkId) => {
                        setMenuOpen(false);
                        setActiveLinkId(firstLinkId);
                      },
                      onClose: () => setMenuOpen(false),
                    })}
                  </BottomSheet>
                )}
                {moving && workout && (
                  <Suspense fallback={null}>
                    <MoveWorkoutSheet
                      data={data}
                      workout={workout}
                      update={update}
                      onMoved={onDateChange}
                      onClose={() => setMoving(false)}
                    />
                  </Suspense>
                )}
                {savingTemplate && workout && (
                  <Suspense fallback={null}>
                    <SaveTemplateSheet
                      defaultName={`${dateLabel(date)}のメニュー`}
                      exerciseCount={entries.length}
                      onSave={(name, description) => {
                        update((draft) => {
                          saveSessionAsTemplate(
                            draft,
                            workout.id,
                            name,
                            description,
                          );
                        });
                        setSavingTemplate(false);
                        setTemplateFeedback(
                          `テンプレート「${name}」を保存しました。`,
                        );
                      }}
                      onClose={() => setSavingTemplate(false)}
                    />
                  </Suspense>
                )}
                {templateFeedback && (
                  <p
                    role="status"
                    className="my-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    {templateFeedback}
                  </p>
                )}
                {dayLoadError &&
                  (hasExercises || workout || loadedDays.has(date)) && (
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
                    onChangeNotes={(notes) =>
                      changeWorkoutNotes(date, workout.id, notes)
                    }
                  />
                )}
                {expandedSetContext && (
                  <SetDetailSheet
                    exercise={expandedSetContext.entry.exercise}
                    set={expandedSetContext.set}
                    previous={
                      expandedSetContext.entry.previousSets[
                        expandedSetContext.index
                      ]
                    }
                    index={expandedSetContext.index}
                    count={expandedSetContext.entry.sets.length}
                    nextSetIndex={expandedSetContext.nextSetIndex}
                    bestKinds={
                      expandedSetContext.entry.bestKindsBySetId.get(
                        expandedSetContext.set.id,
                      ) ?? []
                    }
                    onClose={() => setExpandedSetId(null)}
                  />
                )}
                {plateCalcContext && (
                  <PlateCalculatorSheet
                    weightKg={plateCalcContext.set.weight_kg}
                    unit={unit}
                    onApplyWeightKg={(weightKg) =>
                      updateSet(
                        plateCalcContext.set,
                        { weight_kg: weightKg },
                        plateCalcContext.entry.exercise,
                      )
                    }
                    onClose={() => setPlateCalcSetId(null)}
                  />
                )}
                {deletingWorkout && workout && (
                  <ConfirmSheet
                    title="この日の記録を削除"
                    message={`${dateLabel(date)}の種目・セット・メモをすべて削除します。`}
                    confirmLabel="削除する"
                    onConfirm={() => {
                      update((draft) => {
                        deleteWorkoutSession(draft, workout.id);
                      });
                    }}
                    onClose={() => setDeletingWorkout(false)}
                  />
                )}
                {deletedSet && (
                  <UndoToast
                    key={deletedSet.set.id}
                    message={`${deletedSet.exerciseName}のセットを削除しました`}
                    onUndo={handleUndoDeleteSet}
                    onDismiss={() => setDeletedSet(null)}
                  />
                )}
              </>
            )}
          </div>
        )}
      </div>
    </RecordEditorContext>
  );
}
