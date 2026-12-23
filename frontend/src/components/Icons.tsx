export type IconDirection = 'up' | 'down' | 'left' | 'right';

const CHEVRON_PATHS: Record<IconDirection, string> = {
  up: 'M3.5 10 8 5.5 12.5 10',
  down: 'M3.5 6 8 10.5 12.5 6',
  left: 'M10 3.5 5.5 8 10 12.5',
  right: 'M6 3.5 10.5 8 6 12.5',
};

const ARROW_PATHS: Record<IconDirection, string> = {
  up: 'M8 12.5V3.5M4.25 7.25 8 3.5l3.75 3.75',
  down: 'M8 3.5v9M4.25 8.75 8 12.5l3.75-3.75',
  left: 'M12.5 8h-9M7.25 4.25 3.5 8l3.75 3.75',
  right: 'M3.5 8h9M8.75 4.25 12.5 8l-3.75 3.75',
};

/** 方向を示す幾何学シェブロンアイコン。 */
export function ChevronIcon({
  direction,
  className = 'size-3.5',
}: {
  direction: IconDirection;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={CHEVRON_PATHS[direction]} />
    </svg>
  );
}

/** 移動・遷移方向を示す幾何学矢印アイコン。 */
export function ArrowIcon({
  direction,
  className = 'size-3.5',
}: {
  direction: IconDirection;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ARROW_PATHS[direction]} />
    </svg>
  );
}

/** 閉じる・削除ボタン用の幾何学クローズアイコン。 */
export function CloseIcon({ className = 'size-3.5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
    </svg>
  );
}

/** details 要素の開閉に連動して回転する下向きシェブロン。 */
export function DisclosureChevron({
  className = 'text-app-ink/50',
}: {
  className?: string;
}) {
  return (
    <ChevronIcon
      direction="down"
      className={`disclosure-chevron size-3.5 ${className}`}
    />
  );
}
