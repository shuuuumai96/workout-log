import { EXPORT_FILES, type ExportKind } from '../../../shared/exportFiles';
import { apiExportText } from './api';
import type { ExportPeriodInput } from './apiErrors';
import { isNativeApp, shareNativeTextFile } from './nativeBridge';

const DOWNLOAD_URL_LIFETIME_MS = 60_000;
/** Android共有シートのIPC上限を避け、分析用JSONをテキスト共有する上限サイズ。 */
const MAX_TEXT_SHARE_BYTES = 256 * 1024;
const STANDALONE_MEDIA_QUERY = '(display-mode: standalone)';
const ANALYSIS_EXPORT_KIND: ExportKind = 'analysis';
const ANALYSIS_SHARE_LABEL = '分析用JSONを共有';
const JSON_MIME_TYPE = 'application/json';
const LINK_TAG_NAME = 'a';
const LINK_TARGET_BLANK = '_blank';
const LINK_REL_NOOPENER = 'noopener';

export type PreparedExport = {
  kind: ExportKind;
  label: string;
  data: ShareData;
};

export type { ExportPeriodInput } from './apiErrors';

async function prepareShare(
  kind: ExportKind,
  file: File,
): Promise<PreparedExport | null> {
  if (navigator.canShare?.({ files: [file] })) {
    return {
      kind,
      label: `${file.name}を共有・保存`,
      data: { files: [file] },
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
  const standalone =
    window.matchMedia(STANDALONE_MEDIA_QUERY).matches ||
    ('standalone' in navigator && navigator.standalone === true);

  if (standalone) {
    const prepared = await prepareShare(kind, file);

    if (prepared) {
      return prepared;
    }
  }

  const url = URL.createObjectURL(file);
  const link = document.createElement(LINK_TAG_NAME);

  link.href = url;
  link.download = filename;
  link.target = LINK_TARGET_BLANK;
  link.rel = LINK_REL_NOOPENER;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);

  return null;
}
