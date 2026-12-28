import {
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { prefersReducedMotion } from '../../lib/useReducedMotion';

export const SET_SWIPE_ACTION_WIDTH = 80;
const SWIPE_START_PX = 8;
const SWIPE_OPEN_THRESHOLD = SET_SWIPE_ACTION_WIDTH / 2;
const SWIPE_RUBBERBAND_FACTOR = 0.2;
const SWIPE_VELOCITY_THRESHOLD = 0.11;
const SWIPE_CLOSE_DURATION_MS = 200;
const TOUCH_POINTER_TYPE = 'touch';
const FOCUSED_INPUT_SELECTOR = 'input:focus';
const DRAGGING_TRUE = 'true';
const DRAGGING_FALSE = 'false';

/** 横方向のドラッグ中はDOMを直接更新して再描画を防ぎ、離した位置で開閉を確定する。 */
export function useSetSwipe(open: boolean, setOpen: (open: boolean) => void) {
  const contentRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLDivElement>(null);
  const start = useRef<{
    id: number;
    x: number;
    y: number;
    time: number;
    horizontal: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const wasVisible = useRef(open);
  const hideTimer = useRef<number | null>(null);
  const restingOffset = open ? SET_SWIPE_ACTION_WIDTH : 0;

  function clearHideTimer() {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }

  useEffect(() => () => clearHideTimer(), []);

  function applySwipeDom(
    offset: number,
    dragging: boolean,
    actionOpen: boolean,
  ) {
    const content = contentRef.current;

    if (content) {
      content.dataset.dragging = dragging ? DRAGGING_TRUE : DRAGGING_FALSE;
      content.style.translate = `${-offset}px`;
    }

    const action = actionRef.current;

    if (action) {
      const hidden = !actionOpen || dragging;

      action.inert = hidden;
      action.setAttribute(
        'aria-hidden',
        hidden ? DRAGGING_TRUE : DRAGGING_FALSE,
      );
      clearHideTimer();
      if (offset > 0) {
        action.style.visibility = 'visible';
        wasVisible.current = true;
      } else if (wasVisible.current && !dragging && !prefersReducedMotion()) {
        hideTimer.current = window.setTimeout(() => {
          if (actionRef.current) {
            actionRef.current.style.visibility = 'hidden';
          }

          wasVisible.current = false;
          hideTimer.current = null;
        }, SWIPE_CLOSE_DURATION_MS);
      } else {
        action.style.visibility = 'hidden';
        wasVisible.current = false;
      }
    }
  }

  useLayoutEffect(() => {
    if (!start.current?.horizontal) {
      applySwipeDom(restingOffset, false, open);
    }
  }, [restingOffset, open]);

  function revealOffset(dx: number) {
    const raw = restingOffset - dx;

    if (raw <= 0) {
      return 0;
    }

    if (raw <= SET_SWIPE_ACTION_WIDTH) {
      return raw;
    }

    return (
      SET_SWIPE_ACTION_WIDTH +
      (raw - SET_SWIPE_ACTION_WIDTH) * SWIPE_RUBBERBAND_FACTOR
    );
  }

  const handlers = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      suppressClick.current = false;
      const { target, pointerType, isPrimary, pointerId, clientX, clientY } =
        event;

      if (
        pointerType !== TOUCH_POINTER_TYPE ||
        !isPrimary ||
        (target instanceof Element && target.closest(FOCUSED_INPUT_SELECTOR))
      ) {
        return;
      }

      start.current = {
        id: pointerId,
        x: clientX,
        y: clientY,
        time: event.timeStamp,
        horizontal: false,
      };
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const origin = start.current;

      if (origin?.id !== event.pointerId) {
        return;
      }

      const dx = event.clientX - origin.x;
      const dy = event.clientY - origin.y;

      if (
        !origin.horizontal &&
        Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_START_PX
      ) {
        return;
      }

      if (!origin.horizontal && Math.abs(dx) <= Math.abs(dy)) {
        start.current = null;

        return;
      }

      if (!origin.horizontal) {
        origin.horizontal = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      applySwipeDom(revealOffset(dx), true, open);
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const origin = start.current;

      if (origin?.id !== event.pointerId) {
        return;
      }

      start.current = null;
      if (!origin.horizontal) {
        return;
      }

      suppressClick.current = true;
      const dx = event.clientX - origin.x;
      const elapsed = Math.max(1, event.timeStamp - origin.time);
      const velocity = -dx / elapsed;
      const shouldOpen =
        velocity > SWIPE_VELOCITY_THRESHOLD
          ? true
          : velocity < -SWIPE_VELOCITY_THRESHOLD
            ? false
            : revealOffset(dx) >= SWIPE_OPEN_THRESHOLD;

      applySwipeDom(shouldOpen ? SET_SWIPE_ACTION_WIDTH : 0, false, shouldOpen);
      if (open !== shouldOpen) {
        setOpen(shouldOpen);
      }
    },
    onPointerCancel() {
      start.current = null;
      applySwipeDom(restingOffset, false, open);
    },
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      if (suppressClick.current && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }

      suppressClick.current = false;
    },
  };

  return {
    contentRef,
    actionRef,
    handlers,
    offset: restingOffset,
  };
}
