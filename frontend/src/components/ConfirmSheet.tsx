import { Button } from 'konsta/react';
import { BottomSheet } from './BottomSheet';

export function ConfirmSheet({
  title,
  message,
  confirmLabel,
  cancelLabel = 'キャンセル',
  destructive = true,
  onConfirm,
  onClose,
}: {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet title={title} closeLabel={cancelLabel} onClose={onClose}>
      <div className="space-y-4">
        {message && (
          <p className="m-0 text-sm leading-relaxed text-app-ink/70">
            {message}
          </p>
        )}
        <div className="grid gap-2 pt-1">
          <Button
            type="button"
            rounded
            large
            className={
              destructive
                ? 'h-12! w-full! bg-red-600! text-white! dark:bg-red-500!'
                : 'primary h-12! w-full!'
            }
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
          <Button
            type="button"
            rounded
            large
            clear
            className="h-11! w-full!"
            onClick={onClose}
          >
            {cancelLabel}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
