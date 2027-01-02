import { useSetAtom } from 'jotai';
import { atom } from 'jotai/vanilla';
import { useCallback, useEffect, useRef } from 'react';
import { triggerHaptic } from '../lib/nativeBridge';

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

/**
 * ワンタップ削除＋ハプティクス＋Undo トースト通知を単一の窓口にまとめるフック。
 * ローカル状態（例: `TemplateForm`）を復元する場合は `dismissOnUnmount: true` を指定すると、
 * コンポーネント離脱時に未消去のトーストを自動で閉じる。
 */
export function useUndoableAction(options?: { dismissOnUnmount?: boolean }) {
  const showUndoToast = useSetAtom(showUndoToastAtom);
  const dismissUndoToast = useSetAtom(dismissUndoToastAtom);
  const lastIdRef = useRef<number | null>(null);
  const dismissOnUnmount = options?.dismissOnUnmount ?? false;

  useEffect(() => {
    if (!dismissOnUnmount) {
      return undefined;
    }

    return () => {
      if (lastIdRef.current !== null) {
        dismissUndoToast(lastIdRef.current);
      }
    };
  }, [dismissOnUnmount, dismissUndoToast]);

  return useCallback(
    (input: ShowUndoToastInput) => {
      triggerHaptic('medium');
      lastIdRef.current = showUndoToast({
        ...input,
        onUndo: () => {
          triggerHaptic('selection');
          input.onUndo();
        },
      });
    },
    [showUndoToast],
  );
}
