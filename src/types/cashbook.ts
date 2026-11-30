export type BranchId = 'dhaka' | 'chittagong';
export type BranchScope = 'all' | BranchId;
export type UserRole = 'boss' | 'dhaka_staff' | 'chittagong_staff';
export type TransactionType = 'income' | 'expense';

export const BRANCHES: { id: BranchId; label: string; shortLabel: string; city: string }[] = [
  { id: 'dhaka', label: 'Dhaka Office', shortLabel: 'Dhaka', city: 'Dhaka' },
  { id: 'chittagong', label: 'Chittagong Office', shortLabel: 'Chittagong', city: 'Chittagong' },
];

export const TRANSACTION_CATEGORIES = [
  'Shipper Payment',
  'Head Office Fund Transfer',
  'Office Rent',
  'Staff Salary/Conveyance',
  'Electricity/Internet Bills',
  'Port/Courier/Misc Expense',
  'Other',
] as const;

export type TransactionCategory = (typeof TRANSACTION_CATEGORIES)[number];

export const PAYMENT_MODES = [
  'Cash',
  'Bank Transfer',
  'bKash/Nagad',
  'Cheque',
] as const;

export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  boss: 'Boss / Super Admin',
  dhaka_staff: 'Dhaka Office Staff',
  chittagong_staff: 'Chittagong Office Staff',
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  boss: 'Full visibility across Dhaka and Chittagong offices, combined analytics, deletions, and staff access management.',
  dhaka_staff: 'Can add, view, and edit transactions strictly within the Dhaka Office ledger.',
  chittagong_staff: 'Can add, view, and edit transactions strictly within the Chittagong Office ledger.',
};

// Schema limits synced verbatim with firebase-blueprint.json
export const SCHEMA_LIMITS = {
  MAX_AMOUNT: 1_000_000_000,
  MAX_PARTY_NAME: 160,
  MAX_VOUCHER_NO: 60,
  MAX_NOTES: 500,
  MAX_DISPLAY_NAME: 120,
  MAX_EMAIL: 200,
  DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  EMAIL_PATTERN: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
} as const;

export interface CashTransaction {
  id: string;
  branch: BranchId;
  type: TransactionType;
  amount: number;
  partyName: string;
  category: TransactionCategory;
  paymentMode: PaymentMode;
  date: string; // YYYY-MM-DD
  voucherNo: string;
  notes: string;
  createdByUid: string;
  createdByName: string;
  updatedByUid: string;
  updatedByName: string;
  createdAtMs: number;
  updatedAtMs: number;
  pendingSync?: boolean;
}

export interface TransactionInput {
  branch: BranchId;
  type: TransactionType;
  amount: number | string;
  partyName: string;
  category: TransactionCategory;
  paymentMode: PaymentMode;
  date: string;
  voucherNo: string;
  notes: string;
}

export interface AuthorizedUserRecord {
  id: string; // normalized emailKey
  email: string;
  displayName: string;
  role: UserRole;
  addedByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface LedgerFilters {
  branch: BranchScope;
  search: string;
  type: 'all' | TransactionType;
  category: 'all' | TransactionCategory;
  paymentMode: 'all' | PaymentMode;
  dateFrom: string;
  dateTo: string;
}

export type AppView = 'dashboard' | 'ledger' | 'import' | 'access';
