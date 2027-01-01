import { memo } from 'react';
import type { WorkoutRecord } from '../../../../shared/schemas';
import { DisclosureChevron } from '../../components/Icons';

export const RecordDayFooter = memo(function RecordDayFooter({
  workout,
  onChangeNotes,
}: {
  workout: WorkoutRecord;
  onChangeNotes: (notes: string) => void;
}) {
  const hasNotes = Boolean(workout.notes.trim());

  return (
    <div className="mt-4 border-t border-app-ink/8 pt-1">
      <details className="day-notes text-sm text-app-ink/60 [&_textarea]:mb-2">
        <summary className="flex min-h-11 list-none items-center justify-between gap-2 font-medium [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            {hasNotes ? 'この日のメモ' : '＋ この日のメモ'}
            {hasNotes && (
              <span className="mt-1 block text-sm leading-relaxed font-normal whitespace-pre-wrap text-app-ink/75 wrap-anywhere">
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
      </details>
    </div>
  );
});
