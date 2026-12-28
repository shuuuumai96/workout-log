import { localDate, shiftDate } from '../../../shared/domain.js';
import { validationError } from '../../errors.js';
import { YearMonth } from './YearMonth.js';

const LOCAL_DATE_PATTERN = /^(\d{4}-\d{2})-(\d{2})$/;

/**
 * 実在するローカル日付（`YYYY-MM-DD`）を表す不変な値オブジェクト。
 * 完全コンストラクタにより、不正形式や存在しない日付（例: `2026-02-29`）の生成を防ぐ。
 */
export class LocalDate {
  readonly value: string;

  private readonly yearMonth: YearMonth;

  constructor(value: string) {
    const match = LOCAL_DATE_PATTERN.exec(value);

    if (!match) {
      throw validationError('日付が不正です');
    }

    let ym: YearMonth;

    try {
      ym = new YearMonth(match[1]);
    } catch {
      throw validationError('日付が不正です');
    }

    const day = Number(match[2]);

    if (day < 1 || day > ym.daysInMonth()) {
      throw validationError('日付が不正です');
    }

    this.value = value;
    this.yearMonth = ym;
  }

  static today(now = new Date()): LocalDate {
    return new LocalDate(localDate(now));
  }

  static fromOptional(raw?: string, now = new Date()): LocalDate {
    return raw ? new LocalDate(raw) : LocalDate.today(now);
  }

  toYearMonth(): YearMonth {
    return this.yearMonth;
  }

  shiftDays(days: number): LocalDate {
    if (!Number.isSafeInteger(days)) {
      throw validationError('日数の指定が不正です');
    }

    return new LocalDate(shiftDate(this.value, days));
  }

  isAfter(other: LocalDate): boolean {
    return this.value > other.value;
  }

  isBefore(other: LocalDate): boolean {
    return this.value < other.value;
  }

  equals(other: LocalDate): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
