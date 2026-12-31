import {
  useCallback,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  DEFAULT_SPRING,
  MOMENTUM_SPRING,
  projectMomentum,
  rubberband,
  stepSpring,
  type SpringParams,
} from './springPhysics';

const DRAG_HYSTERESIS_PX = 8;
const VELOCITY_WINDOW_MS = 90;
const DISMISS_RATIO = 0.34;
const SHEET_HEIGHT_FALLBACK = 360;
const FLICK_VELOCITY_THRESHOLD = 350;
const BACKDROP_MAX_ALPHA = 0.4;
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

type PointerSample = {
  y: number;
  time: number;
};

type DragSession = {
  pointerId: number;
  startY: number;
  baseOffsetY: number;
  active: boolean;
  fromBody: boolean;
  samples: PointerSample[];
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

function computeReleaseVelocity(
  samples: PointerSample[],
  releaseTime: number,
): number {
  if (samples.length < 2) {
    return 0;
  }

  const latest = samples[samples.length - 1];

  if (releaseTime - latest.time > VELOCITY_WINDOW_MS) {
    return 0;
  }

  const cutoff = latest.time - VELOCITY_WINDOW_MS;
  let oldest = samples[0];

  for (let index = samples.length - 2; index >= 0; index -= 1) {
    oldest = samples[index];
    if (oldest.time <= cutoff) {
      break;
    }
  }

  const dtMs = latest.time - oldest.time;

  return dtMs > 0 ? ((latest.y - oldest.y) / dtMs) * 1000 : 0;
}

/**
 * ボトムシートの1:1ドラッグ追従・ラバーバンド・慣性投影・割り込み可能スプリングを管理する。
 */
export function useSheetDrag(
  dialogRef: RefObject<HTMLDialogElement | null>,
  onClose: () => void,
) {
  const offsetYRef = useRef(0);
  const velocityRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<DragSession | null>(null);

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
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const animateTo = useCallback(
    (
      targetY: number,
      initialVelocity: number,
      params: SpringParams,
      onComplete?: () => void,
    ) => {
      stopAnimation();

      if (prefersReducedMotion()) {
        applyPresentation(targetY);
        velocityRef.current = 0;
        onComplete?.();

        return;
      }

      velocityRef.current = initialVelocity;
      let lastTime = performance.now();

      const tick = (now: number) => {
        const dt = (now - lastTime) / 1000;

        lastTime = now;
        const next = stepSpring(
          offsetYRef.current,
          targetY,
          velocityRef.current,
          dt,
          params,
        );

        velocityRef.current = next.velocity;
        applyPresentation(next.value);

        if (next.settled) {
          rafRef.current = null;
          onComplete?.();

          return;
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [applyPresentation, stopAnimation],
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

    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      baseOffsetY: offsetYRef.current,
      active: false,
      fromBody,
      samples: [{ y: event.clientY, time: performance.now() }],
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

    session.samples.push({ y: event.clientY, time: performance.now() });
    if (session.samples.length > 10) {
      session.samples.shift();
    }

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

    const velocity = computeReleaseVelocity(session.samples, performance.now());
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
