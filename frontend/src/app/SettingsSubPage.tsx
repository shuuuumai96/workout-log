import { Button } from 'konsta/react';
import { Suspense, type ReactNode } from 'react';

export const ROUTE_FALLBACK = (
  <p className="loading-message py-8 text-center text-app-ink/55" role="status">
    画面を読み込んでいます…
  </p>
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
        className="back-link mb-3"
        onClick={onBack}
      >
        ‹ 設定に戻る
      </Button>
      <Suspense fallback={ROUTE_FALLBACK}>{children}</Suspense>
    </>
  );
}
