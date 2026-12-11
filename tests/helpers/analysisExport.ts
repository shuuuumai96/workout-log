import assert from 'node:assert/strict';
import type { TrackingType } from '../../shared/exerciseRules.js';
import type { AnalysisExport } from '../../shared/analysisExport.js';

export function decodeAnalysisSet(
  analysis: typeof AnalysisExport.static,
  trackingType: TrackingType,
  row: readonly unknown[],
) {
  const columns = analysis.set_columns[trackingType];

  assert.ok(row.length >= 1 && row.length <= columns.length);
  assert.equal(columns[0], 'set_index');

  return {
    ...analysis.defaults.set,
    ...Object.fromEntries(row.map((value, index) => [columns[index], value])),
  };
}
