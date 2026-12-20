import { Store } from '../db/store.js';
import type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  AnalyticsRepository,
  BackendStore,
  HistoryQueryOptions,
  JournalRepository,
  MutationInspectResult,
  PushTimerRecord,
  PushTimerRepository,
  ResourceKey,
  ResourceRepository,
  TransferRepository,
} from '../domain/repositories.js';
import {
  AnalyticsService as AnalyticsServiceImpl,
  type AnalyticsServicePort,
} from './analytics.js';
import {
  JournalService as JournalServiceImpl,
  type JournalServicePort,
} from './journal.js';
import {
  PushTimerService as PushTimerServiceImpl,
  type PushDispatcher,
  type PushTimerLogger,
  type PushTimerServicePort,
} from './pushTimer.js';
import {
  ResourceService as ResourceServiceImpl,
  type ResourceServicePort,
} from './resources.js';
import {
  TransferService as TransferServiceImpl,
  type TransferServicePort,
} from './transfer.js';

export type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  AnalyticsRepository,
  AnalyticsServicePort as AnalyticsService,
  BackendStore,
  HistoryQueryOptions,
  JournalRepository,
  JournalServicePort as JournalService,
  MutationInspectResult,
  PushDispatcher,
  PushTimerLogger,
  PushTimerRecord,
  PushTimerRepository,
  PushTimerServicePort as PushTimerService,
  ResourceKey,
  ResourceRepository,
  ResourceServicePort as ResourceService,
  TransferRepository,
  TransferServicePort as TransferService,
};

export interface BackendServicesOptions {
  databasePath: string;
  store?: BackendStore;
  pushDispatcher?: PushDispatcher;
  logger?: PushTimerLogger;
}

export interface BackendServices {
  readonly journal: JournalServicePort;
  readonly analytics: AnalyticsServicePort;
  readonly resources: ResourceServicePort;
  readonly transfer: TransferServicePort;
  readonly pushTimer: PushTimerServicePort;
  close(): void;
}

/** 永続化層を閉じ込め、バックエンドの各ユースケースサービスを組み立てる公開ファサード。 */
export function createBackendServices(
  options: BackendServicesOptions,
): BackendServices {
  const store: BackendStore = options.store ?? new Store(options.databasePath);
  const journal = new JournalServiceImpl(store);
  const analytics = new AnalyticsServiceImpl(store);
  const resources = new ResourceServiceImpl(store);
  const transfer = new TransferServiceImpl(store);
  const pushTimer = new PushTimerServiceImpl(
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
