import assert from 'node:assert/strict';
import test from 'node:test';
import type { CashTransaction } from '../types/cashbook';
import {
  buildCompactLedgerContext,
  classifyDocumentFile,
  validateDocumentUpload,
} from './aiTools';

const SAMPLE_TXS: CashTransaction[] = [
  {
    id: 't1',
    branch: 'dhaka',
    type: 'income',
    amount: 500000,
    partyName: 'Stellar Shipping Head Office',
    category: 'Head Office Fund Transfer',
    paymentMode: 'Bank Transfer',
    date: '2026-11-28',
    voucherNo: 'SSL-DHK-01',
    notes: 'Operating funds',
    createdByUid: 'u1',
    createdByName: 'Kazi Muntasir',
    updatedByUid: 'u1',
    updatedByName: 'Kazi Muntasir',
    createdAtMs: 1000,
    updatedAtMs: 1000,
  },
  {
    id: 't2',
    branch: 'dhaka',
    type: 'expense',
    amount: 12000,
    partyName: 'DESCO Utility',
    category: 'Electricity/Internet Bills',
    paymentMode: 'Cash',
    date: '2026-11-29',
    voucherNo: '',
    notes: 'Missing voucher cash bill',
    createdByUid: 'u2',
    createdByName: 'Tariqul Islam',
    updatedByUid: 'u2',
    updatedByName: 'Tariqul Islam',
    createdAtMs: 2000,
    updatedAtMs: 2000,
  },
  {
    id: 't3',
    branch: 'chittagong',
    type: 'expense',
    amount: 45000,
    partyName: 'Port Jetty Clearing',
    category: 'Port/Courier/Misc Expense',
    paymentMode: 'Cash',
    date: '2026-11-29',
    voucherNo: 'SSL-CTG-09',
    notes: 'BL clearance',
    createdByUid: 'u3',
    createdByName: 'Farhana Akter',
    updatedByUid: 'u3',
    updatedByName: 'Farhana Akter',
    createdAtMs: 3000,
    updatedAtMs: 3000,
  },
];

test('classifyDocumentFile identifies images, PDFs, Word docs, text, Excel, and CSV accurately', () => {
  assert.equal(classifyDocumentFile('receipt.jpg')?.kind, 'image');
  assert.equal(classifyDocumentFile('bkash_slip.PNG')?.mimeType, 'image/png');
  assert.equal(classifyDocumentFile('invoice_2026.webp')?.kind, 'image');
  assert.equal(classifyDocumentFile('bank_statement.pdf')?.kind, 'pdf');
  assert.equal(classifyDocumentFile('expense_memo.docx')?.kind, 'word');
  assert.equal(classifyDocumentFile('legacy_memo.doc')?.kind, 'word');
  assert.equal(classifyDocumentFile('daily_notes.txt')?.kind, 'text');
  assert.equal(classifyDocumentFile('cashbook.xlsx')?.kind, 'spreadsheet');
  assert.equal(classifyDocumentFile('ledger.csv')?.kind, 'spreadsheet');
  assert.equal(classifyDocumentFile('malware.exe'), null);
  assert.equal(classifyDocumentFile('archive.zip'), null);
});

test('validateDocumentUpload enforces size caps and supported extensions', () => {
  assert.equal(validateDocumentUpload('voucher.jpg', 2 * 1024 * 1024), null);
  assert.equal(validateDocumentUpload('statement.pdf', 9 * 1024 * 1024), null);
  assert.equal(validateDocumentUpload('memo.docx', 1024 * 1024), null);
  assert.equal(validateDocumentUpload('sheet.xlsx', 500 * 1024), null);

  assert.match(validateDocumentUpload('huge.pdf', 12 * 1024 * 1024) || '', /10 MB/);
  assert.match(validateDocumentUpload('huge.docx', 6 * 1024 * 1024) || '', /5 MB/);
  assert.match(validateDocumentUpload('old.xls', 1024) || '', /\.xlsx/);
  assert.match(validateDocumentUpload('script.html', 1024) || '', /Unsupported file type/);
  assert.match(validateDocumentUpload('empty.png', 0) || '', /empty/);
});

test('buildCompactLedgerContext scopes transactions and computes verified BDT summaries', () => {
  const allCtx = buildCompactLedgerContext(SAMPLE_TXS, 'all', true);
  assert.equal(allCtx.totalIncome, 500000);
  assert.equal(allCtx.totalExpense, 57000);
  assert.equal(allCtx.remainingBalance, 443000);
  assert.equal(allCtx.dhakaBalance, 488000);
  assert.equal(allCtx.chittagongBalance, -45000);
  assert.equal(allCtx.missingVoucherExpenseCount, 1);
  assert.equal(allCtx.transactions.length, 3);

  const dhakaOnly = buildCompactLedgerContext(SAMPLE_TXS, 'dhaka', false);
  assert.equal(dhakaOnly.totalTransactionCount, 2);
  assert.equal(dhakaOnly.remainingBalance, 488000);
  assert.equal(dhakaOnly.dhakaBalance, null);
  assert.equal(dhakaOnly.chittagongBalance, null);
});
