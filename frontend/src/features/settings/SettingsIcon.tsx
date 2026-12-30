import { BlockFooter, BlockTitle, List, ListItem } from 'konsta/react';
import type { ReactNode } from 'react';

const SETTINGS_TITLE_CLASS =
  'px-4! mt-6! mb-1.5! text-xs! font-medium! tracking-wide text-app-ink/50!';

const SETTINGS_LIST_CLASS = 'mx-0! my-0! rounded-2xl!';

const SETTINGS_ITEM_PROPS = {
  titleFontSizeIos: 'text-[15px]',
  innerClassName: 'py-2.5!',
  mediaClassName: 'me-3! py-1.5!',
} as const;

type IconTone = 'blue' | 'indigo' | 'emerald' | 'amber' | 'slate';

const TONE_CLASS: Record<IconTone, string> = {
  blue: 'bg-brand-primary',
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

export function SettingsSection({
  title,
  listClassName = '',
  afterList,
  footer,
  children,
}: {
  title: string;
  listClassName?: string;
  afterList?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <BlockTitle className={SETTINGS_TITLE_CLASS}>{title}</BlockTitle>
      <List
        strong
        inset
        className={`${SETTINGS_LIST_CLASS}${listClassName ? ` ${listClassName}` : ''}`}
      >
        {children}
      </List>
      {afterList}
      {footer && (
        <BlockFooter className="px-4! mt-2! mb-0! text-xs! leading-relaxed text-app-ink/50!">
          {footer}
        </BlockFooter>
      )}
    </>
  );
}

export function SettingsActionRow({
  title,
  subtitle,
  icon,
  after,
  chevron = true,
  disabled = false,
  onClick,
}: {
  title: string;
  subtitle?: string;
  icon: ReactNode;
  after?: ReactNode;
  chevron?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <ListItem
      {...SETTINGS_ITEM_PROPS}
      link
      linkComponent="button"
      chevron={chevron}
      contentClassName="w-full text-left"
      linkProps={{ type: 'button', disabled }}
      title={title}
      subtitle={subtitle}
      media={icon}
      after={after}
      onClick={onClick}
    />
  );
}

export function SettingsInfoRow({
  title,
  icon,
  after,
}: {
  title: string;
  icon: ReactNode;
  after: ReactNode;
}) {
  return (
    <ListItem
      {...SETTINGS_ITEM_PROPS}
      title={title}
      media={icon}
      after={after}
    />
  );
}
