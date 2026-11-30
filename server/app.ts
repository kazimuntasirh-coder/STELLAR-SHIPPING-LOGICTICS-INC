import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';
import firebaseAppletConfig from '../firebase-applet-config.json';

const MAX_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MB for images / PDFs
const MAX_OFFICE_BYTES = 5 * 1024 * 1024; // 5 MB for spreadsheets / Word / text
const MAX_AUDIO_BYTES = 8 * 1024 * 1024; // 8 MB voice notes (~3-4 min of compressed audio)
const MAX_ROWS_PER_UPLOAD = 450;
const MAX_CELLS_PER_ROW = 24;
const MAX_CELL_TEXT = 180;
const MAX_DOC_TEXT_CHARS = 45_000;
const MAX_NOTE_TEXT_CHARS = 10_000;
const MAX_QUESTION_CHARS = 500;
const MAX_CONTEXT_ROWS = 180;
const MAX_CHAT_HISTORY_TURNS = 6;

/**
 * Gemini models served through Netlify AI Gateway (included free credits, no API key).
 * The first model is tried first; if it is rate limited, overloaded or unavailable the
 * request automatically falls back to the next model so AI tools keep working.
 */
const AI_MODEL_CHAIN = ['gemini-4-hydrogen', 'gemini-3.5-flash', 'gemini-flash-latest'] as const;
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface FirebaseAppletConfig {
  projectId: string;
}

function loadFirebaseProjectId(): string {
  const parsed = firebaseAppletConfig as FirebaseAppletConfig;
  if (!parsed.projectId) {
    throw new Error('Missing projectId in firebase-applet-config.json');
  }
  return parsed.projectId;
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

let cachedJwks: { keys: Map<string, JwkKey>; expiresAt: number } | null = null;

async function getFirebasePublicJwk(kid: string): Promise<JwkKey | null> {
  const now = Date.now();
  if (!cachedJwks || cachedJwks.expiresAt <= now) {
    const resp = await fetch(FIREBASE_JWKS_URL);
    if (!resp.ok) {
      throw new Error(`Failed to fetch Firebase signing keys (${resp.status})`);
    }
    const cacheControl = resp.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 21600) : 3600;
    const body = (await resp.json()) as { keys?: JwkKey[] };
    const map = new Map<string, JwkKey>();
    for (const k of body.keys || []) {
      if (k.kid) map.set(k.kid, k);
    }
    cachedJwks = { keys: map, expiresAt: now + maxAgeSec * 1000 };
  }
  return cachedJwks.keys.get(kid) || null;
}

function base64UrlDecode(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function verifyFirebaseIdToken(token: string): Promise<{ uid: string; email: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authorization token.');
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = JSON.parse(base64UrlDecode(headerSeg).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signing algorithm.');
  }

  const jwk = await getFirebasePublicJwk(header.kid);
  if (!jwk) {
    throw new Error('Unrecognized token signing key.');
  }

  const publicKey = crypto.createPublicKey({
    key: jwk as unknown as crypto.JsonWebKey,
    format: 'jwk',
  });
  const isSignatureValid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerSeg}.${payloadSeg}`),
    publicKey,
    base64UrlDecode(sigSeg)
  );
  if (!isSignatureValid) {
    throw new Error('Invalid token signature.');
  }

  const payload = JSON.parse(base64UrlDecode(payloadSeg).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    exp?: number;
    iat?: number;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== expectedIssuer) {
    throw new Error('Token project mismatch.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Session token has expired. Please refresh and sign in again.');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error('Token issued-at timestamp is invalid.');
  }
  if (!payload.sub || !payload.email || payload.email_verified !== true) {
    throw new Error('Verified Google account email is required.');
  }

  return { uid: payload.sub, email: payload.email.toLowerCase() };
}

// Netlify AI Gateway injects GEMINI_API_KEY + GOOGLE_GEMINI_BASE_URL at runtime, so the
// default constructor works with zero configuration. Locally, a GEMINI_API_KEY in .env is used.
let sharedAiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  if (!sharedAiClient) sharedAiClient = new GoogleGenAI({});
  return sharedAiClient;
}

async function requireAuthAndGemini(
  req: Request,
  res: Response
): Promise<{ user: { uid: string; email: string }; ai: GoogleGenAI } | null> {
  const authHeader = req.headers.authorization || '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!bearerMatch) {
    res.status(401).json({
      error:
        'Authentication required. Sign in with your authorized Google account to use AI tools.',
    });
    return null;
  }

  let user: { uid: string; email: string };
  try {
    user = await verifyFirebaseIdToken(bearerMatch[1].trim());
  } catch (authErr) {
    res.status(401).json({
      error: authErr instanceof Error ? authErr.message : 'Invalid authentication session.',
    });
    return null;
  }

  return { user, ai: getAiClient() };
}

function getAiErrorStatus(aiErr: unknown): number {
  const status = (aiErr as { status?: unknown })?.status;
  return typeof status === 'number' ? status : 500;
}

function isRetryableModelError(aiErr: unknown): boolean {
  const status = getAiErrorStatus(aiErr);
  const msg = aiErr instanceof Error ? aiErr.message : '';
  return (
    status === 404 ||
    status === 429 ||
    status >= 500 ||
    /quota|rate limit|overloaded|unavailable|not found|not supported/i.test(msg)
  );
}

/**
 * Runs a Gemini request against the model chain, falling back to the next model when
 * the current one is rate limited or temporarily unavailable.
 */
async function generateWithFallback(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'>
): Promise<GenerateContentResponse> {
  let lastErr: unknown = null;
  for (const model of AI_MODEL_CHAIN) {
    try {
      return await ai.models.generateContent({ ...params, model });
    } catch (aiErr) {
      lastErr = aiErr;
      if (!isRetryableModelError(aiErr)) break;
      console.warn(`AI model ${model} unavailable, trying next fallback model.`, aiErr);
    }
  }
  throw lastErr;
}

function describeAiError(contextLabel: string, aiErr: unknown): { status: number; error: string } {
  console.error(`${contextLabel} error:`, aiErr);
  const status = getAiErrorStatus(aiErr);
  const msg = aiErr instanceof Error ? aiErr.message : 'AI request failed.';

  if (status === 429 || /quota|rate limit/i.test(msg)) {
    return {
      status: 429,
      error: 'The free AI usage limit was reached for this minute. Please wait a few seconds and try again.',
    };
  }
  if (status === 400) {
    return {
      status: 400,
      error: `${contextLabel} could not process this input. Please check the content and try again.`,
    };
  }
  return { status: 502, error: `${contextLabel} failed: ${msg}` };
}

/**
 * AI calls can take longer than the platform's time-to-first-byte limit. Send headers right
 * away, keep the connection alive with JSON-safe whitespace, then write the final JSON body.
 * Errors that happen after headers are sent are reported via an `error` field.
 */
async function sendAiJson(
  res: Response,
  contextLabel: string,
  work: () => Promise<unknown>
): Promise<void> {
  res.status(200);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(' ');
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(' ');
  }, 5000);

  try {
    const result = await work();
    res.end(JSON.stringify(result));
  } catch (err) {
    const failure =
      err instanceof AiResponseError
        ? { status: err.status, error: err.message }
        : describeAiError(contextLabel, err);
    res.end(JSON.stringify({ error: failure.error, errorStatus: failure.status }));
  } finally {
    clearInterval(heartbeat);
  }
}

class AiResponseError extends Error {
  constructor(
    message: string,
    public status = 502
  ) {
    super(message);
  }
}

function parseAiJson<T>(response: GenerateContentResponse, emptyMessage: string): T {
  const rawText = response.text;
  if (!rawText) throw new AiResponseError(emptyMessage);
  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new AiResponseError('AI returned an unreadable response. Please try again.');
  }
}

function formatDateUTC(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function extractExcelCellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDateUTC(value);
  }
  if (typeof value === 'string') return value.trim().slice(0, MAX_CELL_TEXT);
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';

  if (typeof value === 'object') {
    if ('result' in value && value.result !== undefined) {
      return extractExcelCellText(value.result as ExcelJS.CellValue);
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('')
        .trim()
        .slice(0, MAX_CELL_TEXT);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim().slice(0, MAX_CELL_TEXT);
    }
    if ('hyperlink' in value && typeof value.hyperlink === 'string') {
      return value.hyperlink.trim().slice(0, MAX_CELL_TEXT);
    }
  }
  return '';
}

function parseCsvRows(csvText: string): string[][] {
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
      row.push(field.trim().slice(0, MAX_CELL_TEXT));
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field.trim().slice(0, MAX_CELL_TEXT));
      if (row.some((c) => c !== '')) rows.push(row.slice(0, MAX_CELLS_PER_ROW));
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim().slice(0, MAX_CELL_TEXT));
      if (row.some((c) => c !== '')) rows.push(row.slice(0, MAX_CELLS_PER_ROW));
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim().slice(0, MAX_CELL_TEXT));
  if (row.some((c) => c !== '')) rows.push(row.slice(0, MAX_CELLS_PER_ROW));
  return rows;
}

interface ParsedSheetData {
  sheetName: string;
  rows: { rowNumber: number; cells: string[] }[];
}

async function parseUploadedWorkbook(
  fileName: string,
  buffer: Buffer
): Promise<{ sheets: ParsedSheetData[]; totalRowsScanned: number; truncated: boolean }> {
  const lower = fileName.toLowerCase();
  const sheets: ParsedSheetData[] = [];
  let totalRowsScanned = 0;
  let truncated = false;

  if (lower.endsWith('.csv')) {
    const csvRows = parseCsvRows(buffer.toString('utf8'));
    const limited: { rowNumber: number; cells: string[] }[] = [];
    for (let i = 0; i < csvRows.length; i += 1) {
      if (totalRowsScanned >= MAX_ROWS_PER_UPLOAD) {
        truncated = true;
        break;
      }
      limited.push({ rowNumber: i + 1, cells: csvRows[i] });
      totalRowsScanned += 1;
    }
    if (limited.length > 0) {
      sheets.push({ sheetName: 'CSV Sheet', rows: limited });
    }
    return { sheets, totalRowsScanned, truncated };
  }

  const workbook = new ExcelJS.Workbook();
  const ab = new ArrayBuffer(buffer.byteLength);
  new Uint8Array(ab).set(buffer);
  await workbook.xlsx.load(ab);

  for (const worksheet of workbook.worksheets) {
    if (totalRowsScanned >= MAX_ROWS_PER_UPLOAD) {
      truncated = true;
      break;
    }
    const parsedRows: { rowNumber: number; cells: string[] }[] = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (totalRowsScanned >= MAX_ROWS_PER_UPLOAD) {
        truncated = true;
        return;
      }
      const cells: string[] = [];
      const colLimit = Math.min(row.cellCount, MAX_CELLS_PER_ROW);
      for (let c = 1; c <= colLimit; c += 1) {
        cells.push(extractExcelCellText(row.getCell(c).value));
      }
      while (cells.length > 0 && cells[cells.length - 1] === '') {
        cells.pop();
      }
      if (cells.some((v) => v !== '')) {
        parsedRows.push({ rowNumber, cells });
        totalRowsScanned += 1;
      }
    });
    if (parsedRows.length > 0) {
      sheets.push({
        sheetName: (worksheet.name || `Sheet ${sheets.length + 1}`).slice(0, 60),
        rows: parsedRows,
      });
    }
  }

  return { sheets, totalRowsScanned, truncated };
}

function buildSpreadsheetPromptText(sheets: ParsedSheetData[]): string {
  const blocks: string[] = [];
  for (const sheet of sheets) {
    const lines = sheet.rows.map(
      (r) => `Row ${r.rowNumber}: ${r.cells.map((c) => c.replace(/\s+/g, ' ')).join(' | ')}`
    );
    blocks.push(`=== SHEET: "${sheet.sheetName}" ===\n${lines.join('\n')}`);
  }
  return blocks.join('\n\n');
}

function extractReadableLegacyDocText(buffer: Buffer): string {
  // Best-effort printable text extraction for uncompressed legacy .doc files
  const utf8Runs = buffer
    .toString('latin1')
    .match(/[A-Za-z0-9.,:/\-+()৳$@#%&* \t\r\n]{6,}/g);
  if (!utf8Runs) return '';
  return utf8Runs
    .join('\n')
    .replace(/\s{3,}/g, '\n')
    .trim()
    .slice(0, MAX_DOC_TEXT_CHARS);
}

type ServerDocKind = 'image' | 'pdf' | 'word' | 'text' | 'spreadsheet';

function detectServerDocumentType(
  fileName: string,
  mimeHint?: string
): { kind: ServerDocKind; mimeType: string; maxBytes: number } | null {
  const lower = fileName.trim().toLowerCase();
  const hint = (mimeHint || '').trim().toLowerCase();

  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || hint === 'image/jpeg') {
    return { kind: 'image', mimeType: 'image/jpeg', maxBytes: MAX_MEDIA_BYTES };
  }
  if (lower.endsWith('.png') || hint === 'image/png') {
    return { kind: 'image', mimeType: 'image/png', maxBytes: MAX_MEDIA_BYTES };
  }
  if (lower.endsWith('.webp') || hint === 'image/webp') {
    return { kind: 'image', mimeType: 'image/webp', maxBytes: MAX_MEDIA_BYTES };
  }
  if (lower.endsWith('.pdf') || hint === 'application/pdf') {
    return { kind: 'pdf', mimeType: 'application/pdf', maxBytes: MAX_MEDIA_BYTES };
  }
  if (lower.endsWith('.docx')) {
    return {
      kind: 'word',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      maxBytes: MAX_OFFICE_BYTES,
    };
  }
  if (lower.endsWith('.doc')) {
    return { kind: 'word', mimeType: 'application/msword', maxBytes: MAX_OFFICE_BYTES };
  }
  if (lower.endsWith('.txt') || hint === 'text/plain') {
    return { kind: 'text', mimeType: 'text/plain', maxBytes: MAX_OFFICE_BYTES };
  }
  if (lower.endsWith('.xlsx')) {
    return {
      kind: 'spreadsheet',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      maxBytes: MAX_OFFICE_BYTES,
    };
  }
  if (lower.endsWith('.csv') || hint === 'text/csv') {
    return { kind: 'spreadsheet', mimeType: 'text/csv', maxBytes: MAX_OFFICE_BYTES };
  }
  return null;
}

const TRANSACTION_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description:
        'Concise 1-2 sentence summary of what document/content was analyzed, date ranges, and transactions recognized.',
    },
    warnings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'Brief notes about skipped non-transaction rows (such as Grand Total, Closing Balance, illegible text, or assumptions made).',
    },
    records: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          branch: {
            type: Type.STRING,
            enum: ['dhaka', 'chittagong'],
            description: 'Office branch for this transaction.',
          },
          type: {
            type: Type.STRING,
            enum: ['income', 'expense'],
            description:
              '"income" for Money Received / Credit / Inflow / Opening Fund Transfer; "expense" for Money Paid / Debit / Outflow / Bill / Receipt Paid.',
          },
          amount: {
            type: Type.NUMBER,
            description: 'Positive numeric transaction amount in BDT (Taka).',
          },
          partyName: {
            type: Type.STRING,
            description:
              'Source / Paid To name (shipper, client, vendor, landlord, utility, port authority, or staff).',
          },
          category: {
            type: Type.STRING,
            enum: [
              'Shipper Payment',
              'Head Office Fund Transfer',
              'Office Rent',
              'Staff Salary/Conveyance',
              'Electricity/Internet Bills',
              'Port/Courier/Misc Expense',
              'Other',
            ],
          },
          paymentMode: {
            type: Type.STRING,
            enum: ['Cash', 'Bank Transfer', 'bKash/Nagad', 'Cheque'],
          },
          date: {
            type: Type.STRING,
            description: 'Transaction date in strict YYYY-MM-DD format.',
          },
          voucherNo: {
            type: Type.STRING,
            description:
              'Voucher, receipt, invoice, transaction ID, or reference number if present, otherwise empty string.',
          },
          notes: {
            type: Type.STRING,
            description: 'Short description or remarks from the document or line item.',
          },
          sourceSheet: {
            type: Type.STRING,
            description: 'Worksheet name, page label, or document section this entry came from.',
          },
          sourceRow: {
            type: Type.INTEGER,
            description: '1-based row, page, or item number.',
          },
          confidence: {
            type: Type.STRING,
            enum: ['high', 'medium', 'low'],
          },
        },
        required: [
          'branch',
          'type',
          'amount',
          'partyName',
          'category',
          'paymentMode',
          'date',
          'voucherNo',
          'notes',
          'sourceSheet',
          'sourceRow',
          'confidence',
        ],
      },
    },
  },
  required: ['summary', 'warnings', 'records'],
};

const VOICE_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transcript: {
      type: Type.STRING,
      description:
        'Faithful transcript of the spoken voice note in its original language (Bangla, English, or mixed Banglish).',
    },
    ...TRANSACTION_EXTRACTION_SCHEMA.properties,
  },
  required: ['transcript', 'summary', 'warnings', 'records'],
};

const SUPPORTED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
  'audio/x-m4a',
]);

const INSIGHTS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    headline: {
      type: Type.STRING,
      description: 'Crisp one-sentence executive summary of current cashbook health.',
    },
    briefing: {
      type: Type.STRING,
      description:
        '2-3 sentence overview of inflows, outflows, remaining BDT liquidity, and top cost/revenue drivers.',
    },
    anomalies: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          severity: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
          title: { type: Type.STRING },
          detail: { type: Type.STRING },
          voucherRef: { type: Type.STRING },
        },
        required: ['severity', 'title', 'detail', 'voucherRef'],
      },
      description:
        'Up to 5 specific audit alerts (missing vouchers on large cash payouts, unusual spikes, possible duplicate entries, or low branch balance).',
    },
    recommendations: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3-4 concise, practical financial management tips for Dhaka & Chittagong operations.',
    },
    whatsappSummary: {
      type: Type.STRING,
      description:
        'Clean, concise plain-text BDT cashbook status report formatted for copying into WhatsApp or email to management.',
    },
  },
  required: ['headline', 'briefing', 'anomalies', 'recommendations', 'whatsappSummary'],
};

const ASK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    answer: {
      type: Type.STRING,
      description:
        'Clear, accurate answer grounded strictly in the provided BDT cashbook numbers.',
    },
    highlights: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2-4 short key facts citing exact BDT amounts, dates, branches, or voucher numbers.',
    },
    followUps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2-3 relevant follow-up questions the user might ask next.',
    },
  },
  required: ['answer', 'highlights', 'followUps'],
};

function buildExtractionSystemInstruction(
  effectiveAllowed: ('dhaka' | 'chittagong')[],
  defaultBranch: 'dhaka' | 'chittagong',
  todayISO: string
): string {
  return [
    'You are a senior accounting assistant for Stellar Shipping & Logistics Inc. (Bangladesh), managing multi-branch BDT (৳) office cashbooks for Dhaka Office and Chittagong Office.',
    'Analyze the provided document (receipt photo, utility bill, bKash/Nagad screenshot, bank slip, PDF invoice/statement, Word document, Excel/CSV workbook, or text note) and extract EVERY real financial transaction — both day-to-day activities and historical records.',
    `Allowed office branches for this user: ${effectiveAllowed.join(', ')}. Default branch when unclear: ${defaultBranch}.`,
    `Today's date reference: ${todayISO}.`,
    'Rules:',
    '1. Extract individual income (Money Received / Credit / Inflow / Shipper Settlement / Opening Fund Transfer) and expense (Money Paid / Debit / Outflow / Bill / Receipt Paid) transactions.',
    '2. For a single receipt, utility bill, bKash screenshot, or vendor invoice, extract the SINGLE net payable/paid total transaction rather than splitting tax/subtotal lines into separate transactions — unless the document is clearly a multi-transaction ledger, bank statement, or expense register.',
    '3. NEVER include summary rows such as "Grand Total", "Sub-Total", "Closing Balance", "Balance C/F", or column header rows as transactions — mention them briefly in warnings instead.',
    '4. If a spreadsheet or statement starts with an "Opening Balance" or "Brought Forward" funding amount representing cash received, include it as type="income", category="Head Office Fund Transfer".',
    '5. Convert all dates into strict YYYY-MM-DD format (Bangladesh documents use DD/MM/YYYY when ambiguous). If no date appears on a note/receipt, use todayISO and mention it in warnings.',
    '6. Strip currency symbols (৳, Tk, BDT, /-) and commas, and convert Bengali digits (০-৯) so amount is a clean positive number. If an amount is in "lakh" or "k" (e.g. "2.5 lakh" = 250000, "15k" = 15000), convert accurately to BDT.',
    '7. Infer branch from document text, sheet name, city/port mentions (Motijheel/Gulshan/DESCO/Dhaka vs Agrabad/Chattogram/Chittagong Port/CTG), or voucher prefix when both branches are allowed. If only one branch is allowed, assign that branch to all rows.',
    '8. Map each transaction to the closest valid category and paymentMode from the schema enums. Keep partyName concise and clear.',
    '9. Preserve sourceSheet (or document/page label) and 1-based sourceRow (or item number) for audit traceability.',
  ].join('\n');
}

async function createSampleWorkbookBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Stellar Shipping & Logistics Inc.';
  wb.created = new Date();

  const headerStyle: Partial<ExcelJS.Style> = {
    font: { bold: true, color: { argb: 'FFFFFFFF' } },
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } },
    alignment: { vertical: 'middle', horizontal: 'left' },
  };

  const dhaka = wb.addWorksheet('Dhaka Office Cashbook');
  dhaka.columns = [
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Voucher No', key: 'voucher', width: 16 },
    { header: 'Particulars / Party', key: 'party', width: 34 },
    { header: 'Category', key: 'category', width: 26 },
    { header: 'Payment Mode', key: 'mode', width: 16 },
    { header: 'Received (BDT)', key: 'credit', width: 16 },
    { header: 'Paid (BDT)', key: 'debit', width: 16 },
    { header: 'Remarks', key: 'notes', width: 36 },
  ];
  dhaka.getRow(1).eachCell((cell) => {
    cell.style = headerStyle;
  });

  const dhakaRows = [
    {
      date: '2026-10-01',
      voucher: 'SSL-DHK-1001',
      party: 'Stellar Shipping Head Office Treasury',
      category: 'Head Office Fund Transfer',
      mode: 'Bank Transfer',
      credit: 520000,
      debit: '',
      notes: 'Historical October opening balance allocation',
    },
    {
      date: '2026-10-12',
      voucher: 'SSL-DHK-1014',
      party: 'Motijheel Commercial Properties',
      category: 'Office Rent',
      mode: 'Cheque',
      credit: '',
      debit: 95000,
      notes: 'October Dhaka head office rent',
    },
    {
      date: '2026-10-24',
      voucher: 'SSL-DHK-1029',
      party: 'Beximco Apparel Exports Ltd.',
      category: 'Shipper Payment',
      mode: 'Bank Transfer',
      credit: 315000,
      debit: '',
      notes: 'Historical FCL ocean freight invoice #4092',
    },
    {
      date: '2026-11-28',
      voucher: 'SSL-DHK-1142',
      party: 'DESCO & Carnival Internet',
      category: 'Electricity/Internet Bills',
      mode: 'bKash/Nagad',
      credit: '',
      debit: 16800,
      notes: 'Monthly electricity & fiber broadband bill',
    },
    {
      date: '2026-11-29',
      voucher: 'SSL-DHK-1148',
      party: 'Dhaka Operations Conveyance',
      category: 'Staff Salary/Conveyance',
      mode: 'Cash',
      credit: '',
      debit: 6450,
      notes: 'Daily shipper document pickup & customs visit conveyance',
    },
  ];
  for (const r of dhakaRows) dhaka.addRow(r);

  const ctg = wb.addWorksheet('Chittagong Office Cashbook');
  ctg.columns = dhaka.columns;
  ctg.getRow(1).eachCell((cell) => {
    cell.style = headerStyle;
  });

  const ctgRows = [
    {
      date: '2026-10-05',
      voucher: 'SSL-CTG-2004',
      party: 'Chattogram Knit Composite Ltd.',
      category: 'Shipper Payment',
      mode: 'Bank Transfer',
      credit: 410000,
      debit: '',
      notes: 'Historical October export container handling settlement',
    },
    {
      date: '2026-10-19',
      voucher: 'SSL-CTG-2018',
      party: 'Chittagong Port Authority Jetty',
      category: 'Port/Courier/Misc Expense',
      mode: 'Cash',
      credit: '',
      debit: 48200,
      notes: 'Port wharfage, BL release & C&F clearing',
    },
    {
      date: '2026-11-29',
      voucher: 'SSL-CTG-2112',
      party: 'DHL Express Bangladesh',
      category: 'Port/Courier/Misc Expense',
      mode: 'bKash/Nagad',
      credit: '',
      debit: 9200,
      notes: 'Original Bill of Lading courier dispatch to buyer',
    },
  ];
  for (const r of ctgRows) ctg.addRow(r);

  const output = await wb.xlsx.writeBuffer();
  return Buffer.from(output);
}

async function handleAnalyzeDocument(req: Request, res: Response): Promise<void> {
  const ctx = await requireAuthAndGemini(req, res);
  if (!ctx) return;

  const body = req.body as {
    fileName?: unknown;
    mimeType?: unknown;
    fileBase64?: unknown;
    defaultBranch?: unknown;
    allowedBranches?: unknown;
    todayISO?: unknown;
  };

  const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
  const mimeHint = typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
  const fileBase64 = typeof body.fileBase64 === 'string' ? body.fileBase64.trim() : '';
  const defaultBranch: 'dhaka' | 'chittagong' =
    body.defaultBranch === 'chittagong' ? 'chittagong' : 'dhaka';
  const allowedBranches: ('dhaka' | 'chittagong')[] = Array.isArray(body.allowedBranches)
    ? body.allowedBranches.filter(
        (b): b is 'dhaka' | 'chittagong' => b === 'dhaka' || b === 'chittagong'
      )
    : [defaultBranch];
  const effectiveAllowed = allowedBranches.length > 0 ? allowedBranches : [defaultBranch];
  const todayISO =
    typeof body.todayISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayISO)
      ? body.todayISO
      : new Date().toISOString().slice(0, 10);

  if (fileName.toLowerCase().endsWith('.xls')) {
    res.status(400).json({
      error:
        'Legacy .xls spreadsheets are not supported directly. Please save as .xlsx, .csv, or .pdf and upload again.',
    });
    return;
  }

  const docType = detectServerDocumentType(fileName, mimeHint);
  if (!docType) {
    res.status(400).json({
      error:
        'Unsupported document format. Upload an Image (JPG/PNG/WebP), PDF, Word doc (.docx/.doc), Text (.txt), Excel (.xlsx), or CSV file.',
    });
    return;
  }

  if (!fileBase64) {
    res.status(400).json({ error: 'Uploaded document content is empty.' });
    return;
  }

  let fileBuffer: Buffer;
  try {
    fileBuffer = Buffer.from(fileBase64, 'base64');
  } catch {
    res.status(400).json({ error: 'Unable to decode uploaded document.' });
    return;
  }

  if (fileBuffer.length === 0 || fileBuffer.length > docType.maxBytes) {
    const maxMb = Math.round(docType.maxBytes / (1024 * 1024));
    res.status(400).json({ error: `Uploaded file must be between 1 byte and ${maxMb} MB.` });
    return;
  }

  const systemInstruction = buildExtractionSystemInstruction(
    effectiveAllowed,
    defaultBranch,
    todayISO
  );

  let sourceLabels: string[] = [fileName.slice(0, 60)];
  let totalItemsScanned = 1;
  let truncationWarning: string | null = null;
  let geminiContents:
    | string
    | { parts: ({ inlineData: { mimeType: string; data: string } } | { text: string })[] };

  try {
    if (docType.kind === 'image' || docType.kind === 'pdf') {
      const cleanBase64 = fileBuffer.toString('base64');
      sourceLabels = [docType.kind === 'pdf' ? 'PDF Document' : 'Image Receipt/Document'];
      geminiContents = {
        parts: [
          {
            inlineData: {
              mimeType: docType.mimeType,
              data: cleanBase64,
            },
          },
          {
            text: `Analyze this uploaded ${docType.kind === 'pdf' ? 'PDF document' : 'image'} ("${fileName}") for Stellar Shipping & Logistics Inc. and extract all financial transaction details accurately in BDT.`,
          },
        ],
      };
    } else if (docType.kind === 'spreadsheet') {
      const parsed = await parseUploadedWorkbook(fileName, fileBuffer);
      if (parsed.sheets.length === 0 || parsed.totalRowsScanned === 0) {
        res.status(400).json({
          error: 'No readable rows were found in the uploaded spreadsheet.',
        });
        return;
      }
      sourceLabels = parsed.sheets.map((s) => s.sheetName);
      totalItemsScanned = parsed.totalRowsScanned;
      if (parsed.truncated) {
        truncationWarning = `Workbook exceeded ${MAX_ROWS_PER_UPLOAD} rows; only the first ${MAX_ROWS_PER_UPLOAD} non-empty rows were analyzed in this batch.`;
      }
      const spreadsheetText = buildSpreadsheetPromptText(parsed.sheets);
      geminiContents = `Analyze this uploaded workbook ("${fileName}") for Stellar Shipping & Logistics Inc. and extract all day-to-day and historical cashbook transactions:\n\n${spreadsheetText}`;
    } else if (docType.kind === 'word') {
      let extractedText = '';
      if (fileName.toLowerCase().endsWith('.docx')) {
        const result = await mammoth.extractRawText({ buffer: fileBuffer });
        extractedText = (result.value || '').trim();
      } else {
        extractedText = extractReadableLegacyDocText(fileBuffer);
      }

      if (!extractedText || extractedText.length < 4) {
        res.status(400).json({
          error:
            'Could not read text from this Word document. If it is a password-protected or legacy binary .doc file, save it as .docx or .pdf and upload again.',
        });
        return;
      }

      if (extractedText.length > MAX_DOC_TEXT_CHARS) {
        extractedText = extractedText.slice(0, MAX_DOC_TEXT_CHARS);
        truncationWarning = `Document was long; analyzed the first ${MAX_DOC_TEXT_CHARS.toLocaleString()} characters.`;
      }
      totalItemsScanned = extractedText.split(/\r?\n/).filter((l) => l.trim() !== '').length;
      sourceLabels = ['Word Document'];
      geminiContents = `Analyze this Word document ("${fileName}") for Stellar Shipping & Logistics Inc. and extract all financial transactions:\n\n${extractedText}`;
    } else {
      let textContent = fileBuffer.toString('utf8').replace(/^\uFEFF/, '').trim();
      if (!textContent) {
        res.status(400).json({ error: 'The uploaded text file is empty.' });
        return;
      }
      if (textContent.length > MAX_DOC_TEXT_CHARS) {
        textContent = textContent.slice(0, MAX_DOC_TEXT_CHARS);
        truncationWarning = `Text document was long; analyzed the first ${MAX_DOC_TEXT_CHARS.toLocaleString()} characters.`;
      }
      totalItemsScanned = textContent.split(/\r?\n/).filter((l) => l.trim() !== '').length;
      sourceLabels = ['Text Document'];
      geminiContents = `Analyze this text document ("${fileName}") for Stellar Shipping & Logistics Inc. and extract all financial transactions:\n\n${textContent}`;
    }
  } catch (parseErr) {
    res.status(400).json({
      error:
        parseErr instanceof Error
          ? `Could not read uploaded document: ${parseErr.message}`
          : 'Could not read uploaded document.',
    });
    return;
  }

  await sendAiJson(res, 'AI document analysis', async () => {
    const response = await generateWithFallback(ctx.ai, {
      contents: geminiContents,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: TRANSACTION_EXTRACTION_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const extracted = parseAiJson<{
      summary?: string;
      warnings?: string[];
      records?: unknown[];
    }>(response, 'AI returned an empty response while analyzing this document. Please try again.');

    const warnings = Array.isArray(extracted.warnings)
      ? extracted.warnings.filter((w): w is string => typeof w === 'string' && w.trim() !== '')
      : [];
    if (truncationWarning) warnings.unshift(truncationWarning);

    return {
      fileName,
      documentKind: docType.kind,
      sourceLabels,
      sheetNames: sourceLabels,
      totalItemsScanned,
      totalRowsScanned: totalItemsScanned,
      summary:
        typeof extracted.summary === 'string' && extracted.summary.trim()
          ? extracted.summary.trim()
          : `Analyzed ${fileName}.`,
      warnings,
      records: Array.isArray(extracted.records) ? extracted.records : [],
    };
  });
}

export function createApiApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, company: 'Stellar Shipping & Logistics Inc.' });
  });

  app.get('/api/sample-excel', async (_req: Request, res: Response) => {
    try {
      const buf = await createSampleWorkbookBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="stellar-shipping-sample-cashbook.xlsx"'
      );
      res.send(buf);
    } catch (err) {
      console.error('Failed to build sample workbook:', err);
      res.status(500).json({ error: 'Unable to generate sample Excel workbook.' });
    }
  });

  // Unified multi-format Document Analyzer (Image, PDF, Word, Text, Excel, CSV)
  app.post('/api/ai/analyze-document', (req, res) => {
    void handleAnalyzeDocument(req, res);
  });
  app.post('/api/import-excel', (req, res) => {
    void handleAnalyzeDocument(req, res);
  });

  // Free AI Tool 2: Natural-Language / WhatsApp Note to Cashbook Entries
  app.post('/api/ai/parse-text', async (req: Request, res: Response) => {
    const ctx = await requireAuthAndGemini(req, res);
    if (!ctx) return;

    const body = req.body as {
      noteText?: unknown;
      defaultBranch?: unknown;
      allowedBranches?: unknown;
      todayISO?: unknown;
    };

    const noteText = typeof body.noteText === 'string' ? body.noteText.trim() : '';
    if (!noteText || noteText.length > MAX_NOTE_TEXT_CHARS) {
      res.status(400).json({
        error: `Please enter between 1 and ${MAX_NOTE_TEXT_CHARS.toLocaleString()} characters of transaction notes.`,
      });
      return;
    }

    const defaultBranch: 'dhaka' | 'chittagong' =
      body.defaultBranch === 'chittagong' ? 'chittagong' : 'dhaka';
    const allowedBranches: ('dhaka' | 'chittagong')[] = Array.isArray(body.allowedBranches)
      ? body.allowedBranches.filter(
          (b): b is 'dhaka' | 'chittagong' => b === 'dhaka' || b === 'chittagong'
        )
      : [defaultBranch];
    const effectiveAllowed = allowedBranches.length > 0 ? allowedBranches : [defaultBranch];
    const todayISO =
      typeof body.todayISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayISO)
        ? body.todayISO
        : new Date().toISOString().slice(0, 10);

    const systemInstruction = buildExtractionSystemInstruction(
      effectiveAllowed,
      defaultBranch,
      todayISO
    );

    await sendAiJson(res, 'AI text entry parsing', async () => {
      const response = await generateWithFallback(ctx.ai, {
        contents: `Parse these freeform office cashbook notes for Stellar Shipping & Logistics Inc. (relative dates like "today" = ${todayISO}, "yesterday" = 1 day earlier) into structured BDT transactions:\n\n${noteText}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: TRANSACTION_EXTRACTION_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const extracted = parseAiJson<{
        summary?: string;
        warnings?: string[];
        records?: unknown[];
      }>(response, 'AI returned an empty response. Please try again.');

      return {
        summary:
          typeof extracted.summary === 'string' && extracted.summary.trim()
            ? extracted.summary.trim()
            : 'Parsed transactions from your note.',
        warnings: Array.isArray(extracted.warnings)
          ? extracted.warnings.filter((w): w is string => typeof w === 'string' && w.trim() !== '')
          : [],
        records: Array.isArray(extracted.records) ? extracted.records : [],
      };
    });
  });

  // Free AI Tool 5: Voice Note (Bangla / English) to Cashbook Entries
  app.post('/api/ai/parse-voice', async (req: Request, res: Response) => {
    const ctx = await requireAuthAndGemini(req, res);
    if (!ctx) return;

    const body = req.body as {
      audioBase64?: unknown;
      mimeType?: unknown;
      defaultBranch?: unknown;
      allowedBranches?: unknown;
      todayISO?: unknown;
    };

    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const mimeType =
      typeof body.mimeType === 'string' ? body.mimeType.split(';')[0].trim().toLowerCase() : '';
    if (!audioBase64) {
      res.status(400).json({ error: 'The voice recording is empty. Please record again.' });
      return;
    }
    if (!SUPPORTED_AUDIO_MIME_TYPES.has(mimeType)) {
      res.status(400).json({ error: 'Unsupported audio format from this browser.' });
      return;
    }
    const audioBytes = Buffer.from(audioBase64, 'base64').length;
    if (audioBytes === 0 || audioBytes > MAX_AUDIO_BYTES) {
      res.status(400).json({
        error: `Voice note must be under ${Math.round(MAX_AUDIO_BYTES / (1024 * 1024))} MB. Please record a shorter note.`,
      });
      return;
    }

    const defaultBranch: 'dhaka' | 'chittagong' =
      body.defaultBranch === 'chittagong' ? 'chittagong' : 'dhaka';
    const allowedBranches: ('dhaka' | 'chittagong')[] = Array.isArray(body.allowedBranches)
      ? body.allowedBranches.filter(
          (b): b is 'dhaka' | 'chittagong' => b === 'dhaka' || b === 'chittagong'
        )
      : [defaultBranch];
    const effectiveAllowed = allowedBranches.length > 0 ? allowedBranches : [defaultBranch];
    const todayISO =
      typeof body.todayISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayISO)
        ? body.todayISO
        : new Date().toISOString().slice(0, 10);

    const systemInstruction = [
      buildExtractionSystemInstruction(effectiveAllowed, defaultBranch, todayISO),
      '10. The input is a spoken voice note. It may be in Bangla, English, or a mix (Banglish). Spoken Bangla numbers such as "পনেরো হাজার" (15,000), "আড়াই লাখ" (250,000) or "দেড় হাজার" (1,500) must be converted to numeric amounts.',
      '11. Write the transcript field in the original spoken language, and write partyName/notes in clear English.',
    ].join('\n');

    await sendAiJson(res, 'AI voice entry', async () => {
      const response = await generateWithFallback(ctx.ai, {
        contents: {
          parts: [
            { inlineData: { mimeType, data: audioBase64 } },
            {
              text: `Transcribe this office voice note for Stellar Shipping & Logistics Inc. and convert it into structured BDT cashbook transactions (relative dates like "today"/"আজ" = ${todayISO}, "yesterday"/"গতকাল" = 1 day earlier).`,
            },
          ],
        },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: VOICE_EXTRACTION_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const extracted = parseAiJson<{
        transcript?: string;
        summary?: string;
        warnings?: string[];
        records?: unknown[];
      }>(response, 'AI could not understand the voice note. Please try again.');

      return {
        transcript: typeof extracted.transcript === 'string' ? extracted.transcript.trim() : '',
        summary:
          typeof extracted.summary === 'string' && extracted.summary.trim()
            ? extracted.summary.trim()
            : 'Parsed transactions from your voice note.',
        warnings: Array.isArray(extracted.warnings)
          ? extracted.warnings.filter((w): w is string => typeof w === 'string' && w.trim() !== '')
          : [],
        records: Array.isArray(extracted.records) ? extracted.records : [],
      };
    });
  });

  // Free AI Tool 3: Executive Cashflow Audit, Anomaly Detection & WhatsApp Boss Summary
  app.post('/api/ai/insights', async (req: Request, res: Response) => {
    const ctx = await requireAuthAndGemini(req, res);
    if (!ctx) return;

    const body = req.body as {
      context?: {
        scopeLabel?: unknown;
        totalTransactionCount?: unknown;
        totalIncome?: unknown;
        totalExpense?: unknown;
        remainingBalance?: unknown;
        dhakaBalance?: unknown;
        chittagongBalance?: unknown;
        missingVoucherExpenseCount?: unknown;
        topExpenseCategories?: unknown;
        topIncomeCategories?: unknown;
        transactions?: unknown[];
      };
      todayISO?: unknown;
    };

    if (!body.context || !Array.isArray(body.context.transactions)) {
      res.status(400).json({ error: 'Ledger context is required to generate insights.' });
      return;
    }

    const boundedTransactions = body.context.transactions.slice(0, MAX_CONTEXT_ROWS);
    const todayISO =
      typeof body.todayISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayISO)
        ? body.todayISO
        : new Date().toISOString().slice(0, 10);

    const payloadJson = JSON.stringify({
      company: 'Stellar Shipping & Logistics Inc.',
      asOfDate: todayISO,
      scopeLabel: String(body.context.scopeLabel || 'Office Cashbook').slice(0, 80),
      totalTransactionCount: Number(body.context.totalTransactionCount) || 0,
      totalIncomeBDT: Number(body.context.totalIncome) || 0,
      totalExpenseBDT: Number(body.context.totalExpense) || 0,
      remainingBalanceBDT: Number(body.context.remainingBalance) || 0,
      dhakaBalanceBDT:
        typeof body.context.dhakaBalance === 'number' ? body.context.dhakaBalance : null,
      chittagongBalanceBDT:
        typeof body.context.chittagongBalance === 'number'
          ? body.context.chittagongBalance
          : null,
      missingVoucherLargeExpenseCount: Number(body.context.missingVoucherExpenseCount) || 0,
      topExpenseCategories: Array.isArray(body.context.topExpenseCategories)
        ? body.context.topExpenseCategories.slice(0, 6)
        : [],
      topIncomeCategories: Array.isArray(body.context.topIncomeCategories)
        ? body.context.topIncomeCategories.slice(0, 6)
        : [],
      recentTransactions: boundedTransactions,
    });

    const systemInstruction = [
      'You are a CFO financial auditor for Stellar Shipping & Logistics Inc. (Dhaka & Chittagong offices, Bangladesh).',
      'Analyze the provided live BDT (৳) cashbook totals and recent entries.',
      'Rules:',
      '1. Use ONLY exact numbers provided in the JSON — never invent figures or transactions.',
      '2. Format money cleanly in BDT with the ৳ symbol (e.g., ৳9,34,100 or ৳45,000).',
      '3. Flag real operational anomalies: large cash expenses missing voucher numbers, potential duplicate payouts, unusually high port/courier/misc outflows, or low/negative branch liquidity.',
      '4. For whatsappSummary, write a clean, executive, ready-to-copy plain-text report titled "Stellar Shipping & Logistics Inc. — Cashbook Update" with exact totals, branch balances (if present), and key highlights.',
    ].join('\n');

    await sendAiJson(res, 'AI cashflow insights', async () => {
      const response = await generateWithFallback(ctx.ai, {
        contents: `Generate an executive cashflow briefing, anomaly audit, recommendations, and WhatsApp Boss report from this live cashbook snapshot:\n\n${payloadJson}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: INSIGHTS_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      return parseAiJson(response, 'AI returned an empty insights response.');
    });
  });

  // Free AI Tool 4: Ask Your Cashbook (Grounded Ledger Q&A)
  app.post('/api/ai/ask', async (req: Request, res: Response) => {
    const ctx = await requireAuthAndGemini(req, res);
    if (!ctx) return;

    const body = req.body as {
      question?: unknown;
      context?: {
        scopeLabel?: unknown;
        totalTransactionCount?: unknown;
        totalIncome?: unknown;
        totalExpense?: unknown;
        remainingBalance?: unknown;
        dhakaBalance?: unknown;
        chittagongBalance?: unknown;
        topExpenseCategories?: unknown;
        topIncomeCategories?: unknown;
        transactions?: unknown[];
      };
      todayISO?: unknown;
      history?: unknown;
    };

    const question = typeof body.question === 'string' ? body.question.trim() : '';
    // Optional short conversation memory so follow-up questions ("and last month?") work.
    const history: { question: string; answer: string }[] = Array.isArray(body.history)
      ? body.history
          .filter(
            (t): t is { question: string; answer: string } =>
              !!t &&
              typeof (t as { question?: unknown }).question === 'string' &&
              typeof (t as { answer?: unknown }).answer === 'string'
          )
          .slice(-MAX_CHAT_HISTORY_TURNS)
          .map((t) => ({
            question: t.question.slice(0, MAX_QUESTION_CHARS),
            answer: t.answer.slice(0, 2000),
          }))
      : [];
    if (!question || question.length > MAX_QUESTION_CHARS) {
      res.status(400).json({
        error: `Please enter a question between 1 and ${MAX_QUESTION_CHARS} characters.`,
      });
      return;
    }

    if (!body.context || !Array.isArray(body.context.transactions)) {
      res.status(400).json({ error: 'Ledger context is required to answer cashbook questions.' });
      return;
    }

    const boundedTransactions = body.context.transactions.slice(0, MAX_CONTEXT_ROWS);
    const todayISO =
      typeof body.todayISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayISO)
        ? body.todayISO
        : new Date().toISOString().slice(0, 10);

    const payloadJson = JSON.stringify({
      company: 'Stellar Shipping & Logistics Inc.',
      asOfDate: todayISO,
      scopeLabel: String(body.context.scopeLabel || 'Office Cashbook').slice(0, 80),
      totalTransactionCount: Number(body.context.totalTransactionCount) || 0,
      totalIncomeBDT: Number(body.context.totalIncome) || 0,
      totalExpenseBDT: Number(body.context.totalExpense) || 0,
      remainingBalanceBDT: Number(body.context.remainingBalance) || 0,
      dhakaBalanceBDT:
        typeof body.context.dhakaBalance === 'number' ? body.context.dhakaBalance : null,
      chittagongBalanceBDT:
        typeof body.context.chittagongBalance === 'number'
          ? body.context.chittagongBalance
          : null,
      topExpenseCategories: Array.isArray(body.context.topExpenseCategories)
        ? body.context.topExpenseCategories.slice(0, 6)
        : [],
      topIncomeCategories: Array.isArray(body.context.topIncomeCategories)
        ? body.context.topIncomeCategories.slice(0, 6)
        : [],
      transactions: boundedTransactions,
    });

    const systemInstruction = [
      'You are the cashbook analyst for Stellar Shipping & Logistics Inc. (Dhaka & Chittagong offices, Bangladesh).',
      'Answer the user question accurately using ONLY the provided JSON cashbook summary and transactions.',
      'Cite exact BDT (৳) amounts, dates, branch names, and voucher numbers when relevant. If the data does not contain the requested information, state that clearly without guessing.',
      'Use earlier turns of the conversation to understand follow-up questions, but always re-check numbers against the cashbook data.',
      'If the user writes in Bangla (বাংলা), answer in Bangla; otherwise answer in English.',
    ].join('\n');

    await sendAiJson(res, 'AI cashbook Q&A', async () => {
      const response = await generateWithFallback(ctx.ai, {
        contents: [
          {
            role: 'user',
            parts: [{ text: `Live Cashbook Data (ground truth for every answer):\n${payloadJson}` }],
          },
          {
            role: 'model',
            parts: [{ text: 'Understood. I will answer using only this cashbook data.' }],
          },
          ...history.flatMap((turn) => [
            { role: 'user', parts: [{ text: turn.question }] },
            { role: 'model', parts: [{ text: turn.answer }] },
          ]),
          { role: 'user', parts: [{ text: `Question: ${question}` }] },
        ],
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: ASK_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      return parseAiJson(response, 'AI returned an empty answer. Please try again.');
    });
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}
