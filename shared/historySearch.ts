/**
 * 履歴メモ横断検索のクエリ文字列を、空白区切り・小文字化済みの検索語配列へ正規化する。
 * SQLite アダプタとローカルインメモリアダプタで同一のトークン化規則を共有する。
 */
export function parseNoteSearchTerms(rawQuery?: string): string[] {
  return (rawQuery ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}
