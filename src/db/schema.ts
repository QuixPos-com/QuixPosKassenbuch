import { parseBackupDocument } from '../qrParser';
import type { DbAdapter, DbStatement } from './types';

export const CURRENT_SCHEMA_VERSION = 2;

export const SCHEMA_V1_SQL = `
CREATE TABLE IF NOT EXISTS s3_objects (
  bucket          TEXT NOT NULL,
  s3_key          TEXT NOT NULL,
  category        TEXT NOT NULL,
  month_folder    TEXT,
  last_modified   TEXT,
  size            INTEGER,
  etag            TEXT,
  content_type    TEXT,
  raw_content     TEXT,
  doc_type        TEXT,
  schema_version  INTEGER,
  backed_up_at    TEXT,
  downloaded_at   TEXT,
  PRIMARY KEY (bucket, s3_key)
);

CREATE INDEX IF NOT EXISTS idx_s3_objects_bucket_cat
  ON s3_objects (bucket, category, last_modified DESC);

CREATE INDEX IF NOT EXISTS idx_s3_objects_bucket_pending
  ON s3_objects (bucket, downloaded_at);

CREATE INDEX IF NOT EXISTS idx_s3_objects_bucket_month
  ON s3_objects (bucket, month_folder, last_modified DESC);

CREATE TABLE IF NOT EXISTS receipts (
  bucket                           TEXT NOT NULL,
  s3_key                           TEXT NOT NULL,
  schema_version                   INTEGER,
  doc_type                         TEXT NOT NULL,
  backed_up_at                     TEXT,
  reason                           TEXT,
  cash_register_id                 TEXT,
  company                          TEXT,
  location_name                    TEXT,

  receipt_id                       TEXT,
  status                           TEXT,
  currency                         TEXT,
  total                            REAL,
  net_total                        REAL,
  tax_total                        REAL,
  tax_19_gross                     REAL,
  tax_19_net                       REAL,
  tax_19_tax                       REAL,
  tax_7_gross                      REAL,
  tax_7_net                        REAL,
  tax_7_tax                        REAL,
  tax_0_gross                      REAL,
  line_count                       INTEGER,
  item_qty_total                   REAL,
  created_at                       TEXT,
  completed_at                     TEXT,
  payment_method                   TEXT,
  cash_given                       REAL,
  cash_change                      REAL,
  return_of                        TEXT,
  reconciliation_id                INTEGER,
  customer_number                  TEXT,
  external_order_number            TEXT,
  note                             TEXT,
  synced                           INTEGER,
  s3_synced                        INTEGER,

  tse_transaction_number           TEXT,
  tse_error                        TEXT,
  tse_qr_string                    TEXT,
  tse_start_transaction_number     TEXT,
  tse_start_signature_counter      TEXT,
  tse_start_signature_value        TEXT,
  tse_start_log_time               TEXT,
  tse_start_serial_number          TEXT,
  tse_finish_signature_counter     TEXT,
  tse_finish_signature_value       TEXT,
  tse_finish_log_time              TEXT,
  tse_finish_process_type          TEXT,
  tse_context_client_id            TEXT,
  tse_context_process_data         TEXT,
  tse_context_public_key           TEXT,
  tse_context_algorithm            TEXT,
  tse_context_time_format          TEXT,
  tse_context_signing_time_format  TEXT,
  tse_context_note                 TEXT,
  tse_device_source                TEXT,
  tse_device_serial                TEXT,
  tse_device_algorithm             TEXT,
  tse_device_public_key            TEXT,
  tse_device_time_format           TEXT,
  tse_device_signing_time_format   TEXT,
  tse_device_leaf_certificate      TEXT,

  sumup_id                         TEXT,
  sumup_receipt_id                 TEXT,
  sumup_reader_id                  TEXT,
  sumup_client_transaction_id      TEXT,
  sumup_foreign_transaction_id     TEXT,
  sumup_transaction_code           TEXT,
  sumup_transaction_id             TEXT,
  sumup_card_last4                 TEXT,
  sumup_card_type                  TEXT,
  sumup_entry_mode                 TEXT,
  sumup_status                     TEXT,
  sumup_amount_minor               INTEGER,
  sumup_currency                   TEXT,
  sumup_created_at                 TEXT,
  sumup_updated_at                 TEXT,
  sumup_raw_json                   TEXT,

  PRIMARY KEY (bucket, s3_key),
  FOREIGN KEY (bucket, s3_key) REFERENCES s3_objects(bucket, s3_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_receipts_bucket_completed
  ON receipts (bucket, completed_at DESC);

CREATE INDEX IF NOT EXISTS idx_receipts_bucket_type
  ON receipts (bucket, doc_type, completed_at DESC);

CREATE INDEX IF NOT EXISTS idx_receipts_bucket_receipt_id
  ON receipts (bucket, receipt_id);

CREATE INDEX IF NOT EXISTS idx_receipts_bucket_reconciliation
  ON receipts (bucket, reconciliation_id);

CREATE INDEX IF NOT EXISTS idx_receipts_bucket_payment
  ON receipts (bucket, payment_method);

CREATE TABLE IF NOT EXISTS receipt_lines (
  bucket                TEXT NOT NULL,
  s3_key                TEXT NOT NULL,
  line_index            INTEGER NOT NULL,
  receipt_id            TEXT,
  line_id               TEXT,
  product_id            TEXT,
  sku                   TEXT,
  name                  TEXT,
  qty                   REAL,
  price                 REAL,
  rebate_pct            REAL,
  tax_rate              REAL,
  gross_amount          REAL,
  net_amount            REAL,
  tax_amount            REAL,
  cash_movement         TEXT,
  returned_from_line_id TEXT,
  PRIMARY KEY (bucket, s3_key, line_index),
  FOREIGN KEY (bucket, s3_key) REFERENCES receipts(bucket, s3_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_receipt_lines_bucket_sku
  ON receipt_lines (bucket, sku);

CREATE INDEX IF NOT EXISTS idx_receipt_lines_bucket_receipt
  ON receipt_lines (bucket, receipt_id);

CREATE TABLE IF NOT EXISTS z_reports (
  bucket                                TEXT NOT NULL,
  s3_key                                TEXT NOT NULL,
  schema_version                        INTEGER,
  backed_up_at                          TEXT,
  reconciliation_id                     INTEGER,
  created_at                            TEXT,
  s3_synced                             INTEGER,
  previous_reconciliation_id            INTEGER,
  previous_reconciliation_created_at    TEXT,
  previous_reconciliation_s3_synced     INTEGER,

  currency                              TEXT,
  cash_register_id                      TEXT,
  serial                                TEXT,
  company                               TEXT,
  location_name                         TEXT,
  address                               TEXT,
  zip                                   TEXT,
  city                                  TEXT,
  revenue_tax_id                        TEXT,

  first_receipt_id                      TEXT,
  first_receipt_created_at              TEXT,
  first_receipt_completed_at            TEXT,
  last_receipt_id                       TEXT,
  last_receipt_created_at               TEXT,
  last_receipt_completed_at             TEXT,
  receipts_embedded_count               INTEGER,

  sales_count                           INTEGER,
  sales_net                             REAL,
  sales_gross                           REAL,
  returns_count                         INTEGER,
  returns_net                           REAL,
  returns_gross                         REAL,
  net_total                             REAL,
  tax_total                             REAL,
  gross_total                           REAL,
  cancelled_count                       INTEGER,
  cancelled_net_total                   REAL,
  cancelled_gross_total                 REAL,

  cash_balance_old                      REAL,
  cash_gross                            REAL,
  deposits                              REAL,
  deposits_count                        INTEGER,
  withdrawals                           REAL,
  withdrawals_count                     INTEGER,
  non_cash_change                       REAL,
  tips                                  REAL,
  cash_balance                          REAL,
  cash_counted                          REAL,
  cash_difference                       REAL,
  cash_balance_new                      REAL,

  payment_cash                          REAL,
  payment_card                          REAL,
  payment_other                         REAL,
  payment_total                         REAL,
  payment_totals_json                   TEXT,

  tax_19_net                            REAL,
  tax_19_tax                            REAL,
  tax_19_gross                          REAL,
  tax_7_net                             REAL,
  tax_7_tax                             REAL,
  tax_7_gross                           REAL,
  tax_0_net                             REAL,
  tax_0_tax                             REAL,
  tax_0_gross                           REAL,

  tse_device_source                     TEXT,
  tse_device_serial                     TEXT,
  tse_device_algorithm                  TEXT,
  tse_device_public_key                 TEXT,
  tse_device_time_format                TEXT,
  tse_device_signing_time_format        TEXT,
  tse_device_leaf_certificate           TEXT,

  PRIMARY KEY (bucket, s3_key),
  FOREIGN KEY (bucket, s3_key) REFERENCES s3_objects(bucket, s3_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_z_reports_bucket_rec_id
  ON z_reports (bucket, reconciliation_id DESC);

CREATE INDEX IF NOT EXISTS idx_z_reports_bucket_created
  ON z_reports (bucket, created_at DESC);

CREATE TABLE IF NOT EXISTS z_report_tax_rows (
  bucket            TEXT NOT NULL,
  s3_key            TEXT NOT NULL,
  reconciliation_id INTEGER,
  rate              REAL NOT NULL,
  net               REAL,
  tax               REAL,
  gross             REAL,
  PRIMARY KEY (bucket, s3_key, rate),
  FOREIGN KEY (bucket, s3_key) REFERENCES z_reports(bucket, s3_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS z_report_cancelled (
  bucket            TEXT NOT NULL,
  s3_key            TEXT NOT NULL,
  reconciliation_id INTEGER,
  cancel_index      INTEGER NOT NULL,
  receipt_id        TEXT,
  reason            TEXT,
  net               REAL,
  gross             REAL,
  PRIMARY KEY (bucket, s3_key, cancel_index),
  FOREIGN KEY (bucket, s3_key) REFERENCES z_reports(bucket, s3_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings_snapshots (
  bucket           TEXT NOT NULL,
  s3_key           TEXT NOT NULL,
  schema_version   INTEGER,
  backed_up_at     TEXT,
  source           TEXT,
  company          TEXT,
  location_name    TEXT,
  address          TEXT,
  zip              TEXT,
  city             TEXT,
  revenue_tax_id   TEXT,
  cash_register_id TEXT,
  currency         TEXT,
  language         TEXT,
  settings_json    TEXT,
  PRIMARY KEY (bucket, s3_key),
  FOREIGN KEY (bucket, s3_key) REFERENCES s3_objects(bucket, s3_key) ON DELETE CASCADE
);
`;

export const SCHEMA_V2_SQL = `
CREATE TABLE IF NOT EXISTS z_report_receipts (
  bucket            TEXT NOT NULL,
  s3_key            TEXT NOT NULL,
  reconciliation_id INTEGER NOT NULL,
  receipt_id        TEXT NOT NULL,
  PRIMARY KEY (bucket, s3_key, receipt_id),
  FOREIGN KEY (bucket, s3_key) REFERENCES z_reports(bucket, s3_key) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_z_report_receipts_lookup
  ON z_report_receipts (bucket, receipt_id);

CREATE INDEX IF NOT EXISTS idx_z_report_receipts_rec
  ON z_report_receipts (bucket, reconciliation_id);
`;

async function backfillZReportReceipts(db: DbAdapter): Promise<void> {
  const zObjects = await db.select<{
    bucket: string;
    s3_key: string;
    raw_content: string;
  }>(
    `SELECT o.bucket, o.s3_key, o.raw_content
     FROM s3_objects o
     JOIN z_reports z ON z.bucket = o.bucket AND z.s3_key = o.s3_key
     WHERE o.raw_content IS NOT NULL`,
  );

  if (zObjects.length === 0) return;

  const insertSql = `
    INSERT OR REPLACE INTO z_report_receipts (
      bucket, s3_key, reconciliation_id, receipt_id
    ) VALUES (?, ?, ?, ?)
  `;
  const linkStmts: DbStatement[] = [];

  for (const row of zObjects) {
    try {
      const parsed = parseBackupDocument(row.raw_content);
      if (parsed.kind !== 'reconciliation') continue;
      const doc = parsed.doc;
      const rep = (doc.report ?? {}) as Record<string, unknown>;
      const recMeta = ((rep.reconciliation ?? doc.reconciliation) ?? {}) as Record<string, unknown>;
      const recIdNum = Number(recMeta.id ?? doc.reconciliation?.id);
      if (!Number.isFinite(recIdNum)) continue;
      const recId = Math.trunc(recIdNum);

      const seenIds = new Set<string>();
      if (Array.isArray(doc.receipts)) {
        for (const r of doc.receipts) {
          const rid = typeof r?.id === 'string' ? r.id.trim() : '';
          if (rid) seenIds.add(rid);
        }
      }
      if (Array.isArray(rep.cancelled)) {
        for (const c of rep.cancelled) {
          const rec = c && typeof c === 'object' ? (c as Record<string, unknown>) : null;
          const rid = typeof rec?.id === 'string' ? rec.id.trim() : '';
          if (rid) seenIds.add(rid);
        }
      }

      for (const rid of seenIds) {
        linkStmts.push({
          sql: insertSql,
          params: [row.bucket, row.s3_key, recId, rid],
        });
      }
    } catch {
      // Ignore malformed raw documents during migration
    }
  }

  const CHUNK_SIZE = 400;
  for (let i = 0; i < linkStmts.length; i += CHUNK_SIZE) {
    await db.batch(linkStmts.slice(i, i + CHUNK_SIZE));
  }

  await db.execute(
    `UPDATE receipts
     SET reconciliation_id = (
       SELECT zr.reconciliation_id
       FROM z_report_receipts zr
       WHERE zr.bucket = receipts.bucket
         AND zr.receipt_id = receipts.receipt_id
       ORDER BY zr.reconciliation_id DESC
       LIMIT 1
     )
     WHERE reconciliation_id IS NULL
       AND receipt_id IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM z_report_receipts zr
         WHERE zr.bucket = receipts.bucket
           AND zr.receipt_id = receipts.receipt_id
       )`,
  );
}

export async function runMigrations(db: DbAdapter): Promise<void> {
  const rows = await db.select<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = Number(rows[0]?.user_version ?? 0);

  if (currentVersion < 1) {
    await db.execScript(SCHEMA_V1_SQL);
  }

  if (currentVersion < 2) {
    await db.execScript(SCHEMA_V2_SQL);
    if (currentVersion >= 1) {
      await backfillZReportReceipts(db);
    }
    await db.execScript(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION};`);
  }
}
