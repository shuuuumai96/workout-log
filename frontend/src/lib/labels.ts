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
