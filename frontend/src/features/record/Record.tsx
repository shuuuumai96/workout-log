import { Button, List, ListItem } from 'konsta/react';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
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
import { DEFAULT_REST_SECONDS } from '../../../../shared/domain';
import { missingSetInput } from '../../../../shared/exerciseRules';
import { writeExerciseRestSeconds } from '../../../../shared/exerciseRest';
import {
  clearSessionSupersets,
  findSupersetPartner,
  readSupersetPairs,
  toggleSupersetPair,
} from '../../../../shared/superset';
import { dateLabel, shiftDate } from '../../lib/dates';
import { BottomSheet } from '../../components/BottomSheet';
import { useSwipePaging } from '../../lib/useSwipePaging';
import { useFlipList } from './useFlipList';
import { RecordControls, type RecordTimerProps } from './RecordControls';
import { ExercisePanel } from './ExercisePanel';
import { useSetEditor, type TimeUnit, type WeightUnit } from './useSetEditor';
import {
  indexScopedRecordDay,
  recordDay,
  type RecordExercise,
} from './recordDay';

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
const DATE_SLIDE_OFFSET_PX = 36;
const DATE_SLIDE_DURATION_MS = 240;
const SUMMARY_OFFSET_PX = 32;
const SUMMARY_DURATION_MS = 240;
const REDUCED_FADE_DURATION_MS = 160;
const MOTION_EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const RECORD_SWIPE_IGNORE =
  '.set-swipe-content, .unit-switch, .time-unit-switch, .timer-notifications, .item-menu';
const PANEL_FALLBACK = (
  <p className="py-8 text-center text-app-ink/55" role="status">
    読み込み中…
  </p>
);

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
  const [menuOpen, setMenuOpen] = useState(false);
  const [templateFeedback, setTemplateFeedback] = useState('');
  const [autoStartTrigger, setAutoStartTrigger] = useState<{
    id: number;
    seconds: number;
  } | null>(null);
  const autoStartIdRef = useRef(0);
  const entriesRef = useRef<readonly RecordExercise[]>([]);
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
  const [unit, setUnit] = useState<WeightUnit>('kg');
  const [timeUnit, setTimeUnit] = useState<TimeUnit>('minutes');
  const viewContentRef = useRef<HTMLDivElement>(null);
  const previousDateRef = useRef(date);
  const previousSummaryRef = useRef(summary);
  const editing = useSetEditor(update, updateSet, unit, timeUnit);
  const { setActiveSetId } = editing.editor;
  const { hash, pathname } = useLocation();
  const [activeLinkId, setActiveLinkId] = useState<string | null>(null);
  const previousEntriesRef = useRef<readonly RecordExercise[] | undefined>(
    undefined,
  );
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
        entries.find(
          ({ sets, completeCount }) => completeCount < sets.length,
        ) ?? entries[0]
      )?.link.id;
  const currentEntry = entries.find(({ link }) => link.id === currentLinkId);
  const handleChangeExerciseRestSeconds = useCallback(
    (seconds: number) => {
      if (!currentEntry) {
        return;
      }

      const targetLinkId = currentEntry.link.id;
      const targetExerciseId = currentEntry.exercise.id;

      update((draft) => {
        const link = draft.workout_exercises.find(
          (row) => row.id === targetLinkId,
        );

        if (link) {
          link.rest_seconds = seconds;
        }

        writeExerciseRestSeconds(draft.settings, targetExerciseId, seconds);
      });
    },
    [currentEntry, update],
  );
  const timerContext = useMemo(
    () => ({
      exerciseId: currentEntry?.exercise.id,
      exerciseName: currentEntry?.exercise.name,
      exerciseRestSeconds: currentEntry?.link.rest_seconds,
      onChangeExerciseRestSeconds: handleChangeExerciseRestSeconds,
      autoStartTrigger,
    }),
    [currentEntry, handleChangeExerciseRestSeconds, autoStartTrigger],
  );
  const supersetPairs = useMemo(
    () => (workout ? readSupersetPairs(data.settings, workout.id) : []),
    [data.settings, workout],
  );
  const displayBlocks = useMemo(() => {
    const entryById = new Map(entries.map((entry) => [entry.link.id, entry]));
    const indexById = new Map(
      entries.map((entry, index) => [entry.link.id, index]),
    );
    const consumed = new Set<string>();
    const blocks: Array<
      | { kind: 'single'; entry: RecordExercise; index: number }
      | {
          kind: 'superset';
          pair: [
            { entry: RecordExercise; index: number },
            { entry: RecordExercise; index: number },
          ];
        }
    > = [];

    for (const [index, entry] of entries.entries()) {
      if (consumed.has(entry.link.id)) {
        continue;
      }

      const partnerId = findSupersetPartner(supersetPairs, entry.link.id);
      const partnerEntry = partnerId ? entryById.get(partnerId) : undefined;
      const partnerIndex = partnerId ? indexById.get(partnerId) : undefined;

      if (
        partnerEntry &&
        partnerIndex !== undefined &&
        !consumed.has(partnerEntry.link.id)
      ) {
        consumed.add(entry.link.id);
        consumed.add(partnerEntry.link.id);
        blocks.push({
          kind: 'superset',
          pair: [
            { entry, index },
            { entry: partnerEntry, index: partnerIndex },
          ],
        });
      } else {
        consumed.add(entry.link.id);
        blocks.push({ kind: 'single', entry, index });
      }
    }

    return blocks;
  }, [entries, supersetPairs]);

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
    enabled: !summary && !moving && !savingTemplate && !menuOpen,
    ignoreSelector: RECORD_SWIPE_IGNORE,
  });
  const setViewContentElement = useCallback(
    (element: HTMLDivElement | null) => {
      viewContentRef.current = element;
      dateSwipe.surfaceRef.current = element;
    },
    [dateSwipe.surfaceRef],
  );

  useLayoutEffect(() => {
    const element = viewContentRef.current;
    const prevDate = previousDateRef.current;
    const prevSummary = previousSummaryRef.current;

    previousDateRef.current = date;
    previousSummaryRef.current = summary;
    if (!element) {
      return;
    }

    const summaryChanged = prevSummary !== summary;
    const dateChanged = prevDate !== date && !summary;

    if (!summaryChanged && !dateChanged) {
      return;
    }

    const reduced = window.matchMedia(REDUCED_MOTION_QUERY).matches;
    const offset = summaryChanged
      ? summary
        ? SUMMARY_OFFSET_PX
        : -SUMMARY_OFFSET_PX
      : date > prevDate
        ? DATE_SLIDE_OFFSET_PX
        : -DATE_SLIDE_OFFSET_PX;
    const duration = reduced
      ? REDUCED_FADE_DURATION_MS
      : summaryChanged
        ? SUMMARY_DURATION_MS
        : DATE_SLIDE_DURATION_MS;
    const keyframes = reduced
      ? [{ opacity: 0.45 }, { opacity: 1 }]
      : [
          {
            opacity: summaryChanged ? 0.3 : 0.35,
            transform: `translateX(${offset}px)`,
          },
          { opacity: 1, transform: 'translateX(0)' },
        ];
    const animation = element.animate(keyframes, {
      duration,
      easing: reduced ? 'ease' : MOTION_EASE_OUT,
    });

    return () => animation.cancel();
  }, [date, summary]);

  useEffect(() => {
    setActiveLinkId(
      hash.startsWith(EXERCISE_HASH_PREFIX)
        ? hash.slice(EXERCISE_HASH_PREFIX.length)
        : null,
    );
    setActiveSetId(null);
  }, [date, hash, setActiveSetId]);

  return (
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
        onOpenMenuBoard={renderMenuBoard ? () => setMenuOpen(true) : undefined}
        timerContext={timerContext}
        renderTimer={renderTimer}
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
                  <div
                    role="alert"
                    className="my-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-300"
                  >
                    <span>{dayLoadError}</span>
                    <Button
                      rounded
                      large
                      inline
                      clear
                      onClick={() => void ensureDay(date)}
                    >
                      再試行
                    </Button>
                  </div>
                )}
              {initialDayLoading
                ? PANEL_FALLBACK
                : !hasExercises &&
                  (dayLoadError && !loadedDays.has(date) && !workout ? (
                    <div
                      role="alert"
                      className="record-empty space-y-4 py-12 text-center"
                    >
                      <h2>この日の記録を読み込めませんでした</h2>
                      <p>{dayLoadError}</p>
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button
                          rounded
                          large
                          inline
                          className="primary"
                          onClick={() => void ensureDay(date)}
                        >
                          再試行
                        </Button>
                        <Button
                          rounded
                          large
                          inline
                          clear
                          onClick={onPickExercise}
                        >
                          ＋ 種目を追加
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="record-empty space-y-4 py-12 text-center">
                      <h2>この日の記録はありません</h2>
                      <p>実施した種目を追加して、重量と回数を入力します。</p>
                      <Button
                        rounded
                        large
                        inline
                        className="primary"
                        onClick={onPickExercise}
                      >
                        ＋ 最初の種目を追加
                      </Button>
                      {data.workout_templates.length > 0 && (
                        <div className="mx-auto max-w-md space-y-2 pt-4 text-left">
                          <div className="px-2 text-xs font-medium text-app-ink/55">
                            テンプレートから開始
                          </div>
                          <List
                            strong
                            inset
                            className="mx-0! my-0! overflow-hidden rounded-2xl! border border-app-ink/[0.07]"
                          >
                            {data.workout_templates.map((template) => {
                              const items = data.template_exercises
                                .filter(
                                  (item) => item.template_id === template.id,
                                )
                                .sort((a, b) => a.order_index - b.order_index);
                              const names = items
                                .map(
                                  (item) =>
                                    data.exercises.find(
                                      (ex) => ex.id === item.exercise_id,
                                    )?.name,
                                )
                                .filter((name): name is string =>
                                  Boolean(name),
                                );

                              return (
                                <ListItem
                                  key={template.id}
                                  link
                                  linkComponent="button"
                                  linkProps={{ type: 'button' }}
                                  contentClassName="w-full text-left"
                                  title={template.name}
                                  subtitle={
                                    names.length > 0
                                      ? names.join(' · ')
                                      : '種目なし'
                                  }
                                  after={
                                    <span className="text-xs text-app-ink/50 tabular-nums">
                                      {names.length}種目
                                    </span>
                                  }
                                  onClick={() => {
                                    let firstLinkId: string | undefined;

                                    stageRecord(date, (draft) => {
                                      firstLinkId = applyTemplateToDate(
                                        draft,
                                        template.id,
                                        date,
                                      );
                                    });
                                    if (firstLinkId) {
                                      setActiveLinkId(firstLinkId);
                                    }
                                  }}
                                />
                              );
                            })}
                          </List>
                        </div>
                      )}
                    </div>
                  ))}
              <div
                ref={exerciseFlip.containerRef}
                className="workout-list space-y-5"
              >
                {displayBlocks.map((block) => {
                  const renderPanel = (
                    entry: RecordExercise,
                    linkIndex: number,
                    options?: {
                      partner?: RecordExercise;
                      inSupersetGroup?: boolean;
                    },
                  ) => {
                    const containsSet = (id: string | null) =>
                      id !== null && entry.sets.some((set) => set.id === id)
                        ? id
                        : null;
                    const nextEntry = entries[linkIndex + 1];
                    const canPairNext =
                      Boolean(workout) &&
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
                        editor={editing.editor}
                        activeSetId={containsSet(editing.activeSetId)}
                        expandedSetId={containsSet(editing.expanded)}
                        swipedSetId={containsSet(editing.swipedSetId)}
                        active={entry.link.id === currentLinkId}
                        onActivate={activateLink}
                        onBeforeReorder={exerciseFlip.capture}
                        supersetPartnerName={options?.partner?.exercise.name}
                        canPairNext={canPairNext}
                        inSupersetGroup={options?.inSupersetGroup}
                        onToggleSuperset={
                          workout && (partnerId || nextEntry)
                            ? () => {
                                const targetPartnerId =
                                  partnerId ?? nextEntry!.link.id;

                                update((draft) => {
                                  toggleSupersetPair(
                                    draft.settings,
                                    workout.id,
                                    entry.link.id,
                                    targetPartnerId,
                                  );
                                });
                              }
                            : undefined
                        }
                        onJumpToPartner={
                          partnerId
                            ? () => jumpToExercise(partnerId)
                            : undefined
                        }
                      />
                    );
                  };

                  if (block.kind === 'single') {
                    return renderPanel(block.entry, block.index);
                  }

                  const [first, second] = block.pair;

                  return (
                    <div
                      key={`superset-${first.entry.link.id}-${second.entry.link.id}`}
                      className="superset-group my-4 overflow-visible rounded-2xl border border-primary/25 bg-app-panel shadow-[0_2px_14px_rgba(0,0,0,0.04)] dark:border-primary/35 dark:shadow-none"
                      role="group"
                      aria-label={`スーパーセット：${first.entry.exercise.name}・${second.entry.exercise.name}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-2xl border-b border-primary/15 bg-primary/[0.06] px-4 py-2 text-xs dark:bg-primary/[0.12]">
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
                        <div className="inline-flex items-center rounded-lg bg-app-surface/80 p-0.5 ring-1 ring-app-ink/[0.08]">
                          <button
                            type="button"
                            className={`cursor-pointer rounded-md px-2 py-0.5 text-xs font-medium ${
                              first.entry.link.id === currentLinkId
                                ? 'bg-primary text-white shadow-xs'
                                : 'text-app-ink/70'
                            }`}
                            onClick={() => jumpToExercise(first.entry.link.id)}
                          >
                            {first.entry.exercise.name}
                          </button>
                          <button
                            type="button"
                            className={`cursor-pointer rounded-md px-2 py-0.5 text-xs font-medium ${
                              second.entry.link.id === currentLinkId
                                ? 'bg-primary text-white shadow-xs'
                                : 'text-app-ink/70'
                            }`}
                            onClick={() => jumpToExercise(second.entry.link.id)}
                          >
                            {second.entry.exercise.name}
                          </button>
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
                  className="session-finish mt-4 h-12! w-full!"
                  onClick={() => setSummary(true)}
                >
                  今日の成果を見る <span aria-hidden="true">→</span>
                </Button>
              )}
              {workout && (
                <div className="mt-5 border-t border-app-ink/8 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      rounded
                      large
                      inline
                      clear
                      className="px-0! text-sm!"
                      colors={{ textIos: 'text-app-action' }}
                      onClick={() => setMoving(true)}
                    >
                      記録日を変更
                    </Button>
                    {hasExercises && (
                      <Button
                        rounded
                        large
                        inline
                        clear
                        className="px-0! text-sm!"
                        colors={{ textIos: 'text-app-action' }}
                        onClick={() => {
                          setTemplateFeedback('');
                          setSavingTemplate(true);
                        }}
                      >
                        テンプレートとして保存
                      </Button>
                    )}
                  </div>
                  <details className="day-notes text-sm text-app-ink/60 [&_textarea]:mb-3">
                    <summary className="flex min-h-11 list-none items-center justify-between gap-2 font-medium [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0">
                        この日のメモ・記録の削除
                        {workout.notes.trim() && (
                          <span className="mt-1 block text-sm leading-relaxed font-normal whitespace-pre-wrap text-app-ink/75 [overflow-wrap:anywhere]">
                            {workout.notes}
                          </span>
                        )}
                      </span>
                      <svg
                        viewBox="0 0 12 12"
                        aria-hidden="true"
                        className="disclosure-chevron size-3.5 shrink-0 text-app-ink/45"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M3 4.5 6 7.5 9 4.5" />
                      </svg>
                    </summary>
                    <label>
                      この日のメモ
                      <textarea
                        value={workout.notes}
                        onChange={(e) =>
                          changeWorkoutNotes(date, workout.id, e.target.value)
                        }
                      />
                    </label>
                    <Button
                      rounded
                      large
                      inline
                      clear
                      className="danger-text text-red-600! dark:text-red-300!"
                      onClick={() => {
                        if (confirm('この日のすべての記録を削除しますか？')) {
                          update((d) => {
                            const ids = new Set(
                              entries.map(({ link }) => link.id),
                            );

                            d.sets = d.sets.filter(
                              (x) => !ids.has(x.workout_exercise_id),
                            );
                            d.workout_exercises = d.workout_exercises.filter(
                              (x) => !ids.has(x.id),
                            );
                            d.workouts = d.workouts.filter(
                              (x) => x.id !== workout.id,
                            );
                            clearSessionSupersets(d.settings, workout.id);
                          });
                        }
                      }}
                    >
                      この日の記録を削除
                    </Button>
                  </details>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
