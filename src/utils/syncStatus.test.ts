import test from 'node:test';
import assert from 'node:assert/strict';
import { countPendingTransactions, deriveSyncViewModel } from './syncStatus';
import type { CashTransaction } from '../types/cashbook';

const BASE_TX: CashTransaction = {
  id: 'tx-1',
  branch: 'dhaka',
  type: 'expense',
  amount: 5000,
  partyName: 'Dhaka Courier',
  category: 'Port/Courier/Misc Expense',
  paymentMode: 'Cash',
  date: '2026-11-29',
  voucherNo: 'VCH-1',
  notes: '',
  createdByUid: 'u1',
  createdByName: 'Tariqul',
  updatedByUid: 'u1',
  updatedByName: 'Tariqul',
  createdAtMs: 1795948800000,
  updatedAtMs: 1795948800000,
};

test('countPendingTransactions counts only pendingSync entries', () => {
  const list: CashTransaction[] = [
    { ...BASE_TX, id: '1', pendingSync: false },
    { ...BASE_TX, id: '2', pendingSync: true },
    { ...BASE_TX, id: '3', pendingSync: true },
  ];
  assert.equal(countPendingTransactions(list), 2);
});

test('deriveSyncViewModel reports offline mode with and without queued writes', () => {
  const offlineClean = deriveSyncViewModel({
    isOnline: false,
    hasPendingWrites: false,
    fromCache: true,
    pendingCount: 0,
    justReconnected: false,
    persistenceMode: 'multi-tab',
  });
  assert.equal(offlineClean.state, 'offline');
  assert.equal(offlineClean.showBanner, true);
  assert.equal(offlineClean.compactLabel, 'Working offline');
  assert.match(offlineClean.bannerDetail, /Offline local persistence is active/);

  const offlineQueued = deriveSyncViewModel({
    isOnline: false,
    hasPendingWrites: true,
    fromCache: true,
    pendingCount: 2,
    justReconnected: false,
    persistenceMode: 'multi-tab',
  });
  assert.equal(offlineQueued.state, 'offline');
  assert.equal(offlineQueued.compactLabel, 'Offline · 2 queued');
  assert.equal(offlineQueued.pendingCount, 2);
  assert.match(offlineQueued.bannerDetail, /2 local entries saved/);
});

test('deriveSyncViewModel reports syncing when online with pending writes', () => {
  const syncing = deriveSyncViewModel({
    isOnline: true,
    hasPendingWrites: true,
    fromCache: false,
    pendingCount: 1,
    justReconnected: false,
    persistenceMode: 'multi-tab',
  });
  assert.equal(syncing.state, 'syncing');
  assert.equal(syncing.showBanner, true);
  assert.equal(syncing.compactLabel, 'Syncing 1…');
  assert.match(syncing.bannerDetail, /Uploading 1 queued entry/);
});

test('deriveSyncViewModel reports reconnected confirmation after sync completes', () => {
  const reconnected = deriveSyncViewModel({
    isOnline: true,
    hasPendingWrites: false,
    fromCache: false,
    pendingCount: 0,
    justReconnected: true,
    persistenceMode: 'multi-tab',
  });
  assert.equal(reconnected.state, 'reconnected');
  assert.equal(reconnected.showBanner, true);
  assert.match(reconnected.bannerTitle, /Connection restored/);
});

test('deriveSyncViewModel reports synced steady state with no banner', () => {
  const synced = deriveSyncViewModel({
    isOnline: true,
    hasPendingWrites: false,
    fromCache: false,
    pendingCount: 0,
    justReconnected: false,
    persistenceMode: 'multi-tab',
  });
  assert.equal(synced.state, 'synced');
  assert.equal(synced.showBanner, false);
  assert.equal(synced.compactLabel, 'Synced');
  assert.equal(synced.sidebarLabel, 'Live sync · Offline ready');
});
