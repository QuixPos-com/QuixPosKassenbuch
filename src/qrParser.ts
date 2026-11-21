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
