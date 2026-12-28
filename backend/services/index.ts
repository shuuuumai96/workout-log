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
import { DateRange } from '../domain/values/DateRange.js';
import { LocalDate } from '../domain/values/LocalDate.js';
import { PushEndpoint } from '../domain/values/PushEndpoint.js';
import { Revision } from '../domain/values/Revision.js';
import { ScheduledFireTime } from '../domain/values/ScheduledFireTime.js';
import { YearMonth } from '../domain/values/YearMonth.js';
import { AnalyticsService } from './analytics.js';
import { JournalService } from './journal.js';
import {
  PushTimerService,
  type PushDispatcher,
  type PushTimerLogger,
} from './pushTimer.js';
import { ResourceService } from './resources.js';
import { TransferService } from './transfer.js';

export {
  DateRange,
  LocalDate,
  PushEndpoint,
  Revision,
  ScheduledFireTime,
  YearMonth,
};

export type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  AnalyticsRepository,
  AnalyticsService,
  BackendStore,
  HistoryQueryOptions,
  JournalRepository,
  JournalService,
  MutationInspectResult,
  PushDispatcher,
  PushTimerLogger,
  PushTimerRecord,
  PushTimerRepository,
  PushTimerService,
  ResourceKey,
  ResourceRepository,
  ResourceService,
  TransferRepository,
  TransferService,
};

export interface BackendServicesOptions {
  databasePath: string;
  store?: BackendStore;
  pushDispatcher?: PushDispatcher;
  logger?: PushTimerLogger;
}

export interface BackendServices {
  readonly journal: JournalService;
  readonly analytics: AnalyticsService;
  readonly resources: ResourceService;
  readonly transfer: TransferService;
  readonly pushTimer: PushTimerService;
  close(): void;
}

/** 永続化層を閉じ込め、バックエンドの各ユースケースサービスを組み立てる公開ファサード。 */
export function createBackendServices(
  options: BackendServicesOptions,
): BackendServices {
  const store: BackendStore = options.store ?? new Store(options.databasePath);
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
