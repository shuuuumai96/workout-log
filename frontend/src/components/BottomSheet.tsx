import { Button } from 'konsta/react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useSheetDrag } from './useSheetDrag';

export function BottomSheet({
  title,
  closeLabel = '閉じる',
  onClose,
  children,
}: {
  title: string;
  closeLabel?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { dismiss, stopAnimation, handleProps, bodyProps } = useSheetDrag(
    dialogRef,
    onClose,
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;

    dialog?.showModal();

    return () => {
      stopAnimation();
      dialog?.close();

      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [stopAnimation]);

  return (
    <dialog
      ref={dialogRef}
      className="bottom-sheet fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none max-h-[85dvh] overflow-y-auto rounded-t-2xl border-0 bg-app-surface px-4 pt-2 pb-safe-8 text-app-ink sm:inset-0 sm:m-auto sm:w-full sm:max-w-lg sm:rounded-2xl"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();

          if (
            event.clientY < bounds.top ||
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY > bounds.bottom
          ) {
            dismiss();
          }
        }
      }}
      {...bodyProps}
    >
      <div className="touch-none select-none" {...handleProps}>
        <div
          className="sheet-handle mx-auto mb-2 h-1 w-9 rounded-full bg-app-ink/22"
          aria-hidden="true"
        />
        <header className="sheet-heading mb-4 flex items-center justify-between gap-2 [&>h2]:text-[17px] [&>h2]:font-semibold [&>h2]:tracking-[-0.015em]">
          <h2 id={titleId}>{title}</h2>
          <Button
            rounded
            inline
            clear
            className="text-button px-2! text-[15px]! font-medium!"
            onClick={() => dismiss()}
          >
            {closeLabel}
          </Button>
        </header>
      </div>
      {children}
    </dialog>
  );
}
