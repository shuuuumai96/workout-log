import { Button } from 'konsta/react';

export function RetryAlert({
  message,
  onRetry,
  className = 'my-3 rounded-xl',
}: {
  message: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center justify-between gap-2 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-300 ${className}`}
    >
      <span>{message}</span>
      <Button rounded large inline clear onClick={onRetry}>
        再試行
      </Button>
    </div>
  );
}
