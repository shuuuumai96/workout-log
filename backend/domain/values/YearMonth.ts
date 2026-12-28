import { validationError } from '../../errors.js';

const YEAR_MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
  return year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
}

/**
 * 実在する年月（`YYYY-MM`）を表す不変な値オブジェクト。
 * 月初日・実在月末日（うるう年考慮）の算出ロジックを自身にカプセル化する。
 */
export class YearMonth {
  readonly value: string;

  readonly year: number;

  readonly month: number;

  constructor(value: string) {
    const match = YEAR_MONTH_PATTERN.exec(value);

    if (!match) {
      throw validationError('年月が不正です');
    }

    const year = Number(match[1]);
    const month = Number(match[2]);

    if (month < 1 || month > 12) {
      throw validationError('年月が不正です');
    }

    this.value = value;
    this.year = year;
    this.month = month;
  }

  daysInMonth(): number {
    return (
      DAYS_IN_MONTH[this.month] +
      Number(this.month === 2 && isLeapYear(this.year))
    );
  }

  startDateValue(): string {
    return `${this.value}-01`;
  }

  endDateValue(): string {
    return `${this.value}-${String(this.daysInMonth()).padStart(2, '0')}`;
  }

  equals(other: YearMonth): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
