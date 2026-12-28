import { useEffect } from 'react';
import { triggerHaptic } from '../lib/nativeBridge';

const DEFAULT_DURATION_MS = 5000;

export function UndoToast({
  message,
  actionLabel = '元に戻す',
  durationMs = DEFAULT_DURATION_MS,
  onUndo,
  onDismiss,
}: {
  message: string;
  actionLabel?: string;
  durationMs?: number;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, durationMs);

    return () => window.clearTimeout(timer);
  }, [durationMs, onDismiss]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="undo-toast pointer-events-none fixed inset-x-0 bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-40 mx-auto flex max-w-md justify-center px-4"
    >
      <div className="undo-toast-surface pointer-events-auto flex w-full items-center justify-between gap-3 rounded-2xl bg-app-ink/92 px-4 py-2.5 text-sm text-app-panel shadow-[0_8px_24px_rgba(0,0,0,0.22)] ring-1 ring-white/10 backdrop-blur-md">
        <span className="truncate font-medium">{message}</span>
        <button
          type="button"
          className="shrink-0 cursor-pointer rounded-lg px-2.5 py-1.5 text-sm font-semibold text-blue-300 active:bg-white/12 dark:text-blue-600"
          onClick={() => {
            triggerHaptic('selection');
            onUndo();
          }}
        >
          {actionLabel}
        </button>
      </div>
    </div>
  );
}
