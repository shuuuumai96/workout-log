import { Button, Segmented, SegmentedButton } from 'konsta/react';
import { useMemo, useState } from 'react';
import {
  calculatePlates,
  MAX_PLATES_PER_SIDE,
  PLATE_PRESETS,
  totalPlatesPerSide,
  totalWeightFromPlates,
  type PlateCount,
} from '../../../../shared/plateCalculator';
import { SET_FIELDS } from '../../../../shared/setFields';
import {
  roundToStorage,
  STORAGE_SCALES,
} from '../../../../shared/storagePrecision';
import { BottomSheet } from '../../components/BottomSheet';
import { readBarWeight, writeBarWeight } from '../../lib/inputPreferences';
import { WEIGHT_UNITS, type WeightUnit } from './setPresentation';

const DISPLAY_SCALE = 100;

type PlateVisual = {
  barClass: string;
  dotClass: string;
};

const PLATE_VISUALS: readonly PlateVisual[] = [
  {
    barClass:
      'h-14 w-6 bg-red-600 text-white shadow-xs ring-1 ring-inset ring-white/25',
    dotClass: 'bg-red-600',
  },
  {
    barClass:
      'h-13 w-5.5 bg-blue-600 text-white shadow-xs ring-1 ring-inset ring-white/25',
    dotClass: 'bg-blue-600',
  },
  {
    barClass:
      'h-12 w-5.5 bg-amber-400 text-slate-950 shadow-xs ring-1 ring-inset ring-white/40',
    dotClass: 'bg-amber-400',
  },
  {
    barClass:
      'h-10.5 w-5 bg-emerald-600 text-white shadow-xs ring-1 ring-inset ring-white/25',
    dotClass: 'bg-emerald-600',
  },
  {
    barClass:
      'h-9 w-5 bg-slate-500 text-white shadow-xs ring-1 ring-inset ring-white/25',
    dotClass: 'bg-slate-500',
  },
  {
    barClass:
      'h-8 w-5 bg-slate-700 text-white shadow-xs ring-1 ring-inset ring-white/20',
    dotClass: 'bg-slate-700',
  },
  {
    barClass:
      'h-7 w-5 bg-slate-300 text-slate-950 shadow-xs ring-1 ring-inset ring-black/10',
    dotClass: 'bg-slate-400',
  },
];

const formatWeight = (value: number) =>
  String(Math.round(value * DISPLAY_SCALE) / DISPLAY_SCALE);

export function PlateCalculatorSheet({
  weightKg,
  unit,
  onApplyWeightKg,
  onClose,
}: {
  weightKg: number | null;
  unit: WeightUnit;
  onApplyWeightKg: (weightKg: number) => void;
  onClose: () => void;
}) {
  const preset = PLATE_PRESETS[unit];
  const { factor, label: unitLabel } = WEIGHT_UNITS[unit];
  const initialDisplayWeight =
    weightKg === null
      ? preset.defaultBar
      : Math.round(weightKg * factor * DISPLAY_SCALE) / DISPLAY_SCALE;
  const [barWeight, setBarWeight] = useState(() => readBarWeight(unit));
  const [targetWeight, setTargetWeight] = useState(
    weightKg === null ? readBarWeight(unit) : initialDisplayWeight,
  );
  const breakdown = useMemo(
    () => calculatePlates(targetWeight, barWeight, preset.plates),
    [targetWeight, barWeight, preset.plates],
  );
  const loadedPlates = totalPlatesPerSide(breakdown.perSide);
  const atPlateLimit = loadedPlates >= MAX_PLATES_PER_SIDE;
  const platesOnlyTotal = Math.max(0, breakdown.achievableTotal - barWeight);

  function canAddPlate(plateWeight: number) {
    if (atPlateLimit) {
      return false;
    }

    const nextDisplay = breakdown.achievableTotal + plateWeight * 2;
    const nextKg = roundToStorage(
      nextDisplay / factor,
      STORAGE_SCALES.weight_kg,
    );

    return nextKg <= SET_FIELDS.weight_kg.maximum;
  }

  function addPlate(plateWeight: number) {
    if (!canAddPlate(plateWeight)) {
      return;
    }

    const nextPerSide: PlateCount[] = breakdown.perSide.map((item) => ({
      ...item,
    }));
    const existing = nextPerSide.find((item) => item.weight === plateWeight);

    if (existing) {
      existing.count += 1;
    } else {
      nextPerSide.push({ weight: plateWeight, count: 1 });
    }

    setTargetWeight(totalWeightFromPlates(barWeight, nextPerSide));
  }

  function removePlate(plateWeight: number) {
    const nextPerSide = breakdown.perSide
      .map((item) =>
        item.weight === plateWeight ? { ...item, count: item.count - 1 } : item,
      )
      .filter((item) => item.count > 0);

    setTargetWeight(totalWeightFromPlates(barWeight, nextPerSide));
  }

  function applyWeight() {
    const kg = roundToStorage(
      breakdown.achievableTotal / factor,
      STORAGE_SCALES.weight_kg,
    );

    onApplyWeightKg(kg);
    onClose();
  }

  const plateVisual = (weight: number) => {
    const index = preset.plates.indexOf(weight);

    return PLATE_VISUALS[index] ?? PLATE_VISUALS.at(-1)!;
  };

  return (
    <BottomSheet title="プレート計算" onClose={onClose}>
      <div className="plate-calculator space-y-5">
        <div className="rounded-2xl bg-app-panel px-4 py-4 text-center ring-1 ring-app-ink/[0.06]">
          <div className="flex items-baseline justify-center gap-1 tabular-nums">
            <span className="text-4xl leading-none font-bold tracking-[-0.03em]">
              {formatWeight(breakdown.achievableTotal)}
            </span>
            <span className="text-base font-semibold text-app-ink/55">
              {unitLabel}
            </span>
          </div>
          <p className="mt-1.5 mb-0 text-xs text-app-ink/55 tabular-nums">
            バー {barWeight}
            {unitLabel} ＋ 両側プレート {formatWeight(platesOnlyTotal)}
            {unitLabel}
          </p>
          {breakdown.underBar && (
            <p className="mt-2 mb-0 text-xs text-amber-700 dark:text-amber-300">
              入力値（{formatWeight(targetWeight)}
              {unitLabel}）はバー重量より軽いため、バーのみで表示しています。
            </p>
          )}
          {breakdown.capped && (
            <p className="mt-1.5 mb-0 text-xs text-amber-700 dark:text-amber-300">
              片側{MAX_PLATES_PER_SIDE}枚の上限で表示しています
            </p>
          )}
          {!breakdown.capped && breakdown.remainderPerSide > 0 && (
            <p className="mt-1.5 mb-0 text-xs text-app-ink/55">
              片側 {formatWeight(breakdown.remainderPerSide)}
              {unitLabel} の端数があります
            </p>
          )}
        </div>

        <section aria-label="バーの重さ" className="space-y-2">
          <div className="px-1 text-xs font-medium text-app-ink/55">
            バーの重さ
          </div>
          <Segmented strong rounded className="rounded-xl!">
            {preset.barOptions.map((option) => (
              <SegmentedButton
                key={option}
                active={barWeight === option}
                aria-pressed={barWeight === option}
                onClick={() => {
                  const diff = option - barWeight;

                  setBarWeight(option);
                  writeBarWeight(unit, option);
                  setTargetWeight((current) =>
                    Math.max(option, current + diff),
                  );
                }}
              >
                {option} {unitLabel}
              </SegmentedButton>
            ))}
          </Segmented>
        </section>

        <section aria-label="片側のプレート構成" className="space-y-2.5">
          <div className="flex items-center justify-between px-1 text-xs font-medium text-app-ink/55">
            <span className="tabular-nums">
              片側に積むプレート（{loadedPlates}/{MAX_PLATES_PER_SIDE}枚）
            </span>
            {breakdown.perSide.length > 0 && (
              <button
                type="button"
                className="cursor-pointer text-xs font-medium text-app-action"
                onClick={() => setTargetWeight(barWeight)}
              >
                リセット
              </button>
            )}
          </div>

          <div className="rounded-2xl bg-app-panel p-3.5 ring-1 ring-app-ink/[0.06]">
            <div
              className="flex min-h-16 items-center justify-center overflow-x-auto py-1"
              aria-hidden="true"
            >
              <span className="h-2.5 w-10 shrink-0 rounded-l-full bg-gradient-to-b from-slate-300 via-slate-400 to-slate-500 dark:from-slate-500 dark:via-slate-600 dark:to-slate-700" />
              <span className="h-5 w-2 shrink-0 rounded-xs bg-gradient-to-b from-slate-400 to-slate-600 dark:from-slate-400 dark:to-slate-700" />
              <div className="flex items-center gap-[2px] px-[2px]">
                {breakdown.perSide.length === 0 ? (
                  <span className="h-2.5 w-16 rounded-r-full bg-gradient-to-b from-slate-300 via-slate-400 to-slate-500 opacity-50 dark:from-slate-500 dark:via-slate-600 dark:to-slate-700" />
                ) : (
                  <>
                    {breakdown.perSide.flatMap((item) =>
                      Array.from({ length: item.count }, (_, idx) => (
                        <span
                          key={`${item.weight}-${idx}`}
                          className={`plate-chip flex shrink-0 items-center justify-center rounded-[4px] px-0.5 text-[10px] leading-none font-bold tabular-nums ${plateVisual(item.weight).barClass}`}
                        >
                          {formatWeight(item.weight)}
                        </span>
                      )),
                    )}
                    <span className="h-2.5 w-5 shrink-0 rounded-r-full bg-gradient-to-b from-slate-300 via-slate-400 to-slate-500 dark:from-slate-500 dark:via-slate-600 dark:to-slate-700" />
                  </>
                )}
              </div>
            </div>

            {breakdown.perSide.length === 0 ? (
              <p className="mt-1 mb-0 text-center text-xs text-app-ink/50">
                プレートなし（バーのみ {barWeight} {unitLabel}）
              </p>
            ) : (
              <div className="mt-2.5 flex flex-wrap justify-center gap-1.5 border-t border-app-ink/[0.06] pt-2.5">
                {breakdown.perSide.map((item) => (
                  <button
                    key={item.weight}
                    type="button"
                    aria-label={`${formatWeight(item.weight)}${unitLabel}を1枚外す`}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-app-surface px-2.5 text-xs font-semibold tabular-nums ring-1 ring-app-ink/[0.08] active:bg-app-ink/10"
                    onClick={() => removePlate(item.weight)}
                  >
                    <span
                      aria-hidden="true"
                      className={`size-2 rounded-full ${plateVisual(item.weight).dotClass}`}
                    />
                    <span>
                      {formatWeight(item.weight)}
                      {unitLabel} × {item.count}
                    </span>
                    <span className="text-app-ink/40" aria-hidden="true">
                      −
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section aria-label="プレートを追加" className="space-y-2">
          <div className="flex items-center justify-between px-1 text-xs font-medium text-app-ink/55">
            <span>タップして片側に追加（両側に加算）</span>
            {atPlateLimit && (
              <span
                role="status"
                className="text-amber-700 dark:text-amber-300"
              >
                片側{MAX_PLATES_PER_SIDE}枚まで
              </span>
            )}
          </div>
          <div className="grid grid-cols-4 gap-2">
            {preset.plates.map((plate) => {
              const disabled = !canAddPlate(plate);

              return (
                <button
                  key={plate}
                  type="button"
                  disabled={disabled}
                  className="flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-app-panel text-sm font-semibold tabular-nums ring-1 ring-app-ink/[0.08] active:bg-app-ink/[0.08] disabled:cursor-not-allowed disabled:opacity-35"
                  onClick={() => addPlate(plate)}
                >
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${plateVisual(plate).dotClass}`}
                  />
                  <span>+{formatWeight(plate)}</span>
                </button>
              );
            })}
          </div>
        </section>

        <Button
          type="button"
          rounded
          large
          className="primary h-12! w-full!"
          onClick={applyWeight}
        >
          この重量を入力（{formatWeight(breakdown.achievableTotal)} {unitLabel}
          ）
        </Button>
      </div>
    </BottomSheet>
  );
}
