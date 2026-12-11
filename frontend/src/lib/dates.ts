import { shiftDate } from '../../../shared/domain';

export { shiftDate };

const MAX_DATE_LABEL_CACHE = 2048;
const dateLabelCache = new Map<string, string>();

const shortDateFormat = new Intl.DateTimeFormat('ja-JP', {
  month: 'long',
  day: 'numeric',
  weekday: 'short',
});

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
