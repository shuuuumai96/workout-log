import { useEffect, useRef, type RefObject } from 'react';

const POINTER_DOWN_EVENT = 'pointerdown';
const KEY_DOWN_EVENT = 'keydown';
const ESCAPE_KEY = 'Escape';

/**
 * ポップオーバーやメニューの外側クリック・Escapeキー閉じ・トリガーへのフォーカス復帰を統一する純粋フック。
 */
export function useDismissibleLayer({
  open,
  containerRef,
  triggerRef,
  onDismiss,
}: {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  triggerRef?: RefObject<HTMLElement | null>;
  onDismiss: () => void;
}) {
  const onDismissRef = useRef(onDismiss);

  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const container = containerRef.current;
      const trigger = triggerRef?.current;

      if (!(event.target instanceof Node)) {
        return;
      }

      if (
        container?.contains(event.target) ||
        trigger?.contains(event.target)
      ) {
        return;
      }

      onDismissRef.current();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === ESCAPE_KEY) {
        event.preventDefault();
        onDismissRef.current();
        triggerRef?.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener(POINTER_DOWN_EVENT, handlePointerDown, true);
    document.addEventListener(KEY_DOWN_EVENT, handleKeyDown);

    return () => {
      document.removeEventListener(POINTER_DOWN_EVENT, handlePointerDown, true);
      document.removeEventListener(KEY_DOWN_EVENT, handleKeyDown);
    };
  }, [open, containerRef, triggerRef]);
}
