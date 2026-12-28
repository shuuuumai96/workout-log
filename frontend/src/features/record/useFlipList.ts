import { useCallback, useLayoutEffect, useRef } from 'react';

const FLIP_DURATION_MS = 220;
const FLIP_EASING = 'cubic-bezier(0.77, 0, 0.175, 1)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * 種目やセットの並べ替え時に FLIP（First-Last-Invert-Play）で位置移動を補間する。
 * 並べ替え直前に `capture()` で各要素の `top` を記録し、DOM 更新直後の `useLayoutEffect` で
 * 旧位置からの差分を `translateY` でアニメーションさせる（`prefers-reduced-motion` 時は無効）。
 */
export function useFlipList(orderKey: string) {
  const containerRef = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<Map<string, number> | null>(null);

  const capture = useCallback(() => {
    const container = containerRef.current;

    if (!container || window.matchMedia(REDUCED_MOTION_QUERY).matches) {
      snapshotRef.current = null;

      return;
    }

    const positions = new Map<string, number>();

    container
      .querySelectorAll<HTMLElement>(':scope > [data-flip-id]')
      .forEach((element) => {
        const id = element.dataset.flipId;

        if (id) {
          positions.set(id, element.getBoundingClientRect().top);
        }
      });
    snapshotRef.current = positions;
  }, []);

  useLayoutEffect(() => {
    const previous = snapshotRef.current;
    const container = containerRef.current;

    snapshotRef.current = null;
    if (!previous || !container) {
      return;
    }

    container
      .querySelectorAll<HTMLElement>(':scope > [data-flip-id]')
      .forEach((element) => {
        const id = element.dataset.flipId;
        const oldTop = id ? previous.get(id) : undefined;

        if (oldTop === undefined) {
          return;
        }

        const deltaY = oldTop - element.getBoundingClientRect().top;

        if (Math.abs(deltaY) < 1) {
          return;
        }

        element.animate(
          [
            { transform: `translateY(${deltaY}px)` },
            { transform: 'translateY(0)' },
          ],
          { duration: FLIP_DURATION_MS, easing: FLIP_EASING },
        );
      });
  }, [orderKey]);

  return { containerRef, capture };
}
