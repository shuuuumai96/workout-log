import { atom } from 'jotai/vanilla';

export type UndoToastItem = {
  id: number;
  message: string;
  actionLabel?: string;
  durationMs?: number;
  onUndo: () => void;
};

export type ShowUndoToastInput = Omit<UndoToastItem, 'id'>;

let nextUndoToastId = 0;

/**
 * 削除直後の短時間だけ復元アクションを提示するための一時トースト状態。
 * スナップショットはメモリ上のみに保持し、強制再読込や競合解決時は `journalTransitions.ts` から破棄する。
 */
export const undoToastBaseAtom = atom<UndoToastItem | null>(null);

export const undoToastAtom = atom((get) => get(undoToastBaseAtom));

export const showUndoToastAtom = atom(
  null,
  (_get, set, input: ShowUndoToastInput): number => {
    nextUndoToastId += 1;
    const id = nextUndoToastId;

    set(undoToastBaseAtom, { ...input, id });

    return id;
  },
);

/**
 * 表示中の Undo トーストを閉じる。
 * `id` を指定した場合は一致するトーストだけを閉じ、古いタイマーが新しいトーストを誤って消すのを防ぐ。
 */
export const dismissUndoToastAtom = atom(null, (get, set, id?: number) => {
  const current = get(undoToastBaseAtom);

  if (!current) {
    return;
  }

  if (id === undefined || current.id === id) {
    set(undoToastBaseAtom, null);
  }
});
