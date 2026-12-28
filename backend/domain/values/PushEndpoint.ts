import { validationError } from '../../errors.js';
import { PushSchedulePolicy } from '../policies/PushSchedulePolicy.js';

const MAX_ENDPOINT_LENGTH = 2048;
const EXPLICIT_PORT_PATTERN = /^https:\/\/[^/]*:\d+/i;

/**
 * SSRF 防御を通過した Web Push 配信先 URL を表す不変な値オブジェクト。
 * 生成時点で HTTPS・標準プッシュサービスホスト・長さ制約を保証する。
 */
export class PushEndpoint {
  readonly value: string;

  readonly origin: string;

  constructor(value: string, policy = PushSchedulePolicy.DEFAULT) {
    if (!value || value.length > MAX_ENDPOINT_LENGTH) {
      throw validationError('通知の送信先URLが無効です');
    }

    const parsed = URL.parse(value);

    if (
      !parsed ||
      parsed.protocol !== 'https:' ||
      parsed.port !== '' ||
      EXPLICIT_PORT_PATTERN.test(value) ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.pathname.length <= 1 ||
      !policy.isAllowedHost(parsed.hostname)
    ) {
      throw validationError('通知の送信先URLが許可されていません');
    }

    this.value = value;
    this.origin = parsed.origin;
  }

  static safeOriginOf(raw: string): string {
    return URL.canParse(raw) ? new URL(raw).origin : 'invalid-url';
  }

  equals(other: PushEndpoint): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
