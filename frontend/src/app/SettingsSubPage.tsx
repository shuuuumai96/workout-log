import { Button } from 'konsta/react';
import { Suspense, type ReactNode } from 'react';
import { ChevronIcon } from '../components/Icons';
import { ListPageSkeleton } from '../components/LoadingSkeleton';

export const ROUTE_FALLBACK = (
  <ListPageSkeleton
    className="loading-message"
    label="画面を読み込んでいます…"
  />
);

export function SettingsSubPage({
  onBack,
  children,
}: {
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <Button
        rounded
        large
        inline
        clear
        className="back-link mb-3 gap-0.5"
        onClick={onBack}
      >
        <ChevronIcon direction="left" className="size-4" />
        <span>設定に戻る</span>
      </Button>
      <Suspense fallback={ROUTE_FALLBACK}>{children}</Suspense>
    </>
  );
}
