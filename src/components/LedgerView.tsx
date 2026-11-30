import { useMemo, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useCashbook } from '../context/CashbookContext';
import {
  PAYMENT_MODES,
  TRANSACTION_CATEGORIES,
  type BranchScope,
  type CashTransaction,
  type LedgerFilters,
  type PaymentMode,
  type TransactionCategory,
  type TransactionType,
} from '../types/cashbook';
import {
  computeBranchSummary,
  exportTransactionsToCSV,
  filterTransactions,
  formatBDT,
  formatShortDate,
  getBranchLabel,
  getScopeLabel,
  getTodayISO,
} from '../utils/ledger';

interface LedgerViewProps {
  onOpenQuickAdd: () => void;
  onNavigateImport: () => void;
  onEditTransaction: (tx: CashTransaction) => void;
}

const SCOPE_OPTIONS: { id: BranchScope; label: string; mobileLabel: string }[] = [
  { id: 'all', label: 'All Offices Combined', mobileLabel: 'All Offices' },
  { id: 'dhaka', label: 'Dhaka Office', mobileLabel: 'Dhaka' },
  { id: 'chittagong', label: 'Chittagong Office', mobileLabel: 'Chittagong' },
];

export function LedgerView({
  onOpenQuickAdd,
  onNavigateImport,
  onEditTransaction,
}: LedgerViewProps) {
  const {
    profile,
    transactions,
    loadingData,
    activeScope,
    setActiveScope,
    deleteTransaction,
  } = useCashbook();

  const isBoss = profile?.role === 'boss';

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | TransactionCategory>('all');
  const [paymentModeFilter, setPaymentModeFilter] = useState<'all' | PaymentMode>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [confirmDeleteTx, setConfirmDeleteTx] = useState<CashTransaction | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const filters: LedgerFilters = useMemo(
    () => ({
      branch: activeScope,
      search,
      type: typeFilter,
      category: categoryFilter,
      paymentMode: paymentModeFilter,
      dateFrom,
      dateTo,
    }),
    [activeScope, search, typeFilter, categoryFilter, paymentModeFilter, dateFrom, dateTo]
  );

  const filteredTransactions = useMemo(
    () => filterTransactions(transactions, filters),
    [transactions, filters]
  );

  const filteredSummary = useMemo(
    () => computeBranchSummary(filteredTransactions, 'all'),
    [filteredTransactions]
  );

  const hasActiveFilters =
    search.trim() !== '' ||
    typeFilter !== 'all' ||
    categoryFilter !== 'all' ||
    paymentModeFilter !== 'all' ||
    dateFrom !== '' ||
    dateTo !== '';

  const handleResetFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setCategoryFilter('all');
    setPaymentModeFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  const handleExportCSV = () => {
    if (filteredTransactions.length === 0) return;
    const csv = exportTransactionsToCSV(filteredTransactions);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `stellar-shipping-${activeScope}-${getTodayISO()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setExportNotice(`Exported ${filteredTransactions.length} entries to CSV.`);
    window.setTimeout(() => setExportNotice(null), 3500);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteTx) return;
    setDeleting(true);
    try {
      await deleteTransaction(confirmDeleteTx.id);
      setConfirmDeleteTx(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Branch Ledger
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {getScopeLabel(activeScope)} · Search, audit, edit, and export entries to CSV / Excel
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 w-full md:w-auto">
          {isBoss && (
            <div
              role="tablist"
              aria-label="Filter ledger by branch"
              className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/90 w-full sm:w-auto"
            >
              {SCOPE_OPTIONS.map((opt) => {
                const selected = activeScope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-label={opt.label}
                    onClick={() => setActiveScope(opt.id)}
                    className={`min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap text-center cursor-pointer ${
                      selected
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <span className="sm:hidden">{opt.mobileLabel}</span>
                    <span className="hidden sm:inline">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onNavigateImport}
              className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg border border-teal-700/30 dark:border-teal-500/40 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-950/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>AI Scan &amp; Import</span>
            </button>

            <button
              type="button"
              onClick={handleExportCSV}
              disabled={filteredTransactions.length === 0}
              className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      </div>

      {exportNotice && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-900 text-xs font-medium text-teal-800 dark:text-teal-300"
        >
          {exportNotice}
        </div>
      )}

      {/* Search & Filter Bar */}
      <section
        aria-label="Filter transactions"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <label htmlFor="ledger-search" className="sr-only">
              Search transactions
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="ledger-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search party, voucher no., notes, or staff…"
              className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="ledger-category" className="sr-only">
              Filter by category
            </label>
            <select
              id="ledger-category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | TransactionCategory)}
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="all">All Categories</option>
              {TRANSACTION_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="ledger-type" className="sr-only">
              Filter by transaction type
            </label>
            <select
              id="ledger-type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | TransactionType)}
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="all">All Types</option>
              <option value="income">Money Received</option>
              <option value="expense">Money Paid</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="ledger-mode" className="sr-only">
              Filter by payment mode
            </label>
            <select
              id="ledger-mode"
              value={paymentModeFilter}
              onChange={(e) => setPaymentModeFilter(e.target.value as 'all' | PaymentMode)}
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="all">All Modes</option>
              {PAYMENT_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="ledger-date-from"
                className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap"
              >
                From
              </label>
              <input
                id="ledger-date-from"
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="min-h-[38px] px-2.5 py-1.5 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="ledger-date-to"
                className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap"
              >
                To
              </label>
              <input
                id="ledger-date-to"
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="min-h-[38px] px-2.5 py-1.5 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear Filters</span>
              </button>
            )}
          </div>

          {/* Filtered Summary Strip */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span data-testid="ledger-filtered-count">
              {filteredTransactions.length}{' '}
              {filteredTransactions.length === 1 ? 'entry' : 'entries'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              In:{' '}
              <strong className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                {formatBDT(filteredSummary.totalIncome)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Out:{' '}
              <strong className="font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                {formatBDT(filteredSummary.totalExpense)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Net:{' '}
              <strong className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                {formatBDT(filteredSummary.balance)}
              </strong>
            </span>
          </div>
        </div>
      </section>

      {/* Ledger Data Surface */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loadingData ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-11 bg-slate-100 dark:bg-slate-800/70 rounded-lg" />
            ))}
          </div>
        ) : filteredTransactions.length === 0 ? (
          <div className="p-10 text-center space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {hasActiveFilters ? 'No matching transactions' : 'This branch ledger is empty'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {hasActiveFilters
                ? 'Adjust your search keyword, category, or date range to view matching records.'
                : 'Add your first cash receipt or office expense to start tracking balances.'}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={handleResetFilters}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reset Filters</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenQuickAdd}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Record First Transaction</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop High-Density Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 pl-5 pr-3 whitespace-nowrap">Date &amp; Voucher</th>
                    <th className="py-3 px-3">Source / Paid To</th>
                    <th className="py-3 px-3 whitespace-nowrap">Branch &amp; Category</th>
                    <th className="py-3 px-3 whitespace-nowrap">Mode</th>
                    <th className="py-3 px-3 whitespace-nowrap">Entered By</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">Amount (BDT)</th>
                    <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                  {filteredTransactions.map((tx) => (
                    <tr
                      key={tx.id}
                      className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 pl-5 pr-3 align-top whitespace-nowrap">
                        <p className="font-mono tabular-nums text-xs font-medium text-slate-900 dark:text-slate-100">
                          {formatShortDate(tx.date)}
                        </p>
                        {tx.voucherNo && (
                          <p className="font-mono text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                            {tx.voucherNo}
                          </p>
                        )}
                      </td>

                      <td className="py-3.5 px-3 align-top max-w-[260px]">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {tx.partyName}
                        </p>
                        {tx.notes && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {tx.notes}
                          </p>
                        )}
                      </td>

                      <td className="py-3.5 px-3 align-top whitespace-nowrap">
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {tx.category}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {getBranchLabel(tx.branch)}
                        </p>
                      </td>

                      <td className="py-3.5 px-3 align-top whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                        {tx.paymentMode}
                      </td>

                      <td className="py-3.5 px-3 align-top whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                        {tx.createdByName}
                      </td>

                      <td className="py-3.5 px-3 align-top text-right whitespace-nowrap">
                        <p
                          className={`font-mono tabular-nums font-semibold text-sm ${
                            tx.type === 'income'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatBDT(tx.type === 'income' ? tx.amount : -tx.amount, {
                            signed: true,
                          })}
                        </p>
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                          {tx.type === 'income' ? 'Received' : 'Paid'}
                          {tx.pendingSync ? ' · Pending sync' : ''}
                        </p>
                      </td>

                      <td className="py-3.5 pl-3 pr-5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => onEditTransaction(tx)}
                            aria-label={`Edit transaction for ${tx.partyName}`}
                            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          {isBoss && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTx(tx)}
                              aria-label={`Delete transaction for ${tx.partyName}`}
                              className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <ul className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {filteredTransactions.map((tx) => (
                <li key={tx.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {tx.partyName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {getBranchLabel(tx.branch)} · {tx.category}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`font-mono tabular-nums text-sm font-semibold ${
                          tx.type === 'income'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatBDT(tx.type === 'income' ? tx.amount : -tx.amount, {
                          signed: true,
                        })}
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        {tx.type === 'income' ? 'Received' : 'Paid'}
                        {tx.pendingSync && (
                          <span className="text-amber-600 dark:text-amber-400 font-medium">
                            {' '}· Pending sync
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {tx.notes && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {tx.notes}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono tabular-nums truncate">
                      {formatShortDate(tx.date)}
                      {tx.voucherNo ? ` · ${tx.voucherNo}` : ''} · {tx.paymentMode}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onEditTransaction(tx)}
                        aria-label={`Edit transaction for ${tx.partyName}`}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      {isBoss && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTx(tx)}
                          aria-label={`Delete transaction for ${tx.partyName}`}
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* Delete Confirmation Modal (Boss Only) */}
      {confirmDeleteTx && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-tx-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setConfirmDeleteTx(null)}
            aria-hidden="true"
          />
          <div className="relative w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2
              id="delete-tx-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              Delete transaction entry?
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              This will permanently remove the{' '}
              <strong className="font-mono text-slate-900 dark:text-slate-100">
                {formatBDT(confirmDeleteTx.amount)}
              </strong>{' '}
              entry for <strong className="text-slate-900 dark:text-slate-100">{confirmDeleteTx.partyName}</strong>{' '}
              ({getBranchLabel(confirmDeleteTx.branch)}) and recalculate live balances.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteTx(null)}
                className="min-h-[40px] px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] px-4 py-2 text-sm font-semibold rounded-lg bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-60 cursor-pointer"
              >
                {deleting ? 'Deleting…' : 'Delete Entry'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
