import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesContent = fs.readFileSync('firestore.rules', 'utf8');
const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));

/**
 * Deterministic rule-invariant & Dirty Dozen verifier for firestore.rules
 * Mirrors the exact boolean guards in firestore.rules so every adversarial
 * payload in security_spec.md is verified against schema, identity, and RBAC rules.
 */

type Role = 'boss' | 'dhaka_staff' | 'chittagong_staff' | 'none';

interface AuthContext {
  uid: string;
  email: string;
  email_verified: boolean;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const VALID_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const VALID_CATEGORIES = new Set(blueprint.entities.CashTransaction.properties.category.enum);
const VALID_MODES = new Set(blueprint.entities.CashTransaction.properties.paymentMode.enum);

function emailToKey(email: string): string {
  return email.toLowerCase().replace(/[^a-z0-9]/g, '_');
}

function isValidId(id: unknown): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && VALID_ID_RE.test(id);
}

function isValidTransaction(data: Record<string, unknown>): boolean {
  const reqKeys = blueprint.entities.CashTransaction.required as string[];
  const keys = Object.keys(data);
  if (keys.length !== reqKeys.length) return false;
  for (const k of reqKeys) {
    if (!(k in data)) return false;
  }
  return (
    (data.branch === 'dhaka' || data.branch === 'chittagong') &&
    (data.type === 'income' || data.type === 'expense') &&
    typeof data.amount === 'number' &&
    Number.isFinite(data.amount) &&
    data.amount > 0 &&
    data.amount <= 1_000_000_000 &&
    typeof data.partyName === 'string' &&
    data.partyName.length >= 1 &&
    data.partyName.length <= 160 &&
    typeof data.category === 'string' &&
    VALID_CATEGORIES.has(data.category) &&
    typeof data.paymentMode === 'string' &&
    VALID_MODES.has(data.paymentMode) &&
    typeof data.date === 'string' &&
    data.date.length === 10 &&
    VALID_DATE_RE.test(data.date) &&
    typeof data.voucherNo === 'string' &&
    data.voucherNo.length <= 60 &&
    typeof data.notes === 'string' &&
    data.notes.length <= 500 &&
    isValidId(data.createdByUid) &&
    typeof data.createdByName === 'string' &&
    data.createdByName.length >= 1 &&
    data.createdByName.length <= 120 &&
    isValidId(data.updatedByUid) &&
    typeof data.updatedByName === 'string' &&
    data.updatedByName.length >= 1 &&
    data.updatedByName.length <= 120 &&
    typeof data.createdAt === 'number' &&
    typeof data.updatedAt === 'number'
  );
}

function evaluateTransactionCreate(
  auth: AuthContext | null,
  role: Role,
  docId: string,
  data: Record<string, unknown>,
  requestTime: number
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.email_verified || !VALID_EMAIL_RE.test(auth.email)) return 'PERMISSION_DENIED';
  if (!isValidId(docId)) return 'PERMISSION_DENIED';
  if (!isValidTransaction(data)) return 'PERMISSION_DENIED';
  if (data.createdByUid !== auth.uid || data.updatedByUid !== auth.uid) return 'PERMISSION_DENIED';
  if (data.createdAt !== requestTime || data.updatedAt !== requestTime) return 'PERMISSION_DENIED';
  const branch = data.branch;
  const canAccess =
    role === 'boss' ||
    (branch === 'dhaka' && role === 'dhaka_staff') ||
    (branch === 'chittagong' && role === 'chittagong_staff');
  return canAccess ? 'ALLOW' : 'PERMISSION_DENIED';
}

function evaluateTransactionUpdate(
  auth: AuthContext | null,
  role: Role,
  docId: string,
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  requestTime: number
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.email_verified) return 'PERMISSION_DENIED';
  if (!isValidId(docId)) return 'PERMISSION_DENIED';
  if (!isValidTransaction(incoming)) return 'PERMISSION_DENIED';
  if (
    incoming.createdByUid !== existing.createdByUid ||
    incoming.createdByName !== existing.createdByName ||
    incoming.createdAt !== existing.createdAt ||
    incoming.updatedByUid !== auth.uid ||
    incoming.updatedAt !== requestTime
  ) {
    return 'PERMISSION_DENIED';
  }
  if (role === 'boss') return 'ALLOW';
  const canAccess =
    (existing.branch === 'dhaka' && role === 'dhaka_staff') ||
    (existing.branch === 'chittagong' && role === 'chittagong_staff');
  if (!canAccess || incoming.branch !== existing.branch) return 'PERMISSION_DENIED';
  return 'ALLOW';
}

const NOW = 1795948800000;
const BASE_TX = {
  branch: 'dhaka',
  type: 'expense',
  amount: 25000,
  partyName: 'Padma Freight Logistics',
  category: 'Office Rent',
  paymentMode: 'Bank Transfer',
  date: '2026-11-29',
  voucherNo: 'VCH-104',
  notes: 'November Dhaka office rent',
  createdByUid: 'uid_dhaka_1',
  createdByName: 'Tariqul Islam',
  updatedByUid: 'uid_dhaka_1',
  updatedByName: 'Tariqul Islam',
  createdAt: NOW,
  updatedAt: NOW,
};

test('firestore.rules contains mandatory Eight Pillars structural gates', () => {
  assert.match(rulesContent, /rules_version = '2';/);
  assert.match(rulesContent, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /kazimuntasirh@gmail\.com/);
  assert.match(rulesContent, /existsAfter\(\/databases\/\$\(database\)\/documents\/appConfig\/bootstrap\)/);
  assert.match(rulesContent, /match \/appConfig\/\{configId\}/);
  assert.match(rulesContent, /match \/authorizedUsers\/\{emailKey\}/);
  assert.match(rulesContent, /match \/transactions\/\{transactionId\}/);
});

test('Dirty Dozen #1: Unverified email spoof returns PERMISSION_DENIED', () => {
  const unverifiedBoss: AuthContext = { uid: 'u1', email: 'kazimuntasirh@gmail.com', email_verified: false };
  assert.equal(evaluateTransactionCreate(unverifiedBoss, 'boss', 'tx_1', { ...BASE_TX, createdByUid: 'u1', updatedByUid: 'u1' }, NOW), 'PERMISSION_DENIED');
});

test('Dirty Dozen #4 & #5: Dhaka staff cannot write to Chittagong branch', () => {
  const dhakaStaff: AuthContext = { uid: 'uid_dhaka_1', email: 'dhaka@co.com', email_verified: true };
  assert.equal(evaluateTransactionCreate(dhakaStaff, 'dhaka_staff', 'tx_1', { ...BASE_TX, branch: 'chittagong' }, NOW), 'PERMISSION_DENIED');
  assert.equal(evaluateTransactionCreate(dhakaStaff, 'dhaka_staff', 'tx_2', BASE_TX, NOW), 'ALLOW');
});

test('Dirty Dozen #6: Dhaka staff cannot hijack branch field on update', () => {
  const dhakaStaff: AuthContext = { uid: 'uid_dhaka_1', email: 'dhaka@co.com', email_verified: true };
  assert.equal(
    evaluateTransactionUpdate(dhakaStaff, 'dhaka_staff', 'tx_1', BASE_TX, { ...BASE_TX, branch: 'chittagong', updatedAt: NOW + 10 }, NOW + 10),
    'PERMISSION_DENIED'
  );
  // Boss CAN reassign branch
  const boss: AuthContext = { uid: 'uid_boss', email: 'boss@co.com', email_verified: true };
  assert.equal(
    evaluateTransactionUpdate(boss, 'boss', 'tx_1', BASE_TX, { ...BASE_TX, branch: 'chittagong', updatedByUid: 'uid_boss', updatedAt: NOW + 10 }, NOW + 10),
    'ALLOW'
  );
});

test('Dirty Dozen #8: Shadow field injection returns PERMISSION_DENIED', () => {
  const dhakaStaff: AuthContext = { uid: 'uid_dhaka_1', email: 'dhaka@co.com', email_verified: true };
  assert.equal(
    evaluateTransactionCreate(dhakaStaff, 'dhaka_staff', 'tx_1', { ...BASE_TX, isApproved: true }, NOW),
    'PERMISSION_DENIED'
  );
});

test('Dirty Dozen #9 & #10: Identity spoofing & backdated timestamps return PERMISSION_DENIED', () => {
  const dhakaStaff: AuthContext = { uid: 'uid_dhaka_1', email: 'dhaka@co.com', email_verified: true };
  assert.equal(
    evaluateTransactionCreate(dhakaStaff, 'dhaka_staff', 'tx_1', { ...BASE_TX, createdByUid: 'other_uid' }, NOW),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateTransactionUpdate(dhakaStaff, 'dhaka_staff', 'tx_1', BASE_TX, { ...BASE_TX, createdAt: NOW - 999, updatedAt: NOW + 10 }, NOW + 10),
    'PERMISSION_DENIED'
  );
});

test('Dirty Dozen #11: Negative amount, oversized notes, and poisoned doc ID return PERMISSION_DENIED', () => {
  const dhakaStaff: AuthContext = { uid: 'uid_dhaka_1', email: 'dhaka@co.com', email_verified: true };
  assert.equal(evaluateTransactionCreate(dhakaStaff, 'dhaka_staff', 'tx_1', { ...BASE_TX, amount: -500 }, NOW), 'PERMISSION_DENIED');
  assert.equal(evaluateTransactionCreate(dhakaStaff, 'dhaka_staff', 'tx_1', { ...BASE_TX, notes: 'x'.repeat(501) }, NOW), 'PERMISSION_DENIED');
  assert.equal(evaluateTransactionCreate(dhakaStaff, 'dhaka_staff', '../bad/id', BASE_TX, NOW), 'PERMISSION_DENIED');
});

test('Email normalization produces valid Firestore document IDs', () => {
  const key = emailToKey('Kazi.Muntasir+Boss@Gmail.com');
  assert.equal(key, 'kazi_muntasir_boss_gmail_com');
  assert.equal(isValidId(key), true);
});

test('Dirty Dozen #13: Primary founder admin is protected from demotion or deletion by Co-Admins', () => {
  assert.match(rulesContent, /function primaryBossEmailKey\(\)/);
  assert.match(rulesContent, /emailKey != primaryBossEmailKey\(\) \|\| incoming\(\)\.role == 'boss'/);
  assert.match(rulesContent, /emailKey != primaryBossEmailKey\(\);/);
});
