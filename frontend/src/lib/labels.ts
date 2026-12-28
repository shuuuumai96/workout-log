import type { ExerciseRecord, SetData } from '../../../shared/schemas';
import { SET_TYPES } from '../../../shared/setFields';

export const equipmentNames: Record<ExerciseRecord['equipment'], string> = {
  barbell: 'バーベル',
  dumbbell: 'ダンベル',
  smith_machine: 'スミスマシン',
  machine: 'マシン',
  cable: 'ケーブル',
  bodyweight: '自重',
  assisted: 'アシスト',
  cardio: '有酸素',
};

export const muscleGroups = [
  '胸',
  '背中',
  '肩',
  '脚',
  '腕',
  '腹筋',
  'お尻',
  '全身',
  '有酸素',
];

export const SET_TYPE_LABELS = {
  [SET_TYPES.NORMAL]: { option: '通常', badge: '' },
  [SET_TYPES.WARMUP]: { option: 'ウォームアップ', badge: '準備' },
  [SET_TYPES.DROP]: { option: 'ドロップセット', badge: 'ドロップ' },
} satisfies Record<SetData['set_type'], { option: string; badge: string }>;

const LOCALE_JA = 'ja-JP';
const NORMALIZATION_FORM = 'NFKC';
const HIRAGANA_PATTERN = /[\u3041-\u3096]/g;
const KATAKANA_CODE_OFFSET = 0x60;

/** 検索文字列をNFKC正規化・ひらがな→カタカナ統一・小文字化・前後空白除去する。 */
export function normalizeSearchText(value: string) {
  return value
    .trim()
    .normalize(NORMALIZATION_FORM)
    .replace(HIRAGANA_PATTERN, (char) =>
      String.fromCharCode(char.charCodeAt(0) + KATAKANA_CODE_OFFSET),
    )
    .toLocaleLowerCase(LOCALE_JA);
}
