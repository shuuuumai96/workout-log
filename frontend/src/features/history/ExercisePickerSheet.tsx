import { useMemo, useState } from 'react';
import type {
  AnalyticsActiveExerciseData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { BottomSheet } from '../../components/BottomSheet';
import { dateLabel } from '../../lib/dates';
import { equipmentNames, normalizeSearchText } from '../../lib/labels';

export function ExercisePickerSheet({
  exercises,
  activeExercises,
  selectedExerciseId,
  title = '分析する種目を選択',
  allDescription = '全体のペースと部位バランスを表示',
  onSelect,
  onClose,
}: {
  exercises: readonly ExerciseRecord[];
  activeExercises: readonly AnalyticsActiveExerciseData[];
  selectedExerciseId: string;
  title?: string;
  allDescription?: string;
  onSelect: (exerciseId: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');

  const activeById = useMemo(
    () => new Map(activeExercises.map((item) => [item.exercise_id, item])),
    [activeExercises],
  );

  const filtered = useMemo(() => {
    const keyword = normalizeSearchText(query);

    return [...exercises]
      .filter((exercise) => {
        const hasHistory = activeById.has(exercise.id);

        if (exercise.is_archived && !hasHistory) {
          return false;
        }

        if (!keyword) {
          return true;
        }

        const target = normalizeSearchText(
          `${exercise.name} ${exercise.muscle_group} ${equipmentNames[exercise.equipment]}`,
        );

        return target.includes(keyword);
      })
      .sort((left, right) => {
        const leftActive = activeById.get(left.id);
        const rightActive = activeById.get(right.id);

        if (Boolean(leftActive) !== Boolean(rightActive)) {
          return leftActive ? -1 : 1;
        }

        if (left.is_favorite !== right.is_favorite) {
          return left.is_favorite ? -1 : 1;
        }

        if (leftActive && rightActive) {
          return (
            rightActive.last_date.localeCompare(leftActive.last_date) ||
            rightActive.total_days - leftActive.total_days
          );
        }

        return left.name.localeCompare(right.name, 'ja');
      });
  }, [exercises, activeById, query]);

  return (
    <BottomSheet title={title} closeLabel="閉じる" onClose={onClose}>
      <div className="space-y-3 pb-4">
        <input
          type="search"
          aria-label="種目を検索"
          placeholder="種目名・部位で検索"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="divide-y divide-app-ink/8 overflow-hidden rounded-2xl border border-app-ink/10 bg-app-panel">
          {!query.trim() && (
            <button
              type="button"
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-app-ink/4"
              onClick={() => {
                onSelect('');
                onClose();
              }}
            >
              <div>
                <span className="block text-base font-semibold">
                  すべての種目
                </span>
                <span className="block text-xs text-app-ink/55">
                  {allDescription}
                </span>
              </div>
              {selectedExerciseId === '' && (
                <span
                  className="text-base font-semibold text-app-action"
                  aria-label="選択中"
                >
                  ✓
                </span>
              )}
            </button>
          )}
          {filtered.length === 0 ? (
            <p className="my-0 px-4 py-6 text-center text-sm text-app-ink/55">
              該当する種目がありません
            </p>
          ) : (
            filtered.map((exercise) => {
              const stats = activeById.get(exercise.id);
              const selected = exercise.id === selectedExerciseId;

              return (
                <button
                  key={exercise.id}
                  type="button"
                  className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-app-ink/4"
                  onClick={() => {
                    onSelect(exercise.id);
                    onClose();
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-base font-medium wrap-anywhere">
                        {exercise.name}
                      </span>
                      {exercise.is_favorite && (
                        <span
                          className="text-xs text-amber-500"
                          aria-label="お気に入り"
                        >
                          ★
                        </span>
                      )}
                      {exercise.is_archived && (
                        <span className="text-xs text-app-ink/50">
                          （非表示）
                        </span>
                      )}
                    </div>
                    <span className="block text-xs text-app-ink/55">
                      {exercise.muscle_group} ·{' '}
                      {equipmentNames[exercise.equipment]}
                      {stats
                        ? ` · ${stats.total_days}日記録（最終 ${dateLabel(stats.last_date)}）`
                        : ' · 記録なし'}
                    </span>
                  </div>
                  {selected && (
                    <span
                      className="shrink-0 text-base font-semibold text-app-action"
                      aria-label="選択中"
                    >
                      ✓
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
