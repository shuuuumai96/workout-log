import { Button } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useMemo, useState, type ReactNode } from 'react';
import {
  readProgramNote,
  writeProgramNote,
} from '../../../../shared/programNote';
import { ArrowIcon } from '../../components/Icons';
import {
  applyTemplateToDate,
  exercisesAtom,
  settingsAtom,
  stageRecordAtom,
  templateExercisesAtom,
  updateJournalAtom,
  workoutTemplatesAtom,
} from '../../journal';

export function MenuBoard({
  date,
  applyLabel = 'このメニューを今日に適用',
  variant = 'inline',
  onApplied,
  onManageTemplates,
}: {
  date: string;
  applyLabel?: string;
  variant?: 'inline' | 'sheet';
  onApplied?: (date: string, firstLinkId: string) => void;
  onManageTemplates?: () => void;
}) {
  const exercises = useAtomValue(exercisesAtom);
  const templates = useAtomValue(workoutTemplatesAtom);
  const templateExercises = useAtomValue(templateExercisesAtom);
  const settings = useAtomValue(settingsAtom);
  const stageRecord = useSetAtom(stageRecordAtom);
  const updateJournal = useSetAtom(updateJournalAtom);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState(false);
  const programNote = useMemo(() => readProgramNote(settings), [settings]);
  const [draftTitle, setDraftTitle] = useState(programNote.title);
  const [draftBody, setDraftBody] = useState(programNote.body);

  const exercisesById = useMemo(
    () => new Map(exercises.map((row) => [row.id, row])),
    [exercises],
  );
  const activeTemplate =
    templates.find((row) => row.id === selectedId) ?? templates[0];
  const activeItems = useMemo(() => {
    if (!activeTemplate) {
      return [];
    }

    return templateExercises
      .filter((item) => item.template_id === activeTemplate.id)
      .sort((a, b) => a.order_index - b.order_index);
  }, [activeTemplate, templateExercises]);

  function openNoteEditor() {
    setDraftTitle(programNote.title);
    setDraftBody(programNote.body);
    setEditingNote(true);
  }

  function saveNote() {
    updateJournal((draft) => {
      writeProgramNote(draft.settings, {
        title: draftTitle,
        body: draftBody,
      });
    });
    setEditingNote(false);
  }

  function handleApply() {
    if (!activeTemplate) {
      return;
    }

    let firstLinkId: string | undefined;

    stageRecord(date, (draft) => {
      firstLinkId = applyTemplateToDate(draft, activeTemplate.id, date);
    });
    if (firstLinkId) {
      onApplied?.(date, firstLinkId);
    }
  }

  const content = (
    <div className="menu-board space-y-5">
      {variant === 'inline' && (
        <div className="flex items-center justify-between gap-2">
          <h2>メニュー表</h2>
          {onManageTemplates && (
            <button
              type="button"
              className="cursor-pointer px-1 py-1 text-sm font-medium text-app-action"
              onClick={onManageTemplates}
            >
              編集
            </button>
          )}
        </div>
      )}

      {templates.length === 0 ? (
        <div className="space-y-2 py-2">
          <p className="m-0 text-sm text-app-ink/60">
            よく行うメニューと目標メモを登録しておくと、ここからタブで切り替えて確認・1タップ適用できます。
          </p>
          {onManageTemplates && (
            <button
              type="button"
              className="cursor-pointer text-sm font-medium text-app-action"
              onClick={onManageTemplates}
            >
              ＋ テンプレートを作成
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div
            role="tablist"
            aria-label="トレーニングメニュー"
            className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {templates.map((template) => {
              const selected = template.id === activeTemplate?.id;

              return (
                <button
                  key={template.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-medium transition-[background-color,color] duration-150 ${
                    selected
                      ? 'bg-app-surface text-app-ink shadow-xs ring-1 ring-app-ink/12 dark:bg-white/[0.1] dark:ring-white/20'
                      : 'text-app-ink/55 hover:text-app-ink/85'
                  }`}
                  onClick={() => setSelectedId(template.id)}
                >
                  {template.name}
                </button>
              );
            })}
          </div>

          {activeTemplate?.description.trim() && (
            <p className="m-0 text-xs text-app-ink/55">
              {activeTemplate.description}
            </p>
          )}

          {activeItems.length > 0 && (
            <div className="-mx-1 flex snap-x snap-mandatory gap-6 overflow-x-auto px-1 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {activeItems.map((item) => {
                const exercise = exercisesById.get(item.exercise_id);
                const fallbackTarget = `${Math.max(1, item.target_sets)}セット${
                  item.target_reps > 0 ? ` × ${item.target_reps}回` : ''
                }`;

                return (
                  <div
                    key={item.id}
                    className="menu-board-item max-w-[16rem] min-w-[12.5rem] shrink-0 snap-start space-y-1"
                  >
                    <div className="text-[15px] leading-snug font-bold tracking-tight text-app-ink">
                      {exercise?.name ?? '不明な種目'}
                    </div>
                    <p className="m-0 text-xs leading-relaxed whitespace-pre-wrap text-app-ink/65 [overflow-wrap:anywhere]">
                      {item.notes.trim() || fallbackTarget}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          {activeItems.length > 0 && onApplied && (
            <Button
              type="button"
              rounded
              large
              className="primary h-11! w-full!"
              onClick={handleApply}
            >
              {applyLabel}
            </Button>
          )}
        </div>
      )}

      <ProgramNoteSection
        note={programNote}
        editing={editingNote}
        draftTitle={draftTitle}
        draftBody={draftBody}
        onChangeTitle={setDraftTitle}
        onChangeBody={setDraftBody}
        onStartEdit={openNoteEditor}
        onCancelEdit={() => setEditingNote(false)}
        onSave={saveNote}
      />

      {variant === 'sheet' && onManageTemplates && (
        <div className="border-t border-app-ink/[0.08] pt-3 text-right">
          <button
            type="button"
            className="inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-app-action"
            onClick={onManageTemplates}
          >
            <span>テンプレートを編集</span>
            <ArrowIcon direction="right" className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );

  if (variant === 'sheet') {
    return content;
  }

  return (
    <section
      aria-label="メニュー表"
      className="home-menu-board my-6 rounded-2xl bg-app-panel p-5 ring-1 ring-app-ink/[0.06]"
    >
      {content}
    </section>
  );
}

type ProgramNoteMode = 'editing' | 'filled' | 'empty';

function ProgramNoteSection({
  note,
  editing,
  draftTitle,
  draftBody,
  onChangeTitle,
  onChangeBody,
  onStartEdit,
  onCancelEdit,
  onSave,
}: {
  note: { title: string; body: string };
  editing: boolean;
  draftTitle: string;
  draftBody: string;
  onChangeTitle: (value: string) => void;
  onChangeBody: (value: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: () => void;
}) {
  const hasContent = Boolean(note.title.trim()) || Boolean(note.body.trim());
  const mode: ProgramNoteMode = editing
    ? 'editing'
    : hasContent
      ? 'filled'
      : 'empty';

  const renderByMode: Record<ProgramNoteMode, () => ReactNode> = {
    editing: () => (
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <label>
          見出し（任意）
          <input
            type="text"
            value={draftTitle}
            placeholder="見出しを入力"
            onChange={(event) => onChangeTitle(event.target.value)}
          />
        </label>
        <label>
          全体メモ・スケジュール
          <textarea
            value={draftBody}
            placeholder="スケジュールや方針などを自由にメモ"
            onChange={(event) => onChangeBody(event.target.value)}
          />
        </label>
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            rounded
            large
            inline
            clear
            className="px-4!"
            onClick={onCancelEdit}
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
            保存する
          </Button>
        </div>
      </form>
    ),
    filled: () => (
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="m-0 text-sm font-semibold text-app-action">
            {note.title.trim() || 'スケジュール・方針メモ'}
          </h3>
          <button
            type="button"
            className="cursor-pointer text-xs font-medium text-app-ink/50 hover:text-app-ink"
            onClick={onStartEdit}
          >
            メモを編集
          </button>
        </div>
        {note.body.trim() && (
          <p className="m-0 text-xs leading-relaxed whitespace-pre-wrap text-app-ink/75 [overflow-wrap:anywhere]">
            {note.body}
          </p>
        )}
      </div>
    ),
    empty: () => (
      <button
        type="button"
        className="cursor-pointer text-xs font-medium text-app-ink/55 hover:text-app-ink"
        onClick={onStartEdit}
      >
        ＋ スケジュール・方針メモを追加
      </button>
    ),
  };

  return (
    <div className="border-t border-app-ink/[0.08] pt-4">
      {renderByMode[mode]()}
    </div>
  );
}
