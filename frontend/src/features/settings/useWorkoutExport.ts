import { useState } from 'react';
import type { ExportKind } from '../../../../shared/exportFiles';
import {
  isExpectedRequestError,
  isExpectedRuntimeConstraintError,
  logClassifiedError,
} from '../../lib/logger';
import {
  exportWorkoutFile,
  type PreparedExport,
} from '../../lib/platformExport';

const ABORT_ERROR_NAME = 'AbortError';
const EXPORT_ERROR_MESSAGE = 'ファイルを書き出せませんでした。';
const SHARE_FILE_ERROR_MESSAGE = 'ファイルを共有できませんでした。';
const SHARE_TEXT_ERROR_MESSAGE = '分析用JSONを共有できませんでした。';

export function useWorkoutExport(kind: ExportKind) {
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [prepared, setPrepared] = useState<PreparedExport | null>(null);

  async function runExport(options?: { start?: string; end?: string }) {
    setExporting(true);
    setError('');
    setPrepared(null);
    try {
      const next = await exportWorkoutFile(kind, options ?? {});

      if (next) {
        setPrepared(next);
      }
    } catch (err) {
      logClassifiedError(
        'ファイルの書き出しに失敗しました',
        err,
        isExpectedRequestError,
      );
      setError(EXPORT_ERROR_MESSAGE);
    } finally {
      setExporting(false);
    }
  }

  async function sharePrepared() {
    if (!prepared) {
      return;
    }

    setError('');
    try {
      await navigator.share(prepared.data);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === ABORT_ERROR_NAME)) {
        logClassifiedError(
          '書き出しファイルの共有に失敗しました',
          err,
          isExpectedRuntimeConstraintError,
        );
        setError(
          prepared.data.files
            ? SHARE_FILE_ERROR_MESSAGE
            : SHARE_TEXT_ERROR_MESSAGE,
        );
      }
    }
  }

  function clearPrepared() {
    setPrepared(null);
  }

  return {
    exporting,
    error,
    prepared,
    runExport,
    sharePrepared,
    clearPrepared,
  };
}
