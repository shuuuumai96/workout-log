import { useRef, type MouseEvent, type PointerEvent } from 'react';

const TOUCH_POINTER_TYPE = 'touch';
const SWIPE_START_PX = 10;
const HORIZONTAL_RATIO = 1.15;
const SWIPE_COMMIT_PX = 48;
const SWIPE_FLICK_MIN_PX = 24;
const SWIPE_FLICK_VELOCITY = 0.28;
const MAX_FREE_DRAG_PX = 88;
const FREE_RUBBERBAND_FACTOR = 0.25;
const EDGE_RUBBERBAND_FACTOR = 0.2;
const MAX_EDGE_DRAG_PX = 36;
const SNAP_BACK_DURATION_MS = 220;
const SNAP_BACK_EASING = 'cubic-bezier(0.23, 1, 0.32, 1)';
const DEFAULT_IGNORE_SELECTOR =
  'input, textarea, select, dialog, [data-swipe-ignore]';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

type DragState = {
  id: number;
  startX: number;
  startY: number;
  startTime: number;
  lastX: number;
  lastTime: number;
  prevX: number;
  prevTime: number;
  horizontal: boolean;
  visualOffset: number;
};

function dampedOffset(dx: number, available: boolean) {
  const sign = Math.sign(dx);
  const abs = Math.abs(dx);

  if (!available) {
    return sign * Math.min(MAX_EDGE_DRAG_PX, abs * EDGE_RUBBERBAND_FACTOR);
  }

  if (abs <= MAX_FREE_DRAG_PX) {
    return dx;
  }

  return (
    sign *
    (MAX_FREE_DRAG_PX + (abs - MAX_FREE_DRAG_PX) * FREE_RUBBERBAND_FACTOR)
  );
}

/**
 * 画面・カレンダーの左右スワイプページングを提供する。
 * 縦スクロールとの誤爆を防ぐため横移動が縦の `HORIZONTAL_RATIO` 倍以上になってからドラッグを確定し、
 * 移動先がない方向ではラバーバンド減衰、スワイプ直後の合成 `click` はキャプチャ段階で抑止する。
 */
export function useSwipePaging({
  onPrevious,
  onNext,
  enabled = true,
  ignoreSelector,
}: {
  onPrevious?: () => void;
  onNext?: () => void;
  enabled?: boolean;
  ignoreSelector?: string;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const snapAnimationRef = useRef<Animation | null>(null);
  const suppressClickRef = useRef(false);

  function cancelSnap() {
    snapAnimationRef.current?.cancel();
    snapAnimationRef.current = null;
  }

  function clearTransform() {
    const surface = surfaceRef.current;

    if (surface) {
      surface.style.transform = '';
    }
  }

  function snapBack(fromOffset: number) {
    const surface = surfaceRef.current;

    if (!surface) {
      return;
    }

    surface.style.transform = '';
    if (
      Math.abs(fromOffset) < 1 ||
      window.matchMedia(REDUCED_MOTION_QUERY).matches
    ) {
      return;
    }

    cancelSnap();
    snapAnimationRef.current = surface.animate(
      [
        { transform: `translateX(${fromOffset}px)` },
        { transform: 'translateX(0)' },
      ],
      {
        duration: SNAP_BACK_DURATION_MS,
        easing: SNAP_BACK_EASING,
      },
    );
  }

  function isIgnored(target: EventTarget | null) {
    if (!(target instanceof Element)) {
      return false;
    }

    if (target.closest(DEFAULT_IGNORE_SELECTOR)) {
      return true;
    }

    return Boolean(ignoreSelector && target.closest(ignoreSelector));
  }

  const handlers = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      suppressClickRef.current = false;
      if (
        !enabled ||
        event.pointerType !== TOUCH_POINTER_TYPE ||
        !event.isPrimary ||
        isIgnored(event.target)
      ) {
        return;
      }

      cancelSnap();
      dragRef.current = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTime: event.timeStamp,
        lastX: event.clientX,
        lastTime: event.timeStamp,
        prevX: event.clientX,
        prevTime: event.timeStamp,
        horizontal: false,
        visualOffset: 0,
      };
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const drag = dragRef.current;

      if (drag?.id !== event.pointerId) {
        return;
      }

      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;

      if (
        !drag.horizontal &&
        Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_START_PX
      ) {
        return;
      }

      if (!drag.horizontal && Math.abs(dx) <= Math.abs(dy) * HORIZONTAL_RATIO) {
        dragRef.current = null;

        return;
      }

      if (!drag.horizontal) {
        drag.horizontal = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      drag.prevX = drag.lastX;
      drag.prevTime = drag.lastTime;
      drag.lastX = event.clientX;
      drag.lastTime = event.timeStamp;

      const available = dx > 0 ? Boolean(onPrevious) : Boolean(onNext);
      const offset = dampedOffset(dx, available);

      drag.visualOffset = offset;
      const surface = surfaceRef.current;

      if (surface) {
        surface.style.transform = `translateX(${offset}px)`;
      }
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const drag = dragRef.current;

      if (drag?.id !== event.pointerId) {
        return;
      }

      dragRef.current = null;
      if (!drag.horizontal) {
        return;
      }

      suppressClickRef.current = true;
      const dx = event.clientX - drag.startX;
      const recentElapsed = event.timeStamp - drag.prevTime;
      const totalElapsed = Math.max(1, event.timeStamp - drag.startTime);
      const velocity =
        recentElapsed > 0 && recentElapsed < 120
          ? (event.clientX - drag.prevX) / recentElapsed
          : dx / totalElapsed;
      const movingRight = dx > 0;
      const directionAligned =
        velocity === 0 || Math.sign(velocity) === Math.sign(dx);
      const passedDistance =
        Math.abs(dx) >= SWIPE_COMMIT_PX && directionAligned;
      const passedFlick =
        Math.abs(dx) >= SWIPE_FLICK_MIN_PX &&
        directionAligned &&
        Math.abs(velocity) >= SWIPE_FLICK_VELOCITY;
      const action = movingRight ? onPrevious : onNext;

      if (action && (passedDistance || passedFlick)) {
        clearTransform();
        action();

        return;
      }

      snapBack(drag.visualOffset);
    },
    onPointerCancel() {
      const drag = dragRef.current;

      dragRef.current = null;
      if (drag?.horizontal) {
        snapBack(drag.visualOffset);
      }
    },
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (suppressClickRef.current && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }

      suppressClickRef.current = false;
    },
  };

  return { surfaceRef, handlers };
}
