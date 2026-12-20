import { Store } from '../db/store.js';
import {
  AnalyticsService as AnalyticsServiceImpl,
  type AnalyticsOverviewQueryOptions,
  type AnalyticsQueryOptions,
  type AnalyticsRepository,
  type AnalyticsServicePort,
} from './analytics.js';
import {
  JournalService as JournalServiceImpl,
  type HistoryQueryOptions,
  type JournalRepository,
  type JournalServicePort,
} from './journal.js';
import {
  PushTimerService as PushTimerServiceImpl,
  type PushDispatcher,
  type PushTimerLogger,
  type PushTimerRecord,
  type PushTimerRepository,
  type PushTimerServicePort,
} from './pushTimer.js';
import {
  ResourceService as ResourceServiceImpl,
  type ResourceKey,
  type ResourceRepository,
  type ResourceServicePort,
} from './resources.js';
import {
  TransferService as TransferServiceImpl,
  type TransferRepository,
  type TransferServicePort,
} from './transfer.js';

export type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  AnalyticsRepository,
  AnalyticsServicePort as AnalyticsService,
  HistoryQueryOptions,
  JournalRepository,
  JournalServicePort as JournalService,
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

/** バックエンド永続化実装が満たすべき統合リポジトリ境界。 */
export interface BackendStore
  extends
    JournalRepository,
    AnalyticsRepository,
    ResourceRepository,
    TransferRepository,
    PushTimerRepository {
  close(): void;
}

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
