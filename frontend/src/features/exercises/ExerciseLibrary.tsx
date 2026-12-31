import { Block, Button } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import type { ExerciseRecord } from '../../../../shared/schemas';
import { ItemMenu } from '../../components/ItemMenu';
import { PageHeading } from '../../components/PageHeading';
import { exercisesAtom, updateJournalAtom } from '../../journal';
import { equipmentNames, normalizeSearchText } from '../../lib/labels';
import { ExerciseForm } from './ExerciseForm';

function ExerciseEditorView({
  editing,
  onCancel,
  onSubmit,
}: {
  editing: ExerciseRecord | 'new';
  onCancel: () => void;
  onSubmit: (exercise: ExerciseRecord) => void;
}) {
  const isNew = editing === 'new';

  return (
    <>
      <PageHeading title={isNew ? '新しい種目' : '種目を編集'} />
      <Block
        component="section"
        strong
        inset
        className="panel mx-0! my-5! space-y-4"
      >
        <ExerciseForm
          key={isNew ? 'new' : editing.id}
          initial={isNew ? undefined : editing}
          onCancel={onCancel}
          onSubmit={onSubmit}
        />
      </Block>
    </>
  );
}

function ExerciseLibraryListView({
  exercises,
  query,
  onQueryChange,
  onCreate,
  onEdit,
  onToggleFavorite,
  onToggleArchive,
}: {
  exercises: readonly ExerciseRecord[];
  query: string;
  onQueryChange: (value: string) => void;
  onCreate: () => void;
  onEdit: (exercise: ExerciseRecord) => void;
  onToggleFavorite: (exercise: ExerciseRecord) => void;
  onToggleArchive: (exercise: ExerciseRecord) => void;
}) {
  const normalizedQuery = normalizeSearchText(query);
  const filteredExercises = exercises.filter(
    (x) =>
      !normalizedQuery ||
      normalizeSearchText(`${x.name} ${x.muscle_group}`).includes(
        normalizedQuery,
      ),
  );

  return (
    <>
      <PageHeading title="種目の管理">
        <Button
          rounded
          large
          inline
          className="primary px-4!"
          onClick={onCreate}
        >
          ＋ 新しい種目
        </Button>
      </PageHeading>
      <input
        type="search"
        aria-label="種目検索"
        placeholder="種目名・部位で検索"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
      />
      <Block
        component="section"
        strong
        inset
        className="panel exercise-library mx-0! my-5! space-y-0! overflow-visible! p-0!"
      >
        {filteredExercises.map((exercise) => (
          <div
            className="library-item flex items-center gap-2 border-b border-app-ink/5 px-3 py-2 last:border-b-0"
            key={exercise.id}
          >
            <Button
              rounded
              large
              inline
              clear
              className="favorite-button size-11! p-0! text-xl!"
              aria-label={`${exercise.name}のお気に入り`}
              aria-pressed={exercise.is_favorite}
              onClick={() => onToggleFavorite(exercise)}
            >
              {exercise.is_favorite ? '★' : '☆'}
            </Button>
            <button
              type="button"
              className="library-name min-w-0 flex-1 cursor-pointer text-left [&_small]:block [&_strong]:block"
              onClick={() => onEdit(exercise)}
            >
              <strong>{exercise.name}</strong>
              <small>
                {exercise.muscle_group} · {equipmentNames[exercise.equipment]}
                {exercise.is_archived ? ' · 非表示' : ''}
              </small>
              {exercise.setting_note.trim() && (
                <small className="exercise-setting-note mt-0.5 truncate text-app-ink/60">
                  {exercise.setting_note}
                </small>
              )}
            </button>
            <ItemMenu label={`${exercise.name}の操作`}>
              <Button
                rounded
                large
                inline
                clear
                onClick={() => onEdit(exercise)}
              >
                編集
              </Button>
              <Button
                rounded
                large
                inline
                clear
                onClick={() => onToggleArchive(exercise)}
              >
                {exercise.is_archived ? '再表示' : '非表示'}
              </Button>
            </ItemMenu>
          </div>
        ))}
        {!exercises.length && (
          <p className="empty-hint px-4 py-5 text-sm text-app-ink/55">
            よく使う種目を登録できます。記録する際にその場で登録することもできます。
          </p>
        )}
        {exercises.length > 0 && !filteredExercises.length && (
          <p className="empty-hint px-4 py-5 text-center text-sm text-app-ink/55">
            一致する種目がありません
          </p>
        )}
      </Block>
    </>
  );
}

export function ExerciseLibrary() {
  const exercises = useAtomValue(exercisesAtom);
  const update = useSetAtom(updateJournalAtom);
  const [editing, setEditing] = useState<ExerciseRecord | 'new' | null>(null);
  const [query, setQuery] = useState('');

  if (editing !== null) {
    return (
      <ExerciseEditorView
        editing={editing}
        onCancel={() => setEditing(null)}
        onSubmit={(exercise) => {
          update((d) => {
            const existing = d.exercises.find((x) => x.id === exercise.id);

            if (existing) {
              Object.assign(existing, exercise);
            } else {
              d.exercises.push(exercise);
            }
          });
          setEditing(null);
        }}
      />
    );
  }

  return (
    <ExerciseLibraryListView
      exercises={exercises}
      query={query}
      onQueryChange={setQuery}
      onCreate={() => setEditing('new')}
      onEdit={setEditing}
      onToggleFavorite={(exercise) =>
        update((d) => {
          d.exercises.find((x) => x.id === exercise.id)!.is_favorite =
            !exercise.is_favorite;
        })
      }
      onToggleArchive={(exercise) =>
        update((d) => {
          d.exercises.find((x) => x.id === exercise.id)!.is_archived =
            !exercise.is_archived;
        })
      }
    />
  );
}
