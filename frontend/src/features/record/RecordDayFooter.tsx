import { Button } from 'konsta/react';
import type { WorkoutRecord } from '../../../../shared/schemas';
import { DisclosureChevron } from '../../components/DisclosureChevron';

export function RecordDayFooter({
  workout,
  hasExercises,
  onMoveWorkout,
  onSaveTemplate,
  onChangeNotes,
  onDeleteWorkout,
}: {
  workout: WorkoutRecord;
  hasExercises: boolean;
  onMoveWorkout: () => void;
  onSaveTemplate: () => void;
  onChangeNotes: (notes: string) => void;
  onDeleteWorkout: () => void;
}) {
  return (
    <div className="mt-5 border-t border-app-ink/8 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          rounded
          large
          inline
          clear
          className="px-0! text-sm!"
          colors={{ textIos: 'text-app-action' }}
          onClick={onMoveWorkout}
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
            onClick={onSaveTemplate}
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
          <DisclosureChevron className="shrink-0 text-app-ink/45" />
        </summary>
        <label>
          この日のメモ
          <textarea
            value={workout.notes}
            onChange={(event) => onChangeNotes(event.target.value)}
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
              onDeleteWorkout();
            }
          }}
        >
          この日の記録を削除
        </Button>
      </details>
    </div>
  );
}
