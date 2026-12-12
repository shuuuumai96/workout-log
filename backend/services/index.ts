import { Store } from '../db/store.js';
import { AnalyticsService } from './analytics.js';
import { JournalService } from './journal.js';
import {
  PushTimerService,
  type PushDispatcher,
  type PushTimerLogger,
} from './pushTimer.js';
import { ResourceService } from './resources.js';
import { TransferService } from './transfer.js';

export type {
  AnalyticsService,
  JournalService,
  PushDispatcher,
  PushTimerLogger,
  PushTimerService,
  ResourceService,
  TransferService,
};

export type BackendServicesOptions = {
  databasePath: string;
  pushDispatcher?: PushDispatcher;
  logger?: PushTimerLogger;
};

export type BackendServices = {
  readonly journal: JournalService;
  readonly analytics: AnalyticsService;
  readonly resources: ResourceService;
  readonly transfer: TransferService;
  readonly pushTimer: PushTimerService;
  close(): void;
};

/** 永続化層を閉じ込め、バックエンドの各ユースケースサービスを組み立てる公開ファサード。 */
export function createBackendServices(
  options: BackendServicesOptions,
): BackendServices {
  const store = new Store(options.databasePath);
  const journal = new JournalService(store);
  const analytics = new AnalyticsService(store);
  const resources = new ResourceService(store);
  const transfer = new TransferService(store);
  const pushTimer = new PushTimerService(
    store,
    options.pushDispatcher,
    options.logger,
  );

  return {
    journal,
    analytics,
    resources,
    transfer,
    pushTimer,
    close() {
      pushTimer.close();
      store.close();
    },
  };
}
