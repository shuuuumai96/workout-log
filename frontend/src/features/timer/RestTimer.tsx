import { Button } from 'konsta/react';
import { memo, useEffect, useRef, useState } from 'react';
import { CloseIcon } from '../../components/Icons';
import { formatRestTime, RestDurationEditor } from './RestDurationEditor';
import { useRestTimer, type AutoStartTrigger } from './useRestTimer';

const POINTER_DOWN_EVENT = 'pointerdown';
const KEY_DOWN_EVENT = 'keydown';
const ESCAPE_KEY = 'Escape';

export const RestTimer = memo(function RestTimer({
  shown,
  exerciseId,
  exerciseName,
  exerciseRestSeconds,
  onChangeExerciseRestSeconds,
  autoStartTrigger,
}: {
  shown: boolean;
  exerciseId?: string;
  exerciseName?: string;
  exerciseRestSeconds?: number;
  onChangeExerciseRestSeconds?: (seconds: number) => void;
  autoStartTrigger?: AutoStartTrigger | null;
}) {
  const timer = useRestTimer({
    exerciseId,
    exerciseRestSeconds,
    autoStartTrigger,
  });

  return shown ? (
    <RestTimerRow
      timer={timer}
      exerciseName={exerciseName}
      onChangeExerciseRestSeconds={onChangeExerciseRestSeconds}
    />
  ) : null;
});

function RestTimerRow({
  timer,
  exerciseName,
  onChangeExerciseRestSeconds,
}: {
  timer: ReturnType<typeof useRestTimer>;
  exerciseName?: string;
  onChangeExerciseRestSeconds?: (seconds: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const notificationRef = useRef<HTMLDivElement>(null);
  const bellButtonRef = useRef<HTMLButtonElement>(null);
  const { duration, remaining, running, finished, notificationsEnabled } =
    timer;
  const time = formatRestTime(remaining);
  const paused = !running && remaining < duration && remaining > 0;
  const showProgress = running || paused;
  const canReset = running || paused || finished;
  const progress =
    duration > 0 ? Math.max(0, Math.min(1, remaining / duration)) : 0;

  useEffect(() => {
    if (!notificationOpen) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const container = notificationRef.current;

      if (
        container &&
        event.target instanceof Node &&
        !container.contains(event.target)
      ) {
        setNotificationOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === ESCAPE_KEY) {
        event.preventDefault();
        setNotificationOpen(false);
        bellButtonRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener(POINTER_DOWN_EVENT, handlePointerDown, true);
    document.addEventListener(KEY_DOWN_EVENT, handleKeyDown);

    return () => {
      document.removeEventListener(POINTER_DOWN_EVENT, handlePointerDown, true);
      document.removeEventListener(KEY_DOWN_EVENT, handleKeyDown);
    };
  }, [notificationOpen]);

  return (
    <div
      className={`rest-timer relative flex items-center justify-between gap-2 border-t border-app-ink/5 py-1 transition-colors ${
        finished ? '-mx-2 rounded-lg bg-primary/12 px-2' : ''
      }`}
      role="region"
      aria-label="休憩タイマー"
      data-running={running}
      data-finished={finished}
    >
      <div className="timer-display flex min-w-0 items-center gap-1.5 text-xs text-app-ink/60">
        {finished ? (
          <span
            className="timer-finished-badge truncate text-sm font-bold text-primary"
            role="status"
          >
            休憩終了！次のセットへ
          </span>
        ) : (
          <span className="whitespace-nowrap">休憩</span>
        )}
        <span role="timer" className={finished ? 'sr-only' : 'shrink-0'}>
          <button
            type="button"
            aria-label={`休憩時間を編集 ${time}`}
            className="flex h-10 min-w-14 cursor-pointer items-center justify-center gap-1 rounded-lg bg-app-ink/[0.06] px-2.5 text-lg leading-none font-semibold text-app-ink tabular-nums active:bg-app-ink/12"
            onClick={() => setEditing(true)}
          >
            <span>{time}</span>
            <svg
              viewBox="0 0 12 12"
              aria-hidden="true"
              className="size-3 text-app-ink/45"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 4.5 6 7.5 9 4.5" />
            </svg>
          </button>
        </span>
      </div>

      <div className="timer-actions flex shrink-0 items-center">
        <Button
          rounded
          large
          inline
          clear
          className="timer-toggle w-[4.5rem]! whitespace-nowrap"
          colors={{ textIos: 'text-app-action' }}
          onClick={timer.toggle}
        >
          {running ? '一時停止' : paused ? '再開' : '開始'}
        </Button>
        <Button
          rounded
          large
          inline
          clear
          disabled={!canReset}
          className="icon-button timer-reset size-11! shrink-0 p-0! text-xl! disabled:opacity-30 [&_svg]:size-[18px]"
          colors={{ textIos: 'text-app-ink/60' }}
          aria-label="休憩タイマーをリセット"
          onClick={timer.reset}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 4v6h6" />
            <path d="M3 10a9 9 0 1 1 2.6 8.4" />
          </svg>
        </Button>
        <div ref={notificationRef} className="timer-notifications relative">
          <button
            ref={bellButtonRef}
            type="button"
            aria-label="休憩終了の通知"
            aria-expanded={notificationOpen}
            className={`grid size-11 cursor-pointer place-items-center rounded-lg ${
              notificationsEnabled ? 'text-primary' : 'text-app-ink/60'
            }`}
            onClick={() => setNotificationOpen((open) => !open)}
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="size-[18px]"
              fill={notificationsEnabled ? 'currentColor' : 'none'}
              fillOpacity={notificationsEnabled ? 0.16 : 0}
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0" />
            </svg>
          </button>
          {notificationOpen && (
            <div className="timer-notifications-popover absolute top-full right-0 z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] space-y-2.5 rounded-xl border border-app-ink/10 bg-app-panel p-4 shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-app-ink">
                  休憩終了の通知
                </span>
                <button
                  type="button"
                  aria-label="通知設定を閉じる"
                  className="grid size-8 cursor-pointer place-items-center rounded-lg text-app-ink/55 active:bg-app-ink/10"
                  onClick={() => setNotificationOpen(false)}
                >
                  <CloseIcon className="size-3.5" />
                </button>
              </div>
              <p
                className="notification-status m-0 text-xs leading-relaxed text-app-ink/70"
                role="status"
              >
                {timer.notificationStatus}
              </p>
              <Button
                rounded
                large
                inline
                clear
                className="w-full!"
                colors={{ textIos: 'text-app-action' }}
                onClick={() => void timer.enableNotifications()}
              >
                {notificationsEnabled
                  ? 'テスト通知を送る'
                  : '通知を有効にしてテスト'}
              </Button>
            </div>
          )}
        </div>
      </div>

      {showProgress && (
        <span
          aria-hidden="true"
          className="rest-timer-progress pointer-events-none absolute right-0 bottom-0 left-0 h-0.5 origin-left rounded-full bg-primary/70"
          style={{
            transform: `scaleX(${progress})`,
            transition: running ? 'transform 1000ms linear' : 'none',
          }}
        />
      )}

      {editing && (
        <RestDurationEditor
          duration={duration}
          remaining={remaining}
          running={running}
          exerciseName={exerciseName}
          autoStart={timer.autoStart}
          onToggleAutoStart={timer.setAutoStart}
          onSelectDuration={(seconds) => {
            timer.changeDuration(seconds);
            onChangeExerciseRestSeconds?.(seconds);
            setEditing(false);
          }}
          onAdjustRemaining={(delta) => {
            timer.adjustRemaining(delta);
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
