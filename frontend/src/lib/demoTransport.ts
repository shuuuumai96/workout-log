import type { ExportKind } from '../../../shared/exportFiles';
import type { ExportPeriodInput } from './apiErrors';
import {
  loadDemoSnapshot,
  resetDemoSnapshot,
  saveDemoSnapshot,
} from './demoStore';
import { createLocalApiEngine } from './inMemoryApiEngine';

const engine = createLocalApiEngine({
  load: loadDemoSnapshot,
  save: saveDemoSnapshot,
  unsupportedPushMessage: 'デモ版ではサーバー通知は利用できません。',
});

export const demoTransport = engine.transport;

export function exportDemoJson(
  kind: ExportKind,
  period: ExportPeriodInput,
): Promise<string> {
  return engine.exportJson(kind, period);
}

export function resetDemoData() {
  engine.clearAppliedMutations();
  resetDemoSnapshot();
}
