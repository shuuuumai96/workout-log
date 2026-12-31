import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import {
  DEFAULT_SPRING,
  MOMENTUM_SPRING,
  projectMomentum,
  rubberband,
  stepSpring,
} from '../../components/springPhysics';
import { prefersReducedMotion } from '../../lib/useReducedMotion';

export const SET_SWIPE_ACTION_WIDTH = 80;
const SWIPE_START_PX = 8;
const SWIPE_OPEN_THRESHOLD = SET_SWIPE_ACTION_WIDTH / 2;
const VELOCITY_WINDOW_MS = 90;
const FLICK_VELOCITY_THRESHOLD = 280;
const TOUCH_POINTER_TYPE = 'touch';
const FOCUSED_INPUT_SELECTOR = 'input:focus';
const DRAGGING_TRUE = 'true';
const DRAGGING_FALSE = 'false';

type PointerSample = {
  x: number;
  time: number;
};

function computeReleaseVelocityX(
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

  return dtMs > 0 ? ((oldest.x - latest.x) / dtMs) * 1000 : 0;
}

/**
 * セット行の左スワイプ（2段階削除）を1:1追従＋割り込み可能スプリングで制御する。
 * ドラッグ中およびスプリング補間中はDOMを直接更新して再描画を抑える。
 */
export function useSetSwipe(open: boolean, setOpen: (open: boolean) => void) {
  const contentRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(open ? SET_SWIPE_ACTION_WIDTH : 0);
  const velocityRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const start = useRef<{
    id: number;
    x: number;
    y: number;
    baseOffset: number;
    horizontal: boolean;
    samples: PointerSample[];
  } | null>(null);
  const suppressClick = useRef(false);
  const restingOffset = open ? SET_SWIPE_ACTION_WIDTH : 0;

  const stopAnimation = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const applySwipeDom = useCallback(
    (offset: number, dragging: boolean, actionOpen: boolean) => {
      offsetRef.current = offset;
      const content = contentRef.current;

      if (content) {
        content.dataset.dragging = dragging ? DRAGGING_TRUE : DRAGGING_FALSE;
        content.style.translate =
          offset === 0 ? '0px' : `${(-offset).toFixed(2)}px`;
      }

      const action = actionRef.current;

      if (action) {
        const hidden = !actionOpen || dragging;

        action.inert = hidden;
        action.setAttribute(
          'aria-hidden',
          hidden ? DRAGGING_TRUE : DRAGGING_FALSE,
        );
        action.style.visibility = offset > 0.5 ? 'visible' : 'hidden';
      }
    },
    [],
  );

  const animateTo = useCallback(
    (targetOffset: number, initialVelocity: number, actionOpen: boolean) => {
      stopAnimation();

      if (prefersReducedMotion()) {
        velocityRef.current = 0;
        applySwipeDom(targetOffset, false, actionOpen);

        return;
      }

      const params =
        Math.abs(initialVelocity) > FLICK_VELOCITY_THRESHOLD
          ? MOMENTUM_SPRING
          : DEFAULT_SPRING;

      velocityRef.current = initialVelocity;
      let lastTime = performance.now();

      const tick = (now: number) => {
        const dt = (now - lastTime) / 1000;

        lastTime = now;
        const next = stepSpring(
          offsetRef.current,
          targetOffset,
          velocityRef.current,
          dt,
          params,
        );

        velocityRef.current = next.velocity;
        applySwipeDom(Math.max(0, next.value), false, actionOpen);

        if (next.settled) {
          rafRef.current = null;
          applySwipeDom(targetOffset, false, actionOpen);

          return;
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [applySwipeDom, stopAnimation],
  );

  useEffect(() => () => stopAnimation(), [stopAnimation]);

  useLayoutEffect(() => {
    if (start.current?.horizontal) {
      return;
    }

    if (Math.abs(offsetRef.current - restingOffset) < 0.5) {
      applySwipeDom(restingOffset, false, open);
    } else {
      animateTo(restingOffset, velocityRef.current, open);
    }
  }, [restingOffset, open, applySwipeDom, animateTo]);

  function revealOffset(baseOffset: number, dx: number) {
    const raw = baseOffset - dx;

    if (raw <= 0) {
      return 0;
    }

    if (raw <= SET_SWIPE_ACTION_WIDTH) {
      return raw;
    }

    return (
      SET_SWIPE_ACTION_WIDTH +
      rubberband(raw - SET_SWIPE_ACTION_WIDTH, SET_SWIPE_ACTION_WIDTH, 0.4)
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

      stopAnimation();
      start.current = {
        id: pointerId,
        x: clientX,
        y: clientY,
        baseOffset: offsetRef.current,
        horizontal: false,
        samples: [{ x: clientX, time: performance.now() }],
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

      origin.samples.push({ x: event.clientX, time: performance.now() });
      if (origin.samples.length > 10) {
        origin.samples.shift();
      }

      applySwipeDom(revealOffset(origin.baseOffset, dx), true, open);
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const origin = start.current;

      if (origin?.id !== event.pointerId) {
        return;
      }

      start.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      if (!origin.horizontal) {
        if (Math.abs(offsetRef.current - restingOffset) >= 0.5) {
          animateTo(restingOffset, 0, open);
        }

        return;
      }

      suppressClick.current = true;
      const velocity = computeReleaseVelocityX(
        origin.samples,
        performance.now(),
      );
      const projected = offsetRef.current + projectMomentum(velocity, 0.992);
      const shouldOpen = projected >= SWIPE_OPEN_THRESHOLD;

      animateTo(shouldOpen ? SET_SWIPE_ACTION_WIDTH : 0, velocity, shouldOpen);
      if (open !== shouldOpen) {
        setOpen(shouldOpen);
      }
    },
    onPointerCancel() {
      start.current = null;
      animateTo(restingOffset, 0, open);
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
