import { apiPath, exportPath } from '../../../shared/apiPaths';
import { EXPORT_FILES, type ExportKind } from '../../../shared/exportFiles';
import { DEMO_MODE } from './api';
import { getConfiguredServerUrl, isLocalStorageMode } from './connectionConfig';
import { isNativeApp, shareNativeTextFile } from './nativeBridge';
import { fetchServerExportText } from './platformTransport';

const DOWNLOAD_URL_LIFETIME_MS = 60_000;
/** Android共有シートのIPC上限を避け、分析用JSONをテキスト共有する上限サイズ。 */
const MAX_TEXT_SHARE_BYTES = 256 * 1024;
const STANDALONE_MEDIA_QUERY = '(display-mode: standalone)';
const START_QUERY_KEY = 'start';
const END_QUERY_KEY = 'end';
const EXPORT_FETCH_ERROR_MESSAGE = 'ファイルを取得できませんでした。';
const ANALYSIS_EXPORT_KIND: ExportKind = 'analysis';
const ANALYSIS_SHARE_LABEL = '分析用JSONを共有';
const CONTENT_TYPE_SEPARATOR = ';';
const LINK_TAG_NAME = 'a';
const LINK_TARGET_BLANK = '_blank';
const LINK_REL_NOOPENER = 'noopener';

export type PreparedExport = {
  kind: ExportKind;
  label: string;
  data: ShareData;
};

export type ExportPeriodInput = {
  start?: string;
  end?: string;
};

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

function buildExportUrl(
  kind: ExportKind,
  { start, end }: ExportPeriodInput,
): string {
  const { period } = EXPORT_FILES[kind];
  const query = new URLSearchParams([
    ...(period && start ? [[START_QUERY_KEY, start]] : []),
    ...(period && end ? [[END_QUERY_KEY, end]] : []),
  ]);
  const baseUrl = getConfiguredServerUrl();
  const path = `${apiPath(exportPath(kind))}${query.size ? `?${query}` : ''}`;

  return baseUrl ? `${baseUrl}${path}` : path;
}

async function loadExportText(
  kind: ExportKind,
  periodInput: ExportPeriodInput,
): Promise<string> {
  const { period } = EXPORT_FILES[kind];

  if (DEMO_MODE) {
    const { exportDemoJson } = await import('./demoTransport');

    return exportDemoJson(kind, period ? periodInput : {});
  }

  if (isLocalStorageMode()) {
    const { exportLocalJson } = await import('./localTransport');

    return exportLocalJson(kind, period ? periodInput : {});
  }

  return fetchServerExportText(buildExportUrl(kind, periodInput));
}

async function loadExportBlob(
  kind: ExportKind,
  periodInput: ExportPeriodInput,
): Promise<Blob> {
  if (DEMO_MODE || isLocalStorageMode() || isNativeApp()) {
    const json = await loadExportText(kind, periodInput);

    return new Blob([json], { type: 'application/json' });
  }

  const response = await fetch(buildExportUrl(kind, periodInput));

  if (!response.ok) {
    throw new Error(EXPORT_FETCH_ERROR_MESSAGE);
  }

  return response.blob();
}

export async function exportWorkoutFile(
  kind: ExportKind,
  periodInput: ExportPeriodInput,
): Promise<PreparedExport | null> {
  const { filename } = EXPORT_FILES[kind];

  if (isNativeApp()) {
    const text = await loadExportText(kind, periodInput);

    await shareNativeTextFile(
      filename,
      text,
      kind === 'backup' ? 'バックアップを保存・共有' : ANALYSIS_SHARE_LABEL,
    );

    return null;
  }

  const blob = await loadExportBlob(kind, periodInput);

  const file = new File([blob], filename, {
    type: blob.type.split(CONTENT_TYPE_SEPARATOR)[0],
  });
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
