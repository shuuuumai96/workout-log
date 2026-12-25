import type { ExportKind } from '../../../shared/exportFiles';
import {
  loadDemoSnapshot,
  resetDemoSnapshot,
  saveDemoSnapshot,
} from './demoStore';
import {
  createLocalApiEngine,
  serializeSnapshotExport,
} from './inMemoryApiEngine';

const engine = createLocalApiEngine({
  load: loadDemoSnapshot,
  save: saveDemoSnapshot,
  unsupportedPushMessage: 'デモ版ではサーバー通知は利用できません。',
});

export const demoTransport = engine.transport;

export function exportDemoJson(
  kind: ExportKind,
  period: { start?: string; end?: string },
): string {
  return serializeSnapshotExport(loadDemoSnapshot().state, kind, period);
}

export function resetDemoData() {
  engine.clearAppliedMutations();
  resetDemoSnapshot();
}
