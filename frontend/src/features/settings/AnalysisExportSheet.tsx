import { Button, Segmented, SegmentedButton } from 'konsta/react';
import { useState } from 'react';
import { localDate, shiftDate } from '../../../../shared/domain';
import { useAnalysisCopy, useWorkoutExport } from './useWorkoutExport';

const FOUR_WEEKS_DAYS = 28;
const TWELVE_WEEKS_DAYS = 84;

type PeriodPreset = {
  id: 'all' | '4w' | '12w';
  label: string;
  range: (today: string) => { start: string; end: string };
};

const PERIOD_PRESETS: readonly PeriodPreset[] = [
  {
    id: '4w',
    label: '直近4週',
    range: (today) => ({
      start: shiftDate(today, -(FOUR_WEEKS_DAYS - 1)),
      end: today,
    }),
  },
  {
    id: '12w',
    label: '直近12週',
    range: (today) => ({
      start: shiftDate(today, -(TWELVE_WEEKS_DAYS - 1)),
      end: today,
    }),
  },
  {
    id: 'all',
    label: '全期間',
    range: () => ({ start: '', end: '' }),
  },
];

export function AnalysisExportSheet() {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const {
    exporting,
    error: exportError,
    prepared,
    runExport,
    sharePrepared,
    clearPrepared,
  } = useWorkoutExport('analysis');
  const {
    copying,
    copied,
    error: copyError,
    runCopy,
    resetCopy,
  } = useAnalysisCopy();
  const error = copyError || exportError;
  const resetFeedback = () => {
    clearPrepared();
    resetCopy();
  };
  const today = localDate();
  const invalidPeriod = Boolean(start && end && start > end);
  const busy = exporting || copying;
  const activePreset = PERIOD_PRESETS.find((preset) => {
    const range = preset.range(today);

    return range.start === start && range.end === end;
  })?.id;
  const periodOptions = {
    start: start || undefined,
    end: end || undefined,
  };

  function applyPreset(preset: PeriodPreset) {
    const range = preset.range(today);

    setStart(range.start);
    setEnd(range.end);
    resetFeedback();
  }

  return (
    <div className="grid gap-4">
      <Segmented strong rounded>
        {PERIOD_PRESETS.map((preset) => (
          <SegmentedButton
            key={preset.id}
            active={activePreset === preset.id}
            disabled={busy}
            onClick={() => applyPreset(preset)}
          >
            {preset.label}
          </SegmentedButton>
        ))}
      </Segmented>
      <div className="overflow-hidden rounded-2xl bg-app-panel divide-y divide-app-ink/10">
        <label className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-[15px] text-app-ink">
          <span className="shrink-0">開始日</span>
          <input
            type="date"
            className="mt-0! w-auto! border-0! bg-transparent! px-0! py-1! text-right! text-[15px]! text-app-ink/75! focus:ring-0!"
            value={start}
            disabled={busy}
            onChange={(event) => {
              setStart(event.target.value);
              resetFeedback();
            }}
          />
        </label>
        <label className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-[15px] text-app-ink">
          <span className="shrink-0">終了日</span>
          <input
            type="date"
            className="mt-0! w-auto! border-0! bg-transparent! px-0! py-1! text-right! text-[15px]! text-app-ink/75! focus:ring-0!"
            value={end}
            disabled={busy}
            onChange={(event) => {
              setEnd(event.target.value);
              resetFeedback();
            }}
          />
        </label>
      </div>
      <p className="m-0! px-1 text-xs text-app-ink/50">
        未指定の場合は全期間が対象になります。分析用JSONをクリップボードへコピー、またはファイルとして書き出せます。
      </p>
      {invalidPeriod && (
        <p
          role="alert"
          className="m-0! px-1 text-sm text-red-700 dark:text-red-300"
        >
          終了日は開始日以降を選んでください。
        </p>
      )}
      <div className="grid gap-2.5">
        <Button
          rounded
          large
          disabled={invalidPeriod || busy}
          onClick={() => {
            clearPrepared();
            void runCopy(periodOptions);
          }}
        >
          {copying ? 'コピー中…' : copied ? 'コピー済み' : '分析用JSONをコピー'}
        </Button>
        <Button
          rounded
          large
          outline
          disabled={invalidPeriod || busy}
          onClick={() => {
            resetCopy();
            void runExport(periodOptions);
          }}
        >
          {exporting ? '準備中…' : '分析用JSONを書き出す'}
        </Button>
      </div>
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
