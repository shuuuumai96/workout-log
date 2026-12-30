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

export function useWorkoutExport(
  kind: ExportKind,
  options?: { onExported?: () => void },
) {
  const onExported = options?.onExported;
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [prepared, setPrepared] = useState<PreparedExport | null>(null);

  async function runExport(period?: { start?: string; end?: string }) {
    setExporting(true);
    setError('');
    setPrepared(null);
    try {
      const next = await exportWorkoutFile(kind, period ?? {});

      if (next) {
        setPrepared(next);
      } else {
        onExported?.();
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
      onExported?.();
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
        onExported?.();

        return;
      }

      setError(SHARE_TEXT_ERROR_MESSAGE);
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

/** 分析用 JSON のクリップボードコピー状態（256 KiB 上限チェック付き）を管理する。 */
export function useAnalysisCopy() {
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  async function runCopy(period?: { start?: string; end?: string }) {
    setCopying(true);
    setCopied(false);
    setError('');
    try {
      await copyAnalysisJson(period ?? {});
      setCopied(true);
    } catch (err) {
      logClassifiedError(
        '分析用JSONのコピーに失敗しました',
        err,
        (cause) =>
          cause instanceof AnalysisCopyTooLargeError ||
          isExpectedRequestError(cause) ||
          isExpectedRuntimeConstraintError(cause),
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

  function resetCopy() {
    setCopied(false);
    setError('');
  }

  return {
    copying,
    copied,
    error,
    runCopy,
    resetCopy,
  };
}
