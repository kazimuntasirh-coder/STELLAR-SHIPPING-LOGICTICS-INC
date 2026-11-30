import { CheckCircle2, Cloud, CloudOff, RefreshCw, X } from 'lucide-react';
import type { SyncViewModel } from '../utils/syncStatus';

interface SyncStatusBannerProps {
  sync: SyncViewModel;
  onDismissReconnected: () => void;
}

export function SyncStatusBanner({
  sync,
  onDismissReconnected,
}: SyncStatusBannerProps) {
  if (!sync.showBanner) return null;

  if (sync.state === 'offline') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="sync-status-banner"
        data-sync-state="offline"
        className="mb-6 rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/50 px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="flex items-start gap-3 min-w-0">
          <CloudOff
            className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-amber-950 dark:text-amber-200">
              {sync.bannerTitle}
            </p>
            <p className="text-xs text-amber-800 dark:text-amber-300/90 mt-0.5 leading-relaxed">
              {sync.bannerDetail}
            </p>
          </div>
        </div>

        {sync.pendingCount > 0 && (
          <p
            data-testid="offline-queued-count"
            className="font-mono tabular-nums text-xs font-semibold text-amber-900 dark:text-amber-200 whitespace-nowrap shrink-0 pl-8 sm:pl-0"
          >
            {sync.pendingCount} {sync.pendingCount === 1 ? 'entry' : 'entries'} queued for sync
          </p>
        )}
      </div>
    );
  }

  if (sync.state === 'syncing') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="sync-status-banner"
        data-sync-state="syncing"
        className="mb-6 rounded-xl border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/50 px-4 py-3.5 sm:px-5 flex items-center gap-3"
      >
        <RefreshCw
          className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 animate-spin"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-teal-950 dark:text-teal-200">
            {sync.bannerTitle}
          </p>
          <p className="text-xs text-teal-800 dark:text-teal-300/90 mt-0.5 leading-relaxed">
            {sync.bannerDetail}
          </p>
        </div>
      </div>
    );
  }

  if (sync.state === 'reconnected') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="sync-status-banner"
        data-sync-state="reconnected"
        className="mb-6 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3.5 sm:px-5 flex items-start sm:items-center justify-between gap-3"
      >
        <div className="flex items-start gap-3 min-w-0">
          <CheckCircle2
            className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
              {sync.bannerTitle}
            </p>
            <p className="text-xs text-emerald-800 dark:text-emerald-300/90 mt-0.5 leading-relaxed">
              {sync.bannerDetail}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onDismissReconnected}
          aria-label="Dismiss sync confirmation"
          className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return null;
}

export function SyncStatusIndicator({
  sync,
  variant = 'topbar',
}: {
  sync: SyncViewModel;
  variant?: 'topbar' | 'sidebar';
}) {
  const isOffline = sync.state === 'offline';
  const isSyncing = sync.state === 'syncing' || sync.state === 'cached';

  const toneClass = isOffline
    ? 'text-amber-700 dark:text-amber-400'
    : isSyncing
      ? 'text-teal-700 dark:text-teal-400'
      : 'text-emerald-700 dark:text-emerald-400';

  const Icon = isOffline ? CloudOff : isSyncing ? RefreshCw : Cloud;
  const label = variant === 'sidebar' ? sync.sidebarLabel : sync.compactLabel;

  if (variant === 'sidebar') {
    return (
      <div
        data-testid="sidebar-sync-status"
        data-sync-state={sync.state}
        className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${
          isOffline
            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
            : isSyncing
              ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-900 text-teal-800 dark:text-teal-300'
              : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
        }`}
      >
        <Icon
          className={`w-3.5 h-3.5 shrink-0 ${toneClass} ${isSyncing ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        <span className="truncate">{label}</span>
      </div>
    );
  }

  return (
    <div
      data-testid="topbar-sync-status"
      data-sync-state={sync.state}
      aria-live="polite"
      aria-label={label}
      title={label}
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
        isOffline || isSyncing ? toneClass : 'text-slate-500 dark:text-slate-400'
      }`}
    >
      <Icon
        className={`w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 ${toneClass} ${isSyncing ? 'animate-spin' : ''}`}
        aria-hidden="true"
      />
      <span className="hidden sm:inline">{label}</span>
    </div>
  );
}
