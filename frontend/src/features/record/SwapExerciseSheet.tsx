import { useMemo, useState } from 'react';
import {
  exerciseKind,
  trackingForEquipment,
} from '../../../../shared/exerciseRules';
import type { ExerciseRecord } from '../../../../shared/schemas';
import { BottomSheet } from '../../components/BottomSheet';
import {
  exerciseChoices,
  type ExerciseChoice,
} from '../../lib/exerciseCatalog';
import {
  equipmentNames,
  muscleGroups,
  normalizeSearchText,
} from '../../lib/labels';

function choiceExerciseKind(choice: ExerciseChoice) {
  if (choice.existing) {
    return exerciseKind(choice.existing);
  }

  return exerciseKind({
    equipment: choice.equipment,
    ...trackingForEquipment(choice.equipment),
  });
}

export function SwapExerciseSheet({
  currentExercise,
  exercises,
  hasInputSets,
  lastUsed,
  onSelect,
  onClose,
}: {
  currentExercise: ExerciseRecord;
  exercises: readonly ExerciseRecord[];
  hasInputSets: boolean;
  lastUsed: Readonly<Record<string, string>>;
  onSelect: (choice: ExerciseChoice) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState<string>(currentExercise.muscle_group);
  const currentKind = exerciseKind(currentExercise);

  const allChoices = useMemo(
    () => exerciseChoices({ exercises: [...exercises] }),
    [exercises],
  );
  const normalizedQuery = normalizeSearchText(query);
  const candidates = useMemo(() => {
    return allChoices
      .filter((choice) => {
        if (choice.existing?.id === currentExercise.id) {
          return false;
        }

        if (muscle && choice.muscle_group !== muscle) {
          return false;
        }

        if (!normalizedQuery) {
          return true;
        }

        const haystack = normalizeSearchText(
          `${choice.name} ${choice.muscle_group} ${equipmentNames[choice.equipment]}`,
        );

        return haystack.includes(normalizedQuery);
      })
      .sort((a, b) => {
        const aFav = Number(Boolean(a.existing?.is_favorite));
        const bFav = Number(Boolean(b.existing?.is_favorite));

        if (aFav !== bFav) {
          return bFav - aFav;
        }

        const aRecent = a.existing ? (lastUsed[a.existing.id] ?? '') : '';
        const bRecent = b.existing ? (lastUsed[b.existing.id] ?? '') : '';

        if (aRecent !== bRecent) {
          return bRecent.localeCompare(aRecent);
        }

        return a.name.localeCompare(b.name, 'ja');
      });
  }, [allChoices, currentExercise.id, lastUsed, muscle, normalizedQuery]);

  return (
    <BottomSheet
      title={`${currentExercise.name}を差し替え`}
      closeLabel="キャンセル"
      onClose={onClose}
    >
      <div className="space-y-3">
        <input
          type="search"
          aria-label="差し替え先の種目を検索"
          placeholder="種目名・器具で検索"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div
          role="group"
          aria-label="部位で絞り込み"
          className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-none [&::-webkit-scrollbar]:hidden"
        >
          <button
            type="button"
            aria-pressed={muscle === ''}
            className={`shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              muscle === ''
                ? 'bg-app-ink text-app-surface'
                : 'bg-app-ink/6 text-app-ink/70'
            }`}
            onClick={() => setMuscle('')}
          >
            すべて
          </button>
          {muscleGroups.map((group) => (
            <button
              key={group}
              type="button"
              aria-pressed={muscle === group}
              className={`shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                muscle === group
                  ? 'bg-app-ink text-app-surface'
                  : 'bg-app-ink/6 text-app-ink/70'
              }`}
              onClick={() => setMuscle(group)}
            >
              {group}
            </button>
          ))}
        </div>

        {hasInputSets && (
          <p className="m-0 text-xs leading-relaxed text-app-ink/55">
            同じ記録区分の種目へは入力済みセットを引き継ぎます。区分が異なる種目へ差し替える場合は空の1セットに戻ります。
          </p>
        )}

        {candidates.length === 0 ? (
          <p className="py-6 text-center text-sm text-app-ink/55">
            条件に合う種目がありません。
          </p>
        ) : (
          <ul className="m-0 max-h-[52dvh] list-none divide-y divide-app-ink/8 overflow-y-auto p-0">
            {candidates.map((choice) => {
              const kindChanges =
                hasInputSets && choiceExerciseKind(choice) !== currentKind;

              return (
                <li key={choice.key}>
                  <button
                    type="button"
                    className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left active:opacity-65"
                    onClick={() => {
                      onSelect(choice);
                      onClose();
                    }}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-medium text-app-ink">
                        {choice.name}
                      </div>
                      <div className="text-xs text-app-ink/55">
                        {choice.muscle_group} ·{' '}
                        {equipmentNames[choice.equipment]}
                        {kindChanges ? ' · セットは初期化' : ''}
                      </div>
                    </div>
                    {choice.existing?.is_favorite && (
                      <span
                        aria-hidden="true"
                        className="shrink-0 text-xs text-amber-600 dark:text-amber-300"
                      >
                        ★
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </BottomSheet>
  );
}
