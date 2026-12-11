export interface S3QrCredentials {
  bucket: string;
  region: string;
  role?: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface S3ObjectSummary {
  key: string;
  lastModified: string;
  size: number;
  etag: string;
  docDate?: string;
}

export interface S3ListResponse {
  bucket: string;
  prefix: string;
  effectiveRegion: string;
  objects: S3ObjectSummary[];
}

export interface S3ObjectContent {
  key: string;
  content: string;
  contentType: string;
  size: number;
}

export type BackupCategory =
  | 'receipt'
  | 'retoure'
  | 'storno'
  | 'invoice'
  | 'deposit'
  | 'withdrawal'
  | 'reconciliation'
  | 'settings'
  | 'other';

export interface ReceiptLine {
  id?: string;
  name?: string;
  qty?: number;
  quantity?: number;
  price?: number;
  unitPrice?: number;
  rebatePct?: number;
  total?: number;
  taxRate?: number;
  taxCode?: string;
  discount?: number;
  fullyReturned?: boolean;
  note?: string;
  [key: string]: unknown;
}

export interface TseDeviceSnapshot {
  source?: string;
  serial?: string;
  algorithm?: string;
  publicKey?: string;
  timeFormat?: string;
  signingTimeFormat?: string;
  leafCertificate?: string;
}

export interface ReceiptRecord {
  id?: string;
  status?: string;
  currency?: string;
  total?: number;
  lines?: ReceiptLine[];
  createdAt?: string;
  completedAt?: string;
  paymentMethod?: string;
  cashGiven?: number;
  cashChange?: number;
  returnOf?: string | null;
  hasReturns?: boolean;
  customerNumber?: string | null;
  externalOrderNumber?: string | null;
  tseTransactionNumber?: number | string | null;
  tseStart?: Record<string, unknown> | null;
  tseFinish?: Record<string, unknown> | null;
  tseContext?: Record<string, unknown> | null;
  tseError?: string | null;
  tseQrString?: string | null;
  [key: string]: unknown;
}

export interface SumUpTransactionRecord {
  transactionCode?: string;
  cardType?: string;
  cardLast4?: string;
  entryMode?: string;
  amount?: number;
  currency?: string;
  status?: string;
  [key: string]: unknown;
}

export interface ReceiptBackupDoc {
  schemaVersion?: number;
  type: 'receipt' | 'retoure' | 'storno' | 'invoice' | 'deposit' | 'withdrawal';
  backedUpAt?: string;
  reason?: string;
  cashRegisterId?: string;
  company?: string;
  locationName?: string;
  receipt: ReceiptRecord;
  tse?: {
    transactionNumber?: number | string | null;
    start?: Record<string, unknown> | null;
    finish?: Record<string, unknown> | null;
    context?: Record<string, unknown> | null;
    qrString?: string | null;
    error?: string | null;
    device?: TseDeviceSnapshot | null;
  };
  sumupTransaction?: SumUpTransactionRecord | null;
}

export interface ReconciliationBackupDoc {
  schemaVersion?: number;
  type: 'reconciliation';
  backedUpAt?: string;
  reconciliation?: {
    id?: string;
    createdAt?: string;
    [key: string]: unknown;
  };
  report?: Record<string, unknown> | null;
  tse?: {
    device?: TseDeviceSnapshot | null;
  };
  receipts?: ReceiptRecord[];
}

export interface SettingsBackupDoc {
  schemaVersion?: number;
  type: 'settings';
  backedUpAt?: string;
  source?: string;
  settings: Record<string, string>;
}

export type ParsedBackupDoc =
  | { kind: 'receipt'; doc: ReceiptBackupDoc; rawText: string }
  | { kind: 'reconciliation'; doc: ReconciliationBackupDoc; rawText: string }
  | { kind: 'settings'; doc: SettingsBackupDoc; rawText: string }
  | { kind: 'raw'; json: unknown | null; rawText: string };

export interface RenderedTextLine {
  text: string;
  bold?: boolean;
  heading?: boolean;
  small?: boolean;
  isTseBlock?: boolean;
}

export interface RenderedReceiptText {
  lines: RenderedTextLine[];
  plainText: string;
  lineWidth: number;
  tseQrString?: string | null;
}

export type UiLocale = 'de' | 'en';
