import {
  useCallback,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  createSpringAnimator,
  createVelocitySampler,
  DEFAULT_SPRING,
  MOMENTUM_SPRING,
  prefersReducedMotion,
  projectMomentum,
  rubberband,
  type SpringAnimator,
  type SpringParams,
  type VelocitySampler,
} from './springPhysics';

const DRAG_HYSTERESIS_PX = 8;
const DISMISS_RATIO = 0.34;
const SHEET_HEIGHT_FALLBACK = 360;
const FLICK_VELOCITY_THRESHOLD = 350;
const BACKDROP_MAX_ALPHA = 0.4;

type DragSession = {
  pointerId: number;
  startY: number;
  baseOffsetY: number;
  active: boolean;
  fromBody: boolean;
  sampler: VelocitySampler;
};

/**
 * ボトムシートの1:1ドラッグ追従・ラバーバンド・慣性投影・割り込み可能スプリングを管理する。
 */
export function useSheetDrag(
  dialogRef: RefObject<HTMLDialogElement | null>,
  onClose: () => void,
) {
  const offsetYRef = useRef(0);
  const animatorRef = useRef<SpringAnimator | null>(null);
  const dragRef = useRef<DragSession | null>(null);

  const getAnimator = useCallback(() => {
    animatorRef.current ??= createSpringAnimator();

    return animatorRef.current;
  }, []);

  const applyPresentation = useCallback(
    (offsetY: number) => {
      const dialog = dialogRef.current;

      offsetYRef.current = offsetY;
      if (!dialog) {
        return;
      }

      const height =
        dialog.getBoundingClientRect().height || SHEET_HEIGHT_FALLBACK;
      const dismissProgress = Math.min(1, Math.max(0, offsetY / height));
      const backdropAlpha = (1 - dismissProgress) * BACKDROP_MAX_ALPHA;

      dialog.style.transform =
        offsetY === 0 ? '' : `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;
      dialog.style.setProperty(
        '--sheet-backdrop-alpha',
        backdropAlpha.toFixed(3),
      );
    },
    [dialogRef],
  );

  const stopAnimation = useCallback(() => {
    animatorRef.current?.stop();
  }, []);

  const animateTo = useCallback(
    (
      targetY: number,
      initialVelocity: number,
      params: SpringParams,
      onComplete?: () => void,
    ) => {
      getAnimator().animateTo({
        from: offsetYRef.current,
        target: targetY,
        initialVelocity,
        params,
        onFrame: applyPresentation,
        onComplete,
      });
    },
    [applyPresentation, getAnimator],
  );

  const dismiss = useCallback(
    (initialVelocity = 0) => {
      if (prefersReducedMotion()) {
        onClose();

        return;
      }

      const height =
        dialogRef.current?.getBoundingClientRect().height ||
        SHEET_HEIGHT_FALLBACK;

      animateTo(
        height + 24,
        Math.max(initialVelocity, 0),
        DEFAULT_SPRING,
        onClose,
      );
    },
    [animateTo, dialogRef, onClose],
  );

  const startDragSession = (
    event: ReactPointerEvent<HTMLElement>,
    fromBody: boolean,
  ) => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }

    const target = event.target as HTMLElement | null;

    if (target?.closest('button, input, select, textarea, a')) {
      return;
    }

    if (fromBody) {
      if (event.pointerType === 'mouse') {
        return;
      }

      const dialog = dialogRef.current;

      if (!dialog || dialog.scrollTop > 0) {
        return;
      }

      let cursor = target;

      while (cursor && cursor !== dialog) {
        if (cursor.scrollTop > 0) {
          return;
        }

        cursor = cursor.parentElement;
      }
    }

    stopAnimation();
    if (!fromBody) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }

    const sampler = createVelocitySampler();

    sampler.reset(event.clientY);
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      baseOffsetY: offsetYRef.current,
      active: false,
      fromBody,
      sampler,
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    startDragSession(event, false);
  };

  const onBodyPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    startDragSession(event, true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const session = dragRef.current;

    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    const rawDelta = event.clientY - session.startY;

    if (!session.active) {
      if (Math.abs(rawDelta) < DRAG_HYSTERESIS_PX) {
        return;
      }

      if (session.fromBody) {
        if (rawDelta <= 0 || (dialogRef.current?.scrollTop ?? 0) > 0) {
          dragRef.current = null;

          return;
        }

        event.currentTarget.setPointerCapture(event.pointerId);
      }

      session.active = true;
    }

    session.sampler.record(event.clientY);

    const rawOffset = session.baseOffsetY + rawDelta;
    const height =
      dialogRef.current?.getBoundingClientRect().height ||
      SHEET_HEIGHT_FALLBACK;
    const nextOffset =
      rawOffset < 0 ? -rubberband(-rawOffset, height, 0.55) : rawOffset;

    applyPresentation(nextOffset);
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    const session = dragRef.current;

    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (!session.active) {
      if (offsetYRef.current !== 0) {
        animateTo(0, 0, DEFAULT_SPRING);
      }

      return;
    }

    const velocity = session.sampler.velocity();
    const height =
      dialogRef.current?.getBoundingClientRect().height ||
      SHEET_HEIGHT_FALLBACK;
    const projected = offsetYRef.current + projectMomentum(velocity, 0.996);

    if (projected > height * DISMISS_RATIO) {
      dismiss(velocity);
    } else {
      const spring =
        Math.abs(velocity) > FLICK_VELOCITY_THRESHOLD
          ? MOMENTUM_SPRING
          : DEFAULT_SPRING;

      animateTo(0, velocity, spring);
    }
  };

  return {
    dismiss,
    stopAnimation,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
    bodyProps: {
      onPointerDown: onBodyPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
  };
}
