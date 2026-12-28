import { Block, Segmented, SegmentedButton } from 'konsta/react';
import type { ReactNode } from 'react';
import { ANALYSIS_PERIODS, type AnalysisPeriod } from './analyticsModel';

const CARD_BASE_CLASS =
  'mx-0! my-0! min-w-0 rounded-2xl! border border-app-ink/[0.07] bg-app-panel!';

export function AnalysisSection({
  ariaLabel,
  className = '',
  children,
}: {
  ariaLabel: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Block
      component="section"
      strong
      inset
      aria-label={ariaLabel}
      className={`${CARD_BASE_CLASS} p-4! sm:p-5! ${className}`}
    >
      {children}
    </Block>
  );
}

export function AnalysisMetricTile({
  className = '',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <Block
      component="div"
      strong
      inset
      className={`${CARD_BASE_CLASS} p-4! ${className}`}
    >
      {children}
    </Block>
  );
}

export function AnalysisPeriodBar({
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
