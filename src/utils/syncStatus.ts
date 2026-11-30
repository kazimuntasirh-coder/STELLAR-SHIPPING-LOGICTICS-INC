import type { CashTransaction } from '../types/cashbook';

export type SyncState = 'offline' | 'syncing' | 'reconnected' | 'cached' | 'synced';

export type PersistenceMode = 'multi-tab' | 'single-tab' | 'memory';

export interface SyncStatusInput {
  isOnline: boolean;
  hasPendingWrites: boolean;
  fromCache: boolean;
  pendingCount: number;
  justReconnected: boolean;
  persistenceMode: PersistenceMode;
}

export interface SyncViewModel {
  state: SyncState;
  compactLabel: string;
  sidebarLabel: string;
  showBanner: boolean;
  bannerTitle: string;
  bannerDetail: string;
  pendingCount: number;
}

export function countPendingTransactions(transactions: CashTransaction[]): number {
  let count = 0;
  for (const tx of transactions) {
    if (tx.pendingSync) count += 1;
  }
  return count;
}

export function deriveSyncViewModel(input: SyncStatusInput): SyncViewModel {
  const effectivePending = input.pendingCount > 0 ? input.pendingCount : input.hasPendingWrites ? 1 : 0;
  const entryWord = effectivePending === 1 ? 'entry' : 'entries';
  const cacheDesc =
    input.persistenceMode === 'memory'
      ? 'Session cache active.'
      : 'Offline local persistence is active.';

  if (!input.isOnline) {
    return {
      state: 'offline',
      compactLabel:
        effectivePending > 0 ? `Offline · ${effectivePending} queued` : 'Working offline',
      sidebarLabel:
        effectivePending > 0
          ? `Offline (${effectivePending} queued)`
          : 'Offline cache active',
      showBanner: true,
      bannerTitle: 'You are working offline',
      bannerDetail:
        effectivePending > 0
          ? `${effectivePending} local ${entryWord} saved on this device and queued to sync automatically when your connection returns.`
          : `${cacheDesc} Cached balances remain viewable and new entries will save locally and sync automatically once you reconnect.`,
      pendingCount: effectivePending,
    };
  }

  if (input.hasPendingWrites || effectivePending > 0) {
    return {
      state: 'syncing',
      compactLabel: `Syncing ${effectivePending}…`,
      sidebarLabel: `Syncing ${effectivePending} ${entryWord}…`,
      showBanner: true,
      bannerTitle: 'Syncing local changes to Cloud Firestore',
      bannerDetail: `Uploading ${effectivePending} queued ${entryWord} and reconciling live branch balances…`,
      pendingCount: effectivePending,
    };
  }

  if (input.justReconnected) {
    return {
      state: 'reconnected',
      compactLabel: 'Synced',
      sidebarLabel: 'Cloud sync active',
      showBanner: true,
      bannerTitle: 'Connection restored — all records synced',
      bannerDetail: 'Your offline entries have been saved to Cloud Firestore and are now live across all branches.',
      pendingCount: 0,
    };
  }

  if (input.fromCache) {
    return {
      state: 'cached',
      compactLabel: 'Connecting…',
      sidebarLabel: 'Connecting to Firestore…',
      showBanner: false,
      bannerTitle: 'Showing cached branch data',
      bannerDetail: 'Re-establishing live connection to Cloud Firestore.',
      pendingCount: 0,
    };
  }

  return {
    state: 'synced',
    compactLabel: 'Synced',
    sidebarLabel:
      input.persistenceMode === 'memory'
        ? 'Live cloud sync'
        : 'Live sync · Offline ready',
    showBanner: false,
    bannerTitle: '',
    bannerDetail: '',
    pendingCount: 0,
  };
}
