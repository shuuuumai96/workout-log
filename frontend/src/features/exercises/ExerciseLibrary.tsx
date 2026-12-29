import { PageHeading } from '../../components/PageHeading';
import { ItemMenu } from '../../components/ItemMenu';
import { Button, Block } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import type { ExerciseRecord } from '../../../../shared/schemas';
import { equipmentNames, normalizeSearchText } from '../../lib/labels';
import { exercisesAtom, updateJournalAtom } from '../../journal';
import { ExerciseForm } from './ExerciseForm';

export function ExerciseLibrary() {
  const exercises = useAtomValue(exercisesAtom);
  const update = useSetAtom(updateJournalAtom);
  const [editing, setEditing] = useState<ExerciseRecord | 'new' | null>(null);
  const [query, setQuery] = useState('');

  const normalizedQuery = normalizeSearchText(query);

  return (
    <>
      <PageHeading title="種目の管理">
        <Button
          rounded
          large
          inline
          className="primary"
          onClick={() => setEditing('new')}
        >
          ＋ 新しい種目
        </Button>
      </PageHeading>
      {editing && (
        <Block
          component="section"
          strong
          inset
          className="panel mx-0! my-5! space-y-4"
        >
          <h2>{editing === 'new' ? '新しい種目' : '種目を編集'}</h2>
          <ExerciseForm
            key={editing === 'new' ? 'new' : editing.id}
            initial={editing === 'new' ? undefined : editing}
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
        </Block>
      )}
      <input
        type="search"
        aria-label="種目検索"
        placeholder="種目名・部位で検索"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <Block
        component="section"
        strong
        inset
        className="panel mx-0! my-5! space-y-4 exercise-library space-y-0! p-0!"
      >
        {exercises
          .filter(
            (x) =>
              !normalizedQuery ||
              normalizeSearchText(`${x.name} ${x.muscle_group}`).includes(
                normalizedQuery,
              ),
          )
          .map((exercise) => (
            <div
              className="library-item flex items-center gap-2 border-b border-app-ink/5 px-3 py-2"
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
                onClick={() =>
                  update((d) => {
                    d.exercises.find((x) => x.id === exercise.id)!.is_favorite =
                      !exercise.is_favorite;
                  })
                }
              >
                {exercise.is_favorite ? '★' : '☆'}
              </Button>
              <div className="library-name min-w-0 flex-1 [&_strong]:block [&_small]:block">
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
              </div>
              <ItemMenu label={`${exercise.name}の操作`}>
                <Button
                  rounded
                  large
                  inline
                  clear
                  onClick={() => setEditing(exercise)}
                >
                  編集
                </Button>
                <Button
                  rounded
                  large
                  inline
                  clear
                  onClick={() =>
                    update((d) => {
                      d.exercises.find(
                        (x) => x.id === exercise.id,
                      )!.is_archived = !exercise.is_archived;
                    })
                  }
                >
                  {exercise.is_archived ? '再表示' : '非表示'}
                </Button>
              </ItemMenu>
            </div>
          ))}
        {!exercises.length && (
          <p className="empty-hint py-5 text-sm text-app-ink/55">
            よく使う種目を登録できます。記録する際にその場で登録することもできます。
          </p>
        )}
      </Block>
    </>
  );
}
