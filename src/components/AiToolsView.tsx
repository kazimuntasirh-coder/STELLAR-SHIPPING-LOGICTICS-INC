import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageSquareText,
  ScanLine,
  Send,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useCashbook } from '../context/CashbookContext';
import { BRANCHES, type BranchId, type BranchScope } from '../types/cashbook';
import {
  arrayBufferToBase64,
  buildCompactLedgerContext,
  classifyDocumentFile,
  DOCUMENT_LIMITS,
  formatFileSize,
  SUPPORTED_DOCUMENT_ACCEPT,
  validateDocumentUpload,
  type AiAskResponse,
  type AiDocumentAnalyzeResponse,
  type AiInsightsResponse,
} from '../utils/aiTools';
import {
  annotateImportedRecords,
  draftToTransactionInput,
  type ImportedTransactionDraft,
} from '../utils/excelImport';
import { formatBDT, getBranchLabel, getScopeLabel, getTodayISO } from '../utils/ledger';
import { AiDraftReviewList } from './AiDraftReviewList';

interface AiToolsViewProps {
  onNavigateLedger: () => void;
}

type AiToolTab = 'scanner' | 'quick_text' | 'insights' | 'ask';

const TOOL_TABS: {
  id: AiToolTab;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'scanner', label: 'Document Scanner', mobileLabel: 'Scan Doc', icon: ScanLine },
  { id: 'quick_text', label: 'Quick Text Entry', mobileLabel: 'Quick Text', icon: FileText },
  { id: 'insights', label: 'Cashflow Audit', mobileLabel: 'Audit', icon: ShieldAlert },
  { id: 'ask', label: 'Ask Cashbook', mobileLabel: 'Ask AI', icon: MessageSquareText },
];

const QUICK_TEXT_EXAMPLES = [
  'Paid 18,500 taka cash to Chittagong Port Jetty for BL clearing voucher CTG-902 today, and received 2.5 lakh from Apex Knitwear via BRAC Bank transfer yesterday.',
  'Dhaka office paid DESCO bill 14,200 tk via bKash (ref BK-8821) and 4,500 cash staff conveyance to Motijheel customs.',
];

const ASK_STARTER_QUESTIONS = [
  'What are our largest expense categories right now?',
  'Compare Dhaka Office vs Chittagong Office net liquidity.',
  'How much total revenue came from Shipper Payments?',
  'Are there any large cash expenses missing voucher numbers?',
];

export function AiToolsView({ onNavigateLedger }: AiToolsViewProps) {
  const {
    profile,
    transactions,
    activeScope,
    setActiveScope,
    isOnline,
    getAuthIdToken,
    importTransactionsBatch,
  } = useCashbook();

  const isBoss = profile?.role === 'boss';
  const lockedBranch: BranchId =
    profile?.role === 'chittagong_staff'
      ? 'chittagong'
      : profile?.role === 'dhaka_staff'
        ? 'dhaka'
        : activeScope === 'chittagong'
          ? 'chittagong'
          : 'dhaka';

  const [activeTab, setActiveTab] = useState<AiToolTab>('scanner');
  const [defaultBranch, setDefaultBranch] = useState<BranchId>(lockedBranch);
  const [autoRecord, setAutoRecord] = useState<boolean>(false);

  // Shared status / storage feedback
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [storing, setStoring] = useState(false);
  const [storedResult, setStoredResult] = useState<{
    count: number;
    totalIncome: number;
    totalExpense: number;
    autoStored: boolean;
  } | null>(null);

  // Tab 1: Universal Document Scanner state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [analyzingDoc, setAnalyzingDoc] = useState(false);
  const [docMeta, setDocMeta] = useState<{
    title: string;
    sourceLabels: string[];
    summary: string;
    warnings: string[];
  } | null>(null);
  const [docDrafts, setDocDrafts] = useState<ImportedTransactionDraft[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Tab 2: Quick Natural-Language Entry state
  const [noteText, setNoteText] = useState('');
  const [parsingText, setParsingText] = useState(false);
  const [textMeta, setTextMeta] = useState<{
    summary: string;
    warnings: string[];
  } | null>(null);
  const [textDrafts, setTextDrafts] = useState<ImportedTransactionDraft[]>([]);

  // Tab 3: Cashflow Audit & Insights state
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [insights, setInsights] = useState<AiInsightsResponse | null>(null);
  const [copiedWhatsapp, setCopiedWhatsapp] = useState(false);

  // Tab 4: Ask Cashbook state
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [askHistory, setAskHistory] = useState<{ question: string; result: AiAskResponse }[]>([]);

  const effectiveDefaultBranch: BranchId = isBoss ? defaultBranch : lockedBranch;
  const selectedFileMeta = useMemo(
    () => (selectedFile ? classifyDocumentFile(selectedFile.name, selectedFile.type) : null),
    [selectedFile]
  );

  // Revoke object URL when selected file changes or unmounts
  useEffect(() => {
    if (!selectedFile || !selectedFileMeta || selectedFileMeta.kind !== 'image') {
      setImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile, selectedFileMeta]);

  const handleTabSwitch = (tab: AiToolTab) => {
    setActiveTab(tab);
    setErrorMessage(null);
  };

  const handleSelectFile = (file: File | null) => {
    setErrorMessage(null);
    setStoredResult(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const err = validateDocumentUpload(file.name, file.size, file.type);
    if (err) {
      setSelectedFile(null);
      setErrorMessage(err);
      return;
    }
    setSelectedFile(file);
  };

  const commitDrafts = async (
    targetDrafts: ImportedTransactionDraft[],
    autoStored: boolean,
    clearSource: 'doc' | 'text'
  ) => {
    const chosen = targetDrafts.filter((d) => d.selected && !d.validationError);
    if (chosen.length === 0) {
      setErrorMessage('Select at least one valid entry to record into the cashbook.');
      return;
    }

    setStoring(true);
    setErrorMessage(null);
    try {
      const { importedCount } = await importTransactionsBatch(chosen.map(draftToTransactionInput));
      let totalIncome = 0;
      let totalExpense = 0;
      for (const item of chosen) {
        const amt = Number(item.amount) || 0;
        if (item.type === 'income') totalIncome += amt;
        else totalExpense += amt;
      }
      setStoredResult({
        count: importedCount,
        totalIncome,
        totalExpense,
        autoStored,
      });
      if (clearSource === 'doc') {
        setDocDrafts([]);
        setSelectedFile(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
      } else {
        setTextDrafts([]);
        setNoteText('');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to save recognized entries to Firestore.'
      );
    } finally {
      setStoring(false);
    }
  };

  const requireOnlineAndToken = async (): Promise<string> => {
    if (!isOnline) {
      throw new Error(
        'AI tools require an active internet connection. Reconnect and try again.'
      );
    }
    const token = await getAuthIdToken();
    if (!token) {
      throw new Error(
        'Sign in with an authorized Google account to authenticate with the free AI service.'
      );
    }
    return token;
  };

  const handleAnalyzeDocument = async () => {
    if (!selectedFile || !profile) return;
    setAnalyzingDoc(true);
    setErrorMessage(null);
    setStoredResult(null);
    setDocMeta(null);
    setDocDrafts([]);

    try {
      const idToken = await requireOnlineAndToken();
      const buffer = await selectedFile.arrayBuffer();
      const fileBase64 = arrayBufferToBase64(buffer);
      const allowedBranches: BranchId[] = isBoss
        ? ['dhaka', 'chittagong']
        : [effectiveDefaultBranch];
      const todayISO = getTodayISO();

      const resp = await fetch('/api/ai/analyze-document', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          fileName: selectedFile.name,
          mimeType: selectedFile.type || selectedFileMeta?.mimeType || '',
          fileBase64,
          defaultBranch: effectiveDefaultBranch,
          allowedBranches,
          todayISO,
        }),
      });

      const payload = (await resp.json()) as AiDocumentAnalyzeResponse & { error?: string };
      if (!resp.ok || payload.error) {
        throw new Error(payload.error || `Document analysis failed (${resp.status}).`);
      }

      const annotated = annotateImportedRecords(
        payload.records || [],
        transactions,
        profile.role,
        effectiveDefaultBranch,
        todayISO
      );

      setDocMeta({
        title: `Recognized ${annotated.length} ${annotated.length === 1 ? 'Transaction' : 'Transactions'} from ${payload.fileName}`,
        sourceLabels: payload.sourceLabels || [],
        summary: payload.summary || '',
        warnings: payload.warnings || [],
      });

      if (annotated.length === 0) {
        setErrorMessage(
          'No clear financial transactions were detected in this document. Ensure amounts and details are legible.'
        );
        return;
      }

      const ready = annotated.filter((d) => d.selected && !d.validationError);
      if (autoRecord && ready.length > 0) {
        await commitDrafts(annotated, true, 'doc');
      } else {
        setDocDrafts(annotated);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to analyze document with AI.');
    } finally {
      setAnalyzingDoc(false);
    }
  };

  const handleParseQuickText = async () => {
    if (!noteText.trim() || !profile) return;
    setParsingText(true);
    setErrorMessage(null);
    setStoredResult(null);
    setTextMeta(null);
    setTextDrafts([]);

    try {
      const idToken = await requireOnlineAndToken();
      const allowedBranches: BranchId[] = isBoss
        ? ['dhaka', 'chittagong']
        : [effectiveDefaultBranch];
      const todayISO = getTodayISO();

      const resp = await fetch('/api/ai/parse-text', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          noteText: noteText.trim(),
          defaultBranch: effectiveDefaultBranch,
          allowedBranches,
          todayISO,
        }),
      });

      const payload = (await resp.json()) as {
        summary?: string;
        warnings?: string[];
        records?: import('../utils/excelImport').RawAiExtractedRecord[];
        error?: string;
      };
      if (!resp.ok || payload.error) {
        throw new Error(payload.error || `AI text parsing failed (${resp.status}).`);
      }

      const annotated = annotateImportedRecords(
        payload.records || [],
        transactions,
        profile.role,
        effectiveDefaultBranch,
        todayISO
      );

      setTextMeta({
        summary: payload.summary || '',
        warnings: payload.warnings || [],
      });

      if (annotated.length === 0) {
        setErrorMessage(
          'No transactions could be extracted from that text. Include at least an amount and description.'
        );
        return;
      }

      const ready = annotated.filter((d) => d.selected && !d.validationError);
      if (autoRecord && ready.length > 0) {
        await commitDrafts(annotated, true, 'text');
      } else {
        setTextDrafts(annotated);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to parse transaction notes.');
    } finally {
      setParsingText(false);
    }
  };

  const handleRunInsights = async () => {
    if (!profile) return;
    if (transactions.length === 0) {
      setErrorMessage('Record or import at least one transaction before running a cashflow audit.');
      return;
    }

    setLoadingInsights(true);
    setErrorMessage(null);
    setCopiedWhatsapp(false);

    try {
      const idToken = await requireOnlineAndToken();
      const context = buildCompactLedgerContext(transactions, activeScope, isBoss);

      const resp = await fetch('/api/ai/insights', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          context,
          todayISO: getTodayISO(),
        }),
      });

      const payload = (await resp.json()) as AiInsightsResponse & { error?: string };
      if (!resp.ok || payload.error) {
        throw new Error(payload.error || `Cashflow audit failed (${resp.status}).`);
      }
      setInsights(payload);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to generate cashflow audit.');
    } finally {
      setLoadingInsights(false);
    }
  };

  const handleCopyWhatsapp = async () => {
    if (!insights?.whatsappSummary) return;
    try {
      await navigator.clipboard.writeText(insights.whatsappSummary);
      setCopiedWhatsapp(true);
      window.setTimeout(() => setCopiedWhatsapp(false), 2500);
    } catch {
      setErrorMessage('Could not access clipboard. Select and copy the report text manually.');
    }
  };

  const handleAskQuestion = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? question).trim();
    if (!q || !profile) return;
    if (transactions.length === 0) {
      setErrorMessage('Record or import transactions first so AI can answer questions about your cashbook.');
      return;
    }

    setAsking(true);
    setErrorMessage(null);
    if (!overrideQuestion) setQuestion('');

    try {
      const idToken = await requireOnlineAndToken();
      const context = buildCompactLedgerContext(transactions, activeScope, isBoss);

      const resp = await fetch('/api/ai/ask', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          question: q,
          context,
          todayISO: getTodayISO(),
        }),
      });

      const payload = (await resp.json()) as AiAskResponse & { error?: string };
      if (!resp.ok || payload.error) {
        throw new Error(payload.error || `Unable to answer question (${resp.status}).`);
      }

      setAskHistory((prev) => [{ question: q, result: payload }, ...prev.slice(0, 7)]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to query cashbook with AI.');
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            AI Cashbook Tools
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Stellar Shipping &amp; Logistics Inc. · Free AI document scanner (Image, PDF, Word, Excel), quick text entry, cashflow audit &amp; Q&amp;A
          </p>
        </div>

        {activeTab === 'scanner' && (
          <a
            href="/api/sample-excel"
            download="stellar-shipping-sample-cashbook.xlsx"
            className="min-h-[40px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Download Sample Excel</span>
          </a>
        )}
      </div>

      {/* Tool Mode Tabs */}
      <div
        role="tablist"
        aria-label="AI Cashbook Tools"
        className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1.5 rounded-xl bg-slate-200/70 dark:bg-slate-800/90"
      >
        {TOOL_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleTabSwitch(tab.id)}
              className={`min-h-[42px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">{tab.mobileLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Shared Error Alert */}
      {errorMessage && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-start gap-3 text-sm text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{errorMessage}</p>
        </div>
      )}

      {/* Shared Recorded Success Confirmation */}
      {storedResult && (
        <section
          role="status"
          className="p-5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                {storedResult.autoStored
                  ? `AI analyzed and automatically recorded ${storedResult.count} ${storedResult.count === 1 ? 'entry' : 'entries'} to Stellar Shipping & Logistics Inc.`
                  : `Recorded ${storedResult.count} ${storedResult.count === 1 ? 'entry' : 'entries'} to Stellar Shipping & Logistics Inc. cashbook.`}
              </p>
              <p className="font-mono tabular-nums text-xs text-emerald-800 dark:text-emerald-300">
                Inflows: {formatBDT(storedResult.totalIncome)} · Outflows:{' '}
                {formatBDT(storedResult.totalExpense)} · Live balances synced.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNavigateLedger}
            className="min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            View in Branch Ledger
          </button>
        </section>
      )}

      {/* TAB 1: UNIVERSAL DOCUMENT SCANNER (IMAGE, PDF, WORD, EXCEL/CSV) */}
      {activeTab === 'scanner' && (
        <div className="space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
            {/* Supported Formats Overview Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-center gap-2.5">
                <ImageIcon className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">Images</p>
                  <p className="text-slate-500 dark:text-slate-400">JPG, PNG, WebP</p>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-center gap-2.5">
                <FileText className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">PDF Bills</p>
                  <p className="text-slate-500 dark:text-slate-400">Invoices &amp; Statements</p>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-center gap-2.5">
                <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">Word &amp; Text</p>
                  <p className="text-slate-500 dark:text-slate-400">DOCX, DOC, TXT</p>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-center gap-2.5">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">Spreadsheets</p>
                  <p className="text-slate-500 dark:text-slate-400">Excel (.xlsx), CSV</p>
                </div>
              </div>
            </div>

            {/* Drag & Drop File Upload Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handleSelectFile(e.dataTransfer.files?.[0] || null);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              aria-label="Upload image, PDF, Word document, or Excel spreadsheet"
              className={`border-2 border-dashed rounded-xl p-6 sm:p-8 text-center transition-colors cursor-pointer ${
                dragActive
                  ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/30'
                  : 'border-slate-300 dark:border-slate-700 hover:border-teal-600/70 dark:hover:border-teal-500/70 bg-slate-50/70 dark:bg-slate-950/60'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept={SUPPORTED_DOCUMENT_ACCEPT}
                className="hidden"
                onChange={(e) => handleSelectFile(e.target.files?.[0] || null)}
              />

              {imagePreviewUrl ? (
                <img
                  src={imagePreviewUrl}
                  alt="Uploaded receipt preview"
                  className="max-h-40 mx-auto rounded-lg border border-slate-200 dark:border-slate-700 mb-3 object-contain"
                />
              ) : (
                <div className="w-11 h-11 mx-auto rounded-lg bg-teal-50 dark:bg-teal-950/70 text-teal-700 dark:text-teal-400 flex items-center justify-center mb-3">
                  {selectedFile ? (
                    <ScanLine className="w-5 h-5" />
                  ) : (
                    <Upload className="w-5 h-5" />
                  )}
                </div>
              )}

              {selectedFile ? (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-all">
                    {selectedFile.name}
                  </p>
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {selectedFileMeta?.label || 'Document'} · {formatFileSize(selectedFile.size)} · Click or drop to replace
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Drop any receipt image, PDF invoice, Word doc, or Excel cashbook here
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
                    Reads bKash/Nagad screenshots, DESCO/utility bills, port clearing vouchers, shipper invoices, Word memos, and multi-sheet Excel ledgers automatically in BDT (৳).
                  </p>
                </div>
              )}
            </div>

            {/* Settings & Analyze CTA */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end pt-1">
              <div className="md:col-span-4">
                <label
                  htmlFor="ai-doc-branch"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {isBoss ? 'Default Branch (if document omits office)' : 'Assigned Office Branch'}
                </label>
                {isBoss ? (
                  <select
                    id="ai-doc-branch"
                    value={defaultBranch}
                    onChange={(e) => setDefaultBranch(e.target.value as BranchId)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    {BRANCHES.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div
                    id="ai-doc-branch"
                    className="w-full min-h-[42px] px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 font-medium"
                  >
                    {getBranchLabel(lockedBranch)}
                  </div>
                )}
              </div>

              <div className="md:col-span-5">
                <label className="flex items-start gap-2.5 cursor-pointer select-none py-1.5">
                  <input
                    type="checkbox"
                    checked={autoRecord}
                    onChange={(e) => setAutoRecord(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-teal-700 focus:ring-teal-600 cursor-pointer"
                  />
                  <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <strong className="font-semibold text-slate-900 dark:text-slate-100">
                      Auto-record verified entries immediately
                    </strong>
                    <br />
                    Saves non-duplicate items straight to Firestore; leave unchecked to review &amp; edit first.
                  </span>
                </label>
              </div>

              <div className="md:col-span-3">
                <button
                  type="button"
                  disabled={!selectedFile || analyzingDoc || storing}
                  onClick={() => void handleAnalyzeDocument()}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {analyzingDoc ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>Analyzing…</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 shrink-0" />
                      <span>Analyze Document</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>

          {docMeta && (
            <AiDraftReviewList
              title={docMeta.title}
              summary={docMeta.summary}
              sourceLabels={docMeta.sourceLabels}
              warnings={docMeta.warnings}
              drafts={docDrafts}
              isBoss={isBoss}
              storing={storing}
              onChangeDrafts={setDocDrafts}
              onStoreSelected={() => void commitDrafts(docDrafts, false, 'doc')}
            />
          )}
        </div>
      )}

      {/* TAB 2: QUICK NATURAL-LANGUAGE / WHATSAPP TEXT ENTRY */}
      {activeTab === 'quick_text' && (
        <div className="space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Turn Plain Text or WhatsApp Messages into Cashbook Entries
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                Paste daily office updates, Bengali-English expense notes, or multiple payment messages — AI extracts every transaction in BDT (৳) automatically.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="ai-quick-text-input"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Transaction Notes
                </label>
                <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                  {noteText.length}/{DOCUMENT_LIMITS.MAX_NOTE_TEXT_CHARS}
                </span>
              </div>
              <textarea
                id="ai-quick-text-input"
                rows={4}
                maxLength={DOCUMENT_LIMITS.MAX_NOTE_TEXT_CHARS}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="e.g. Paid 18,500 taka cash to Chittagong Port Jetty for BL clearing voucher CTG-902 today, and received 2.5 lakh from Apex Knitwear via bank transfer yesterday…"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 resize-y"
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Try an example note:
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {QUICK_TEXT_EXAMPLES.map((example, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setNoteText(example)}
                    className="text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-teal-600/50 text-xs text-slate-600 dark:text-slate-300 leading-relaxed transition-colors cursor-pointer"
                  >
                    “{example}”
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoRecord}
                  onChange={(e) => setAutoRecord(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-teal-700"
                />
                <span>Auto-record extracted entries directly to cashbook</span>
              </label>

              <button
                type="button"
                disabled={!noteText.trim() || parsingText || storing}
                onClick={() => void handleParseQuickText()}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                {parsingText ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Extracting…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>Extract Transactions</span>
                  </>
                )}
              </button>
            </div>
          </section>

          {textMeta && (
            <AiDraftReviewList
              title={`Extracted ${textDrafts.length} ${textDrafts.length === 1 ? 'Entry' : 'Entries'} from Text`}
              summary={textMeta.summary}
              sourceLabels={['Quick Text Note']}
              warnings={textMeta.warnings}
              drafts={textDrafts}
              isBoss={isBoss}
              storing={storing}
              onChangeDrafts={setTextDrafts}
              onStoreSelected={() => void commitDrafts(textDrafts, false, 'text')}
            />
          )}
        </div>
      )}

      {/* TAB 3: CASHFLOW AUDIT, ANOMALY CHECK & WHATSAPP BOSS REPORT */}
      {activeTab === 'insights' && (
        <div className="space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Cashflow Audit &amp; Management Summary
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Scope: <strong className="text-slate-800 dark:text-slate-200">{getScopeLabel(activeScope)}</strong> · Scans live entries for missing vouchers, unusual spending spikes, liquidity risks, and generates a ready-to-send WhatsApp report.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {isBoss && (
                <select
                  aria-label="Audit branch scope"
                  value={activeScope}
                  onChange={(e) => setActiveScope(e.target.value as BranchScope)}
                  className="min-h-[42px] px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="all">All Offices Combined</option>
                  <option value="dhaka">Dhaka Office</option>
                  <option value="chittagong">Chittagong Office</option>
                </select>
              )}

              <button
                type="button"
                disabled={loadingInsights}
                onClick={() => void handleRunInsights()}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                {loadingInsights ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Auditing…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>Run Cashflow Audit</span>
                  </>
                )}
              </button>
            </div>
          </section>

          {insights && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-6">
                {/* Executive Briefing */}
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
                  <p className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                    Executive Health Briefing
                  </p>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                    {insights.headline}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {insights.briefing}
                  </p>
                </section>

                {/* Anomalies & Audit Flags */}
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    Audit Findings &amp; Anomalies ({insights.anomalies.length})
                  </h3>
                  {insights.anomalies.length === 0 ? (
                    <p className="text-sm text-emerald-700 dark:text-emerald-400">
                      No cashbook anomalies or missing-voucher flags detected in this scope.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                      {insights.anomalies.map((item, idx) => (
                        <li key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                              <AlertTriangle
                                className={`w-4 h-4 shrink-0 ${
                                  item.severity === 'high'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : item.severity === 'medium'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-slate-500'
                                }`}
                              />
                              {item.title}
                            </span>
                            {item.voucherRef && (
                              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0">
                                {item.voucherRef}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pl-6">
                            {item.detail}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* Actionable Recommendations */}
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    Recommended Actions
                  </h3>
                  <ul className="list-disc pl-5 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                    {insights.recommendations.map((rec, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {rec}
                      </li>
                    ))}
                  </ul>
                </section>
              </div>

              {/* Copyable WhatsApp / Email Boss Summary */}
              <div className="lg:col-span-5">
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 sticky top-24">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                        WhatsApp / Email Boss Report
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Ready to share with management
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyWhatsapp()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {copiedWhatsapp ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Report</span>
                        </>
                      )}
                    </button>
                  </div>

                  <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed overflow-x-auto">
                    {insights.whatsappSummary}
                  </pre>
                </section>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: ASK YOUR CASHBOOK (GROUNDED Q&A) */}
      {activeTab === 'ask' && (
        <div className="space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Ask Your Cashbook ({getScopeLabel(activeScope)})
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                Ask plain-language questions about Stellar Shipping &amp; Logistics Inc. balances, shipper settlements, office rent, or branch comparisons.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAskQuestion();
              }}
              className="flex flex-col sm:flex-row gap-3"
            >
              <label htmlFor="ai-ask-input" className="sr-only">
                Ask a question about your cashbook
              </label>
              <input
                id="ai-ask-input"
                type="text"
                maxLength={DOCUMENT_LIMITS.MAX_QUESTION_CHARS}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="e.g. How much did Chittagong Office spend on port clearing this month?"
                className="flex-1 min-h-[44px] px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="submit"
                disabled={!question.trim() || asking}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {asking ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Checking…</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4 shrink-0" />
                    <span>Ask AI</span>
                  </>
                )}
              </button>
            </form>

            <div className="flex flex-wrap gap-2">
              {ASK_STARTER_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={asking}
                  onClick={() => void handleAskQuestion(q)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-teal-600/50 hover:text-teal-800 dark:hover:text-teal-300 transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </section>

          {askHistory.length > 0 && (
            <div className="space-y-4">
              {askHistory.map((entry, idx) => (
                <article
                  key={idx}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
                >
                  <p className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                    Q: {entry.question}
                  </p>
                  <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                    {entry.result.answer}
                  </p>

                  {entry.result.highlights.length > 0 && (
                    <ul className="list-disc pl-5 space-y-1 text-xs text-slate-600 dark:text-slate-300 font-mono">
                      {entry.result.highlights.map((h, hIdx) => (
                        <li key={hIdx}>{h}</li>
                      ))}
                    </ul>
                  )}

                  {entry.result.followUps.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
                      {entry.result.followUps.map((f, fIdx) => (
                        <button
                          key={fIdx}
                          type="button"
                          disabled={asking}
                          onClick={() => void handleAskQuestion(f)}
                          className="px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
