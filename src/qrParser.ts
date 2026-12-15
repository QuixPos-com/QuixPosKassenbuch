import type { BackupCategory, ParsedBackupDoc, S3QrCredentials } from './types';

export interface QrParseResult {
  credentials: S3QrCredentials;
  warning?: string;
}

export function normalizeBucketInput(raw: string): string {
  return raw
    .trim()
    .replace(/^s3:\/\//i, '')
    .replace(/^\/+|\/+$/g, '');
}

/**
 * Parses and validates a QR code payload in the format:
 * {"bucket":"<bucket>","region":"<region>","role":"read-only","accessKeyId":"<key>","secretAccessKey":"<secret>"}
 */
export function parseS3QrPayload(rawText: string): QrParseResult {
  const trimmed = String(rawText ?? '').trim();
  if (!trimmed) {
    const err = new Error('QR-Inhalt ist leer.');
    console.error('[QuixPosKassenbuch/qr] Empty QR payload', err);
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (cause) {
    console.error('[QuixPosKassenbuch/qr] Failed to parse QR JSON:', cause, {
      preview: trimmed.slice(0, 120),
    });
    throw new Error(
      'Ungültiges QR-Format: Erwartet wird JSON mit bucket, region, role, accessKeyId und secretAccessKey.',
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const err = new Error('QR-Code enthält kein gültiges JSON-Objekt.');
    console.error('[QuixPosKassenbuch/qr] QR payload is not an object', parsed);
    throw err;
  }

  const obj = parsed as Record<string, unknown>;
  const bucket = normalizeBucketInput(String(obj.bucket ?? ''));
  const region = String(obj.region ?? '').trim();
  const role = obj.role !== undefined && obj.role !== null ? String(obj.role).trim() : '';
  const accessKeyId = String(obj.accessKeyId ?? '').trim();
  const secretAccessKey = String(obj.secretAccessKey ?? '').trim();

  const missing: string[] = [];
  if (!bucket) missing.push('bucket');
  if (!region) missing.push('region');
  if (!accessKeyId) missing.push('accessKeyId');
  if (!secretAccessKey) missing.push('secretAccessKey');

  if (missing.length > 0) {
    const err = new Error(`Fehlende Felder im QR-Code: ${missing.join(', ')}`);
    console.error('[QuixPosKassenbuch/qr] Missing required QR fields:', missing);
    throw err;
  }

  let warning: string | undefined;
  if (role && role.toLowerCase() !== 'read-only') {
    warning = `Hinweis: QR-Code hat Rolle "${role}" statt "read-only". QuixPosKassenbuch greift dennoch ausschließlich lesend auf den Bucket zu.`;
  }

  return {
    credentials: {
      bucket,
      region,
      role: role || 'read-only',
      accessKeyId,
      secretAccessKey,
    },
    warning,
  };
}

export function classifyKeyCategory(key: string): BackupCategory {
  const filename = key.split('/').pop() ?? key;
  const lower = filename.toLowerCase();
  if (lower.startsWith('receipt_')) return 'receipt';
  if (lower.startsWith('retoure_')) return 'retoure';
  if (lower.startsWith('storno_')) return 'storno';
  if (lower.startsWith('invoice_')) return 'invoice';
  if (lower.startsWith('deposit_')) return 'deposit';
  if (lower.startsWith('withdrawal_')) return 'withdrawal';
  if (lower.startsWith('reconciliation_')) return 'reconciliation';
  if (lower.startsWith('settings_')) return 'settings';
  return 'other';
}

const KEY_TIMESTAMP_RE = /_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})?Z/i;

/**
 * Extracts an ISO-8601 UTC timestamp embedded in a QuixPOS backup filename
 * (e.g. `2026-12/receipt_20261211T161224689Z.txt` -> `2026-12-11T16:12:24.689Z`).
 */
export function extractTimestampFromKey(key: string): string | null {
  const filename = key.split('/').pop() ?? key;
  const m = KEY_TIMESTAMP_RE.exec(filename);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7] ?? '000'}Z`;
}

function nonEmptyIso(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Extracts the true business/document timestamp from inside a parsed backup document
 * (receipt completion/creation time, Z-report creation time, or settings snapshot time),
 * ignoring the S3 file upload date.
 */
export function extractParsedDocDate(parsed: ParsedBackupDoc | null | undefined): string | null {
  if (!parsed) return null;
  if (parsed.kind === 'receipt') {
    const r = parsed.doc.receipt;
    return (
      nonEmptyIso(r?.completedAt) ??
      nonEmptyIso(r?.createdAt) ??
      nonEmptyIso(parsed.doc.backedUpAt)
    );
  }
  if (parsed.kind === 'reconciliation') {
    const rep =
      parsed.doc.report && typeof parsed.doc.report === 'object'
        ? (parsed.doc.report as Record<string, unknown>)
        : null;
    const repRec =
      rep?.reconciliation && typeof rep.reconciliation === 'object'
        ? (rep.reconciliation as Record<string, unknown>)
        : null;
    return (
      nonEmptyIso(parsed.doc.reconciliation?.createdAt) ??
      nonEmptyIso(repRec?.createdAt) ??
      nonEmptyIso(parsed.doc.backedUpAt)
    );
  }
  if (parsed.kind === 'settings') {
    return nonEmptyIso(parsed.doc.backedUpAt);
  }
  if (parsed.kind === 'raw' && parsed.json && typeof parsed.json === 'object' && !Array.isArray(parsed.json)) {
    const obj = parsed.json as Record<string, unknown>;
    return nonEmptyIso(obj.completedAt) ?? nonEmptyIso(obj.createdAt) ?? nonEmptyIso(obj.backedUpAt);
  }
  return null;
}

export function parseDocTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function parseBackupDocument(rawText: string): ParsedBackupDoc {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const type = String(parsed.type ?? '').toLowerCase();
      if (
        (type === 'receipt' ||
          type === 'retoure' ||
          type === 'storno' ||
          type === 'invoice' ||
          type === 'deposit' ||
          type === 'withdrawal') &&
        parsed.receipt &&
        typeof parsed.receipt === 'object'
      ) {
        return {
          kind: 'receipt',
          doc: parsed as unknown as import('./types').ReceiptBackupDoc,
          rawText,
        };
      }
      if (type === 'reconciliation' && (parsed.report || parsed.reconciliation)) {
        return {
          kind: 'reconciliation',
          doc: parsed as unknown as import('./types').ReconciliationBackupDoc,
          rawText,
        };
      }
      if (type === 'settings' && parsed.settings && typeof parsed.settings === 'object') {
        return {
          kind: 'settings',
          doc: parsed as unknown as import('./types').SettingsBackupDoc,
          rawText,
        };
      }
      return { kind: 'raw', json: parsed, rawText };
    }
    return { kind: 'raw', json: parsed, rawText };
  } catch (err) {
    console.warn('[QuixPosKassenbuch] S3 object is not JSON, falling back to plain text:', err);
    return { kind: 'raw', json: null, rawText };
  }
}

export function normalizeReconciliationId(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

export function formatZReportId(id: string | number | null | undefined): string {
  if (id === null || id === undefined) return '—';
  const s = String(id).trim();
  if (!s) return '—';
  return /^-?\d+$/.test(s) ? `Z#${s}` : s;
}

export function formatZReportDocRef(id: string | number | null | undefined): string {
  const s = String(id ?? '').trim();
  if (!s) return 'Z-0000';
  if (/^-?\d+$/.test(s)) return `Z-${s.padStart(4, '0')}`;
  const m = /^([A-Za-z]+)#(\d+)$/.exec(s);
  if (m) return `${m[1].toUpperCase()}-${m[2].padStart(4, '0')}`;
  return s.replace(/[^A-Za-z0-9_-]/g, '-');
}
