import { useEffect, useRef, type ReactNode } from 'react';

const POINTER_DOWN_EVENT = 'pointerdown';
const KEY_DOWN_EVENT = 'keydown';
const ESCAPE_KEY = 'Escape';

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

  useEffect(() => {
    const menu = menuRef.current;

    if (!menu) {
      return;
    }

    const close = (restoreFocus = false) => {
      if (menu.open) {
        menu.open = false;
        if (restoreFocus) {
          summaryRef.current?.focus({ preventScroll: true });
        }
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (
        menu.open &&
        event.target instanceof Node &&
        !menu.contains(event.target)
      ) {
        close();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (menu.open && event.key === ESCAPE_KEY) {
        event.preventDefault();
        close(true);
      }
    };

    document.addEventListener(POINTER_DOWN_EVENT, handlePointerDown, true);
    document.addEventListener(KEY_DOWN_EVENT, handleKeyDown);

    return () => {
      document.removeEventListener(POINTER_DOWN_EVENT, handlePointerDown, true);
      document.removeEventListener(KEY_DOWN_EVENT, handleKeyDown);
    };
  }, []);

  return (
    <details ref={menuRef} className="item-menu relative">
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
            event.target.closest('button') &&
            menuRef.current
          ) {
            menuRef.current.open = false;
          }
        }}
      >
        {children}
      </div>
    </details>
  );
}
