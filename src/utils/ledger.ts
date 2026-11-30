import {
  BRANCHES,
  PAYMENT_MODES,
  SCHEMA_LIMITS,
  TRANSACTION_CATEGORIES,
  type AuthorizedUserRecord,
  type BranchId,
  type BranchScope,
  type CashTransaction,
  type LedgerFilters,
  type PaymentMode,
  type TransactionCategory,
  type TransactionInput,
  type TransactionType,
  type UserRole,
} from '../types/cashbook';

export function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export function getBranchLabel(branch: BranchId): string {
  return BRANCHES.find((b) => b.id === branch)?.label ?? branch;
}

export function getScopeLabel(scope: BranchScope): string {
  if (scope === 'all') return 'All Offices Combined';
  return getBranchLabel(scope);
}

export function canUserAccessBranch(role: UserRole | null, branch: BranchId): boolean {
  if (!role) return false;
  if (role === 'boss') return true;
  if (role === 'dhaka_staff') return branch === 'dhaka';
  if (role === 'chittagong_staff') return branch === 'chittagong';
  return false;
}

export function getDefaultBranchForRole(role: UserRole): BranchId {
  return role === 'chittagong_staff' ? 'chittagong' : 'dhaka';
}

export function getAllowedScopeForRole(role: UserRole): BranchScope {
  if (role === 'dhaka_staff') return 'dhaka';
  if (role === 'chittagong_staff') return 'chittagong';
  return 'all';
}

export function getTodayISO(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Format numeric amounts in Bangladeshi Taka (৳) using South Asian comma grouping (e.g. ৳12,45,000).
 */
export function formatBDT(
  amount: number,
  options?: { signed?: boolean; compact?: boolean; decimals?: boolean }
): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const signPrefix =
    safe < 0 ? '-' : options?.signed && safe > 0 ? '+' : '';

  if (options?.compact) {
    if (abs >= 10_000_000) {
      return `${signPrefix}৳${(abs / 10_000_000).toFixed(2)}Cr`;
    }
    if (abs >= 100_000) {
      return `${signPrefix}৳${(abs / 100_000).toFixed(2)}L`;
    }
    if (abs >= 1_000) {
      return `${signPrefix}৳${(abs / 1_000).toFixed(1)}K`;
    }
  }

  const hasFraction = Math.round(abs * 100) % 100 !== 0;
  const useDecimals = options?.decimals ?? hasFraction;

  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: useDecimals ? 2 : 0,
    maximumFractionDigits: useDecimals ? 2 : 0,
  }).format(abs);

  return `${signPrefix}৳${formatted}`;
}

export function formatShortDate(isoDate: string): string {
  if (!SCHEMA_LIMITS.DATE_PATTERN.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatTimestamp(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return 'Just now';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms));
}

export function formatTimeOnly(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return 'Just now';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms));
}

export interface BranchSummary {
  totalIncome: number;
  totalExpense: number;
  balance: number;
  transactionCount: number;
  incomeCount: number;
  expenseCount: number;
}

export function computeBranchSummary(
  transactions: CashTransaction[],
  scope: BranchScope
): BranchSummary {
  let totalIncome = 0;
  let totalExpense = 0;
  let incomeCount = 0;
  let expenseCount = 0;

  for (const tx of transactions) {
    if (scope !== 'all' && tx.branch !== scope) continue;
    if (tx.type === 'income') {
      totalIncome += tx.amount;
      incomeCount += 1;
    } else {
      totalExpense += tx.amount;
      expenseCount += 1;
    }
  }

  return {
    totalIncome,
    totalExpense,
    balance: totalIncome - totalExpense,
    transactionCount: incomeCount + expenseCount,
    incomeCount,
    expenseCount,
  };
}

export interface BranchComparisonPoint {
  branchId: BranchId;
  branch: string;
  income: number;
  expense: number;
  balance: number;
}

export function computeBranchComparisonData(
  transactions: CashTransaction[]
): BranchComparisonPoint[] {
  return BRANCHES.map((b) => {
    const summary = computeBranchSummary(transactions, b.id);
    return {
      branchId: b.id,
      branch: b.label,
      income: summary.totalIncome,
      expense: summary.totalExpense,
      balance: summary.balance,
    };
  });
}

export interface CategoryBreakdownPoint {
  category: TransactionCategory;
  amount: number;
  count: number;
  sharePercent: number;
}

export function computeCategoryBreakdown(
  transactions: CashTransaction[],
  scope: BranchScope,
  type: TransactionType
): CategoryBreakdownPoint[] {
  const totals = new Map<TransactionCategory, { amount: number; count: number }>();
  let grandTotal = 0;

  for (const tx of transactions) {
    if (scope !== 'all' && tx.branch !== scope) continue;
    if (tx.type !== type) continue;
    const prev = totals.get(tx.category) ?? { amount: 0, count: 0 };
    prev.amount += tx.amount;
    prev.count += 1;
    totals.set(tx.category, prev);
    grandTotal += tx.amount;
  }

  return Array.from(totals.entries())
    .map(([category, data]) => ({
      category,
      amount: data.amount,
      count: data.count,
      sharePercent: grandTotal > 0 ? Math.round((data.amount / grandTotal) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.amount - a.amount);
}

export function sortTransactionsNewestFirst(transactions: CashTransaction[]): CashTransaction[] {
  return [...transactions].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.createdAtMs - a.createdAtMs;
  });
}

export function filterTransactions(
  transactions: CashTransaction[],
  filters: LedgerFilters
): CashTransaction[] {
  const query = filters.search.trim().toLowerCase();

  const matched = transactions.filter((tx) => {
    if (filters.branch !== 'all' && tx.branch !== filters.branch) return false;
    if (filters.type !== 'all' && tx.type !== filters.type) return false;
    if (filters.category !== 'all' && tx.category !== filters.category) return false;
    if (filters.paymentMode !== 'all' && tx.paymentMode !== filters.paymentMode) return false;
    if (filters.dateFrom && tx.date < filters.dateFrom) return false;
    if (filters.dateTo && tx.date > filters.dateTo) return false;

    if (query) {
      const haystack = [
        tx.partyName,
        tx.category,
        tx.paymentMode,
        tx.voucherNo,
        tx.notes,
        tx.createdByName,
        getBranchLabel(tx.branch),
        String(tx.amount),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });

  return sortTransactionsNewestFirst(matched);
}

export type TransactionValidationErrors = Partial<Record<keyof TransactionInput, string>>;

export function validateTransactionInput(
  input: TransactionInput
): { valid: boolean; errors: TransactionValidationErrors; parsedAmount: number } {
  const errors: TransactionValidationErrors = {};

  if (input.branch !== 'dhaka' && input.branch !== 'chittagong') {
    errors.branch = 'Select a valid branch office.';
  }

  if (input.type !== 'income' && input.type !== 'expense') {
    errors.type = 'Select Money Received or Money Paid.';
  }

  const parsedAmount =
    typeof input.amount === 'number'
      ? input.amount
      : Number(String(input.amount).replace(/,/g, '').trim());

  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    errors.amount = 'Enter a valid BDT amount greater than 0.';
  } else if (parsedAmount > SCHEMA_LIMITS.MAX_AMOUNT) {
    errors.amount = `Amount cannot exceed ${formatBDT(SCHEMA_LIMITS.MAX_AMOUNT)}.`;
  }

  const trimmedParty = input.partyName.trim();
  if (trimmedParty.length < 1) {
    errors.partyName = 'Enter the shipper, client, vendor, or recipient name.';
  } else if (trimmedParty.length > SCHEMA_LIMITS.MAX_PARTY_NAME) {
    errors.partyName = `Must be ${SCHEMA_LIMITS.MAX_PARTY_NAME} characters or fewer.`;
  }

  if (!TRANSACTION_CATEGORIES.includes(input.category as TransactionCategory)) {
    errors.category = 'Select a valid category.';
  }

  if (!PAYMENT_MODES.includes(input.paymentMode as PaymentMode)) {
    errors.paymentMode = 'Select a valid payment mode.';
  }

  if (!SCHEMA_LIMITS.DATE_PATTERN.test(input.date.trim())) {
    errors.date = 'Select a valid transaction date (YYYY-MM-DD).';
  }

  if (input.voucherNo.trim().length > SCHEMA_LIMITS.MAX_VOUCHER_NO) {
    errors.voucherNo = `Voucher/Ref must be ${SCHEMA_LIMITS.MAX_VOUCHER_NO} characters or fewer.`;
  }

  if (input.notes.trim().length > SCHEMA_LIMITS.MAX_NOTES) {
    errors.notes = `Notes must be ${SCHEMA_LIMITS.MAX_NOTES} characters or fewer.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    parsedAmount: Number.isFinite(parsedAmount) ? Math.round(parsedAmount * 100) / 100 : 0,
  };
}

export const MAX_ADDITIONAL_ADMINS = 3;
export const MAX_TOTAL_ADMINS = 1 + MAX_ADDITIONAL_ADMINS; // Primary Founder Admin + up to 3 Co-Admins

export interface AdminDraftInput {
  email: string;
  displayName: string;
}

export interface AdminSeatSummary {
  admins: AuthorizedUserRecord[];
  staff: AuthorizedUserRecord[];
  totalAdmins: number;
  maxTotalAdmins: number;
  remainingAdminSlots: number;
}

export function isPrimaryAdminEmail(email: string, primaryEmail: string): boolean {
  return emailToKey(email) === emailToKey(primaryEmail);
}

export function getAdminSeatSummary(
  users: AuthorizedUserRecord[],
  primaryEmail: string,
  maxTotalAdmins: number = MAX_TOTAL_ADMINS
): AdminSeatSummary {
  const admins = users
    .filter((u) => u.role === 'boss')
    .sort((a, b) => {
      const aPrimary = isPrimaryAdminEmail(a.email, primaryEmail) ? 0 : 1;
      const bPrimary = isPrimaryAdminEmail(b.email, primaryEmail) ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return a.createdAtMs - b.createdAtMs || a.email.localeCompare(b.email);
    });
  const staff = users
    .filter((u) => u.role !== 'boss')
    .sort((a, b) => a.email.localeCompare(b.email));

  return {
    admins,
    staff,
    totalAdmins: admins.length,
    maxTotalAdmins,
    remainingAdminSlots: Math.max(0, maxTotalAdmins - admins.length),
  };
}

export interface ValidatedAdminEntry {
  normalizedEmail: string;
  emailKey: string;
  displayName: string;
  isPromotion: boolean;
}

export function validateAdminBatchInput(
  rows: AdminDraftInput[],
  existingUsers: AuthorizedUserRecord[],
  maxTotalAdmins: number = MAX_TOTAL_ADMINS
): { valid: boolean; error: string | null; entries: ValidatedAdminEntry[] } {
  const currentAdminKeys = new Set(
    existingUsers.filter((u) => u.role === 'boss').map((u) => emailToKey(u.email))
  );
  const existingByKey = new Map(existingUsers.map((u) => [emailToKey(u.email), u]));
  const remainingSlots = Math.max(0, maxTotalAdmins - currentAdminKeys.size);

  if (remainingSlots <= 0) {
    return {
      valid: false,
      error: `Maximum of ${maxTotalAdmins} admins reached. Demote or revoke a Co-Admin before adding another.`,
      entries: [],
    };
  }

  const seenKeys = new Set<string>();
  const entries: ValidatedAdminEntry[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const rawEmail = rows[i].email.trim();
    const rawName = rows[i].displayName.trim();

    if (!rawEmail && !rawName) {
      continue;
    }

    const rowLabel = `Admin ${i + 1}`;
    const check = validateAuthorizedUserInput(rawEmail, rawName, 'boss');
    if (!check.valid) {
      return {
        valid: false,
        error: `${rowLabel}: ${check.error}`,
        entries: [],
      };
    }

    const key = emailToKey(check.normalizedEmail);
    if (seenKeys.has(key)) {
      return {
        valid: false,
        error: `${rowLabel}: Duplicate email (${check.normalizedEmail}) entered more than once.`,
        entries: [],
      };
    }

    if (currentAdminKeys.has(key)) {
      return {
        valid: false,
        error: `${rowLabel}: ${check.normalizedEmail} is already an Admin.`,
        entries: [],
      };
    }

    seenKeys.add(key);
    const existing = existingByKey.get(key);
    entries.push({
      normalizedEmail: check.normalizedEmail,
      emailKey: key,
      displayName: rawName.slice(0, SCHEMA_LIMITS.MAX_DISPLAY_NAME),
      isPromotion: Boolean(existing && existing.role !== 'boss'),
    });
  }

  if (entries.length === 0) {
    return {
      valid: false,
      error: 'Enter at least one Google email address to add as Admin.',
      entries: [],
    };
  }

  if (entries.length > remainingSlots) {
    return {
      valid: false,
      error: `Only ${remainingSlots} admin ${remainingSlots === 1 ? 'slot' : 'slots'} remaining (maximum ${maxTotalAdmins} admins total).`,
      entries: [],
    };
  }

  return { valid: true, error: null, entries };
}

export function validateAuthorizedUserInput(
  email: string,
  displayName: string,
  role: UserRole
): { valid: boolean; error: string | null; normalizedEmail: string } {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) {
    return { valid: false, error: 'Email address is required.', normalizedEmail };
  }
  if (normalizedEmail.length > SCHEMA_LIMITS.MAX_EMAIL || !SCHEMA_LIMITS.EMAIL_PATTERN.test(normalizedEmail)) {
    return { valid: false, error: 'Enter a valid email address.', normalizedEmail };
  }
  if (displayName.trim().length > SCHEMA_LIMITS.MAX_DISPLAY_NAME) {
    return {
      valid: false,
      error: `Name must be ${SCHEMA_LIMITS.MAX_DISPLAY_NAME} characters or fewer.`,
      normalizedEmail,
    };
  }
  if (role !== 'boss' && role !== 'dhaka_staff' && role !== 'chittagong_staff') {
    return { valid: false, error: 'Select a valid user role.', normalizedEmail };
  }
  return { valid: true, error: null, normalizedEmail };
}

function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  // Neutralize spreadsheet formula injection on text cells
  const safe =
    typeof value === 'string' && /^[=+\-@]/.test(raw)
      ? `'${raw}`
      : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportTransactionsToCSV(transactions: CashTransaction[]): string {
  const headers = [
    'Date',
    'Branch',
    'Type',
    'Source / Paid To',
    'Category',
    'Payment Mode',
    'Voucher / Ref No.',
    'Income (BDT)',
    'Expense (BDT)',
    'Signed Amount (BDT)',
    'Notes',
    'Entered By',
    'Last Updated',
  ];

  const rows = sortTransactionsNewestFirst(transactions).map((tx) => {
    const income = tx.type === 'income' ? tx.amount : 0;
    const expense = tx.type === 'expense' ? tx.amount : 0;
    const signed = tx.type === 'income' ? tx.amount : -tx.amount;
    return [
      tx.date,
      getBranchLabel(tx.branch),
      tx.type === 'income' ? 'Money Received' : 'Money Paid',
      tx.partyName,
      tx.category,
      tx.paymentMode,
      tx.voucherNo,
      income,
      expense,
      signed,
      tx.notes,
      tx.createdByName,
      new Date(tx.updatedAtMs || tx.createdAtMs).toISOString(),
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  // UTF-8 BOM ensures Excel opens BDT & Unicode text cleanly
  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}`;
}
