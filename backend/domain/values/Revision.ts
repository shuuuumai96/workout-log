import { conflictError, validationError } from '../../errors.js';

/**
 * データの更新番号（0以上の安全整数）を表す不変な値オブジェクト。
 * 次リビジョンの採番と楽観ロック一致検証を自身にカプセル化する。
 */
export class Revision {
  static readonly INITIAL = new Revision(0);

  readonly value: number;

  constructor(value: number) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw validationError('リビジョンが不正です');
    }

    this.value = value;
  }

  static fromStored(raw: string | undefined): Revision {
    if (raw === undefined) {
      return Revision.INITIAL;
    }

    if (!/^\d+$/.test(raw)) {
      throw validationError('保存済みリビジョンが不正です');
    }

    return new Revision(Number(raw));
  }

  next(): Revision {
    return new Revision(this.value + 1);
  }

  equals(other: Revision): boolean {
    return this.value === other.value;
  }

  assertMatches(expected: Revision, conflictMessage: string): void {
    if (!this.equals(expected)) {
      throw conflictError(conflictMessage);
    }
  }
}
