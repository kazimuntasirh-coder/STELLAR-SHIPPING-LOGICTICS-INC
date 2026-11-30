import React, { useEffect, useRef, useState } from 'react';
import { Loader2, ScanLine, X } from 'lucide-react';
import { useCashbook } from '../context/CashbookContext';
import {
  BRANCHES,
  PAYMENT_MODES,
  SCHEMA_LIMITS,
  TRANSACTION_CATEGORIES,
  type BranchId,
  type CashTransaction,
  type PaymentMode,
  type TransactionCategory,
  type TransactionInput,
  type TransactionType,
} from '../types/cashbook';
import {
  arrayBufferToBase64,
  classifyDocumentFile,
  SUPPORTED_DOCUMENT_ACCEPT,
  validateDocumentUpload,
  type AiDocumentAnalyzeResponse,
} from '../utils/aiTools';
import { annotateImportedRecords } from '../utils/excelImport';
import {
  getDefaultBranchForRole,
  getTodayISO,
  validateTransactionInput,
  type TransactionValidationErrors,
} from '../utils/ledger';

interface TransactionModalProps {
  open: boolean;
  editingTransaction: CashTransaction | null;
  onClose: () => void;
  onOpenAiTools?: () => void;
}

export function TransactionModal({
  open,
  editingTransaction,
  onClose,
  onOpenAiTools,
}: TransactionModalProps) {
  const {
    profile,
    transactions,
    activeScope,
    isOnline,
    getAuthIdToken,
    addTransaction,
    updateTransaction,
  } = useCashbook();
  const isBoss = profile?.role === 'boss';

  const defaultBranch: BranchId =
    editingTransaction?.branch ??
    (isBoss
      ? activeScope === 'chittagong'
        ? 'chittagong'
        : 'dhaka'
      : profile
        ? getDefaultBranchForRole(profile.role)
        : 'dhaka');

  const [branch, setBranch] = useState<BranchId>(defaultBranch);
  const [type, setType] = useState<TransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [partyName, setPartyName] = useState('');
  const [category, setCategory] = useState<TransactionCategory>('Shipper Payment');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('Cash');
  const [date, setDate] = useState(getTodayISO());
  const [voucherNo, setVoucherNo] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<TransactionValidationErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [scanningDoc, setScanningDoc] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanExtraCount, setScanExtraCount] = useState(0);
  const scanFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setSubmitError(null);
    setScanNotice(null);
    setScanExtraCount(0);
    if (editingTransaction) {
      setBranch(editingTransaction.branch);
      setType(editingTransaction.type);
      setAmount(String(editingTransaction.amount));
      setPartyName(editingTransaction.partyName);
      setCategory(editingTransaction.category);
      setPaymentMode(editingTransaction.paymentMode);
      setDate(editingTransaction.date);
      setVoucherNo(editingTransaction.voucherNo);
      setNotes(editingTransaction.notes);
    } else {
      setBranch(
        isBoss
          ? activeScope === 'chittagong'
            ? 'chittagong'
            : 'dhaka'
          : profile
            ? getDefaultBranchForRole(profile.role)
            : 'dhaka'
      );
      setType('expense');
      setAmount('');
      setPartyName('');
      setCategory('Shipper Payment');
      setPaymentMode('Cash');
      setDate(getTodayISO());
      setVoucherNo('');
      setNotes('');
    }
  }, [open, editingTransaction, isBoss, activeScope, profile]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleScanReceiptFile = async (file: File | null) => {
    if (!file || !profile) return;
    setSubmitError(null);
    setScanNotice(null);
    setScanExtraCount(0);

    const validationErr = validateDocumentUpload(file.name, file.size, file.type);
    if (validationErr) {
      setSubmitError(validationErr);
      return;
    }
    if (!isOnline) {
      setSubmitError('AI document scanning requires an active internet connection.');
      return;
    }

    setScanningDoc(true);
    try {
      const idToken = await getAuthIdToken();
      if (!idToken) {
        throw new Error('Sign in with your Google account to scan receipts with AI.');
      }
      const meta = classifyDocumentFile(file.name, file.type);
      const buffer = await file.arrayBuffer();
      const fileBase64 = arrayBufferToBase64(buffer);
      const effectiveBranch: BranchId = isBoss ? branch : getDefaultBranchForRole(profile.role);
      const allowedBranches: BranchId[] = isBoss ? ['dhaka', 'chittagong'] : [effectiveBranch];
      const todayISO = getTodayISO();

      const resp = await fetch('/api/ai/analyze-document', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || meta?.mimeType || '',
          fileBase64,
          defaultBranch: effectiveBranch,
          allowedBranches,
          todayISO,
        }),
      });

      const payload = (await resp.json()) as AiDocumentAnalyzeResponse & { error?: string };
      if (!resp.ok || payload.error) {
        throw new Error(payload.error || `Document scan failed (${resp.status}).`);
      }

      const drafts = annotateImportedRecords(
        payload.records || [],
        transactions,
        profile.role,
        effectiveBranch,
        todayISO
      );

      if (drafts.length === 0) {
        setSubmitError(
          'No clear transaction details were recognized from that document. Try a clearer photo or enter manually.'
        );
        return;
      }

      const first = drafts[0];
      setBranch(first.branch);
      setType(first.type);
      setAmount(first.amount);
      setPartyName(first.partyName);
      setCategory(first.category);
      setPaymentMode(first.paymentMode);
      setDate(first.date);
      setVoucherNo(first.voucherNo);
      setNotes(first.notes);
      setErrors({});
      setScanNotice(`Auto-filled from ${file.name}. Verify the values below and click Save Transaction.`);
      setScanExtraCount(drafts.length > 1 ? drafts.length - 1 : 0);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to scan document.');
    } finally {
      setScanningDoc(false);
      if (scanFileInputRef.current) scanFileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const input: TransactionInput = {
      branch: isBoss ? branch : profile ? getDefaultBranchForRole(profile.role) : branch,
      type,
      amount,
      partyName,
      category,
      paymentMode,
      date,
      voucherNo,
      notes,
    };

    const result = validateTransactionInput(input);
    if (!result.valid) {
      setErrors(result.errors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      if (editingTransaction) {
        await updateTransaction(editingTransaction.id, input);
      } else {
        await addTransaction(input);
      }
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to save transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-modal-title"
    >
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative w-full sm:max-w-xl max-h-[92vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl">
        <div className="sticky top-0 z-10 px-6 py-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2
              id="tx-modal-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              {editingTransaction ? 'Edit Transaction' : 'Record Transaction'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Entries sync live across authorized branch devices in BDT (৳).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transaction form"
            className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="p-6 space-y-5">
          {!editingTransaction && (
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Auto-fill from Receipt, PDF, Word Doc, or Excel
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Upload a bill photo, bKash slip, invoice PDF, or doc — free AI reads and fills the fields.
                </p>
              </div>
              <div className="shrink-0">
                <input
                  ref={scanFileInputRef}
                  type="file"
                  accept={SUPPORTED_DOCUMENT_ACCEPT}
                  className="hidden"
                  onChange={(e) => void handleScanReceiptFile(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  disabled={scanningDoc}
                  onClick={() => scanFileInputRef.current?.click()}
                  className="w-full sm:w-auto min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-teal-700/35 dark:border-teal-500/40 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-950 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {scanningDoc ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span>Scanning…</span>
                    </>
                  ) : (
                    <>
                      <ScanLine className="w-3.5 h-3.5 shrink-0" />
                      <span>Scan Document</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {scanNotice && (
            <div
              role="status"
              className="p-3.5 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 text-xs text-teal-800 dark:text-teal-300 space-y-1.5"
            >
              <p>{scanNotice}</p>
              {scanExtraCount > 0 && onOpenAiTools && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAiTools();
                  }}
                  className="font-semibold underline hover:no-underline cursor-pointer"
                >
                  +{scanExtraCount} more {scanExtraCount === 1 ? 'entry' : 'entries'} found — open AI Tools for bulk recording
                </button>
              )}
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
            >
              {submitError}
            </div>
          )}

          {/* Transaction Type Segmented Control */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Transaction Type
            </legend>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setType('income')}
                aria-pressed={type === 'income'}
                className={`min-h-[42px] px-3 py-2 text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                  type === 'income'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Money Received (Income)
              </button>
              <button
                type="button"
                onClick={() => setType('expense')}
                aria-pressed={type === 'expense'}
                className={`min-h-[42px] px-3 py-2 text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                  type === 'expense'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Money Paid (Expense)
              </button>
            </div>
          </fieldset>

          {/* Branch & Amount */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="tx-branch"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Branch Office
              </label>
              <select
                id="tx-branch"
                value={branch}
                disabled={!isBoss}
                onChange={(e) => setBranch(e.target.value as BranchId)}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {BRANCHES.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
              {!isBoss && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Locked to your assigned office.
                </p>
              )}
              {errors.branch && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{errors.branch}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="tx-amount"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Amount (BDT ৳)
              </label>
              <input
                id="tx-amount"
                type="number"
                inputMode="decimal"
                step="any"
                min="0.01"
                max={SCHEMA_LIMITS.MAX_AMOUNT}
                placeholder="e.g. 45000"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 font-mono tabular-nums text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {errors.amount && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{errors.amount}</p>
              )}
            </div>
          </div>

          {/* Source / Paid To */}
          <div>
            <label
              htmlFor="tx-party"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {type === 'income' ? 'Received From (Source)' : 'Paid To (Recipient / Vendor)'}
            </label>
            <input
              id="tx-party"
              type="text"
              maxLength={SCHEMA_LIMITS.MAX_PARTY_NAME}
              placeholder={
                type === 'income'
                  ? 'e.g. Karnaphuli Shippers, Head Office Treasury'
                  : 'e.g. Landlord, DESCO Utility, Port Clearing Agent'
              }
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            {errors.partyName && (
              <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{errors.partyName}</p>
            )}
          </div>

          {/* Category & Payment Mode */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="tx-category"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Category
              </label>
              <select
                id="tx-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as TransactionCategory)}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {TRANSACTION_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              {errors.category && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{errors.category}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="tx-mode"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Payment Mode
              </label>
              <select
                id="tx-mode"
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {PAYMENT_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
              {errors.paymentMode && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{errors.paymentMode}</p>
              )}
            </div>
          </div>

          {/* Date & Voucher No */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="tx-date"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Date
              </label>
              <input
                id="tx-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 font-mono text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {errors.date && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{errors.date}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="tx-voucher"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Voucher / Reference No.
              </label>
              <input
                id="tx-voucher"
                type="text"
                maxLength={SCHEMA_LIMITS.MAX_VOUCHER_NO}
                placeholder="e.g. DHK-VCH-204"
                value={voucherNo}
                onChange={(e) => setVoucherNo(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 font-mono text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {errors.voucherNo && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{errors.voucherNo}</p>
              )}
            </div>
          </div>

          {/* Notes */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="tx-notes"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Notes (Optional)
              </label>
              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                {notes.length}/{SCHEMA_LIMITS.MAX_NOTES}
              </span>
            </div>
            <textarea
              id="tx-notes"
              rows={3}
              maxLength={SCHEMA_LIMITS.MAX_NOTES}
              placeholder="Invoice reference, container ID, or settlement details…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 resize-y"
            />
            {errors.notes && (
              <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{errors.notes}</p>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[42px] px-5 py-2 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white transition-colors disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? 'Saving…'
                : editingTransaction
                  ? 'Save Changes'
                  : 'Save Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
