import type { HomeOverview } from './homeOverview';

const FULL_HEIGHT_PERCENT = 100;

/** 未記録日をゼロとして表示する。目標や未記録の実績は補わない。 */
export default function ActivitySparkline({
  points,
  metric,
  label,
}: {
  points: HomeOverview['week'];
  metric: 'volume' | 'duration_seconds';
  label: string;
}) {
  const peak = Math.max(0, ...points.map((point) => point[metric]));

  return (
    <figure aria-label={label} className="h-10 w-full min-w-0">
      <div aria-hidden="true" className="flex h-full items-end gap-1.5">
        {points.map((point, index) => {
          const value = point[metric];
          const hasValue = value > 0 && peak > 0;
          const isToday = index === points.length - 1;

          return (
            <div
              key={point.date}
              className={`home-sparkline-bar flex-1 ${
                hasValue
                  ? isToday
                    ? 'rounded-t-[3px] rounded-b-[1px] bg-current'
                    : 'rounded-t-[3px] rounded-b-[1px] bg-current/65'
                  : 'h-[2px] rounded-[1px] bg-current/18'
              }`}
              style={
                hasValue
                  ? {
                      height: `${Math.max(12, (value / peak) * FULL_HEIGHT_PERCENT)}%`,
                    }
                  : undefined
              }
            />
          );
        })}
      </div>
      <figcaption className="sr-only">
        {points
          .map(
            (point) =>
              `${point.date}: ${point[metric]}${metric === 'volume' ? 'kg' : '秒'}`,
          )
          .join('、')}
      </figcaption>
    </figure>
  );
}
