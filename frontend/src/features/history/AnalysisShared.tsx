import { Block, Segmented, SegmentedButton } from 'konsta/react';
import type { ReactNode } from 'react';
import {
  ANALYSIS_PERIODS,
  type AnalysisPeriod,
  type MetricAccent,
} from './analyticsModel';

export const ACCENT_TEXT_CLASS: Record<MetricAccent, string> = {
  pink: 'text-pink-600 dark:text-pink-400',
  violet: 'text-violet-700 dark:text-violet-300',
  cyan: 'text-cyan-800 dark:text-cyan-300',
};

export function AnalysisCard({
  ariaLabel,
  className = '',
  compact = false,
  children,
}: {
  ariaLabel?: string;
  className?: string;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <Block
      component={ariaLabel ? 'section' : 'div'}
      strong
      inset
      aria-label={ariaLabel}
      className={`mx-0! my-0! min-w-0 rounded-2xl! border border-app-ink/[0.07] bg-app-panel! ${
        compact ? 'p-4!' : 'p-4! sm:p-5!'
      } ${className}`}
    >
      {children}
    </Block>
  );
}

export function PeriodBar({
  period,
  onSelectPeriod,
}: {
  period: AnalysisPeriod;
  onSelectPeriod: (next: AnalysisPeriod) => void;
}) {
  return (
    <Segmented
      strong
      rounded
      role="group"
      aria-label="集計期間"
      className="mb-4 w-full"
    >
      {ANALYSIS_PERIODS.map((option) => {
        const active = period === option.key;

        return (
          <SegmentedButton
            key={option.key}
            active={active}
            aria-pressed={active}
            className="min-h-8! px-1! text-xs! font-semibold! whitespace-nowrap"
            onClick={() => onSelectPeriod(option.key)}
          >
            {option.label}
          </SegmentedButton>
        );
      })}
    </Segmented>
  );
}
