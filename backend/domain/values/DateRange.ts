import { OPEN_DATE_END } from '../../../shared/domain.js';
import { validationError } from '../../errors.js';
import { LocalDate } from './LocalDate.js';

/**
 * 開始日・終了日の順序整合性（`start <= end`）を保証する不変な期間値オブジェクト。
 */
export class DateRange {
  readonly start?: LocalDate;

  readonly end?: LocalDate;

  constructor(start?: LocalDate, end?: LocalDate) {
    if (start && end && start.isAfter(end)) {
      throw validationError('終了日は開始日以降を指定してください。');
    }

    this.start = start;
    this.end = end;
  }

  static fromRaw(raw: { start?: string; end?: string }): DateRange {
    return new DateRange(
      raw.start ? new LocalDate(raw.start) : undefined,
      raw.end ? new LocalDate(raw.end) : undefined,
    );
  }

  sqlStart(): string {
    return this.start?.value ?? '';
  }

  sqlEnd(): string {
    return this.end?.value ?? OPEN_DATE_END;
  }

  isOpenEnded(): boolean {
    return this.start === undefined && this.end === undefined;
  }

  toPlain(): { start?: string; end?: string } {
    return {
      ...(this.start ? { start: this.start.value } : {}),
      ...(this.end ? { end: this.end.value } : {}),
    };
  }
}
