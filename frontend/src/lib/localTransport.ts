import type { ExportKind } from '../../../shared/exportFiles';
import type { ExportPeriodInput } from './apiErrors';
import { createLocalApiEngine } from './inMemoryApiEngine';
import {
  loadLocalSnapshot,
  resetLocalSnapshotMemoryCache,
  saveLocalSnapshot,
} from './localStore';

const engine = createLocalApiEngine({
  load: loadLocalSnapshot,
  save: saveLocalSnapshot,
  unsupportedPushMessage:
    'オフラインモードではサーバーPush通知は利用できません。',
});

export const localTransport = engine.transport;

export function exportLocalJson(
  kind: ExportKind,
  period: ExportPeriodInput,
): Promise<string> {
  return engine.exportJson(kind, period);
}

export function resetLocalTransportCache() {
  engine.clearAppliedMutations();
  resetLocalSnapshotMemoryCache();
}
