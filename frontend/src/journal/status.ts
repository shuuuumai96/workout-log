export type JournalStatusTone =
  'muted' | 'saved' | 'active' | 'conflict' | 'error';

const STATUS = {
  loading: { label: '読込中', error: false, tone: 'muted' },
  saved: { label: '保存済み', error: false, tone: 'saved' },
  pending: { label: '保存待ち', error: false, tone: 'active' },
  saving: { label: '保存中', error: false, tone: 'active' },
  conflict: { label: '保存競合', error: false, tone: 'conflict' },
  loadFailed: { label: '読込失敗', error: true, tone: 'error' },
  saveFailed: { label: '保存失敗', error: true, tone: 'error' },
  offline: { label: 'オフライン', error: true, tone: 'error' },
} as const satisfies Record<
  string,
  { label: string; error: boolean; tone: JournalStatusTone }
>;

export type JournalStatus = keyof typeof STATUS;

export const journalStatus = (status: JournalStatus, localMode = false) => {
  if (localMode && status === 'saved') {
    return { label: '端末に保存済み', error: false, tone: 'saved' as const };
  }

  return STATUS[status];
};
