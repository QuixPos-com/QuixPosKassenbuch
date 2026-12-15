import { classifyKeyCategory, normalizeReconciliationId, parseBackupDocument } from '../qrParser';
import type {
  ParsedBackupDoc,
  ReceiptBackupDoc,
  ReceiptLine,
  ReconciliationBackupDoc,
  S3ObjectSummary,
  SettingsBackupDoc,
} from '../types';
import type { DbStatement } from './types';

function strOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string') return val;
  return String(val);
}

function numOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function intOrNull(val: unknown): number | null {
  const n = numOrNull(val);
  return n === null ? null : Math.trunc(n);
}

function boolToIntOrNull(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val !== 0 ? 1 : 0;
  return null;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function extractMonthFolder(key: string): string | null {
  const normalized = key.replace(/\\/g, '/');
  const firstSegment = normalized.split('/')[0] ?? '';
  return /^\d{4}-\d{2}$/.test(firstSegment) ? firstSegment : null;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

export interface CacheDocumentInput {
  bucket: string;
  key: string;
  rawContent: string;
  contentType?: string;
  size?: number;
  lastModified?: string;
  etag?: string;
  downloadedAt?: string;
}

export interface BuildStatementsResult {
  parsed: ParsedBackupDoc;
  statements: DbStatement[];
}

const UPSERT_S3_OBJECT_DOWNLOADED_SQL = `
INSERT INTO s3_objects (
  bucket, s3_key, category, month_folder, last_modified, size, etag,
  content_type, raw_content, doc_type, schema_version, backed_up_at, downloaded_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(bucket, s3_key) DO UPDATE SET
  category       = excluded.category,
  month_folder   = COALESCE(excluded.month_folder, s3_objects.month_folder),
  last_modified  = COALESCE(excluded.last_modified, s3_objects.last_modified),
  size           = COALESCE(excluded.size, s3_objects.size),
  etag           = COALESCE(excluded.etag, s3_objects.etag),
  content_type   = COALESCE(excluded.content_type, s3_objects.content_type),
  raw_content    = excluded.raw_content,
  doc_type       = excluded.doc_type,
  schema_version = excluded.schema_version,
  backed_up_at   = excluded.backed_up_at,
  downloaded_at  = excluded.downloaded_at
`;

const UPSERT_RECEIPT_SQL = `
INSERT OR REPLACE INTO receipts (
  bucket, s3_key, schema_version, doc_type, backed_up_at, reason,
  cash_register_id, company, location_name,
  receipt_id, status, currency, total, net_total, tax_total,
  tax_19_gross, tax_19_net, tax_19_tax,
  tax_7_gross, tax_7_net, tax_7_tax,
  tax_0_gross,
  line_count, item_qty_total, created_at, completed_at,
  payment_method, cash_given, cash_change, return_of, reconciliation_id,
  customer_number, external_order_number, note, synced, s3_synced,
  tse_transaction_number, tse_error, tse_qr_string,
  tse_start_transaction_number, tse_start_signature_counter, tse_start_signature_value,
  tse_start_log_time, tse_start_serial_number,
  tse_finish_signature_counter, tse_finish_signature_value,
  tse_finish_log_time, tse_finish_process_type,
  tse_context_client_id, tse_context_process_data, tse_context_public_key,
  tse_context_algorithm, tse_context_time_format, tse_context_signing_time_format,
  tse_context_note,
  tse_device_source, tse_device_serial, tse_device_algorithm,
  tse_device_public_key, tse_device_time_format, tse_device_signing_time_format,
  tse_device_leaf_certificate,
  sumup_id, sumup_receipt_id, sumup_reader_id, sumup_client_transaction_id,
  sumup_foreign_transaction_id, sumup_transaction_code, sumup_transaction_id,
  sumup_card_last4, sumup_card_type, sumup_entry_mode, sumup_status,
  sumup_amount_minor, sumup_currency, sumup_created_at, sumup_updated_at,
  sumup_raw_json
) VALUES (
  ?, ?, ?, ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?, ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?,
  ?, ?, ?, ?,
  ?, ?, ?, ?, COALESCE(?, (
    SELECT zr.reconciliation_id
    FROM z_report_receipts zr
    WHERE zr.bucket = ? AND zr.receipt_id = ?
    ORDER BY zr.s3_key DESC
    LIMIT 1
  )),
  ?, ?, ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?, ?,
  ?, ?,
  ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?,
  ?, ?, ?,
  ?, ?, ?,
  ?,
  ?, ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?, ?,
  ?, ?, ?, ?,
  ?
)
`;

const DELETE_RECEIPT_LINES_SQL = `DELETE FROM receipt_lines WHERE bucket = ? AND s3_key = ?`;

const INSERT_RECEIPT_LINE_SQL = `
INSERT INTO receipt_lines (
  bucket, s3_key, line_index, receipt_id, line_id, product_id, sku, name,
  qty, price, rebate_pct, tax_rate, gross_amount, net_amount, tax_amount,
  cash_movement, returned_from_line_id
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

const UPSERT_Z_REPORT_SQL = `
INSERT OR REPLACE INTO z_reports (
  bucket, s3_key, schema_version, backed_up_at,
  reconciliation_id, created_at, s3_synced,
  previous_reconciliation_id, previous_reconciliation_created_at, previous_reconciliation_s3_synced,
  currency, cash_register_id, serial, company, location_name,
  address, zip, city, revenue_tax_id,
  first_receipt_id, first_receipt_created_at, first_receipt_completed_at,
  last_receipt_id, last_receipt_created_at, last_receipt_completed_at,
  receipts_embedded_count,
  sales_count, sales_net, sales_gross,
  returns_count, returns_net, returns_gross,
  net_total, tax_total, gross_total,
  cancelled_count, cancelled_net_total, cancelled_gross_total,
  cash_balance_old, cash_gross,
  deposits, deposits_count, withdrawals, withdrawals_count,
  non_cash_change, tips,
  cash_balance, cash_counted, cash_difference, cash_balance_new,
  payment_cash, payment_card, payment_other, payment_total, payment_totals_json,
  tax_19_net, tax_19_tax, tax_19_gross,
  tax_7_net, tax_7_tax, tax_7_gross,
  tax_0_net, tax_0_tax, tax_0_gross,
  tse_device_source, tse_device_serial, tse_device_algorithm,
  tse_device_public_key, tse_device_time_format, tse_device_signing_time_format,
  tse_device_leaf_certificate
) VALUES (
  ?, ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?, ?, ?,
  ?, ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?,
  ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?, ?,
  ?, ?, ?, ?,
  ?, ?,
  ?, ?, ?, ?,
  ?, ?, ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?,
  ?
)
`;

const DELETE_Z_TAX_ROWS_SQL = `DELETE FROM z_report_tax_rows WHERE bucket = ? AND s3_key = ?`;
const INSERT_Z_TAX_ROW_SQL = `
INSERT OR REPLACE INTO z_report_tax_rows (
  bucket, s3_key, reconciliation_id, rate, net, tax, gross
) VALUES (?, ?, ?, ?, ?, ?, ?)
`;

const DELETE_Z_CANCELLED_SQL = `DELETE FROM z_report_cancelled WHERE bucket = ? AND s3_key = ?`;
const INSERT_Z_CANCELLED_SQL = `
INSERT INTO z_report_cancelled (
  bucket, s3_key, reconciliation_id, cancel_index, receipt_id, reason, net, gross
) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`;

const DELETE_Z_RECEIPTS_SQL = `DELETE FROM z_report_receipts WHERE bucket = ? AND s3_key = ?`;
const INSERT_Z_RECEIPT_SQL = `
INSERT OR REPLACE INTO z_report_receipts (
  bucket, s3_key, reconciliation_id, receipt_id
) VALUES (?, ?, ?, ?)
`;
const BACKFILL_RECEIPTS_RECONCILIATION_SQL = `
UPDATE receipts
SET reconciliation_id = ?
WHERE bucket = ?
  AND reconciliation_id IS NULL
  AND receipt_id IN (
    SELECT receipt_id FROM z_report_receipts WHERE bucket = ? AND s3_key = ?
  )
`;

const UPSERT_SETTINGS_SQL = `
INSERT OR REPLACE INTO settings_snapshots (
  bucket, s3_key, schema_version, backed_up_at, source,
  company, location_name, address, zip, city,
  revenue_tax_id, cash_register_id, currency, language, settings_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

export function buildCatalogUpsertStatements(
  bucket: string,
  objects: S3ObjectSummary[],
): DbStatement[] {
  // Note: If etag or size changed on S3, invalidate raw_content/downloaded_at so it re-downloads.
  const sql = `
INSERT INTO s3_objects (
  bucket, s3_key, category, month_folder, last_modified, size, etag
) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(bucket, s3_key) DO UPDATE SET
  category      = excluded.category,
  month_folder  = excluded.month_folder,
  last_modified = excluded.last_modified,
  size          = excluded.size,
  etag          = excluded.etag,
  raw_content   = CASE
    WHEN s3_objects.etag IS NOT NULL AND excluded.etag IS NOT NULL AND s3_objects.etag <> excluded.etag
    THEN NULL
    ELSE s3_objects.raw_content
  END,
  downloaded_at = CASE
    WHEN s3_objects.etag IS NOT NULL AND excluded.etag IS NOT NULL AND s3_objects.etag <> excluded.etag
    THEN NULL
    ELSE s3_objects.downloaded_at
  END
`;
  return objects.map((obj) => ({
    sql,
    params: [
      bucket,
      obj.key,
      classifyKeyCategory(obj.key),
      extractMonthFolder(obj.key),
      obj.lastModified || null,
      obj.size,
      obj.etag || null,
    ],
  }));
}

function buildReceiptStatements(
  bucket: string,
  s3Key: string,
  doc: ReceiptBackupDoc,
): DbStatement[] {
  const r = doc.receipt ?? {};
  const lines: ReceiptLine[] = Array.isArray(r.lines) ? r.lines : [];

  let netSum = 0;
  let taxSum = 0;
  let tax19Gross = 0;
  let tax19Net = 0;
  let tax19Tax = 0;
  let tax7Gross = 0;
  let tax7Net = 0;
  let tax7Tax = 0;
  let tax0Gross = 0;
  let itemQtyTotal = 0;

  const lineStatements: DbStatement[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const qty = numOrNull(line.qty ?? line.quantity) ?? 0;
    const price = numOrNull(line.price ?? line.unitPrice) ?? 0;
    const rebatePct = numOrNull(line.rebatePct) ?? 0;
    const taxRate = numOrNull(line.taxRate) ?? 0;
    const gross =
      numOrNull(line.total) ?? round2(qty * price * (1 - rebatePct / 100));
    const net = taxRate > 0 ? round2(gross / (1 + taxRate / 100)) : gross;
    const tax = round2(gross - net);

    itemQtyTotal += qty;
    netSum += net;
    taxSum += tax;

    if (Math.abs(taxRate - 19) < 0.01) {
      tax19Gross += gross;
      tax19Net += net;
      tax19Tax += tax;
    } else if (Math.abs(taxRate - 7) < 0.01) {
      tax7Gross += gross;
      tax7Net += net;
      tax7Tax += tax;
    } else if (Math.abs(taxRate) < 0.01) {
      tax0Gross += gross;
    }

    lineStatements.push({
      sql: INSERT_RECEIPT_LINE_SQL,
      params: [
        bucket,
        s3Key,
        i,
        strOrNull(r.id),
        strOrNull(line.id),
        strOrNull(line.productId),
        strOrNull(line.sku),
        strOrNull(line.name),
        qty,
        price,
        rebatePct,
        taxRate,
        gross,
        net,
        tax,
        strOrNull(line.cashMovement),
        strOrNull(line.returnedFromLineId),
      ],
    });
  }

  const tse = doc.tse;
  const tseStart = asRecord(tse?.start ?? r.tseStart);
  const tseFinish = asRecord(tse?.finish ?? r.tseFinish);
  const tseContext = asRecord(tse?.context ?? r.tseContext);
  const tseDevice = asRecord(tse?.device);
  const sumup = asRecord(doc.sumupTransaction);

  const receiptStmt: DbStatement = {
    sql: UPSERT_RECEIPT_SQL,
    params: [
      bucket,
      s3Key,
      intOrNull(doc.schemaVersion),
      doc.type,
      strOrNull(doc.backedUpAt),
      strOrNull(doc.reason),
      strOrNull(doc.cashRegisterId),
      strOrNull(doc.company),
      strOrNull(doc.locationName),

      strOrNull(r.id),
      strOrNull(r.status),
      strOrNull(r.currency),
      numOrNull(r.total),
      round2(netSum),
      round2(taxSum),
      round2(tax19Gross),
      round2(tax19Net),
      round2(tax19Tax),
      round2(tax7Gross),
      round2(tax7Net),
      round2(tax7Tax),
      round2(tax0Gross),
      lines.length,
      round2(itemQtyTotal),
      strOrNull(r.createdAt),
      strOrNull(r.completedAt),
      strOrNull(r.paymentMethod),
      numOrNull(r.cashGiven),
      numOrNull(r.cashChange),
      strOrNull(r.returnOf),
      normalizeReconciliationId(r.reconciliationId),
      bucket,
      strOrNull(r.id),
      strOrNull(r.customerNumber),
      strOrNull(r.externalOrderNumber),
      strOrNull(r.note),
      boolToIntOrNull(r.synced),
      boolToIntOrNull(r.s3Synced),

      strOrNull(tse?.transactionNumber ?? r.tseTransactionNumber),
      strOrNull(tse?.error ?? r.tseError),
      strOrNull(tse?.qrString ?? r.tseQrString),
      strOrNull(tseStart?.transactionNumber),
      strOrNull(tseStart?.signatureCounter),
      strOrNull(tseStart?.signatureValue),
      strOrNull(tseStart?.logTime),
      strOrNull(tseStart?.serialNumber),
      strOrNull(tseFinish?.signatureCounter),
      strOrNull(tseFinish?.signatureValue),
      strOrNull(tseFinish?.logTime),
      strOrNull(tseFinish?.processType),
      strOrNull(tseContext?.clientId),
      strOrNull(tseContext?.processData),
      strOrNull(tseContext?.publicKey),
      strOrNull(tseContext?.algorithm),
      strOrNull(tseContext?.timeFormat),
      strOrNull(tseContext?.signingTimeFormat),
      strOrNull(tseContext?.note),
      strOrNull(tseDevice?.source),
      strOrNull(tseDevice?.serial),
      strOrNull(tseDevice?.algorithm),
      strOrNull(tseDevice?.publicKey),
      strOrNull(tseDevice?.timeFormat),
      strOrNull(tseDevice?.signingTimeFormat),
      strOrNull(tseDevice?.leafCertificate),

      strOrNull(sumup?.id),
      strOrNull(sumup?.receiptId),
      strOrNull(sumup?.readerId),
      strOrNull(sumup?.clientTransactionId),
      strOrNull(sumup?.foreignTransactionId),
      strOrNull(sumup?.transactionCode),
      strOrNull(sumup?.sumupTransactionId),
      strOrNull(sumup?.cardLast4),
      strOrNull(sumup?.cardType),
      strOrNull(sumup?.entryMode),
      strOrNull(sumup?.status),
      intOrNull(sumup?.amountMinor),
      strOrNull(sumup?.currency),
      strOrNull(sumup?.createdAt),
      strOrNull(sumup?.updatedAt),
      sumup?.raw !== undefined && sumup?.raw !== null ? JSON.stringify(sumup.raw) : null,
    ],
  };

  return [
    receiptStmt,
    { sql: DELETE_RECEIPT_LINES_SQL, params: [bucket, s3Key] },
    ...lineStatements,
  ];
}

function buildZReportStatements(
  bucket: string,
  s3Key: string,
  doc: ReconciliationBackupDoc,
): DbStatement[] {
  const rep = asRecord(doc.report) ?? {};
  const recMeta = asRecord(rep.reconciliation) ?? asRecord(doc.reconciliation) ?? {};
  const prevRec = asRecord(rep.previousReconciliation);
  const firstReceipt = asRecord(rep.firstReceipt);
  const lastReceipt = asRecord(rep.lastReceipt);
  const paymentTotals = asRecord(rep.paymentTotals) ?? {};
  const tseDevice = asRecord(doc.tse?.device);

  const reconciliationId = normalizeReconciliationId(recMeta.id ?? doc.reconciliation?.id);
  const taxRowsRaw = Array.isArray(rep.taxRows) ? rep.taxRows : [];
  const cancelledRaw = Array.isArray(rep.cancelled) ? rep.cancelled : [];

  let tax19Net = 0;
  let tax19Tax = 0;
  let tax19Gross = 0;
  let tax7Net = 0;
  let tax7Tax = 0;
  let tax7Gross = 0;
  let tax0Net = 0;
  let tax0Tax = 0;
  let tax0Gross = 0;

  const taxRowStatements: DbStatement[] = [];
  for (const rawRow of taxRowsRaw) {
    const tr = asRecord(rawRow);
    if (!tr) continue;
    const rate = numOrNull(tr.rate) ?? 0;
    const net = numOrNull(tr.net) ?? 0;
    const tax = numOrNull(tr.tax) ?? 0;
    const gross = numOrNull(tr.gross) ?? 0;

    if (Math.abs(rate - 19) < 0.01) {
      tax19Net += net;
      tax19Tax += tax;
      tax19Gross += gross;
    } else if (Math.abs(rate - 7) < 0.01) {
      tax7Net += net;
      tax7Tax += tax;
      tax7Gross += gross;
    } else if (Math.abs(rate) < 0.01) {
      tax0Net += net;
      tax0Tax += tax;
      tax0Gross += gross;
    }

    taxRowStatements.push({
      sql: INSERT_Z_TAX_ROW_SQL,
      params: [bucket, s3Key, reconciliationId, rate, net, tax, gross],
    });
  }

  let cancelledNetTotal = 0;
  let cancelledGrossTotal = 0;
  const cancelledStatements: DbStatement[] = [];
  for (let i = 0; i < cancelledRaw.length; i += 1) {
    const c = asRecord(cancelledRaw[i]);
    if (!c) continue;
    const net = numOrNull(c.net) ?? 0;
    const gross = numOrNull(c.gross) ?? 0;
    cancelledNetTotal += net;
    cancelledGrossTotal += gross;

    cancelledStatements.push({
      sql: INSERT_Z_CANCELLED_SQL,
      params: [
        bucket,
        s3Key,
        reconciliationId,
        i,
        strOrNull(c.id),
        strOrNull(c.reason),
        net,
        gross,
      ],
    });
  }

  const paymentCash = numOrNull(paymentTotals.cash) ?? 0;
  const paymentCard = numOrNull(paymentTotals.card) ?? 0;
  let paymentOther = 0;
  for (const [k, v] of Object.entries(paymentTotals)) {
    if (k !== 'cash' && k !== 'card') {
      paymentOther += numOrNull(v) ?? 0;
    }
  }

  const zStmt: DbStatement = {
    sql: UPSERT_Z_REPORT_SQL,
    params: [
      bucket,
      s3Key,
      intOrNull(doc.schemaVersion),
      strOrNull(doc.backedUpAt),
      reconciliationId,
      strOrNull(recMeta.createdAt ?? doc.reconciliation?.createdAt),
      boolToIntOrNull(recMeta.s3Synced),
      normalizeReconciliationId(prevRec?.id),
      strOrNull(prevRec?.createdAt),
      boolToIntOrNull(prevRec?.s3Synced),

      strOrNull(rep.currency),
      strOrNull(rep.cashRegisterId),
      strOrNull(rep.serial),
      strOrNull(rep.company),
      strOrNull(rep.locationName),
      strOrNull(rep.address),
      strOrNull(rep.zip),
      strOrNull(rep.city),
      strOrNull(rep.revenueTaxId),

      strOrNull(firstReceipt?.id),
      strOrNull(firstReceipt?.createdAt),
      strOrNull(firstReceipt?.completedAt),
      strOrNull(lastReceipt?.id),
      strOrNull(lastReceipt?.createdAt),
      strOrNull(lastReceipt?.completedAt),
      Array.isArray(doc.receipts) ? doc.receipts.length : 0,

      intOrNull(rep.salesCount),
      numOrNull(rep.salesNet),
      numOrNull(rep.salesGross),
      intOrNull(rep.returnsCount),
      numOrNull(rep.returnsNet),
      numOrNull(rep.returnsGross),
      numOrNull(rep.netTotal),
      numOrNull(rep.taxTotal),
      numOrNull(rep.grossTotal),
      cancelledRaw.length,
      round2(cancelledNetTotal),
      round2(cancelledGrossTotal),

      numOrNull(rep.cashBalanceOld),
      numOrNull(rep.cashGross),
      numOrNull(rep.deposits),
      intOrNull(rep.depositsCount),
      numOrNull(rep.withdrawals),
      intOrNull(rep.withdrawalsCount),
      numOrNull(rep.nonCashChange),
      numOrNull(rep.tips),
      numOrNull(rep.cashBalance),
      numOrNull(rep.cashCounted),
      numOrNull(rep.cashDifference),
      numOrNull(rep.cashBalanceNew),

      paymentCash,
      paymentCard,
      round2(paymentOther),
      numOrNull(rep.paymentTotal),
      Object.keys(paymentTotals).length > 0 ? JSON.stringify(paymentTotals) : null,

      round2(tax19Net),
      round2(tax19Tax),
      round2(tax19Gross),
      round2(tax7Net),
      round2(tax7Tax),
      round2(tax7Gross),
      round2(tax0Net),
      round2(tax0Tax),
      round2(tax0Gross),

      strOrNull(tseDevice?.source),
      strOrNull(tseDevice?.serial),
      strOrNull(tseDevice?.algorithm),
      strOrNull(tseDevice?.publicKey),
      strOrNull(tseDevice?.timeFormat),
      strOrNull(tseDevice?.signingTimeFormat),
      strOrNull(tseDevice?.leafCertificate),
    ],
  };

  const receiptLinkStatements: DbStatement[] = [];
  if (reconciliationId !== null) {
    const embeddedReceipts = Array.isArray(doc.receipts) ? doc.receipts : [];
    const seenReceiptIds = new Set<string>();
    for (const rawRec of embeddedReceipts) {
      const rec = asRecord(rawRec);
      const rid = strOrNull(rec?.id)?.trim();
      if (rid) seenReceiptIds.add(rid);
    }
    for (const rawCan of cancelledRaw) {
      const c = asRecord(rawCan);
      const rid = strOrNull(c?.id)?.trim();
      if (rid) seenReceiptIds.add(rid);
    }
    for (const rid of seenReceiptIds) {
      receiptLinkStatements.push({
        sql: INSERT_Z_RECEIPT_SQL,
        params: [bucket, s3Key, reconciliationId, rid],
      });
    }
  }

  const statements: DbStatement[] = [
    zStmt,
    { sql: DELETE_Z_TAX_ROWS_SQL, params: [bucket, s3Key] },
    ...taxRowStatements,
    { sql: DELETE_Z_CANCELLED_SQL, params: [bucket, s3Key] },
    ...cancelledStatements,
    { sql: DELETE_Z_RECEIPTS_SQL, params: [bucket, s3Key] },
    ...receiptLinkStatements,
  ];

  if (reconciliationId !== null && receiptLinkStatements.length > 0) {
    statements.push({
      sql: BACKFILL_RECEIPTS_RECONCILIATION_SQL,
      params: [reconciliationId, bucket, bucket, s3Key],
    });
  }

  return statements;
}

function buildSettingsStatements(
  bucket: string,
  s3Key: string,
  doc: SettingsBackupDoc,
): DbStatement[] {
  const s = doc.settings ?? {};
  return [
    {
      sql: UPSERT_SETTINGS_SQL,
      params: [
        bucket,
        s3Key,
        intOrNull(doc.schemaVersion),
        strOrNull(doc.backedUpAt),
        strOrNull(doc.source),
        strOrNull(s.company),
        strOrNull(s.locationname),
        strOrNull(s.address),
        strOrNull(s.zip),
        strOrNull(s.city),
        strOrNull(s.revenuetaxid),
        strOrNull(s.cashregisterid),
        strOrNull(s.currency),
        strOrNull(s.language),
        JSON.stringify(s),
      ],
    },
  ];
}

export function buildDocumentCacheStatements(input: CacheDocumentInput): BuildStatementsResult {
  const parsed = parseBackupDocument(input.rawContent);
  const downloadedAt = input.downloadedAt ?? new Date().toISOString();
  const category = classifyKeyCategory(input.key);

  let docType: string | null = null;
  let schemaVersion: number | null = null;
  let backedUpAt: string | null = null;

  if (parsed.kind === 'receipt') {
    docType = parsed.doc.type;
    schemaVersion = intOrNull(parsed.doc.schemaVersion);
    backedUpAt = strOrNull(parsed.doc.backedUpAt);
  } else if (parsed.kind === 'reconciliation') {
    docType = parsed.doc.type;
    schemaVersion = intOrNull(parsed.doc.schemaVersion);
    backedUpAt = strOrNull(parsed.doc.backedUpAt);
  } else if (parsed.kind === 'settings') {
    docType = parsed.doc.type;
    schemaVersion = intOrNull(parsed.doc.schemaVersion);
    backedUpAt = strOrNull(parsed.doc.backedUpAt);
  } else if (parsed.json && typeof parsed.json === 'object' && !Array.isArray(parsed.json)) {
    const obj = parsed.json as Record<string, unknown>;
    docType = strOrNull(obj.type);
    schemaVersion = intOrNull(obj.schemaVersion);
    backedUpAt = strOrNull(obj.backedUpAt);
  }

  const statements: DbStatement[] = [
    {
      sql: UPSERT_S3_OBJECT_DOWNLOADED_SQL,
      params: [
        input.bucket,
        input.key,
        category,
        extractMonthFolder(input.key),
        input.lastModified ?? null,
        input.size ?? input.rawContent.length,
        input.etag ?? null,
        input.contentType ?? 'text/plain',
        input.rawContent,
        docType,
        schemaVersion,
        backedUpAt,
        downloadedAt,
      ],
    },
  ];

  if (parsed.kind === 'receipt') {
    statements.push(...buildReceiptStatements(input.bucket, input.key, parsed.doc));
  } else if (parsed.kind === 'reconciliation') {
    statements.push(...buildZReportStatements(input.bucket, input.key, parsed.doc));
  } else if (parsed.kind === 'settings') {
    statements.push(...buildSettingsStatements(input.bucket, input.key, parsed.doc));
  }

  return { parsed, statements };
}
