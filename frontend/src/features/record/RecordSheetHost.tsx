import { Button } from 'konsta/react';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { hasSetInput } from '../../../../shared/recordContent';
import type { AppState, WorkoutRecord } from '../../../../shared/schemas';
import { BottomSheet } from '../../components/BottomSheet';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import {
  saveSessionAsTemplate,
  type UpdateJournal,
  type UpdateSet,
} from '../../journal';
import { dateLabel } from '../../lib/dates';
import { materializeExercise } from '../../lib/exerciseCatalog';
import { ExerciseHistorySheet } from './ExerciseHistorySheet';
import { PlateCalculatorSheet } from './PlateCalculatorSheet';
import type { RecordExercise } from './recordDay';
import type { ActiveRecordSheet } from './RecordEditorContext';
import {
  deleteWorkoutExercise,
  deleteWorkoutSession,
  replaceWorkoutExercise,
  saveExerciseNote,
  saveExerciseSettingNote,
} from './recordMutations';
import { SetDetailSheet } from './SetDetailSheet';
import type { TimeUnit, WeightUnit } from './setPresentation';
import { SwapExerciseSheet } from './SwapExerciseSheet';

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

function findSetContext(entries: readonly RecordExercise[], setId: string) {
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

function ExerciseNoteSheet({
  entry,
  onSave,
  onClose,
}: {
  entry: RecordExercise;
  onSave: (settingNote: string, linkNote: string) => void;
  onClose: () => void;
}) {
  const [settingNoteDraft, setSettingNoteDraft] = useState(
    entry.exercise.setting_note,
  );
  const [noteDraft, setNoteDraft] = useState(entry.link.notes);
  const panelTitle = entry.occurrenceLabel
    ? `${entry.exercise.name}（${entry.occurrenceLabel}）`
    : entry.exercise.name;

  return (
    <BottomSheet title={`${panelTitle}のメモ`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(settingNoteDraft, noteDraft);
          onClose();
        }}
      >
        <label>
          セッティングメモ（毎回表示）
          <textarea
            aria-label="セッティングメモ"
            placeholder="シート高さ・ピン位置・グリップ幅など"
            value={settingNoteDraft}
            onChange={(event) => setSettingNoteDraft(event.target.value)}
          />
        </label>
        <label>
          今日の種目メモ・目標
          <textarea
            aria-label="種目メモ"
            placeholder="目標セットやフォームの意識ポイント"
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
          />
        </label>
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            rounded
            large
            inline
            clear
            className="px-4!"
            onClick={onClose}
          >
            キャンセル
          </Button>
          <Button
            type="submit"
            rounded
            large
            inline
            className="primary min-w-28 px-6!"
          >
            保存
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}

/**
 * 記録画面の全シート・確認ダイアログを判別共用体 `ActiveRecordSheet` から単一ホストで描画する。
 * 複数シートの重なり・日付スワイプとの干渉・日付移動時の残留を構造的に防ぐ。
 */
export function RecordSheetHost({
  activeSheet,
  date,
  data,
  workout,
  entries,
  lastUsed,
  unit,
  timeUnit,
  update,
  updateSet,
  onDateChange,
  onActivateLink,
  onOpenExerciseAnalysis,
  onTemplateSaved,
  renderMenuBoard,
  onClose,
}: {
  activeSheet: ActiveRecordSheet | null;
  date: string;
  data: AppState;
  workout: WorkoutRecord | undefined;
  entries: readonly RecordExercise[];
  lastUsed: Readonly<Record<string, string>>;
  unit: WeightUnit;
  timeUnit: TimeUnit;
  update: UpdateJournal;
  updateSet: UpdateSet;
  onDateChange: (date: string) => void;
  onActivateLink: (linkId: string) => void;
  onOpenExerciseAnalysis?: (exerciseId: string) => void;
  onTemplateSaved: (name: string) => void;
  renderMenuBoard?: (props: {
    date: string;
    onApplied: (firstLinkId: string) => void;
    onClose: () => void;
  }) => ReactNode;
  onClose: () => void;
}) {
  if (!activeSheet) {
    return null;
  }

  switch (activeSheet.kind) {
    case 'menuBoard':
      if (!renderMenuBoard) {
        return null;
      }

      return (
        <BottomSheet title="メニュー表" closeLabel="閉じる" onClose={onClose}>
          {renderMenuBoard({
            date,
            onApplied: (firstLinkId) => {
              onClose();
              onActivateLink(firstLinkId);
            },
            onClose,
          })}
        </BottomSheet>
      );

    case 'moveWorkout':
      if (!workout) {
        return null;
      }

      return (
        <Suspense fallback={null}>
          <MoveWorkoutSheet
            data={data}
            workout={workout}
            update={update}
            onMoved={onDateChange}
            onClose={onClose}
          />
        </Suspense>
      );

    case 'saveTemplate':
      if (!workout) {
        return null;
      }

      return (
        <Suspense fallback={null}>
          <SaveTemplateSheet
            defaultName={`${dateLabel(date)}のメニュー`}
            exerciseCount={entries.length}
            onSave={(name, description) => {
              update((draft) => {
                saveSessionAsTemplate(draft, workout.id, name, description);
              });
              onTemplateSaved(name);
              onClose();
            }}
            onClose={onClose}
          />
        </Suspense>
      );

    case 'deleteWorkout':
      if (!workout) {
        return null;
      }

      return (
        <ConfirmSheet
          title="この日の記録を削除"
          message={`${dateLabel(date)}の種目・セット・メモをすべて削除します。`}
          confirmLabel="削除する"
          onConfirm={() => {
            update((draft) => {
              deleteWorkoutSession(draft, workout.id);
            });
          }}
          onClose={onClose}
        />
      );

    case 'setDetail': {
      const ctx = findSetContext(entries, activeSheet.setId);

      if (!ctx) {
        return null;
      }

      return (
        <SetDetailSheet
          exercise={ctx.entry.exercise}
          set={ctx.set}
          previous={ctx.entry.previousSets[ctx.index]}
          index={ctx.index}
          count={ctx.entry.sets.length}
          nextSetIndex={ctx.nextSetIndex}
          bestKinds={ctx.entry.bestKindsBySetId.get(ctx.set.id) ?? []}
          onClose={onClose}
        />
      );
    }

    case 'plateCalc': {
      const ctx = findSetContext(entries, activeSheet.setId);

      if (!ctx) {
        return null;
      }

      return (
        <PlateCalculatorSheet
          weightKg={ctx.set.weight_kg}
          unit={unit}
          onApplyWeightKg={(weightKg) =>
            updateSet(ctx.set, { weight_kg: weightKg }, ctx.entry.exercise)
          }
          onClose={onClose}
        />
      );
    }

    case 'swapExercise': {
      const entry = entries.find((item) => item.link.id === activeSheet.linkId);

      if (!entry) {
        return null;
      }

      return (
        <SwapExerciseSheet
          currentExercise={entry.exercise}
          exercises={data.exercises}
          hasInputSets={entry.sets.some(hasSetInput)}
          lastUsed={lastUsed}
          onSelect={(choice) => {
            update((draft) => {
              const nextExercise = materializeExercise(draft, choice);

              replaceWorkoutExercise(draft, entry.link.id, nextExercise);
            });
          }}
          onClose={onClose}
        />
      );
    }

    case 'exerciseHistory':
      return (
        <ExerciseHistorySheet
          exercise={activeSheet.exercise}
          currentDate={date}
          unit={unit}
          timeUnit={timeUnit}
          onOpenAnalysis={onOpenExerciseAnalysis}
          onClose={onClose}
        />
      );

    case 'exerciseNote': {
      const entry = entries.find((item) => item.link.id === activeSheet.linkId);

      if (!entry) {
        return null;
      }

      return (
        <ExerciseNoteSheet
          key={entry.link.id}
          entry={entry}
          onSave={(settingNote, linkNote) => {
            update((draft) => {
              saveExerciseSettingNote(draft, entry.exercise.id, settingNote);
              saveExerciseNote(draft, entry.link.id, linkNote);
            });
          }}
          onClose={onClose}
        />
      );
    }

    case 'deleteExercise': {
      const entry = entries.find((item) => item.link.id === activeSheet.linkId);

      if (!entry) {
        return null;
      }

      const panelTitle = entry.occurrenceLabel
        ? `${entry.exercise.name}（${entry.occurrenceLabel}）`
        : entry.exercise.name;

      return (
        <ConfirmSheet
          title={`${panelTitle}を削除`}
          message="この日の記録からこの種目とセットを削除します。"
          confirmLabel="削除する"
          onConfirm={() => {
            update((draft) => {
              deleteWorkoutExercise(draft, entry.link.id);
            });
          }}
          onClose={onClose}
        />
      );
    }
  }
}
