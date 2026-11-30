import assert from 'node:assert/strict';
import test from 'node:test';
import type { CashTransaction } from '../types/cashbook';
import {
  annotateImportedRecords,
  classifyRecordPeriod,
  cleanCurrencyAmount,
  normalizeBranchForRole,
  normalizeCategory,
  normalizeDateString,
  normalizePaymentMode,
  parseCsvText,
  validateImportFileMeta,
} from './excelImport';

const EXISTING_TX: CashTransaction[] = [
  {
    id: 'tx-existing-1',
    branch: 'dhaka',
    type: 'income',
    amount: 450000,
    partyName: 'Apex Knitwear Ltd.',
    category: 'Shipper Payment',
    paymentMode: 'Bank Transfer',
    date: '2026-02-14',
    voucherNo: 'DHK-RCV-101',
    notes: 'Existing receipt',
    createdByUid: 'u1',
    createdByName: 'Kazi Muntasir',
    updatedByUid: 'u1',
    updatedByName: 'Kazi Muntasir',
    createdAtMs: 1771000000000,
    updatedAtMs: 1771000000000,
  },
];

test('parseCsvText handles BOM, quoted commas, and escaped quotes', () => {
  const csv = '\uFEFFDate,Party,Amount,Notes\r\n2026-02-15,"Apex, Ltd.","৳45,000","Paid ""urgent"" bill"\n\n2026-02-16,DESCO,12500,Electric';
  const rows = parseCsvText(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], ['Date', 'Party', 'Amount', 'Notes']);
  assert.deepEqual(rows[1], ['2026-02-15', 'Apex, Ltd.', '৳45,000', 'Paid "urgent" bill']);
  assert.deepEqual(rows[2], ['2026-02-16', 'DESCO', '12500', 'Electric']);
});

test('cleanCurrencyAmount parses BDT symbols, commas, Bengali numerals, and negative formatting', () => {
  assert.equal(cleanCurrencyAmount('৳ 1,25,000/-'), 125000);
  assert.equal(cleanCurrencyAmount('BDT 48,500.50'), 48500.5);
  assert.equal(cleanCurrencyAmount('Tk. (9,250)'), 9250);
  assert.equal(cleanCurrencyAmount('৳৪৫,০০০'), 45000);
  assert.equal(cleanCurrencyAmount('invalid'), 0);
});

test('normalizeDateString converts ISO, DD/MM/YYYY, text dates, and Excel serials', () => {
  assert.equal(normalizeDateString('2026-02-18', '2026-02-20'), '2026-02-18');
  assert.equal(normalizeDateString('14/02/2026', '2026-02-20'), '2026-02-14');
  assert.equal(normalizeDateString('05-Jan-2026', '2026-02-20'), '2026-01-05');
  assert.equal(normalizeDateString('Feb 19, 2026', '2026-02-20'), '2026-02-19');
  // Excel serial 46067 corresponds to 2026-02-14
  assert.equal(normalizeDateString(46067, '2026-02-20'), '2026-02-14');
  assert.equal(normalizeDateString('not-a-date', '2026-02-20'), '2026-02-20');
});

test('normalizeCategory and normalizePaymentMode map real-world spreadsheet wording', () => {
  assert.equal(normalizeCategory('DESCO Electricity Bill'), 'Electricity/Internet Bills');
  assert.equal(normalizeCategory('Freight Shipper Collection'), 'Shipper Payment');
  assert.equal(normalizeCategory('Staff Conveyance & TA/DA'), 'Staff Salary/Conveyance');
  assert.equal(normalizeCategory('Opening Balance Top-up'), 'Head Office Fund Transfer');
  assert.equal(normalizeCategory('Customs C&F Clearance'), 'Port/Courier/Misc Expense');
  assert.equal(normalizePaymentMode('bKash Merchant'), 'bKash/Nagad');
  assert.equal(normalizePaymentMode('BRAC Bank BEFTN'), 'Bank Transfer');
  assert.equal(normalizePaymentMode('Chq #441'), 'Cheque');
  assert.equal(normalizePaymentMode('Petty Cash'), 'Cash');
});

test('normalizeBranchForRole strictly locks branch staff to their own office', () => {
  assert.equal(normalizeBranchForRole('Chittagong', 'dhaka_staff', 'dhaka'), 'dhaka');
  assert.equal(normalizeBranchForRole('Dhaka', 'chittagong_staff', 'chittagong'), 'chittagong');
  assert.equal(normalizeBranchForRole('Chattogram Agrabad', 'boss', 'dhaka'), 'chittagong');
  assert.equal(normalizeBranchForRole('Motijheel HQ', 'boss', 'chittagong'), 'dhaka');
  assert.equal(normalizeBranchForRole('', 'boss', 'chittagong'), 'chittagong');
});

test('classifyRecordPeriod separates today, recent day-to-day, and historical records', () => {
  assert.equal(classifyRecordPeriod('2026-02-20', '2026-02-20'), 'today');
  assert.equal(classifyRecordPeriod('2026-02-16', '2026-02-20'), 'recent');
  assert.equal(classifyRecordPeriod('2026-01-10', '2026-02-20'), 'historical');
});

test('annotateImportedRecords detects duplicates against existing ledger and enforces schema & RBAC', () => {
  const drafts = annotateImportedRecords(
    [
      {
        branch: 'Dhaka',
        type: 'Received',
        amount: '৳450,000',
        partyName: 'Apex Knitwear Ltd.',
        category: 'Shipper Payment',
        paymentMode: 'Bank Transfer',
        date: '14/02/2026',
        voucherNo: 'DHK-RCV-101',
        notes: 'Duplicate from previous month export',
        sourceSheet: 'Dhaka Feb',
        sourceRow: 2,
        confidence: 'high',
      },
      {
        branch: 'Chittagong',
        type: 'Paid',
        amount: '18,500 BDT',
        partyName: 'Chittagong Port Authority',
        category: 'Port Clearance',
        paymentMode: 'Cash',
        date: '2026-01-08',
        voucherNo: 'CTG-EXP-011',
        notes: 'Historical jetty fee',
        sourceSheet: 'CTG History',
        sourceRow: 5,
        confidence: 'high',
      },
    ],
    EXISTING_TX,
    'boss',
    'dhaka',
    '2026-02-20'
  );

  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].isDuplicate, true);
  assert.equal(drafts[0].selected, false);
  assert.equal(drafts[1].isDuplicate, false);
  assert.equal(drafts[1].selected, true);
  assert.equal(drafts[1].branch, 'chittagong');
  assert.equal(drafts[1].category, 'Port/Courier/Misc Expense');
  assert.equal(drafts[1].periodTag, 'historical');

  // Verify Dhaka staff cannot import Chittagong rows
  const dhakaDrafts = annotateImportedRecords(
    [{ branch: 'Chittagong', type: 'expense', amount: 5000, partyName: 'Courier', date: '2026-02-20' }],
    [],
    'dhaka_staff',
    'dhaka',
    '2026-02-20'
  );
  assert.equal(dhakaDrafts[0].branch, 'dhaka');
});

test('validateImportFileMeta rejects legacy .xls, oversized files, and empty files', () => {
  assert.equal(validateImportFileMeta('cashbook.xlsx', 1024), null);
  assert.equal(validateImportFileMeta('ledger.csv', 512), null);
  assert.match(validateImportFileMeta('old.xls', 1024) || '', /\.xlsx or \.csv/);
  assert.match(validateImportFileMeta('doc.pdf', 1024) || '', /Unsupported file format/);
  assert.match(validateImportFileMeta('huge.xlsx', 8 * 1024 * 1024) || '', /5 MB limit/);
  assert.match(validateImportFileMeta('empty.xlsx', 0) || '', /empty/);
});
