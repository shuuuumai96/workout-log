import { Block } from 'konsta/react';
import { daysAgoLabel, daysSinceDate } from '../../lib/dates';
import { muscleGroups } from '../../lib/labels';

export function MuscleRecoveryStrip({
  today,
  muscleLastUsed,
}: {
  today: string;
  muscleLastUsed: Readonly<Record<string, string>>;
}) {
  const items = muscleGroups
    .map((muscle) => {
      const lastDate = muscleLastUsed[muscle];

      if (!lastDate) {
        return null;
      }

      return {
        muscle,
        lastDate,
        daysAgo: daysSinceDate(lastDate, today),
        label: daysAgoLabel(lastDate, today),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (items.length === 0) {
    return null;
  }

  return (
    <Block
      component="section"
      strong
      inset
      aria-label="部位別の最終実施日"
      className="muscle-recovery-section mx-0! my-6! rounded-2xl! border-0 p-4! ring-1 ring-app-ink/6"
    >
      <div className="mb-2.5 flex items-baseline justify-between gap-2">
        <h2 className="m-0">部位別の最終実施</h2>
        <span className="text-xs text-app-ink/45">完了セット基準</span>
      </div>
      <dl className="m-0 flex flex-wrap gap-1.5">
        {items.map(({ muscle, daysAgo, label }) => {
          const isToday = daysAgo <= 0;

          return (
            <div
              key={muscle}
              className={`inline-flex items-baseline gap-1.5 rounded-full px-2.5 py-1 text-xs tabular-nums ${
                isToday
                  ? 'bg-primary/10 text-primary'
                  : 'bg-app-ink/4.5 text-app-ink/75'
              }`}
            >
              <dt className="font-medium">{muscle}</dt>
              <dd
                className={`m-0 ${
                  isToday ? 'font-semibold text-primary' : 'text-app-ink/55'
                }`}
              >
                {label}
              </dd>
            </div>
          );
        })}
      </dl>
    </Block>
  );
}
