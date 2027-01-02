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

export function resetDemoData() {
  engine.clearAppliedMutations();
  resetDemoSnapshot();
}
