import type { ReactNode } from 'react';

export type StartupSkeletonVariant =
  'home' | 'record' | 'history' | 'analysis' | 'list';

type SkeletonBaseProps = {
  className?: string;
  label?: string;
};

const SPARKLINE_HEIGHTS = [
  'h-2',
  'h-4',
  'h-3',
  'h-6',
  'h-4',
  'h-7',
  'h-5',
] as const;

const CHART_BAR_HEIGHTS = [
  'h-12',
  'h-20',
  'h-16',
  'h-28',
  'h-24',
  'h-36',
  'h-30',
  'h-40',
] as const;

function Bone({ className }: { className: string }) {
  return <div aria-hidden="true" className={`skeleton-bone ${className}`} />;
}

function StatusShell({
  className = '',
  label,
  children,
}: {
  className?: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

function PageHeadingSkeleton({
  trailingWidth = 'w-20',
}: {
  trailingWidth?: string;
}) {
  return (
    <div className="mb-5 flex min-h-12 items-center justify-between gap-3">
      <Bone className="h-7 w-24 rounded-lg" />
      <Bone className={`h-4 rounded-md ${trailingWidth}`} />
    </div>
  );
}

export function HomeTodaySkeleton({
  className = '',
  label = '今日の概要を読み込んでいます…',
}: SkeletonBaseProps) {
  return (
    <StatusShell className={className} label={label}>
      <div className="grid gap-3.5">
        <div className="rounded-2xl bg-app-panel p-5 ring-1 ring-app-ink/6">
          <Bone className="h-3.5 w-28 rounded-md" />
          <div className="my-4 flex items-baseline gap-2.5">
            <Bone className="h-14 w-20 rounded-xl" />
            <Bone className="h-5 w-20 rounded-md" />
          </div>
          <Bone className="mt-1 h-11 w-full rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          {[0, 1].map((card) => (
            <div
              key={card}
              className="rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6"
            >
              <Bone className="h-3.5 w-16 rounded-md" />
              <Bone className="mt-3 h-8 w-24 rounded-lg" />
              <Bone className="mt-2 h-3 w-20 rounded-md" />
              <div className="mt-3 flex h-8 items-end gap-1.5">
                {SPARKLINE_HEIGHTS.map((height, index) => (
                  <Bone key={index} className={`flex-1 rounded-sm ${height}`} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </StatusShell>
  );
}

export function HomeRecentSkeleton({
  className = '',
  label = '直近の記録を読み込んでいます…',
}: SkeletonBaseProps) {
  return (
    <StatusShell className={className} label={label}>
      <div className="my-6 rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <Bone className="h-5 w-24 rounded-md" />
          <Bone className="h-3.5 w-28 rounded-md" />
        </div>
        <div className="divide-y divide-app-ink/8">
          {[0, 1, 2].map((row) => (
            <div key={row} className="space-y-2 py-3 last:pb-1">
              <Bone className="h-4 w-28 rounded-md" />
              <Bone className="h-3.5 w-3/4 rounded-md" />
              <Bone className="h-3 w-24 rounded-md" />
            </div>
          ))}
        </div>
      </div>
    </StatusShell>
  );
}

export function RecordBodySkeleton({
  className = '',
  label = '記録を読み込んでいます…',
}: SkeletonBaseProps) {
  return (
    <StatusShell className={className} label={label}>
      <div className="space-y-4">
        {[0, 1].map((card) => (
          <div
            key={card}
            className="rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6"
          >
            <div className="mb-3 space-y-1.5">
              <Bone className="h-5 w-36 rounded-md" />
              <Bone className="h-3.5 w-24 rounded-md" />
            </div>
            <div className="space-y-2.5">
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="grid grid-cols-[1.5rem_3.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2"
                >
                  <Bone className="mx-auto size-5 rounded-md" />
                  <Bone className="h-3.5 w-12 rounded-md" />
                  <Bone className="h-10 flex-1 rounded-lg" />
                  <Bone className="h-10 flex-1 rounded-lg" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </StatusShell>
  );
}

export function HistoryListSkeleton({
  className = '',
  label = '履歴を読み込んでいます…',
}: SkeletonBaseProps) {
  return (
    <StatusShell className={className} label={label}>
      <div className="space-y-4">
        {[0, 1].map((card) => (
          <div
            key={card}
            className="space-y-3 rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6"
          >
            <div className="flex items-baseline justify-between gap-2">
              <Bone className="h-5 w-28 rounded-md" />
              <Bone className="h-3.5 w-16 rounded-md" />
            </div>
            <div className="space-y-2">
              <Bone className="h-4 w-32 rounded-md" />
              <div className="flex flex-wrap gap-1.5">
                <Bone className="h-7 w-20 rounded-lg" />
                <Bone className="h-7 w-24 rounded-lg" />
                <Bone className="h-7 w-20 rounded-lg" />
              </div>
            </div>
            <div className="space-y-2 border-t border-app-ink/8 pt-3">
              <Bone className="h-4 w-28 rounded-md" />
              <div className="flex flex-wrap gap-1.5">
                <Bone className="h-7 w-22 rounded-lg" />
                <Bone className="h-7 w-20 rounded-lg" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </StatusShell>
  );
}

export function AnalysisOverviewSkeleton({
  className = '',
  label = '分析データを読み込んでいます…',
}: SkeletonBaseProps) {
  return (
    <StatusShell className={className} label={label}>
      <div className="space-y-3.5">
        <div className="rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6">
          <Bone className="mb-4 h-9 w-full rounded-full" />
          <div className="space-y-2">
            <Bone className="h-3.5 w-24 rounded-md" />
            <Bone className="h-10 w-32 rounded-lg" />
            <Bone className="h-3 w-40 rounded-md" />
          </div>
          <div className="mt-5 flex h-44 items-end gap-2">
            {CHART_BAR_HEIGHTS.map((height, index) => (
              <Bone key={index} className={`flex-1 rounded-t-md ${height}`} />
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {[0, 1, 2, 3].map((tile) => (
            <div
              key={tile}
              className="space-y-2 rounded-2xl bg-app-panel p-3.5 ring-1 ring-app-ink/6"
            >
              <Bone className="h-3 w-16 rounded-md" />
              <Bone className="h-7 w-20 rounded-lg" />
              <Bone className="h-3 w-24 rounded-md" />
            </div>
          ))}
        </div>
      </div>
    </StatusShell>
  );
}

export function AnalysisDetailChartSkeleton({
  className = '',
  label = 'データを読み込んでいます…',
}: SkeletonBaseProps) {
  return (
    <StatusShell className={className} label={label}>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Bone className="h-3.5 w-28 rounded-md" />
          <Bone className="h-3.5 w-14 rounded-md" />
        </div>
        <div className="flex items-baseline gap-2">
          <Bone className="h-10 w-28 rounded-lg" />
          <Bone className="h-4 w-8 rounded-md" />
        </div>
        <Bone className="h-3 w-44 rounded-md" />
        <div className="mt-3 flex h-56 items-end gap-2 md:h-64">
          {CHART_BAR_HEIGHTS.map((height, index) => (
            <Bone key={index} className={`flex-1 rounded-t-md ${height}`} />
          ))}
        </div>
      </div>
    </StatusShell>
  );
}

export function ListPageSkeleton({
  className = '',
  label = '画面を読み込んでいます…',
}: SkeletonBaseProps) {
  return (
    <StatusShell className={className} label={label}>
      <div className="divide-y divide-app-ink/8 rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6">
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <Bone className="h-4 w-3/5 rounded-md" />
              <Bone className="h-3 w-2/5 rounded-md" />
            </div>
            <Bone className="size-5 shrink-0 rounded-md" />
          </div>
        ))}
      </div>
    </StatusShell>
  );
}

export function InlineListSkeleton({
  rows = 3,
  className = '',
  label = '読み込み中…',
}: SkeletonBaseProps & { rows?: number }) {
  return (
    <StatusShell className={className} label={label}>
      <div className="divide-y divide-app-ink/10">
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="space-y-2 py-3 first:pt-0 last:pb-0">
            <Bone className="h-4 w-28 rounded-md" />
            <Bone className="h-3.5 w-4/5 rounded-md" />
            <Bone className="h-3.5 w-2/3 rounded-md" />
          </div>
        ))}
      </div>
    </StatusShell>
  );
}

export function StartupSkeleton({
  variant,
  className = 'loading-message',
  label = '記録を読み込んでいます…',
}: {
  variant: StartupSkeletonVariant;
  className?: string;
  label?: string;
}) {
  return (
    <StatusShell className={className} label={label}>
      {variant === 'home' && (
        <>
          <PageHeadingSkeleton trailingWidth="w-24" />
          <div className="grid gap-3.5">
            <div className="rounded-2xl bg-app-panel p-5 ring-1 ring-app-ink/6">
              <Bone className="h-3.5 w-28 rounded-md" />
              <div className="my-4 flex items-baseline gap-2.5">
                <Bone className="h-14 w-20 rounded-xl" />
                <Bone className="h-5 w-20 rounded-md" />
              </div>
              <Bone className="mt-1 h-11 w-full rounded-full" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[0, 1].map((card) => (
                <div
                  key={card}
                  className="rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6"
                >
                  <Bone className="h-3.5 w-16 rounded-md" />
                  <Bone className="mt-3 h-8 w-24 rounded-lg" />
                  <Bone className="mt-2 h-3 w-20 rounded-md" />
                  <div className="mt-3 flex h-8 items-end gap-1.5">
                    {SPARKLINE_HEIGHTS.map((height, index) => (
                      <Bone
                        key={index}
                        className={`flex-1 rounded-sm ${height}`}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="my-6 rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <Bone className="h-5 w-24 rounded-md" />
              <Bone className="h-3.5 w-28 rounded-md" />
            </div>
            <div className="divide-y divide-app-ink/8">
              {[0, 1, 2].map((row) => (
                <div key={row} className="space-y-2 py-3 last:pb-1">
                  <Bone className="h-4 w-28 rounded-md" />
                  <Bone className="h-3.5 w-3/4 rounded-md" />
                  <Bone className="h-3 w-24 rounded-md" />
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      {variant === 'record' && (
        <div className="space-y-4">
          <div className="space-y-2.5 border-b border-app-ink/8 pb-3">
            <div className="flex items-center justify-between gap-3">
              <Bone className="h-8 w-40 rounded-lg" />
              <Bone className="size-9 shrink-0 rounded-full" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Bone className="h-7 w-28 rounded-full" />
              <Bone className="h-7 w-24 rounded-full" />
            </div>
          </div>
          {[0, 1].map((card) => (
            <div
              key={card}
              className="rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6"
            >
              <div className="mb-3 space-y-1.5">
                <Bone className="h-5 w-36 rounded-md" />
                <Bone className="h-3.5 w-24 rounded-md" />
              </div>
              <div className="space-y-2.5">
                {[0, 1, 2].map((row) => (
                  <div
                    key={row}
                    className="grid grid-cols-[1.5rem_3.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2"
                  >
                    <Bone className="mx-auto size-5 rounded-md" />
                    <Bone className="h-3.5 w-12 rounded-md" />
                    <Bone className="h-10 flex-1 rounded-lg" />
                    <Bone className="h-10 flex-1 rounded-lg" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {variant === 'history' && (
        <>
          <PageHeadingSkeleton trailingWidth="w-16" />
          <Bone className="mb-4 h-11 w-full rounded-xl" />
          <div className="space-y-4">
            {[0, 1].map((card) => (
              <div
                key={card}
                className="space-y-3 rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <Bone className="h-5 w-28 rounded-md" />
                  <Bone className="h-3.5 w-16 rounded-md" />
                </div>
                <div className="space-y-2">
                  <Bone className="h-4 w-32 rounded-md" />
                  <div className="flex flex-wrap gap-1.5">
                    <Bone className="h-7 w-20 rounded-lg" />
                    <Bone className="h-7 w-24 rounded-lg" />
                    <Bone className="h-7 w-20 rounded-lg" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {variant === 'analysis' && (
        <>
          <PageHeadingSkeleton trailingWidth="w-16" />
          <div className="mb-3.5 flex items-center gap-1.5 overflow-hidden">
            <Bone className="h-8 w-16 shrink-0 rounded-full" />
            <Bone className="h-8 w-24 shrink-0 rounded-full" />
            <Bone className="h-8 w-24 shrink-0 rounded-full" />
            <Bone className="ml-auto h-8 w-20 shrink-0 rounded-full" />
          </div>
          <div className="space-y-3.5">
            <div className="rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6">
              <Bone className="mb-4 h-9 w-full rounded-full" />
              <div className="space-y-2">
                <Bone className="h-3.5 w-24 rounded-md" />
                <Bone className="h-10 w-32 rounded-lg" />
                <Bone className="h-3 w-40 rounded-md" />
              </div>
              <div className="mt-5 flex h-44 items-end gap-2">
                {CHART_BAR_HEIGHTS.map((height, index) => (
                  <Bone
                    key={index}
                    className={`flex-1 rounded-t-md ${height}`}
                  />
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {[0, 1, 2, 3].map((tile) => (
                <div
                  key={tile}
                  className="space-y-2 rounded-2xl bg-app-panel p-3.5 ring-1 ring-app-ink/6"
                >
                  <Bone className="h-3 w-16 rounded-md" />
                  <Bone className="h-7 w-20 rounded-lg" />
                  <Bone className="h-3 w-24 rounded-md" />
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      {variant === 'list' && (
        <div className="divide-y divide-app-ink/8 rounded-2xl bg-app-panel p-4 ring-1 ring-app-ink/6">
          {[0, 1, 2, 3].map((row) => (
            <div
              key={row}
              className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
            >
              <div className="min-w-0 flex-1 space-y-2">
                <Bone className="h-4 w-3/5 rounded-md" />
                <Bone className="h-3 w-2/5 rounded-md" />
              </div>
              <Bone className="size-5 shrink-0 rounded-md" />
            </div>
          ))}
        </div>
      )}
    </StatusShell>
  );
}
