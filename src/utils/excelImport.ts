import {
  PAYMENT_MODES,
  SCHEMA_LIMITS,
  TRANSACTION_CATEGORIES,
  type BranchId,
  type CashTransaction,
  type PaymentMode,
  type TransactionCategory,
  type TransactionInput,
  type TransactionType,
  type UserRole,
} from '../types/cashbook';
import { getTodayISO, validateTransactionInput } from './ledger';

export type ImportConfidence = 'high' | 'medium' | 'low';
export type RecordPeriodTag = 'today' | 'recent' | 'historical';

export interface RawAiExtractedRecord {
  branch?: unknown;
  type?: unknown;
  amount?: unknown;
  partyName?: unknown;
  category?: unknown;
  paymentMode?: unknown;
  date?: unknown;
  voucherNo?: unknown;
  notes?: unknown;
  sourceSheet?: unknown;
  sourceRow?: unknown;
  confidence?: unknown;
}

export interface ImportedTransactionDraft {
  draftId: string;
  selected: boolean;
  branch: BranchId;
  type: TransactionType;
  amount: string;
  partyName: string;
  category: TransactionCategory;
  paymentMode: PaymentMode;
  date: string;
  voucherNo: string;
  notes: string;
  sourceSheet: string;
  sourceRow: number | null;
  confidence: ImportConfidence;
  periodTag: RecordPeriodTag;
  isDuplicate: boolean;
  duplicateReason: string | null;
  validationError: string | null;
}

export interface ExcelImportApiResponse {
  fileName: string;
  sheetNames: string[];
  totalRowsScanned: number;
  summary: string;
  warnings: string[];
  records: RawAiExtractedRecord[];
}

export const EXCEL_IMPORT_LIMITS = {
  MAX_FILE_BYTES: 5 * 1024 * 1024, // 5 MB
  MAX_ROWS_PER_UPLOAD: 450,
  ALLOWED_EXTENSIONS: ['.xlsx', '.csv'] as const,
} as const;

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * RFC-4180 CSV parser supporting quoted commas, escaped quotes, UTF-8 BOM, and CRLF/LF.
 */
export function parseCsvText(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) {
    rows.push(row);
  }

  return rows;
}

/**
 * Strips BDT currency symbols (৳, BDT, Tk, /=), commas, and spaces into a positive finite number.
 */
export function cleanCurrencyAmount(raw: unknown): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    return Math.round(Math.abs(raw) * 100) / 100;
  }
  if (typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;

  // Convert Bengali digits (০-৯) to ASCII digits if present
  const asciiDigits = trimmed.replace(/[০-৯]/g, (d) =>
    String(d.charCodeAt(0) - 0x09e6)
  );

  // Strip currency markers, commas, spaces, parentheses, and "/-" or "/="
  const cleaned = asciiDigits
    .replace(/৳|bdt|taka|tk\.?|\/[-=]/gi, '')
    .replace(/[(),\s]/g, '')
    .replace(/^[+-]/, '');

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100) / 100;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatValidYMD(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Normalizes ISO dates, DD/MM/YYYY, DD-MMM-YYYY, or Excel serial dates to YYYY-MM-DD.
 */
export function normalizeDateString(raw: unknown, fallbackISO: string = getTodayISO()): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return formatValidYMD(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate()) || fallbackISO;
  }

  // Excel serial date (days since 1899-12-30)
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 36526 && raw < 73050) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(raw) * 86400 * 1000;
    const dt = new Date(utcMs);
    return formatValidYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()) || fallbackISO;
  }

  if (typeof raw !== 'string') return fallbackISO;
  const s = raw.trim();
  if (!s) return fallbackISO;

  // YYYY-MM-DD or YYYY/MM/DD (with optional time suffix)
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const res = formatValidYMD(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (res) return res;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (standard Bangladesh / South Asia convention)
  const dmyMatch = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (dmyMatch) {
    const first = Number(dmyMatch[1]);
    const second = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (year < 100) year += 2000;
    // Default to DD/MM/YYYY; fall back to MM/DD/YYYY only if second > 12
    const primary = second > 12 ? formatValidYMD(year, first, second) : formatValidYMD(year, second, first);
    if (primary) return primary;
  }

  // "14 Feb 2026" or "14-Feb-26"
  const textDmy = s.match(/^(\d{1,2})[\s\-,]+([A-Za-z]+)[\s\-,]+(\d{2,4})$/);
  if (textDmy) {
    const day = Number(textDmy[1]);
    const month = MONTH_MAP[textDmy[2].toLowerCase()];
    let year = Number(textDmy[3]);
    if (year < 100) year += 2000;
    if (month) {
      const res = formatValidYMD(year, month, day);
      if (res) return res;
    }
  }

  // "Feb 14, 2026"
  const textMdy = s.match(/^([A-Za-z]+)[\s]+(\d{1,2}),?[\s]+(\d{2,4})$/);
  if (textMdy) {
    const month = MONTH_MAP[textMdy[1].toLowerCase()];
    const day = Number(textMdy[2]);
    let year = Number(textMdy[3]);
    if (year < 100) year += 2000;
    if (month) {
      const res = formatValidYMD(year, month, day);
      if (res) return res;
    }
  }

  return fallbackISO;
}

export function normalizeCategory(raw: unknown): TransactionCategory {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const exact = TRANSACTION_CATEGORIES.find(
      (c) => c.toLowerCase() === trimmed.toLowerCase()
    );
    if (exact) return exact;

    const lower = trimmed.toLowerCase();
    if (/shipper|freight|client|export|import|buyer|garment|freight/.test(lower)) {
      return 'Shipper Payment';
    }
    if (/head office|ho\b|fund transfer|opening|top.?up|imprest|replenish|petty cash/.test(lower)) {
      return 'Head Office Fund Transfer';
    }
    if (/rent|lease|office space|landlord/.test(lower)) {
      return 'Office Rent';
    }
    if (/salary|payroll|wage|conveyance|allowance|bonus|staff|tiffin|ta\/da|transport/.test(lower)) {
      return 'Staff Salary/Conveyance';
    }
    if (/electric|desco|dpdc|bpdb|pdb|internet|broadband|wifi|utility|water|wasa|gas|bill/.test(lower)) {
      return 'Electricity/Internet Bills';
    }
    if (/port|customs|c&f|cnf|courier|dhl|fedex|sundarban|stationary|stationery|misc|jettie|berth|clearance/.test(lower)) {
      return 'Port/Courier/Misc Expense';
    }
  }
  return 'Other';
}

export function normalizePaymentMode(raw: unknown): PaymentMode {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const exact = PAYMENT_MODES.find((m) => m.toLowerCase() === trimmed.toLowerCase());
    if (exact) return exact;

    const lower = trimmed.toLowerCase();
    if (/bkash|nagad|rocket|upay|mfs|mobile/.test(lower)) return 'bKash/Nagad';
    if (/cheque|check|chq|pay order|po\b/.test(lower)) return 'Cheque';
    if (/bank|eft|beftn|rtgs|npsb|wire|transfer|a\/c|account|brac|city bank|dbbl|ebl|islami/.test(lower)) {
      return 'Bank Transfer';
    }
  }
  return 'Cash';
}

export function normalizeTransactionType(raw: unknown): TransactionType {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (/^(income|in|credit|cr|receipt|received|deposit|inflow|opening)/.test(lower)) {
      return 'income';
    }
    if (/^(expense|out|debit|dr|paid|payment|disbursement|outflow|cost)/.test(lower)) {
      return 'expense';
    }
  }
  return 'expense';
}

/**
 * Enforces RBAC branch assignment: branch staff are strictly locked to their own office.
 */
export function normalizeBranchForRole(
  raw: unknown,
  role: UserRole,
  defaultBranch: BranchId
): BranchId {
  if (role === 'dhaka_staff') return 'dhaka';
  if (role === 'chittagong_staff') return 'chittagong';

  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (/\b(ctg|chittagong|chattogram|agrabad|port office)\b/.test(lower)) {
      return 'chittagong';
    }
    if (/\b(dhk|dhaka|motijheel|gulshan|banani|uttara|head office)\b/.test(lower)) {
      return 'dhaka';
    }
  }
  return defaultBranch;
}

export function classifyRecordPeriod(dateISO: string, todayISO: string): RecordPeriodTag {
  if (dateISO === todayISO) return 'today';
  const entryDate = Date.parse(`${dateISO}T00:00:00Z`);
  const refDate = Date.parse(`${todayISO}T00:00:00Z`);
  if (Number.isNaN(entryDate) || Number.isNaN(refDate)) return 'historical';
  const diffDays = Math.round((refDate - entryDate) / (1000 * 60 * 60 * 24));
  if (diffDays >= 0 && diffDays <= 7) return 'recent';
  return 'historical';
}

function normalizePartyKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
}

function buildDuplicateSignature(params: {
  branch: BranchId;
  date: string;
  type: TransactionType;
  amount: number;
  partyName: string;
  voucherNo: string;
}): { primary: string; voucherKey: string | null } {
  const amtKey = params.amount.toFixed(2);
  const partyKey = normalizePartyKey(params.partyName);
  const cleanVoucher = params.voucherNo.trim().toLowerCase();
  return {
    primary: `${params.branch}|${params.date}|${params.type}|${amtKey}|${partyKey}`,
    voucherKey: cleanVoucher
      ? `${params.branch}|${params.date}|${params.type}|${amtKey}|v:${cleanVoucher}`
      : null,
  };
}

/**
 * Sanitizes AI-extracted rows, enforces RBAC & schema bounds, validates each draft,
 * and flags duplicates against existing Firestore ledger records as well as intra-file repeats.
 */
export function annotateImportedRecords(
  rawRecords: RawAiExtractedRecord[],
  existingTransactions: CashTransaction[],
  role: UserRole,
  defaultBranch: BranchId,
  todayISO: string = getTodayISO()
): ImportedTransactionDraft[] {
  const existingPrimary = new Set<string>();
  const existingVoucher = new Set<string>();

  for (const tx of existingTransactions) {
    const sig = buildDuplicateSignature({
      branch: tx.branch,
      date: tx.date,
      type: tx.type,
      amount: tx.amount,
      partyName: tx.partyName,
      voucherNo: tx.voucherNo,
    });
    existingPrimary.add(sig.primary);
    if (sig.voucherKey) existingVoucher.add(sig.voucherKey);
  }

  const seenInBatch = new Set<string>();

  return rawRecords.map((raw, idx) => {
    const branch = normalizeBranchForRole(raw.branch, role, defaultBranch);
    const type = normalizeTransactionType(raw.type);
    const amountNum = cleanCurrencyAmount(raw.amount);
    const partyName = String(raw.partyName ?? '')
      .trim()
      .slice(0, SCHEMA_LIMITS.MAX_PARTY_NAME);
    const category = normalizeCategory(raw.category);
    const paymentMode = normalizePaymentMode(raw.paymentMode);
    const date = normalizeDateString(raw.date, todayISO);
    const voucherNo = String(raw.voucherNo ?? '')
      .trim()
      .slice(0, SCHEMA_LIMITS.MAX_VOUCHER_NO);
    const notes = String(raw.notes ?? '')
      .trim()
      .slice(0, SCHEMA_LIMITS.MAX_NOTES);
    const sourceSheet = String(raw.sourceSheet ?? 'Sheet1').trim().slice(0, 60) || 'Sheet1';
    const sourceRow =
      typeof raw.sourceRow === 'number' && Number.isInteger(raw.sourceRow) && raw.sourceRow > 0
        ? raw.sourceRow
        : null;
    const confidence: ImportConfidence =
      raw.confidence === 'high' || raw.confidence === 'medium' || raw.confidence === 'low'
        ? raw.confidence
        : 'medium';

    const input: TransactionInput = {
      branch,
      type,
      amount: amountNum > 0 ? String(amountNum) : '',
      partyName: partyName || 'Unspecified Entry',
      category,
      paymentMode,
      date,
      voucherNo,
      notes,
    };

    const validation = validateTransactionInput(input);
    const validationError = validation.valid
      ? null
      : Object.values(validation.errors)[0] || 'Incomplete entry';

    const sig = buildDuplicateSignature({
      branch,
      date,
      type,
      amount: amountNum,
      partyName: input.partyName,
      voucherNo,
    });

    let isDuplicate = false;
    let duplicateReason: string | null = null;

    if (
      amountNum > 0 &&
      (existingPrimary.has(sig.primary) || (sig.voucherKey && existingVoucher.has(sig.voucherKey)))
    ) {
      isDuplicate = true;
      duplicateReason = 'Matches an existing ledger record';
    } else if (amountNum > 0 && seenInBatch.has(sig.primary)) {
      isDuplicate = true;
      duplicateReason = 'Duplicate row inside this workbook';
    }

    if (amountNum > 0) {
      seenInBatch.add(sig.primary);
    }

    return {
      draftId: `import-draft-${idx}-${Date.now()}`,
      selected: validation.valid && !isDuplicate,
      branch,
      type,
      amount: amountNum > 0 ? String(amountNum) : '',
      partyName: input.partyName,
      category,
      paymentMode,
      date,
      voucherNo,
      notes,
      sourceSheet,
      sourceRow,
      confidence,
      periodTag: classifyRecordPeriod(date, todayISO),
      isDuplicate,
      duplicateReason,
      validationError,
    };
  });
}

export function validateImportFileMeta(fileName: string, sizeBytes: number): string | null {
  const lower = fileName.trim().toLowerCase();
  if (!lower) return 'Please choose a spreadsheet file.';
  if (lower.endsWith('.xls')) {
    return 'Legacy .xls files are not supported directly. Please save the file as .xlsx or .csv in Excel and upload again.';
  }
  const hasAllowedExt = EXCEL_IMPORT_LIMITS.ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasAllowedExt) {
    return 'Unsupported file format. Upload an Excel (.xlsx) or CSV (.csv) workbook.';
  }
  if (sizeBytes <= 0) {
    return 'The selected file is empty.';
  }
  if (sizeBytes > EXCEL_IMPORT_LIMITS.MAX_FILE_BYTES) {
    return 'File exceeds the 5 MB limit. Split very large workbooks into smaller monthly files.';
  }
  return null;
}

export function draftToTransactionInput(draft: ImportedTransactionDraft): TransactionInput {
  return {
    branch: draft.branch,
    type: draft.type,
    amount: draft.amount,
    partyName: draft.partyName,
    category: draft.category,
    paymentMode: draft.paymentMode,
    date: draft.date,
    voucherNo: draft.voucherNo,
    notes: draft.notes,
  };
}
