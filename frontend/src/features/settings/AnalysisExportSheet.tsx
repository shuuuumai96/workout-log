import { Button } from 'konsta/react';
import { useState } from 'react';
import { useWorkoutExport } from './useWorkoutExport';

export function AnalysisExportSheet() {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const {
    exporting,
    error,
    prepared,
    runExport,
    sharePrepared,
    clearPrepared,
  } = useWorkoutExport('analysis');
  const invalidPeriod = Boolean(start && end && start > end);

  return (
    <div className="grid gap-4">
      <div className="overflow-hidden rounded-2xl bg-app-panel divide-y divide-app-ink/10">
        <label className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-[15px] text-app-ink">
          <span className="shrink-0">開始日</span>
          <input
            type="date"
            className="mt-0! w-auto! border-0! bg-transparent! px-0! py-1! text-right! text-[15px]! text-app-ink/75! focus:ring-0!"
            value={start}
            disabled={exporting}
            onChange={(event) => {
              setStart(event.target.value);
              clearPrepared();
            }}
          />
        </label>
        <label className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-[15px] text-app-ink">
          <span className="shrink-0">終了日</span>
          <input
            type="date"
            className="mt-0! w-auto! border-0! bg-transparent! px-0! py-1! text-right! text-[15px]! text-app-ink/75! focus:ring-0!"
            value={end}
            disabled={exporting}
            onChange={(event) => {
              setEnd(event.target.value);
              clearPrepared();
            }}
          />
        </label>
      </div>
      <p className="m-0! px-1 text-xs text-app-ink/50">
        未指定の場合は全期間が対象になります。
      </p>
      {invalidPeriod && (
        <p
          role="alert"
          className="m-0! px-1 text-sm text-red-700 dark:text-red-300"
        >
          終了日は開始日以降を選んでください。
        </p>
      )}
      <Button
        rounded
        large
        disabled={invalidPeriod || exporting}
        onClick={() =>
          void runExport({
            start: start || undefined,
            end: end || undefined,
          })
        }
      >
        {exporting ? '準備中…' : '分析用JSONを書き出す'}
      </Button>
      {prepared && (
        <Button rounded large onClick={() => void sharePrepared()}>
          {prepared.label}
        </Button>
      )}
      {error && (
        <p role="alert" className="m-0! text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
