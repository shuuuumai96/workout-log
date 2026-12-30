import { shiftDate } from '../../../shared/domain';

export { shiftDate };

const MS_PER_DAY = 86_400_000;
const MAX_DATE_LABEL_CACHE = 2048;
const dateLabelCache = new Map<string, string>();

const shortDateFormat = new Intl.DateTimeFormat('ja-JP', {
  month: 'long',
  day: 'numeric',
  weekday: 'short',
});

/** `fromDate` から `toDate` までの経過日数を返す（同日なら 0、未来日なら負）。 */
export function daysSinceDate(fromDate: string, toDate: string): number {
  const from = new Date(`${fromDate}T12:00:00Z`).getTime();
  const to = new Date(`${toDate}T12:00:00Z`).getTime();

  if (Number.isNaN(from) || Number.isNaN(to)) {
    return 0;
  }

  return Math.round((to - from) / MS_PER_DAY);
}

/** 最終実施日からの経過日数を簡潔な日本語ラベル（今日・昨日・N日前）へ整形する。 */
export function daysAgoLabel(lastDate: string, today: string): string {
  const diff = daysSinceDate(lastDate, today);

  if (diff <= 0) {
    return '今日';
  }

  if (diff === 1) {
    return '昨日';
  }

  return `${diff}日前`;
}

export function dateLabel(date: string) {
  const cached = dateLabelCache.get(date);

  if (cached !== undefined) {
    return cached;
  }

  const value = new Date(`${date}T12:00:00`);
  const formatted = Number.isNaN(value.getTime())
    ? value.toString()
    : shortDateFormat.format(value);

  if (dateLabelCache.size >= MAX_DATE_LABEL_CACHE) {
    dateLabelCache.clear();
  }

  dateLabelCache.set(date, formatted);

  return formatted;
}
