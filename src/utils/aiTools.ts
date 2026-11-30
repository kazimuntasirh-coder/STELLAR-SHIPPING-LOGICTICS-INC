import type { BranchScope, CashTransaction } from '../types/cashbook';
import { computeBranchSummary, computeCategoryBreakdown, getScopeLabel } from './ledger';

export type DocumentKind = 'image' | 'pdf' | 'word' | 'text' | 'spreadsheet';

export interface DocumentClassification {
  kind: DocumentKind;
  mimeType: string;
  label: string;
  maxBytes: number;
}

export const DOCUMENT_LIMITS = {
  MAX_MEDIA_BYTES: 10 * 1024 * 1024, // 10 MB for images and PDFs
  MAX_OFFICE_BYTES: 5 * 1024 * 1024, // 5 MB for Word, text, Excel, CSV
  MAX_NOTE_TEXT_CHARS: 10_000,
  MAX_QUESTION_CHARS: 500,
  MAX_CONTEXT_TRANSACTIONS: 160,
} as const;

export const SUPPORTED_DOCUMENT_ACCEPT = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
  '.docx',
  '.doc',
  '.txt',
  '.xlsx',
  '.csv',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
].join(',');

export function classifyDocumentFile(
  fileName: string,
  mimeType?: string
): DocumentClassification | null {
  const lower = fileName.trim().toLowerCase();
  const mime = (mimeType || '').trim().toLowerCase();

  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || mime === 'image/jpeg') {
    return {
      kind: 'image',
      mimeType: 'image/jpeg',
      label: 'JPEG Image',
      maxBytes: DOCUMENT_LIMITS.MAX_MEDIA_BYTES,
    };
  }
  if (lower.endsWith('.png') || mime === 'image/png') {
    return {
      kind: 'image',
      mimeType: 'image/png',
      label: 'PNG Image',
      maxBytes: DOCUMENT_LIMITS.MAX_MEDIA_BYTES,
    };
  }
  if (lower.endsWith('.webp') || mime === 'image/webp') {
    return {
      kind: 'image',
      mimeType: 'image/webp',
      label: 'WebP Image',
      maxBytes: DOCUMENT_LIMITS.MAX_MEDIA_BYTES,
    };
  }
  if (lower.endsWith('.pdf') || mime === 'application/pdf') {
    return {
      kind: 'pdf',
      mimeType: 'application/pdf',
      label: 'PDF Document',
      maxBytes: DOCUMENT_LIMITS.MAX_MEDIA_BYTES,
    };
  }
  if (
    lower.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return {
      kind: 'word',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      label: 'Word Document (.docx)',
      maxBytes: DOCUMENT_LIMITS.MAX_OFFICE_BYTES,
    };
  }
  if (lower.endsWith('.doc') || mime === 'application/msword') {
    return {
      kind: 'word',
      mimeType: 'application/msword',
      label: 'Word Document (.doc)',
      maxBytes: DOCUMENT_LIMITS.MAX_OFFICE_BYTES,
    };
  }
  if (lower.endsWith('.txt') || mime === 'text/plain') {
    return {
      kind: 'text',
      mimeType: 'text/plain',
      label: 'Text Document',
      maxBytes: DOCUMENT_LIMITS.MAX_OFFICE_BYTES,
    };
  }
  if (
    lower.endsWith('.xlsx') ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return {
      kind: 'spreadsheet',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      label: 'Excel Workbook (.xlsx)',
      maxBytes: DOCUMENT_LIMITS.MAX_OFFICE_BYTES,
    };
  }
  if (lower.endsWith('.csv') || mime === 'text/csv') {
    return {
      kind: 'spreadsheet',
      mimeType: 'text/csv',
      label: 'CSV Spreadsheet',
      maxBytes: DOCUMENT_LIMITS.MAX_OFFICE_BYTES,
    };
  }

  return null;
}

export function validateDocumentUpload(
  fileName: string,
  sizeBytes: number,
  mimeType?: string
): string | null {
  const lower = fileName.trim().toLowerCase();
  if (!lower) return 'Please select a document to analyze.';

  if (lower.endsWith('.xls')) {
    return 'Legacy .xls spreadsheets are not supported directly. Please save as .xlsx, .csv, or .pdf and upload again.';
  }

  const info = classifyDocumentFile(fileName, mimeType);
  if (!info) {
    return 'Unsupported file type. Upload an Image (JPG/PNG/WebP), PDF, Word doc (.docx/.doc), Text (.txt), Excel (.xlsx), or CSV file.';
  }

  if (sizeBytes <= 0) {
    return 'The selected file is empty.';
  }

  if (sizeBytes > info.maxBytes) {
    const maxMb = Math.round(info.maxBytes / (1024 * 1024));
    return `${info.label} exceeds the ${maxMb} MB upload limit.`;
  }

  return null;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface CompactLedgerTransaction {
  date: string;
  branch: 'dhaka' | 'chittagong';
  type: 'income' | 'expense';
  amount: number;
  partyName: string;
  category: string;
  paymentMode: string;
  voucherNo: string;
  notes: string;
  enteredBy: string;
}

export interface CompactLedgerContext {
  scopeLabel: string;
  totalTransactionCount: number;
  includedTransactionCount: number;
  totalIncome: number;
  totalExpense: number;
  remainingBalance: number;
  dhakaBalance: number | null;
  chittagongBalance: number | null;
  missingVoucherExpenseCount: number;
  topExpenseCategories: { category: string; amount: number; sharePercent: number }[];
  topIncomeCategories: { category: string; amount: number; sharePercent: number }[];
  transactions: CompactLedgerTransaction[];
}

/**
 * Builds a deterministic, strictly bounded ledger summary + recent transaction slice
 * scoped to the user's authorized view for server-side Gemini insights and Q&A.
 */
export function buildCompactLedgerContext(
  allTransactions: CashTransaction[],
  scope: BranchScope,
  includeBranchSplit: boolean,
  maxRows: number = DOCUMENT_LIMITS.MAX_CONTEXT_TRANSACTIONS
): CompactLedgerContext {
  const scoped = allTransactions.filter((tx) => scope === 'all' || tx.branch === scope);
  const summary = computeBranchSummary(scoped, 'all');
  const dhakaSummary = includeBranchSplit ? computeBranchSummary(allTransactions, 'dhaka') : null;
  const ctgSummary = includeBranchSplit
    ? computeBranchSummary(allTransactions, 'chittagong')
    : null;

  const topExpenseCategories = computeCategoryBreakdown(scoped, 'all', 'expense')
    .slice(0, 5)
    .map((c) => ({ category: c.category, amount: c.amount, sharePercent: c.sharePercent }));
  const topIncomeCategories = computeCategoryBreakdown(scoped, 'all', 'income')
    .slice(0, 5)
    .map((c) => ({ category: c.category, amount: c.amount, sharePercent: c.sharePercent }));

  const missingVoucherExpenseCount = scoped.filter(
    (tx) => tx.type === 'expense' && tx.amount >= 5000 && tx.voucherNo.trim() === ''
  ).length;

  const compactRows: CompactLedgerTransaction[] = scoped.slice(0, maxRows).map((tx) => ({
    date: tx.date,
    branch: tx.branch,
    type: tx.type,
    amount: tx.amount,
    partyName: tx.partyName.slice(0, 100),
    category: tx.category,
    paymentMode: tx.paymentMode,
    voucherNo: tx.voucherNo.slice(0, 40),
    notes: tx.notes.slice(0, 120),
    enteredBy: tx.createdByName.slice(0, 60),
  }));

  return {
    scopeLabel: getScopeLabel(scope),
    totalTransactionCount: scoped.length,
    includedTransactionCount: compactRows.length,
    totalIncome: summary.totalIncome,
    totalExpense: summary.totalExpense,
    remainingBalance: summary.balance,
    dhakaBalance: dhakaSummary ? dhakaSummary.balance : null,
    chittagongBalance: ctgSummary ? ctgSummary.balance : null,
    missingVoucherExpenseCount,
    topExpenseCategories,
    topIncomeCategories,
    transactions: compactRows,
  };
}

export interface AiDocumentAnalyzeResponse {
  fileName: string;
  documentKind: DocumentKind;
  sourceLabels: string[];
  totalItemsScanned: number;
  summary: string;
  warnings: string[];
  records: import('./excelImport').RawAiExtractedRecord[];
}

export interface AiInsightsResponse {
  headline: string;
  briefing: string;
  anomalies: {
    severity: 'high' | 'medium' | 'low';
    title: string;
    detail: string;
    voucherRef: string;
  }[];
  recommendations: string[];
  whatsappSummary: string;
}

export interface AiAskResponse {
  answer: string;
  highlights: string[];
  followUps: string[];
}
