import { Button } from 'konsta/react';
import { useState } from 'react';
import { SECONDS_PER_MINUTE } from '../../../../shared/domain';
import { REST_SECONDS } from '../../../../shared/setFields';
import { BottomSheet } from '../../components/BottomSheet';

const DIGITS_PATTERN = /^\d+$/;
const PRESET_SECONDS = [60, 90, 120, 150, 180, 300] as const;
const CUSTOM_STEPS = [
  { label: '−30秒', delta: -30 },
  { label: '−15秒', delta: -15 },
  { label: '+15秒', delta: 15 },
  { label: '+30秒', delta: 30 },
] as const;
const RUNNING_ADJUSTMENTS = [
  { label: '−30秒', delta: -30 },
  { label: '+30秒', delta: 30 },
  { label: '+1分', delta: 60 },
] as const;

export function formatRestTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = String(totalSeconds % SECONDS_PER_MINUTE).padStart(2, '0');

  return `${minutes}:${seconds}`;
}

function splitMinutesAndSeconds(totalSeconds: number) {
  return {
    minutes: String(Math.floor(totalSeconds / SECONDS_PER_MINUTE)),
    seconds: String(totalSeconds % SECONDS_PER_MINUTE).padStart(2, '0'),
  };
}

function parseDraftSeconds(minutes: string, seconds: string): number | null {
  const trimmedMinutes = minutes.trim();
  const trimmedSeconds = seconds.trim();

  if (
    !DIGITS_PATTERN.test(trimmedMinutes) ||
    !DIGITS_PATTERN.test(trimmedSeconds)
  ) {
    return null;
  }

  const secondValue = Number(trimmedSeconds);
  const total = Number(trimmedMinutes) * SECONDS_PER_MINUTE + secondValue;

  if (
    secondValue >= SECONDS_PER_MINUTE ||
    total < REST_SECONDS.minimum ||
    total > REST_SECONDS.maximum
  ) {
    return null;
  }

  return total;
}

export function RestDurationEditor({
  duration,
  remaining,
  running,
  exerciseName,
  autoStart,
  onToggleAutoStart,
  onSelectDuration,
  onAdjustRemaining,
  onClose,
}: {
  duration: number;
  remaining: number;
  running: boolean;
  exerciseName?: string;
  autoStart: boolean;
  onToggleAutoStart: (enabled: boolean) => void;
  onSelectDuration: (seconds: number) => void;
  onAdjustRemaining: (deltaSeconds: number) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => splitMinutesAndSeconds(duration));
  const [showError, setShowError] = useState(false);
  const canAdjustCurrent = running || (remaining > 0 && remaining < duration);

  function stepDraft(deltaSeconds: number) {
    const current = parseDraftSeconds(draft.minutes, draft.seconds) ?? duration;
    const next = Math.max(
      REST_SECONDS.minimum,
      Math.min(REST_SECONDS.maximum, current + deltaSeconds),
    );

    setDraft(splitMinutesAndSeconds(next));
    setShowError(false);
  }

  function submitCustom() {
    const parsed = parseDraftSeconds(draft.minutes, draft.seconds);

    if (parsed === null) {
      setShowError(true);

      return;
    }

    onSelectDuration(parsed);
  }

  return (
    <BottomSheet title="休憩時間の設定" onClose={onClose}>
      <div className="space-y-5">
        {exerciseName && (
          <p className="m-0 flex items-center gap-1.5 px-1 text-xs text-app-ink/60">
            <svg
              viewBox="0 0 16 16"
              aria-hidden="true"
              className="size-3.5 shrink-0 text-primary"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="8" cy="8" r="6" />
              <path d="M8 4.75V8l2 1.25" />
            </svg>
            <span>
              「
              <strong className="font-semibold text-app-ink">
                {exerciseName}
              </strong>
              」の休憩時間として記憶
            </span>
          </p>
        )}
        <label className="m-0 flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-app-panel px-4 py-3 text-sm font-medium text-app-ink ring-1 ring-app-ink/[0.06]">
          <span className="min-w-0">
            セット完了時に自動開始
            <small className="mt-0.5 block text-xs font-normal text-app-ink/55">
              重量と回数が揃うと自動でカウントを始めます
            </small>
          </span>
          <span className="relative inline-flex shrink-0 items-center">
            <input
              type="checkbox"
              className="peer absolute inset-0 z-10 m-0! h-full! w-full! cursor-pointer opacity-0"
              checked={autoStart}
              onChange={(event) => onToggleAutoStart(event.target.checked)}
            />
            <span
              aria-hidden="true"
              className="h-[31px] w-[51px] rounded-full bg-app-ink/15 transition-[background-color] duration-200 ease-[var(--motion-ease-out)] peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-[2px] left-[2px] size-[27px] rounded-full bg-white shadow-sm transition-[translate] duration-200 ease-[var(--motion-ease-out)] peer-checked:translate-x-5"
            />
          </span>
        </label>
        {canAdjustCurrent && (
          <section
            aria-label="現在の残り時間を調整"
            className="space-y-2.5 rounded-xl border border-primary/20 bg-primary/8 p-3.5"
          >
            <div className="flex items-center justify-between text-xs font-medium text-app-ink/75">
              <span>今回の残り時間</span>
              <span className="text-base font-bold text-primary tabular-nums">
                {formatRestTime(remaining)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {RUNNING_ADJUSTMENTS.map(({ label, delta }) => (
                <button
                  key={label}
                  type="button"
                  className="h-11 cursor-pointer rounded-lg border border-app-ink/10 bg-app-panel text-sm font-semibold text-app-ink tabular-nums active:bg-app-ink/10"
                  onClick={() => onAdjustRemaining(delta)}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        )}

        <section aria-label="よく使う休憩時間" className="space-y-2">
          <h3 className="text-xs font-semibold text-app-ink/60">
            よく使う時間（タップで設定）
          </h3>
          <div className="grid grid-cols-3 gap-2">
            {PRESET_SECONDS.map((preset) => {
              const selected = duration === preset;

              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={selected}
                  className={`h-12 cursor-pointer rounded-xl text-base font-semibold tabular-nums ${
                    selected
                      ? 'bg-primary text-white shadow-xs'
                      : 'border border-app-ink/10 bg-app-panel text-app-ink active:bg-app-ink/8'
                  }`}
                  onClick={() => onSelectDuration(preset)}
                >
                  {formatRestTime(preset)}
                </button>
              );
            })}
          </div>
        </section>

        <form
          aria-label="休憩時間を編集"
          className="space-y-3 rounded-xl border border-app-ink/10 bg-app-panel p-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            submitCustom();
          }}
        >
          <div className="text-xs font-semibold text-app-ink/60">
            細かく指定
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {CUSTOM_STEPS.map(({ label, delta }) => (
              <button
                key={label}
                type="button"
                className="h-10 cursor-pointer rounded-lg bg-app-surface text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/12"
                onClick={() => stepDraft(delta)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label className="m-0 flex flex-1 items-center gap-1.5 text-sm font-medium text-app-ink/70">
              <input
                aria-label="分"
                className="m-0! h-12! flex-1 rounded-xl! border border-app-ink/15 bg-app-surface! px-3! text-center text-xl! font-semibold text-app-ink tabular-nums"
                inputMode="numeric"
                enterKeyHint="done"
                autoComplete="off"
                value={draft.minutes}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => {
                  setDraft((prev) => ({
                    ...prev,
                    minutes: event.target.value,
                  }));
                  setShowError(false);
                }}
              />
              <span className="shrink-0">分</span>
            </label>
            <span
              aria-hidden="true"
              className="text-lg font-semibold text-app-ink/45"
            >
              :
            </span>
            <label className="m-0 flex flex-1 items-center gap-1.5 text-sm font-medium text-app-ink/70">
              <input
                aria-label="秒"
                className="m-0! h-12! flex-1 rounded-xl! border border-app-ink/15 bg-app-surface! px-3! text-center text-xl! font-semibold text-app-ink tabular-nums"
                inputMode="numeric"
                enterKeyHint="done"
                autoComplete="off"
                value={draft.seconds}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => {
                  setDraft((prev) => ({
                    ...prev,
                    seconds: event.target.value,
                  }));
                  setShowError(false);
                }}
              />
              <span className="shrink-0">秒</span>
            </label>
          </div>

          {showError && (
            <p
              className="m-0 text-xs text-red-700 dark:text-red-300"
              role="alert"
            >
              休憩時間は1秒〜24時間、秒は0〜59です。
            </p>
          )}

          <Button type="submit" rounded large className="primary h-12! w-full!">
            この時間に設定
          </Button>
        </form>
      </div>
    </BottomSheet>
  );
}
