import { useEffect, useRef, useState } from 'react';

const DISPLAY_PRECISION = 1000;

/** 入力中の小数点を保持し、再描画による入力値の飛びを防ぐ。 */
export function NumberInput({
  value,
  label,
  onChange,
  integer = false,
  max,
  displayPrecision = DISPLAY_PRECISION,
}: {
  value: number | null;
  label: string;
  onChange: (value: number | null) => void;
  integer?: boolean;
  max: number;
  displayPrecision?: number;
}) {
  const display =
    value === null
      ? ''
      : String(Math.round(value * displayPrecision) / displayPrecision);
  const [text, setText] = useState(display);
  const [invalid, setInvalid] = useState(false);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) {
      setText(display);
    }
  }, [display]);

  return (
    <div className="number-cell relative min-w-0">
      <input
        className="h-14! border-0! bg-transparent! px-0! text-center! text-[32px]! font-semibold! tabular-nums"
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        aria-label={label}
        aria-invalid={invalid}
        value={text}
        placeholder="—"
        autoComplete="off"
        onFocus={(e) => {
          focused.current = true;
          e.currentTarget.select();
        }}
        onBlur={() => {
          focused.current = false;
          setText(display);
          setInvalid(false);
        }}
        onChange={(e) => {
          const next = e.target.value;

          if (
            !/^\d*(?:\.\d*)?$/.test(next) ||
            (integer && next.includes('.'))
          ) {
            return;
          }

          setText(next);
          if (Number(next) > max) {
            setInvalid(true);

            return;
          }

          setInvalid(false);
          if (next === '') {
            onChange(null);
          } else if (Number.isFinite(Number(next))) {
            onChange(Number(next));
          }
        }}
      />
      {invalid && (
        <small
          className="number-error absolute right-0 -bottom-3 whitespace-nowrap text-[10px] text-red-600 dark:text-red-300"
          role="alert"
        >
          {Math.floor(max)}以下
        </small>
      )}
    </div>
  );
}
