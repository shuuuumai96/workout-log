import { EXPORT_FILES, type ExportKind } from '../../../shared/exportFiles';
import { apiExportText } from './api';
import type { ExportPeriodInput } from './apiErrors';
import { isNativeApp, shareNativeTextFile } from './nativeBridge';

const DOWNLOAD_URL_LIFETIME_MS = 60_000;
/** Android共有シートのIPC上限を避け、分析用JSONをテキスト共有する上限サイズ。 */
const MAX_TEXT_SHARE_BYTES = 256 * 1024;

/** Android の Binder IPC 上限や貼り付け負荷を避けるためのクリップボードコピー上限サイズ。 */
export const MAX_ANALYSIS_COPY_BYTES = 256 * 1024;
const ANALYSIS_COPY_TOO_LARGE_MESSAGE =
  'データサイズが大きいためコピーできません（上限 256 KiB）。期間を絞るか「分析用JSONを書き出す」を使ってください。';
const STANDALONE_MEDIA_QUERY = '(display-mode: standalone)';
/** PCのPWAではWeb Share APIがJSONファイル共有に失敗するため、タッチ主体のモバイルPWAのみ共有シートを使う。 */
const COARSE_POINTER_MEDIA_QUERY = '(pointer: coarse)';
const ANALYSIS_EXPORT_KIND: ExportKind = 'analysis';
const ANALYSIS_SHARE_LABEL = '分析用JSONを共有';
const JSON_MIME_TYPE = 'application/json';
const LINK_TAG_NAME = 'a';

export type PreparedExport = {
  kind: ExportKind;
  label: string;
  data: ShareData;
  file: File;
};

export type { ExportPeriodInput } from './apiErrors';

/** ブラウザのダウンロード機能でファイルを保存する。 */
export function downloadWorkoutFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement(LINK_TAG_NAME);

  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}

function shouldPreferMobileShare(): boolean {
  if ('standalone' in navigator && navigator.standalone === true) {
    return true;
  }

  return (
    window.matchMedia(STANDALONE_MEDIA_QUERY).matches &&
    window.matchMedia(COARSE_POINTER_MEDIA_QUERY).matches
  );
}

async function prepareShare(
  kind: ExportKind,
  file: File,
): Promise<PreparedExport | null> {
  if (navigator.canShare?.({ files: [file] })) {
    return {
      kind,
      label: `${file.name}を共有・保存`,
      data: { files: [file] },
      file,
    };
  }

  if (kind !== ANALYSIS_EXPORT_KIND || file.size > MAX_TEXT_SHARE_BYTES) {
    return null;
  }

  const text = await file.text();

  if (!navigator.canShare?.({ text })) {
    return null;
  }

  return {
    kind,
    label: ANALYSIS_SHARE_LABEL,
    data: { text },
    file,
  };
}

export async function exportWorkoutFile(
  kind: ExportKind,
  periodInput: ExportPeriodInput,
): Promise<PreparedExport | null> {
  const { filename, period } = EXPORT_FILES[kind];
  const text = await apiExportText(kind, period ? periodInput : {});

  if (isNativeApp()) {
    await shareNativeTextFile(
      filename,
      text,
      kind === 'backup' ? 'バックアップを保存・共有' : ANALYSIS_SHARE_LABEL,
    );

    return null;
  }

  const file = new File([text], filename, { type: JSON_MIME_TYPE });

  if (shouldPreferMobileShare()) {
    const prepared = await prepareShare(kind, file);

    if (prepared) {
      return prepared;
    }
  }

  downloadWorkoutFile(file);

  return null;
}

/** 分析用JSONのクリップボードコピーがサイズ上限を超えたときのエラー。 */
export class AnalysisCopyTooLargeError extends Error {
  constructor() {
    super(ANALYSIS_COPY_TOO_LARGE_MESSAGE);
    this.name = 'AnalysisCopyTooLargeError';
  }
}

/** 分析用JSON文字列の UTF-8 バイト長がクリップボードコピー上限以内であることを検証する。 */
export function assertAnalysisCopySizeWithinLimit(text: string): void {
  if (new TextEncoder().encode(text).byteLength > MAX_ANALYSIS_COPY_BYTES) {
    throw new AnalysisCopyTooLargeError();
  }
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) {
    throw new Error('クリップボードへのコピーに対応していません。');
  }

  await navigator.clipboard.writeText(text);
}

/** 指定期間の分析用JSONを取得し、上限サイズ以内であることを確認してクリップボードへコピーする。 */
export async function copyAnalysisJson(
  periodInput: ExportPeriodInput,
): Promise<void> {
  const text = await apiExportText(ANALYSIS_EXPORT_KIND, periodInput);

  assertAnalysisCopySizeWithinLimit(text);
  await copyTextToClipboard(text);
}
