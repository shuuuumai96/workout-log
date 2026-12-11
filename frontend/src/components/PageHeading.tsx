import type { ReactNode } from 'react';

export function PageHeading({
  title,
  children,
  className = 'mb-5',
}: {
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex min-h-12 items-center justify-between gap-3 ${className}`}
    >
      <h1>{title}</h1>
      {children}
    </div>
  );
}
