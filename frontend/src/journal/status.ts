const STATUS = {
  loading: { label: '読込中', error: false },
  saved: { label: '保存済み', error: false },
  pending: { label: '保存待ち', error: false },
  saving: { label: '保存中', error: false },
  conflict: { label: '保存競合', error: false },
  loadFailed: { label: '読込失敗', error: true },
  saveFailed: { label: '保存失敗', error: true },
  offline: { label: 'オフライン', error: true },
} as const;

export type JournalStatus = keyof typeof STATUS;

export const journalStatus = (status: JournalStatus) => STATUS[status];
