import { useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import {
  BRANCHES,
  PAYMENT_MODES,
  SCHEMA_LIMITS,
  TRANSACTION_CATEGORIES,
  type BranchId,
  type PaymentMode,
  type TransactionCategory,
  type TransactionType,
} from '../types/cashbook';
import {
  draftToTransactionInput,
  type ImportedTransactionDraft,
} from '../utils/excelImport';
import { formatBDT, getBranchLabel, validateTransactionInput } from '../utils/ledger';

interface AiDraftReviewListProps {
  title: string;
  summary: string;
  sourceLabels: string[];
  warnings: string[];
  drafts: ImportedTransactionDraft[];
  isBoss: boolean;
  storing: boolean;
  onChangeDrafts: (next: ImportedTransactionDraft[]) => void;
  onStoreSelected: () => void;
}

export function AiDraftReviewList({
  title,
  summary,
  sourceLabels,
  warnings,
  drafts,
  isBoss,
  storing,
  onChangeDrafts,
  onStoreSelected,
}: AiDraftReviewListProps) {
  const stats = useMemo(() => {
    let selectedCount = 0;
    let selectedIncome = 0;
    let selectedExpense = 0;
    let todayCount = 0;
    let recentCount = 0;
    let historicalCount = 0;
    let duplicateCount = 0;
    let invalidSelectedCount = 0;

    for (const d of drafts) {
      if (d.periodTag === 'today') todayCount += 1;
      else if (d.periodTag === 'recent') recentCount += 1;
      else historicalCount += 1;
      if (d.isDuplicate) duplicateCount += 1;

      if (d.selected) {
        selectedCount += 1;
        if (d.validationError) invalidSelectedCount += 1;
        const amt = Number(d.amount) || 0;
        if (d.type === 'income') selectedIncome += amt;
        else selectedExpense += amt;
      }
    }

    return {
      selectedCount,
      selectedIncome,
      selectedExpense,
      selectedNet: selectedIncome - selectedExpense,
      todayCount,
      recentCount,
      historicalCount,
      duplicateCount,
      invalidSelectedCount,
    };
  }, [drafts]);

  const updateDraftField = <K extends keyof ImportedTransactionDraft>(
    draftId: string,
    field: K,
    value: ImportedTransactionDraft[K]
  ) => {
    onChangeDrafts(
      drafts.map((d) => {
        if (d.draftId !== draftId) return d;
        const next: ImportedTransactionDraft = { ...d, [field]: value };
        const check = validateTransactionInput(draftToTransactionInput(next));
        next.validationError = check.valid
          ? null
          : Object.values(check.errors)[0] || 'Invalid entry';
        return next;
      })
    );
  };

  const handleSelectMode = (mode: 'valid_non_dup' | 'all_valid' | 'none') => {
    onChangeDrafts(
      drafts.map((d) => {
        if (mode === 'none') return { ...d, selected: false };
        if (mode === 'all_valid') return { ...d, selected: !d.validationError };
        return { ...d, selected: !d.validationError && !d.isDuplicate };
      })
    );
  };

  if (drafts.length === 0) return null;

  return (
    <section className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {summary}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400 shrink-0">
            {sourceLabels.length > 0 && (
              <>
                <span>
                  Sources:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {sourceLabels.length}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>
              Day-to-Day:{' '}
              <strong className="font-mono text-slate-900 dark:text-slate-100">
                {stats.todayCount + stats.recentCount}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Historical:{' '}
              <strong className="font-mono text-slate-900 dark:text-slate-100">
                {stats.historicalCount}
              </strong>
            </span>
            {stats.duplicateCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  {stats.duplicateCount} duplicate{stats.duplicateCount === 1 ? '' : 's'} unchecked
                </span>
              </>
            )}
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Skipped / Audit Notes
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              {warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => handleSelectMode('valid_non_dup')}
              className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Select New Only
            </button>
            <button
              type="button"
              onClick={() => handleSelectMode('all_valid')}
              className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Select All Valid
            </button>
            <button
              type="button"
              onClick={() => handleSelectMode('none')}
              className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Clear Selection
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>
                In:{' '}
                <strong className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatBDT(stats.selectedIncome)}
                </strong>
              </span>
              <span>
                Out:{' '}
                <strong className="font-mono tabular-nums text-rose-600 dark:text-rose-400">
                  {formatBDT(stats.selectedExpense)}
                </strong>
              </span>
              <span>
                Net:{' '}
                <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatBDT(stats.selectedNet)}
                </strong>
              </span>
            </div>

            <button
              type="button"
              disabled={storing || stats.selectedCount === 0 || stats.invalidSelectedCount > 0}
              onClick={onStoreSelected}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              {storing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Recording…</span>
                </>
              ) : (
                <span>
                  Record {stats.selectedCount} {stats.selectedCount === 1 ? 'Entry' : 'Entries'}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-3 pl-4 pr-2 w-10">Use</th>
                <th className="py-3 px-2 whitespace-nowrap">Date &amp; Voucher</th>
                <th className="py-3 px-2 whitespace-nowrap">Branch &amp; Type</th>
                <th className="py-3 px-2">Source / Paid To &amp; Notes</th>
                <th className="py-3 px-2 whitespace-nowrap">Category &amp; Mode</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">Amount (BDT)</th>
                <th className="py-3 pl-2 pr-4 whitespace-nowrap">Audit / Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {drafts.map((draft) => (
                <tr
                  key={draft.draftId}
                  className={
                    draft.selected
                      ? 'bg-white dark:bg-slate-900'
                      : 'bg-slate-50/60 dark:bg-slate-950/40 opacity-70'
                  }
                >
                  <td className="py-3 pl-4 pr-2 align-top">
                    <input
                      type="checkbox"
                      checked={draft.selected}
                      aria-label={`Include ${draft.partyName}`}
                      onChange={(e) =>
                        updateDraftField(draft.draftId, 'selected', e.target.checked)
                      }
                      className="mt-2 w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-teal-700 focus:ring-teal-600 cursor-pointer"
                    />
                  </td>

                  <td className="py-3 px-2 align-top whitespace-nowrap">
                    <input
                      type="date"
                      value={draft.date}
                      onChange={(e) => updateDraftField(draft.draftId, 'date', e.target.value)}
                      className="w-36 px-2 py-1.5 font-mono text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={draft.voucherNo}
                      maxLength={SCHEMA_LIMITS.MAX_VOUCHER_NO}
                      placeholder="Voucher #"
                      onChange={(e) =>
                        updateDraftField(draft.draftId, 'voucherNo', e.target.value)
                      }
                      className="mt-1.5 block w-36 px-2 py-1 font-mono text-[11px] rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 placeholder:text-slate-400"
                    />
                  </td>

                  <td className="py-3 px-2 align-top whitespace-nowrap space-y-1.5">
                    {isBoss ? (
                      <select
                        value={draft.branch}
                        onChange={(e) =>
                          updateDraftField(draft.draftId, 'branch', e.target.value as BranchId)
                        }
                        className="block w-36 px-2 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        {BRANCHES.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="px-1 py-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                        {getBranchLabel(draft.branch)}
                      </p>
                    )}

                    <select
                      value={draft.type}
                      onChange={(e) =>
                        updateDraftField(draft.draftId, 'type', e.target.value as TransactionType)
                      }
                      className={`block w-36 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${
                        draft.type === 'income'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      <option value="income">Money Received</option>
                      <option value="expense">Money Paid</option>
                    </select>
                  </td>

                  <td className="py-3 px-2 align-top min-w-[220px] space-y-1.5">
                    <input
                      type="text"
                      value={draft.partyName}
                      maxLength={SCHEMA_LIMITS.MAX_PARTY_NAME}
                      onChange={(e) =>
                        updateDraftField(draft.draftId, 'partyName', e.target.value)
                      }
                      className="w-full px-2 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={draft.notes}
                      maxLength={SCHEMA_LIMITS.MAX_NOTES}
                      placeholder="Notes / remarks"
                      onChange={(e) => updateDraftField(draft.draftId, 'notes', e.target.value)}
                      className="w-full px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 placeholder:text-slate-400"
                    />
                  </td>

                  <td className="py-3 px-2 align-top whitespace-nowrap space-y-1.5">
                    <select
                      value={draft.category}
                      onChange={(e) =>
                        updateDraftField(
                          draft.draftId,
                          'category',
                          e.target.value as TransactionCategory
                        )
                      }
                      className="block w-44 px-2 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      {TRANSACTION_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <select
                      value={draft.paymentMode}
                      onChange={(e) =>
                        updateDraftField(
                          draft.draftId,
                          'paymentMode',
                          e.target.value as PaymentMode
                        )
                      }
                      className="block w-44 px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                    >
                      {PAYMENT_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td className="py-3 px-2 align-top text-right whitespace-nowrap">
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={draft.amount}
                      onChange={(e) => updateDraftField(draft.draftId, 'amount', e.target.value)}
                      className={`w-32 px-2 py-1.5 text-right font-mono tabular-nums text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 ${
                        draft.type === 'income'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    />
                  </td>

                  <td className="py-3 pl-2 pr-4 align-top whitespace-nowrap space-y-1">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {draft.sourceSheet}
                      {draft.sourceRow ? ` · #${draft.sourceRow}` : ''}
                    </p>
                    <p className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      {draft.periodTag === 'today'
                        ? 'Today'
                        : draft.periodTag === 'recent'
                          ? 'Recent (7d)'
                          : 'Historical'}
                    </p>
                    {draft.isDuplicate && (
                      <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                        {draft.duplicateReason}
                      </p>
                    )}
                    {draft.validationError && (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {draft.validationError}
                      </p>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <ul className="lg:hidden divide-y divide-slate-200 dark:divide-slate-800">
          {drafts.map((draft) => (
            <li
              key={draft.draftId}
              className={`p-4 space-y-3 ${
                draft.selected ? '' : 'bg-slate-50/70 dark:bg-slate-950/40 opacity-75'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.selected}
                    onChange={(e) => updateDraftField(draft.draftId, 'selected', e.target.checked)}
                    className="mt-1 w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-teal-700"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {draft.partyName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {draft.sourceSheet}
                      {draft.sourceRow ? ` · #${draft.sourceRow}` : ''} ·{' '}
                      {draft.periodTag === 'historical' ? 'Historical' : 'Day-to-Day'}
                    </p>
                  </div>
                </label>
                <span
                  className={`font-mono tabular-nums text-sm font-semibold shrink-0 ${
                    draft.type === 'income'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatBDT(
                    draft.type === 'income'
                      ? Number(draft.amount) || 0
                      : -(Number(draft.amount) || 0),
                    { signed: true }
                  )}
                </span>
              </div>

              {(draft.isDuplicate || draft.validationError) && (
                <p
                  className={`text-xs font-medium ${
                    draft.validationError
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {draft.validationError || draft.duplicateReason}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2 text-xs">
                <input
                  type="date"
                  value={draft.date}
                  onChange={(e) => updateDraftField(draft.draftId, 'date', e.target.value)}
                  className="px-2.5 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={draft.amount}
                  onChange={(e) => updateDraftField(draft.draftId, 'amount', e.target.value)}
                  className="px-2.5 py-2 font-mono text-right rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <select
                  value={draft.category}
                  onChange={(e) =>
                    updateDraftField(
                      draft.draftId,
                      'category',
                      e.target.value as TransactionCategory
                    )
                  }
                  className="col-span-2 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {TRANSACTION_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
