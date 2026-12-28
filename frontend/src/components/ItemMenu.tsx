import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useDismissibleLayer } from './useDismissibleLayer';

export function ItemMenu({
  label,
  children,
  inverse = false,
}: {
  label: string;
  children: ReactNode;
  inverse?: boolean;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);

  const dismiss = useCallback(() => {
    if (menuRef.current) {
      menuRef.current.open = false;
    }

    setOpen(false);
  }, []);

  useDismissibleLayer({
    open,
    containerRef: menuRef,
    triggerRef: summaryRef,
    onDismiss: dismiss,
  });

  return (
    <details
      ref={menuRef}
      className="item-menu relative"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        ref={summaryRef}
        aria-label={label}
        className={`flex size-11 list-none items-center justify-center rounded-xl text-xl [&::-webkit-details-marker]:hidden ${
          inverse ? 'text-white' : 'text-primary'
        }`}
      >
        ⋯
      </summary>
      <div
        className="item-menu-popover absolute right-0 z-40 mt-1 flex w-max min-w-44 max-w-[calc(100vw-2rem)] flex-col divide-y divide-app-ink/[0.06] overflow-hidden rounded-2xl bg-app-panel/95 p-1 shadow-[0_12px_32px_rgba(0,0,0,0.14)] ring-1 ring-app-ink/[0.08] backdrop-blur-xl dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)] dark:ring-white/12 [&_button]:h-11! [&_button]:w-full! [&_button]:justify-start! [&_button]:rounded-xl! [&_button]:px-3.5! [&_button]:text-left! [&_button]:text-sm! [&_button]:font-medium! [&_button]:whitespace-nowrap!"
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('button')
          ) {
            dismiss();
          }
        }}
      >
        {children}
      </div>
    </details>
  );
}
