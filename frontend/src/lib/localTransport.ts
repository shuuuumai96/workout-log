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

export function resetLocalTransportCache() {
  engine.clearAppliedMutations();
  resetLocalSnapshotMemoryCache();
}
