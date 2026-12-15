import {
  extractTimestampFromKey,
  parseBackupDocument,
  parseDocTimestampMs,
} from '../qrParser';
import { getS3Object } from '../s3Api';
import type {
  ParsedBackupDoc,
  S3ObjectSummary,
  S3QrCredentials,
  SettingsBackupDoc,
} from '../types';
import {
  buildCatalogUpsertStatements,
  buildDocumentCacheStatements,
  type CacheDocumentInput,
} from './indexer';
import type { DbAdapter, DbStatement } from './types';

export interface BucketCacheStats {
  totalCatalogObjects: number;
  cachedObjects: number;
  receiptCount: number;
  zReportCount: number;
  settingsCount: number;
}

export interface ReceiptListSummary {
  s3_key: string;
  doc_type: string;
  receipt_id: string | null;
  total: number | null;
  currency: string | null;
  payment_method: string | null;
  completed_at: string | null;
  reconciliation_id: string | number | null;
}

export interface ZReportListSummary {
  s3_key: string;
  reconciliation_id: string | number | null;
  created_at: string | null;
  gross_total: number | null;
  currency: string | null;
  sales_count: number | null;
}

export interface ZReportSummaryRow {
  s3_key: string;
  reconciliation_id: string | number | null;
  created_at: string | null;
  sales_count: number | null;
  gross_total: number | null;
  net_total: number | null;
  tax_total: number | null;
  payment_cash: number | null;
  payment_card: number | null;
  cash_balance_old: number | null;
  cash_balance_new: number | null;
  cash_difference: number | null;
  currency: string | null;
}

export interface SyncProgress {
  total: number;
  completed: number;
  skipped: number;
  downloaded: number;
  failed: number;
  currentKey: string | null;
}

const CATALOG_CHUNK_SIZE = 400;
const DOWNLOAD_FLUSH_SIZE = 40;
const DOWNLOAD_CONCURRENCY = 8;

export async function upsertS3Catalog(
  db: DbAdapter,
  bucket: string,
  objects: S3ObjectSummary[],
): Promise<void> {
  if (objects.length === 0) return;
  const allStmts = buildCatalogUpsertStatements(bucket, objects);
  for (let i = 0; i < allStmts.length; i += CATALOG_CHUNK_SIZE) {
    await db.batch(allStmts.slice(i, i + CATALOG_CHUNK_SIZE));
  }
}

export async function loadCachedCatalog(
  db: DbAdapter,
  bucket: string,
): Promise<S3ObjectSummary[]> {
  const rows = await db.select<{
    s3_key: string;
    last_modified: string | null;
    size: number | null;
    etag: string | null;
    doc_date: string | null;
  }>(
    `SELECT
       o.s3_key,
       o.last_modified,
       o.size,
       o.etag,
       COALESCE(r.completed_at, r.created_at, z.created_at, o.backed_up_at) AS doc_date
     FROM s3_objects o
     LEFT JOIN receipts r ON r.bucket = o.bucket AND r.s3_key = o.s3_key
     LEFT JOIN z_reports z ON z.bucket = o.bucket AND z.s3_key = o.s3_key
     WHERE o.bucket = ?`,
    [bucket],
  );
  const items: S3ObjectSummary[] = rows.map((r) => ({
    key: r.s3_key,
    lastModified: r.last_modified ?? '',
    size: Number(r.size ?? 0),
    etag: r.etag ?? '',
    docDate: r.doc_date ?? extractTimestampFromKey(r.s3_key) ?? undefined,
  }));
  items.sort((a, b) => {
    const diff =
      parseDocTimestampMs(b.docDate ?? b.lastModified) -
      parseDocTimestampMs(a.docDate ?? a.lastModified);
    if (diff !== 0) return diff;
    return b.key < a.key ? -1 : b.key > a.key ? 1 : 0;
  });
  return items;
}

export async function getCachedDocument(
  db: DbAdapter,
  bucket: string,
  key: string,
): Promise<ParsedBackupDoc | null> {
  const rows = await db.select<{ raw_content: string | null }>(
    `SELECT raw_content FROM s3_objects WHERE bucket = ? AND s3_key = ? AND raw_content IS NOT NULL`,
    [bucket, key],
  );
  const raw = rows[0]?.raw_content;
  if (raw === null || raw === undefined) return null;
  return parseBackupDocument(raw);
}

export async function cacheSingleDocument(
  db: DbAdapter,
  input: CacheDocumentInput,
): Promise<ParsedBackupDoc> {
  const { parsed, statements } = buildDocumentCacheStatements(input);
  await db.batch(statements);
  return parsed;
}

export async function cacheDocumentBatch(
  db: DbAdapter,
  inputs: CacheDocumentInput[],
): Promise<void> {
  if (inputs.length === 0) return;
  const statements: DbStatement[] = [];
  for (const input of inputs) {
    const built = buildDocumentCacheStatements(input);
    statements.push(...built.statements);
  }
  await db.batch(statements);
}

export async function loadLatestCachedSettings(
  db: DbAdapter,
  bucket: string,
): Promise<SettingsBackupDoc | null> {
  const rows = await db.select<{ raw_content: string }>(
    `SELECT o.raw_content
     FROM s3_objects o
     WHERE o.bucket = ? AND o.category = 'settings' AND o.raw_content IS NOT NULL
     ORDER BY COALESCE(o.backed_up_at, o.s3_key) DESC, o.last_modified DESC
     LIMIT 1`,
    [bucket],
  );
  if (!rows[0]?.raw_content) return null;
  const parsed = parseBackupDocument(rows[0].raw_content);
  return parsed.kind === 'settings' ? parsed.doc : null;
}

export async function getBucketCacheStats(
  db: DbAdapter,
  bucket: string,
): Promise<BucketCacheStats> {
  const [objRow] = await db.select<{ total: number; cached: number }>(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN raw_content IS NOT NULL THEN 1 ELSE 0 END) AS cached
     FROM s3_objects
     WHERE bucket = ?`,
    [bucket],
  );
  const [recRow] = await db.select<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM receipts WHERE bucket = ?`,
    [bucket],
  );
  const [zRow] = await db.select<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM z_reports WHERE bucket = ?`,
    [bucket],
  );
  const [setRow] = await db.select<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM settings_snapshots WHERE bucket = ?`,
    [bucket],
  );

  return {
    totalCatalogObjects: Number(objRow?.total ?? 0),
    cachedObjects: Number(objRow?.cached ?? 0),
    receiptCount: Number(recRow?.cnt ?? 0),
    zReportCount: Number(zRow?.cnt ?? 0),
    settingsCount: Number(setRow?.cnt ?? 0),
  };
}

export async function loadReceiptSummaryMap(
  db: DbAdapter,
  bucket: string,
): Promise<Record<string, ReceiptListSummary>> {
  const rows = await db.select<ReceiptListSummary>(
    `SELECT
       s3_key,
       doc_type,
       receipt_id,
       total,
       currency,
       payment_method,
       COALESCE(completed_at, created_at, backed_up_at) AS completed_at,
       reconciliation_id
     FROM receipts
     WHERE bucket = ?`,
    [bucket],
  );
  const map: Record<string, ReceiptListSummary> = {};
  for (const row of rows) {
    map[row.s3_key] = row;
  }
  return map;
}

export async function loadZReportSummaryMap(
  db: DbAdapter,
  bucket: string,
): Promise<Record<string, ZReportListSummary>> {
  const rows = await db.select<ZReportListSummary>(
    `SELECT
       s3_key,
       reconciliation_id,
       COALESCE(created_at, backed_up_at) AS created_at,
       gross_total,
       currency,
       sales_count
     FROM z_reports
     WHERE bucket = ?`,
    [bucket],
  );
  const map: Record<string, ZReportListSummary> = {};
  for (const row of rows) {
    map[row.s3_key] = row;
  }
  return map;
}

export async function loadObjectBackedUpDateMap(
  db: DbAdapter,
  bucket: string,
): Promise<Record<string, string>> {
  const rows = await db.select<{ s3_key: string; backed_up_at: string }>(
    `SELECT s3_key, backed_up_at
     FROM s3_objects
     WHERE bucket = ? AND backed_up_at IS NOT NULL`,
    [bucket],
  );
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.s3_key] = row.backed_up_at;
  }
  return map;
}

export async function loadZReportSummaries(
  db: DbAdapter,
  bucket: string,
): Promise<ZReportSummaryRow[]> {
  return await db.select<ZReportSummaryRow>(
    `SELECT
       s3_key, reconciliation_id, created_at, sales_count,
       gross_total, net_total, tax_total,
       payment_cash, payment_card,
       cash_balance_old, cash_balance_new, cash_difference, currency
     FROM z_reports
     WHERE bucket = ?
     ORDER BY created_at DESC, s3_key DESC`,
    [bucket],
  );
}

export async function getPendingDownloadKeys(
  db: DbAdapter,
  bucket: string,
): Promise<S3ObjectSummary[]> {
  const rows = await db.select<{
    s3_key: string;
    last_modified: string | null;
    size: number | null;
    etag: string | null;
  }>(
    `SELECT s3_key, last_modified, size, etag
     FROM s3_objects
     WHERE bucket = ? AND raw_content IS NULL`,
    [bucket],
  );
  const items: S3ObjectSummary[] = rows.map((r) => ({
    key: r.s3_key,
    lastModified: r.last_modified ?? '',
    size: Number(r.size ?? 0),
    etag: r.etag ?? '',
    docDate: extractTimestampFromKey(r.s3_key) ?? undefined,
  }));
  items.sort((a, b) => {
    const diff =
      parseDocTimestampMs(b.docDate ?? b.lastModified) -
      parseDocTimestampMs(a.docDate ?? a.lastModified);
    if (diff !== 0) return diff;
    return b.key < a.key ? -1 : b.key > a.key ? 1 : 0;
  });
  return items;
}

/**
 * Downloads all not-yet-cached S3 objects for the bucket, persists raw content
 * into `s3_objects`, and populates `receipts`, `receipt_lines`, `z_reports`,
 * `z_report_tax_rows`, `z_report_cancelled`, and `settings_snapshots`.
 */
export async function syncBucketToLocalDb(
  db: DbAdapter,
  credentials: S3QrCredentials,
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: SyncProgress) => void;
    concurrency?: number;
  } = {},
): Promise<SyncProgress> {
  const stats = await getBucketCacheStats(db, credentials.bucket);
  const pending = await getPendingDownloadKeys(db, credentials.bucket);
  const skipped = Math.max(0, stats.totalCatalogObjects - pending.length);
  const total = stats.totalCatalogObjects;

  const progress: SyncProgress = {
    total,
    completed: skipped,
    skipped,
    downloaded: 0,
    failed: 0,
    currentKey: null,
  };
  options.onProgress?.({ ...progress });

  if (pending.length === 0) {
    return progress;
  }

  const concurrency = Math.max(1, options.concurrency ?? DOWNLOAD_CONCURRENCY);
  let cursor = 0;
  let flushBuffer: CacheDocumentInput[] = [];
  let flushChain: Promise<void> = Promise.resolve();

  const scheduleFlush = (items: CacheDocumentInput[]) => {
    if (items.length === 0) return;
    flushChain = flushChain.then(() => cacheDocumentBatch(db, items));
  };

  const worker = async () => {
    while (cursor < pending.length) {
      if (options.signal?.aborted) break;
      const obj = pending[cursor];
      cursor += 1;
      progress.currentKey = obj.key;

      try {
        const res = await getS3Object(credentials, obj.key);
        flushBuffer.push({
          bucket: credentials.bucket,
          key: obj.key,
          rawContent: res.content,
          contentType: res.contentType,
          size: res.size || obj.size,
          lastModified: obj.lastModified,
          etag: obj.etag,
        });
        progress.downloaded += 1;

        if (flushBuffer.length >= DOWNLOAD_FLUSH_SIZE) {
          const chunk = flushBuffer;
          flushBuffer = [];
          scheduleFlush(chunk);
        }
      } catch (err) {
        console.error(`[QuixPosKassenbuch/sync] Failed downloading ${obj.key}:`, err);
        progress.failed += 1;
      }

      progress.completed += 1;
      options.onProgress?.({ ...progress });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()));

  if (flushBuffer.length > 0) {
    const remaining = flushBuffer;
    flushBuffer = [];
    scheduleFlush(remaining);
  }
  await flushChain;

  progress.currentKey = null;
  options.onProgress?.({ ...progress });
  return progress;
}
