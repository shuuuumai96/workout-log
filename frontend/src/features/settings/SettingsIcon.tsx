import type { ReactNode } from 'react';

export const SETTINGS_TITLE_CLASS =
  'px-4! mt-6! mb-1.5! text-xs! font-medium! tracking-wide text-app-ink/50!';

export const SETTINGS_LIST_CLASS = 'mx-0! my-0! rounded-2xl!';

export const SETTINGS_ITEM_PROPS = {
  titleFontSizeIos: 'text-[15px]',
  innerClassName: 'py-2.5!',
  mediaClassName: 'me-3! py-1.5!',
} as const;

type IconTone = 'blue' | 'indigo' | 'emerald' | 'amber' | 'slate';

const TONE_CLASS: Record<IconTone, string> = {
  blue: 'bg-[#007AFF]',
  indigo: 'bg-[#5856D6]',
  emerald: 'bg-[#34C759]',
  amber: 'bg-[#FF9500]',
  slate: 'bg-[#8E8E93]',
};

export function SettingsIcon({
  tone,
  children,
}: {
  tone: IconTone;
  children: ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-7 w-7 items-center justify-center rounded-[7px] text-white ${TONE_CLASS[tone]}`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-4 w-4"
      >
        {children}
      </svg>
    </span>
  );
}
