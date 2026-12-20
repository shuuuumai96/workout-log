import type { AppState } from './schemas.js';

const SUPERSET_KEY_PREFIX = 'superset:';

export type SupersetPair = readonly [string, string];

export const supersetSettingKey = (sessionId: string) =>
  `${SUPERSET_KEY_PREFIX}${sessionId}`;

/** セッションに保存されたスーパーセットのペア一覧を安全に読み取る。 */
export function readSupersetPairs(
  settings: AppState['settings'],
  sessionId: string,
): SupersetPair[] {
  const raw = Object.hasOwn(settings, supersetSettingKey(sessionId))
    ? settings[supersetSettingKey(sessionId)]
    : undefined;

  if (!raw) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    const seen = new Set<string>();
    const pairs: SupersetPair[] = [];

    for (const entry of parsed) {
      if (
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === 'string' &&
        typeof entry[1] === 'string' &&
        entry[0] !== entry[1] &&
        !seen.has(entry[0]) &&
        !seen.has(entry[1])
      ) {
        seen.add(entry[0]);
        seen.add(entry[1]);
        pairs.push([entry[0], entry[1]]);
      }
    }

    return pairs;
  } catch {
    return [];
  }
}

export function writeSupersetPairs(
  settings: AppState['settings'],
  sessionId: string,
  pairs: readonly SupersetPair[],
) {
  const key = supersetSettingKey(sessionId);

  if (pairs.length === 0) {
    delete settings[key];

    return;
  }

  settings[key] = JSON.stringify(pairs);
}

export function findSupersetPartner(
  pairs: readonly SupersetPair[],
  linkId: string,
): string | undefined {
  for (const [first, second] of pairs) {
    if (first === linkId) {
      return second;
    }

    if (second === linkId) {
      return first;
    }
  }

  return undefined;
}

/** 2種目のスーパーセット設定を切り替え、既存の重複ペアを解消する。 */
export function toggleSupersetPair(
  settings: AppState['settings'],
  sessionId: string,
  firstLinkId: string,
  secondLinkId: string,
) {
  if (firstLinkId === secondLinkId) {
    return;
  }

  const current = readSupersetPairs(settings, sessionId);
  const alreadyPaired = current.some(
    ([a, b]) =>
      (a === firstLinkId && b === secondLinkId) ||
      (a === secondLinkId && b === firstLinkId),
  );
  const filtered = current.filter(
    ([a, b]) =>
      a !== firstLinkId &&
      b !== firstLinkId &&
      a !== secondLinkId &&
      b !== secondLinkId,
  );

  writeSupersetPairs(
    settings,
    sessionId,
    alreadyPaired ? filtered : [...filtered, [firstLinkId, secondLinkId]],
  );
}

/** 削除または分離された種目IDを含むスーパーセットを解除する。 */
export function removeLinkFromSupersets(
  settings: AppState['settings'],
  sessionId: string,
  linkId: string,
) {
  const current = readSupersetPairs(settings, sessionId);
  const next = current.filter(([a, b]) => a !== linkId && b !== linkId);

  if (next.length !== current.length) {
    writeSupersetPairs(settings, sessionId, next);
  }
}

export function clearSessionSupersets(
  settings: AppState['settings'],
  sessionId: string,
) {
  delete settings[supersetSettingKey(sessionId)];
}
