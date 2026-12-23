import { useLayoutEffect, useRef, type RefObject } from 'react';
import { prefersReducedMotion } from '../../lib/useReducedMotion';

const DATE_SLIDE_OFFSET_PX = 36;
const DATE_SLIDE_DURATION_MS = 240;
const SUMMARY_OFFSET_PX = 32;
const SUMMARY_DURATION_MS = 240;
const REDUCED_FADE_DURATION_MS = 160;
const MOTION_EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/** 日付移動や成果表示への切替時に進行方向へ合わせた軽いトランジションを再生する。 */
export function useRecordTransition(
  viewContentRef: RefObject<HTMLDivElement | null>,
  date: string,
  summary: boolean,
) {
  const previousDateRef = useRef(date);
  const previousSummaryRef = useRef(summary);

  useLayoutEffect(() => {
    const element = viewContentRef.current;
    const prevDate = previousDateRef.current;
    const prevSummary = previousSummaryRef.current;

    previousDateRef.current = date;
    previousSummaryRef.current = summary;
    if (!element) {
      return;
    }

    const summaryChanged = prevSummary !== summary;
    const dateChanged = prevDate !== date && !summary;

    if (!summaryChanged && !dateChanged) {
      return;
    }

    const reduced = prefersReducedMotion();
    const offset = summaryChanged
      ? summary
        ? SUMMARY_OFFSET_PX
        : -SUMMARY_OFFSET_PX
      : date > prevDate
        ? DATE_SLIDE_OFFSET_PX
        : -DATE_SLIDE_OFFSET_PX;
    const duration = reduced
      ? REDUCED_FADE_DURATION_MS
      : summaryChanged
        ? SUMMARY_DURATION_MS
        : DATE_SLIDE_DURATION_MS;
    const keyframes = reduced
      ? [{ opacity: 0.45 }, { opacity: 1 }]
      : [
          {
            opacity: summaryChanged ? 0.3 : 0.35,
            transform: `translateX(${offset}px)`,
          },
          { opacity: 1, transform: 'translateX(0)' },
        ];
    const animation = element.animate(keyframes, {
      duration,
      easing: reduced ? 'ease' : MOTION_EASE_OUT,
    });

    return () => animation.cancel();
  }, [viewContentRef, date, summary]);
}
