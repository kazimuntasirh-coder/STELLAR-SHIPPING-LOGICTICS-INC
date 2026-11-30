import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUserAccessBranch,
  computeBranchComparisonData,
  computeBranchSummary,
  computeCategoryBreakdown,
  emailToKey,
  exportTransactionsToCSV,
  filterTransactions,
  formatBDT,
  getAdminSeatSummary,
  MAX_TOTAL_ADMINS,
  validateAdminBatchInput,
  validateAuthorizedUserInput,
  validateTransactionInput,
} from './ledger';
import type { AuthorizedUserRecord, CashTransaction } from '../types/cashbook';

const SAMPLE_TRANSACTIONS: CashTransaction[] = [
  {
    id: 'tx-1',
    branch: 'dhaka',
    type: 'income',
    amount: 500000,
    partyName: 'Head Office Treasury',
    category: 'Head Office Fund Transfer',
    paymentMode: 'Bank Transfer',
    date: '2026-11-25',
    voucherNo: 'HO-2026-01',
    notes: 'November working capital',
    createdByUid: 'u-boss',
    createdByName: 'Kazi Muntasir',
    updatedByUid: 'u-boss',
    updatedByName: 'Kazi Muntasir',
    createdAtMs: 1795500000000,
    updatedAtMs: 1795500000000,
  },
  {
    id: 'tx-2',
    branch: 'dhaka',
    type: 'expense',
    amount: 85000,
    partyName: 'Banani Commercial Tower',
    category: 'Office Rent',
    paymentMode: 'Cheque',
    date: '2026-11-26',
    voucherNo: 'DHK-RENT-11',
    notes: 'November Dhaka office rent',
    createdByUid: 'u-dhk',
    createdByName: 'Tariqul Islam',
    updatedByUid: 'u-dhk',
    updatedByName: 'Tariqul Islam',
    createdAtMs: 1795586400000,
    updatedAtMs: 1795586400000,
  },
  {
    id: 'tx-3',
    branch: 'chittagong',
    type: 'income',
    amount: 320000,
    partyName: 'Karnaphuli Maritime Shippers',
    category: 'Shipper Payment',
    paymentMode: 'Bank Transfer',
    date: '2026-11-27',
    voucherNo: 'CTG-SHP-88',
    notes: 'Container clearance settlement',
    createdByUid: 'u-ctg',
    createdByName: 'Farhana Akter',
    updatedByUid: 'u-ctg',
    updatedByName: 'Farhana Akter',
    createdAtMs: 1795672800000,
    updatedAtMs: 1795672800000,
  },
  {
    id: 'tx-4',
    branch: 'chittagong',
    type: 'expense',
    amount: 42500,
    partyName: 'Chittagong Port Clearing Agent',
    category: 'Port/Courier/Misc Expense',
    paymentMode: 'bKash/Nagad',
    date: '2026-11-28',
    voucherNo: 'CTG-PRT-19',
    notes: 'Jetty handling & courier fees',
    createdByUid: 'u-ctg',
    createdByName: 'Farhana Akter',
    updatedByUid: 'u-ctg',
    updatedByName: 'Farhana Akter',
    createdAtMs: 1795759200000,
    updatedAtMs: 1795759200000,
  },
];

test('formatBDT uses South Asian grouping and Taka sign', () => {
  assert.equal(formatBDT(1245000), '৳12,45,000');
  assert.equal(formatBDT(-45000), '-৳45,000');
  assert.equal(formatBDT(85000, { signed: true }), '+৳85,000');
  assert.equal(formatBDT(12500.5), '৳12,500.50');
  assert.equal(formatBDT(250000, { compact: true }), '৳2.50L');
});

test('computeBranchSummary calculates combined and branch-specific balances accurately', () => {
  const combined = computeBranchSummary(SAMPLE_TRANSACTIONS, 'all');
  assert.equal(combined.totalIncome, 820000);
  assert.equal(combined.totalExpense, 127500);
  assert.equal(combined.balance, 692500);
  assert.equal(combined.transactionCount, 4);

  const dhaka = computeBranchSummary(SAMPLE_TRANSACTIONS, 'dhaka');
  assert.equal(dhaka.totalIncome, 500000);
  assert.equal(dhaka.totalExpense, 85000);
  assert.equal(dhaka.balance, 415000);

  const ctg = computeBranchSummary(SAMPLE_TRANSACTIONS, 'chittagong');
  assert.equal(ctg.totalIncome, 320000);
  assert.equal(ctg.totalExpense, 42500);
  assert.equal(ctg.balance, 277500);
});

test('computeBranchComparisonData and computeCategoryBreakdown aggregate properly', () => {
  const comparison = computeBranchComparisonData(SAMPLE_TRANSACTIONS);
  assert.equal(comparison.length, 2);
  assert.equal(comparison[0].branchId, 'dhaka');
  assert.equal(comparison[0].balance, 415000);
  assert.equal(comparison[1].branchId, 'chittagong');
  assert.equal(comparison[1].balance, 277500);

  const expBreakdown = computeCategoryBreakdown(SAMPLE_TRANSACTIONS, 'all', 'expense');
  assert.equal(expBreakdown.length, 2);
  assert.equal(expBreakdown[0].category, 'Office Rent');
  assert.equal(expBreakdown[0].amount, 85000);
});

test('filterTransactions filters by branch, search, date range, and category', () => {
  const bySearch = filterTransactions(SAMPLE_TRANSACTIONS, {
    branch: 'all',
    search: 'karnaphuli',
    type: 'all',
    category: 'all',
    paymentMode: 'all',
    dateFrom: '',
    dateTo: '',
  });
  assert.equal(bySearch.length, 1);
  assert.equal(bySearch[0].id, 'tx-3');

  const byDateRange = filterTransactions(SAMPLE_TRANSACTIONS, {
    branch: 'all',
    search: '',
    type: 'all',
    category: 'all',
    paymentMode: 'all',
    dateFrom: '2026-11-26',
    dateTo: '2026-11-27',
  });
  assert.equal(byDateRange.length, 2);
  assert.equal(byDateRange[0].id, 'tx-3');
  assert.equal(byDateRange[1].id, 'tx-2');
});

test('validateTransactionInput rejects invalid payloads and accepts valid ones', () => {
  const invalid = validateTransactionInput({
    branch: 'dhaka',
    type: 'expense',
    amount: '',
    partyName: '   ',
    category: 'Office Rent',
    paymentMode: 'Cash',
    date: 'not-a-date',
    voucherNo: 'x'.repeat(65),
    notes: 'y'.repeat(505),
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.amount);
  assert.ok(invalid.errors.partyName);
  assert.ok(invalid.errors.date);
  assert.ok(invalid.errors.voucherNo);
  assert.ok(invalid.errors.notes);

  const valid = validateTransactionInput({
    branch: 'chittagong',
    type: 'income',
    amount: '150,000',
    partyName: 'Meghna Shipping Lines',
    category: 'Shipper Payment',
    paymentMode: 'Bank Transfer',
    date: '2026-11-29',
    voucherNo: 'VCH-2026-099',
    notes: 'Freight invoice settled',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.parsedAmount, 150000);
});

test('RBAC helper functions and authorized user validation enforce strict roles', () => {
  assert.equal(canUserAccessBranch('boss', 'dhaka'), true);
  assert.equal(canUserAccessBranch('boss', 'chittagong'), true);
  assert.equal(canUserAccessBranch('dhaka_staff', 'dhaka'), true);
  assert.equal(canUserAccessBranch('dhaka_staff', 'chittagong'), false);
  assert.equal(canUserAccessBranch('chittagong_staff', 'chittagong'), true);
  assert.equal(canUserAccessBranch('chittagong_staff', 'dhaka'), false);
  assert.equal(emailToKey('Admin@Company.BD'), 'admin_company_bd');

  assert.equal(validateAuthorizedUserInput('bad-email', 'Test', 'dhaka_staff').valid, false);
  assert.equal(validateAuthorizedUserInput('staff@dhaka.com', 'Rashed', 'dhaka_staff').valid, true);
});

test('exportTransactionsToCSV outputs BOM, headers, escaped values, and formula-safe text', () => {
  const csv = exportTransactionsToCSV([
    {
      ...SAMPLE_TRANSACTIONS[0],
      partyName: '=CMD("danger"), "Quoted"',
    },
  ]);
  assert.ok(csv.startsWith('\uFEFFDate,Branch,Type,'));
  assert.ok(csv.includes('"\'=CMD(""danger""), ""Quoted"""'));
  assert.ok(csv.includes('Dhaka Office,Money Received'));
});

test('Multi-admin seat summary and batch validation support adding 2-3 Co-Admins safely', () => {
  const existingUsers: AuthorizedUserRecord[] = [
    {
      id: 'kazimuntasirh_gmail_com',
      email: 'kazimuntasirh@gmail.com',
      displayName: 'Kazi Muntasir',
      role: 'boss',
      addedByUid: 'u-boss',
      createdAtMs: 1000,
      updatedAtMs: 1000,
    },
    {
      id: 'tariqul_dhaka_stellarshipping_com',
      email: 'tariqul.dhaka@stellarshipping.com',
      displayName: 'Tariqul Islam',
      role: 'dhaka_staff',
      addedByUid: 'u-boss',
      createdAtMs: 2000,
      updatedAtMs: 2000,
    },
  ];

  const summary = getAdminSeatSummary(existingUsers, 'kazimuntasirh@gmail.com');
  assert.equal(summary.totalAdmins, 1);
  assert.equal(summary.maxTotalAdmins, MAX_TOTAL_ADMINS);
  assert.equal(summary.remainingAdminSlots, 3);
  assert.equal(summary.staff.length, 1);

  // Batch of 3 new/promoted admins succeeds
  const validBatch = validateAdminBatchInput(
    [
      { email: 'director.ops@stellarshipping.com', displayName: 'Nadia Rahman' },
      { email: 'finance.head@stellarshipping.com', displayName: 'Imran Hossain' },
      { email: 'tariqul.dhaka@stellarshipping.com', displayName: 'Tariqul Islam' },
    ],
    existingUsers
  );
  assert.equal(validBatch.valid, true);
  assert.equal(validBatch.entries.length, 3);
  assert.equal(validBatch.entries[0].isPromotion, false);
  assert.equal(validBatch.entries[2].isPromotion, true);

  // Duplicate email within same batch fails
  const dupBatch = validateAdminBatchInput(
    [
      { email: 'ops@stellarshipping.com', displayName: 'One' },
      { email: 'OPS@stellarshipping.com', displayName: 'Two' },
    ],
    existingUsers
  );
  assert.equal(dupBatch.valid, false);
  assert.match(dupBatch.error || '', /Duplicate email/i);

  // Already an admin fails
  const existingBossBatch = validateAdminBatchInput(
    [{ email: 'kazimuntasirh@gmail.com', displayName: 'Boss' }],
    existingUsers
  );
  assert.equal(existingBossBatch.valid, false);
  assert.match(existingBossBatch.error || '', /already an Admin/i);

  // Exceeding remaining slots fails
  const overflowBatch = validateAdminBatchInput(
    [
      { email: 'a1@stellarshipping.com', displayName: 'A1' },
      { email: 'a2@stellarshipping.com', displayName: 'A2' },
      { email: 'a3@stellarshipping.com', displayName: 'A3' },
      { email: 'a4@stellarshipping.com', displayName: 'A4' },
    ],
    existingUsers
  );
  assert.equal(overflowBatch.valid, false);
  assert.match(overflowBatch.error || '', /Only 3 admin slots remaining/i);

  // Empty batch fails
  const emptyBatch = validateAdminBatchInput(
    [
      { email: '   ', displayName: '' },
      { email: '', displayName: '' },
    ],
    existingUsers
  );
  assert.equal(emptyBatch.valid, false);
});
