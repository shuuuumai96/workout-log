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
      <div aria-hidden="true" className="flex h-full items-end gap-1">
        {points.map((point) => (
          <div
            key={point.date}
            className="home-sparkline-bar flex-1 rounded-sm bg-current"
            style={{
              height: `${peak ? (point[metric] / peak) * FULL_HEIGHT_PERCENT : 0}%`,
            }}
          />
        ))}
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
