import { useLayoutEffect, useRef } from 'react';
import { REDUCED_MOTION_QUERY } from '../lib/useReducedMotion';
import { ROUTE_PATHS } from './routeParams';

const DETAIL_PAGES: Record<string, string> = {
  [ROUTE_PATHS.recordExercises]: ROUTE_PATHS.record,
  [ROUTE_PATHS.exercises]: ROUTE_PATHS.settings,
  [ROUTE_PATHS.templates]: ROUTE_PATHS.settings,
};
const DETAIL_OFFSET_PX = 32;
const DETAIL_DURATION_MS = 240;

/** 詳細は右から入り、親へ戻ると左から戻す。タブ間は即座に切り替える。 */
export function usePageMotion(pathname: string) {
  const content = useRef<HTMLDivElement>(null);
  const previous = useRef(pathname);

  useLayoutEffect(() => {
    const from = previous.current;

    previous.current = pathname;
    const media = window.matchMedia(REDUCED_MOTION_QUERY);

    if (from === pathname || media.matches) {
      return;
    }

    const entering = Boolean(DETAIL_PAGES[pathname]);
    const returning = DETAIL_PAGES[from] === pathname;

    if (!entering && !returning) {
      return;
    }

    const offset = entering ? DETAIL_OFFSET_PX : -DETAIL_OFFSET_PX;
    const animation = content.current?.animate(
      [
        { opacity: 0.3, transform: `translateX(${offset}px)` },
        { opacity: 1, transform: 'translateX(0)' },
      ],
      {
        duration: DETAIL_DURATION_MS,
        easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
      },
    );
    const stop = () => {
      if (media.matches) {
        animation?.cancel();
      }
    };

    media.addEventListener('change', stop);

    return () => {
      animation?.cancel();
      media.removeEventListener('change', stop);
    };
  }, [pathname]);

  return content;
}
