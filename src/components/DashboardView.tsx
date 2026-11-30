import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownLeft, ArrowUpRight, FileSpreadsheet, Plus, Wallet } from 'lucide-react';
import { useCashbook } from '../context/CashbookContext';
import type { BranchScope, CashTransaction, TransactionType } from '../types/cashbook';
import {
  computeBranchComparisonData,
  computeBranchSummary,
  computeCategoryBreakdown,
  formatBDT,
  formatShortDate,
  formatTimeOnly,
  getBranchLabel,
  getScopeLabel,
} from '../utils/ledger';

interface DashboardViewProps {
  onOpenQuickAdd: () => void;
  onNavigateLedger: () => void;
  onNavigateImport: () => void;
  onEditTransaction: (tx: CashTransaction) => void;
}

const SCOPE_OPTIONS: { id: BranchScope; label: string; mobileLabel: string }[] = [
  { id: 'all', label: 'All Offices Combined', mobileLabel: 'All Offices' },
  { id: 'dhaka', label: 'Dhaka Office', mobileLabel: 'Dhaka' },
  { id: 'chittagong', label: 'Chittagong Office', mobileLabel: 'Chittagong' },
];

const SHORT_CATEGORY_LABELS: Record<string, string> = {
  'Shipper Payment': 'Shipper Payment',
  'Head Office Fund Transfer': 'HO Fund Transfer',
  'Office Rent': 'Office Rent',
  'Staff Salary/Conveyance': 'Salary & Conveyance',
  'Electricity/Internet Bills': 'Electricity & Internet',
  'Port/Courier/Misc Expense': 'Port & Courier Misc',
  Other: 'Other',
};

const CATEGORY_COLORS = [
  '#0F766E',
  '#0369A1',
  '#B45309',
  '#475569',
  '#0D9488',
  '#64748B',
  '#94A3B8',
];

export function DashboardView({
  onOpenQuickAdd,
  onNavigateLedger,
  onNavigateImport,
  onEditTransaction,
}: DashboardViewProps) {
  const { profile, transactions, loadingData, activeScope, setActiveScope, theme } = useCashbook();
  const [categoryChartType, setCategoryChartType] = useState<TransactionType>('expense');

  const isBoss = profile?.role === 'boss';

  const summary = useMemo(
    () => computeBranchSummary(transactions, activeScope),
    [transactions, activeScope]
  );

  const dhakaSummary = useMemo(
    () => computeBranchSummary(transactions, 'dhaka'),
    [transactions]
  );

  const ctgSummary = useMemo(
    () => computeBranchSummary(transactions, 'chittagong'),
    [transactions]
  );

  const branchChartData = useMemo(
    () => computeBranchComparisonData(transactions),
    [transactions]
  );

  const categoryBreakdown = useMemo(
    () => computeCategoryBreakdown(transactions, activeScope, categoryChartType),
    [transactions, activeScope, categoryChartType]
  );

  const recentActivity = useMemo(() => {
    return transactions
      .filter((tx) => activeScope === 'all' || tx.branch === activeScope)
      .slice(0, 8);
  }, [transactions, activeScope]);

  const axisColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const gridColor = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const tooltipBg = theme === 'dark' ? '#0F172A' : '#FFFFFF';
  const tooltipBorder = theme === 'dark' ? '#334155' : '#E2E8F0';
  const tooltipText = theme === 'dark' ? '#F8FAFC' : '#0F172A';

  return (
    <div className="space-y-8">
      {/* Header & Branch Scope Switcher */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {getScopeLabel(activeScope)}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Stellar Shipping &amp; Logistics Inc. · Live BDT cashbook · {summary.transactionCount}{' '}
            {summary.transactionCount === 1 ? 'recorded entry' : 'recorded entries'}
          </p>
        </div>

        {isBoss && (
          <div
            role="tablist"
            aria-label="Filter dashboard by branch"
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
                  className={`min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap text-center cursor-pointer ${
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
      </div>

      {/* Summary KPI Cards in BDT (৳) */}
      <section aria-label="Cashbook summary balances">
        {loadingData ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-36 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 animate-pulse"
              >
                <div className="h-4 w-36 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-9 w-48 bg-slate-200 dark:bg-slate-800 rounded mt-4" />
                <div className="h-3 w-40 bg-slate-100 dark:bg-slate-800/60 rounded mt-4" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Remaining Cash Balance (Primary Focal Anchor) */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Remaining Cash Balance
                </p>
                <Wallet className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              </div>
              <div className="mt-4">
                <p
                  data-testid="kpi-remaining-balance"
                  className={`font-mono tabular-nums text-3xl lg:text-[2rem] font-semibold tracking-tight ${
                    summary.balance < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-900 dark:text-slate-50'
                  }`}
                >
                  {formatBDT(summary.balance)}
                </p>
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {summary.balance < 0 ? 'Net Deficit · ' : 'Available Liquidity · '}
                  {activeScope === 'all' && isBoss ? (
                    <span className="font-mono tabular-nums">
                      DHK {formatBDT(dhakaSummary.balance, { compact: true })} · CTG{' '}
                      {formatBDT(ctgSummary.balance, { compact: true })}
                    </span>
                  ) : (
                    <span>{getScopeLabel(activeScope)}</span>
                  )}
                </p>
              </div>
            </div>

            {/* Opening / Total Funds Received */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Total Funds Received
                </p>
                <ArrowDownLeft className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>
              <div className="mt-4">
                <p
                  data-testid="kpi-total-income"
                  className="font-mono tabular-nums text-3xl lg:text-[2rem] font-semibold tracking-tight text-emerald-700 dark:text-emerald-400"
                >
                  {formatBDT(summary.totalIncome)}
                </p>
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Opening &amp; inflows · {summary.incomeCount}{' '}
                  {summary.incomeCount === 1 ? 'receipt' : 'receipts'}
                </p>
              </div>
            </div>

            {/* Total Expenses Paid */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Total Expenses Paid
                </p>
                <ArrowUpRight className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              </div>
              <div className="mt-4">
                <p
                  data-testid="kpi-total-expense"
                  className="font-mono tabular-nums text-3xl lg:text-[2rem] font-semibold tracking-tight text-rose-600 dark:text-rose-400"
                >
                  {formatBDT(summary.totalExpense)}
                </p>
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Disbursements · {summary.expenseCount}{' '}
                  {summary.expenseCount === 1 ? 'payment' : 'payments'}
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Empty State Prompt when no transactions exist yet */}
      {!loadingData && transactions.length === 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 sm:p-10 text-center space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            No transactions recorded yet
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            Record your opening fund transfer or first office expense to see real-time BDT balances and charts across branches.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenQuickAdd}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Record First Transaction</span>
            </button>
            <button
              type="button"
              onClick={onNavigateImport}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Scan Document / Excel with AI</span>
            </button>
          </div>
        </section>
      )}

      {/* Visual Charts: Branch Comparison & Category Breakdown */}
      {!loadingData && transactions.length > 0 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Chart 1: Income vs Expense by Branch */}
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col">
            <div className="flex items-start justify-between gap-4 mb-6">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Income vs. Expense by Branch
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {isBoss
                    ? 'Comparing Dhaka Office and Chittagong Office totals in BDT (৳)'
                    : `Live inflow vs. outflow for ${getScopeLabel(activeScope)}`}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" aria-hidden="true" />
                  Received
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-rose-600" aria-hidden="true" />
                  Paid
                </span>
              </div>
            </div>

            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={
                    isBoss
                      ? branchChartData
                      : branchChartData.filter((d) => d.branchId === activeScope)
                  }
                  margin={{ top: 8, right: 8, left: 0, bottom: 4 }}
                  barGap={8}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                  <XAxis
                    dataKey="branch"
                    tick={{ fill: axisColor, fontSize: 12 }}
                    axisLine={{ stroke: gridColor }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(val: number) => formatBDT(val, { compact: true })}
                    width={68}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      formatBDT(Number(value) || 0),
                      name === 'income' ? 'Money Received' : 'Money Paid',
                    ]}
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: tooltipBorder,
                      borderRadius: '8px',
                      color: tooltipText,
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="income"
                    name="income"
                    fill="#059669"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={44}
                  />
                  <Bar
                    dataKey="expense"
                    name="expense"
                    fill="#DC2626"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={44}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {isBoss && (
              <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-4 text-xs">
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Dhaka Net Balance</p>
                  <p className="font-mono tabular-nums font-semibold text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatBDT(dhakaSummary.balance)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Chittagong Net Balance</p>
                  <p className="font-mono tabular-nums font-semibold text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatBDT(ctgSummary.balance)}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Chart 2: Category Breakdown */}
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Breakdown by Category
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {getScopeLabel(activeScope)} ·{' '}
                  {categoryChartType === 'expense' ? 'Expenses Paid' : 'Funds Received'}
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setCategoryChartType('expense')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    categoryChartType === 'expense'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Expenses
                </button>
                <button
                  type="button"
                  onClick={() => setCategoryChartType('income')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    categoryChartType === 'income'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Income
                </button>
              </div>
            </div>

            {categoryBreakdown.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-12 text-sm text-slate-500 dark:text-slate-400">
                No {categoryChartType === 'expense' ? 'expense' : 'income'} entries in this scope yet.
              </div>
            ) : (
              <div className="space-y-4 flex-1 flex flex-col justify-between">
                <div className="h-44 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={categoryBreakdown}
                      layout="vertical"
                      margin={{ top: 0, right: 16, left: 4, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={gridColor} />
                      <XAxis
                        type="number"
                        tick={{ fill: axisColor, fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(val: number) => formatBDT(val, { compact: true })}
                      />
                      <YAxis
                        type="category"
                        dataKey="category"
                        tick={{ fill: axisColor, fontSize: 11 }}
                        tickFormatter={(val: string) => SHORT_CATEGORY_LABELS[val] ?? val}
                        axisLine={false}
                        tickLine={false}
                        width={136}
                      />
                      <Tooltip
                        formatter={(value: unknown) => [formatBDT(Number(value) || 0), 'Total']}
                        contentStyle={{
                          backgroundColor: tooltipBg,
                          borderColor: tooltipBorder,
                          borderRadius: '8px',
                          color: tooltipText,
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="amount" radius={[0, 4, 4, 0]} maxBarSize={22}>
                        {categoryBreakdown.map((entry, idx) => (
                          <Cell
                            key={entry.category}
                            fill={
                              categoryChartType === 'income'
                                ? idx === 0
                                  ? '#059669'
                                  : '#0F766E'
                                : CATEGORY_COLORS[idx % CATEGORY_COLORS.length]
                            }
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  {categoryBreakdown.slice(0, 4).map((item) => (
                    <div
                      key={item.category}
                      className="flex items-center justify-between gap-3 text-xs"
                    >
                      <span className="text-slate-700 dark:text-slate-300 truncate">
                        {item.category}
                      </span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
                        {formatBDT(item.amount)}{' '}
                        <span className="text-slate-400 dark:text-slate-500">
                          ({item.sharePercent}%)
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Recent Activity Feed */}
      {!loadingData && recentActivity.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Recent Activity
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Latest live entries with timestamp and staff attribution
              </p>
            </div>
            <button
              type="button"
              onClick={onNavigateLedger}
              className="text-xs sm:text-sm font-medium text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Full Ledger
            </button>
          </div>

          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {recentActivity.map((tx) => (
              <li key={tx.id}>
                <button
                  type="button"
                  onClick={() => onEditTransaction(tx)}
                  className="w-full text-left px-6 py-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-6 cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {tx.partyName}
                      </span>
                      {tx.voucherNo && (
                        <span className="font-mono text-xs text-slate-400 dark:text-slate-500 shrink-0">
                          {tx.voucherNo}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span>{getBranchLabel(tx.branch)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{tx.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{tx.paymentMode}</span>
                      <span aria-hidden="true">·</span>
                      <span>Entered by {tx.createdByName}</span>
                    </div>
                  </div>

                  <div className="sm:text-right shrink-0 flex sm:flex-col items-baseline sm:items-end justify-between gap-2">
                    <span
                      className={`font-mono tabular-nums text-sm font-semibold ${
                        tx.type === 'income'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatBDT(tx.type === 'income' ? tx.amount : -tx.amount, { signed: true })}
                    </span>
                    <span className="font-mono tabular-nums text-xs text-slate-400 dark:text-slate-500">
                      {formatShortDate(tx.date)} · {formatTimeOnly(tx.createdAtMs)}
                      {tx.pendingSync && (
                        <span className="text-amber-600 dark:text-amber-400 font-sans font-medium">
                          {' '}· Pending sync
                        </span>
                      )}
                    </span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
