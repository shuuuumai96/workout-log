import { useState } from 'react';
import type { ExportKind } from '../../../../shared/exportFiles';
import {
  isExpectedRequestError,
  isExpectedRuntimeConstraintError,
  logClassifiedError,
} from '../../lib/logger';
import {
  AnalysisCopyTooLargeError,
  copyAnalysisJson,
  downloadWorkoutFile,
  exportWorkoutFile,
  type PreparedExport,
} from '../../lib/platformExport';

const ABORT_ERROR_NAME = 'AbortError';
const EXPORT_ERROR_MESSAGE = 'ファイルを書き出せませんでした。';
const COPY_ERROR_MESSAGE = 'クリップボードへコピーできませんでした。';
const SHARE_TEXT_ERROR_MESSAGE = '分析用JSONを共有できませんでした。';

export function useWorkoutExport(kind: ExportKind) {
  const [exporting, setExporting] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [prepared, setPrepared] = useState<PreparedExport | null>(null);

  async function runExport(options?: { start?: string; end?: string }) {
    setExporting(true);
    setCopied(false);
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

  async function runCopy(options?: { start?: string; end?: string }) {
    setCopying(true);
    setCopied(false);
    setError('');
    try {
      await copyAnalysisJson(options ?? {});
      setCopied(true);
    } catch (err) {
      logClassifiedError(
        '分析用JSONのコピーに失敗しました',
        err,
        (error) =>
          error instanceof AnalysisCopyTooLargeError ||
          isExpectedRequestError(error) ||
          isExpectedRuntimeConstraintError(error),
      );
      setError(
        err instanceof AnalysisCopyTooLargeError
          ? err.message
          : COPY_ERROR_MESSAGE,
      );
    } finally {
      setCopying(false);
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
      if (err instanceof DOMException && err.name === ABORT_ERROR_NAME) {
        return;
      }

      logClassifiedError(
        '書き出しファイルの共有に失敗しました',
        err,
        isExpectedRuntimeConstraintError,
      );

      if (prepared.data.files) {
        downloadWorkoutFile(prepared.file);
        setPrepared(null);

        return;
      }

      setError(SHARE_TEXT_ERROR_MESSAGE);
    }
  }

  function clearPrepared() {
    setPrepared(null);
    setCopied(false);
  }

  return {
    exporting,
    copying,
    copied,
    error,
    prepared,
    runExport,
    runCopy,
    sharePrepared,
    clearPrepared,
  };
}
