import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useDismissibleLayer } from './useDismissibleLayer';

const MENU_GAP_PX = 4;
const VIEWPORT_MARGIN_PX = 8;

type PopoverPlacement = {
  top: number;
  right: number;
  above: boolean;
};

/**
 * トリガー要素の画面座標から、親カードの overflow-hidden や content-visibility の影響を
 * 受けない fixed ポップオーバー座標を算出する。下端に収まらない場合は上側へ反転する。
 */
function computePopoverPlacement(
  triggerRect: DOMRect,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): PopoverPlacement {
  const right = Math.max(
    VIEWPORT_MARGIN_PX,
    Math.round(viewportWidth - triggerRect.right),
  );
  const spaceBelow = viewportHeight - triggerRect.bottom - VIEWPORT_MARGIN_PX;
  const spaceAbove = triggerRect.top - VIEWPORT_MARGIN_PX;
  const openAbove =
    menuHeight > 0 &&
    spaceBelow < menuHeight + MENU_GAP_PX &&
    spaceAbove > spaceBelow;
  const rawTop = openAbove
    ? triggerRect.top - menuHeight - MENU_GAP_PX
    : triggerRect.bottom + MENU_GAP_PX;
  const maxTop = Math.max(
    VIEWPORT_MARGIN_PX,
    viewportHeight - menuHeight - VIEWPORT_MARGIN_PX,
  );

  return {
    top: Math.round(Math.min(Math.max(VIEWPORT_MARGIN_PX, rawTop), maxTop)),
    right,
    above: openAbove,
  };
}

/**
 * カード内や固定バー内の「⋯」操作メニュー。
 * Konsta UI の `<Block inset>` が既定で付与する `overflow-hidden` や
 * `.history-day` の `content-visibility: auto` で切り取られないよう、
 * メニュー本体を `document.body` へポータル描画し、トリガー座標へ追従させる。
 */
export function ItemMenu({
  label,
  children,
  inverse = false,
}: {
  label: string;
  children: ReactNode;
  inverse?: boolean;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<PopoverPlacement>({
    top: 0,
    right: VIEWPORT_MARGIN_PX,
    above: false,
  });

  const dismiss = useCallback(() => {
    setOpen(false);
  }, []);

  useDismissibleLayer({
    open,
    containerRef: popoverRef,
    triggerRef,
    onDismiss: dismiss,
  });

  const updatePlacement = useCallback(() => {
    const trigger = triggerRef.current;

    if (!trigger) {
      return;
    }

    const triggerRect = trigger.getBoundingClientRect();
    const menuHeight = popoverRef.current?.offsetHeight ?? 0;

    setPlacement(
      computePopoverPlacement(
        triggerRect,
        menuHeight,
        window.innerWidth,
        window.innerHeight,
      ),
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }

    updatePlacement();
  }, [open, updatePlacement]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleReposition = () => updatePlacement();

    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePlacement]);

  return (
    <div className="item-menu relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex size-11 cursor-pointer items-center justify-center rounded-xl text-xl ${
          inverse ? 'text-white' : 'text-primary'
        }`}
        onClick={() => setOpen((current) => !current)}
      >
        ⋯
      </button>
      {open &&
        createPortal(
          <div
            ref={popoverRef}
            role="menu"
            data-placement={placement.above ? 'top' : 'bottom'}
            style={{ top: placement.top, right: placement.right }}
            className="item-menu-popover fixed z-50 flex w-max min-w-44 max-w-[calc(100vw-1rem)] flex-col divide-y divide-app-ink/6 overflow-hidden rounded-2xl bg-app-panel/95 p-1 shadow-[0_12px_32px_rgba(0,0,0,0.14)] ring-1 ring-app-ink/8 backdrop-blur-xl dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)] dark:ring-white/12 [&_button]:h-11! [&_button]:w-full! [&_button]:justify-start! [&_button]:rounded-xl! [&_button]:px-3.5! [&_button]:text-left! [&_button]:text-sm! [&_button]:font-medium! [&_button]:whitespace-nowrap!"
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
          </div>,
          document.body,
        )}
    </div>
  );
}
