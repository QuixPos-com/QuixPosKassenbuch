import { formatZReportDocRef, formatZReportId } from '../qrParser';
import type { DbAdapter } from '../db/types';

export type ChartOfAccounts = 'SKR03' | 'SKR04';
export type ExportGranularity = 'z_reports' | 'receipts';
export type ExportFormat = 'datev' | 'lexware';

export interface AccountMapping {
  cashAccount: string; // Kasse
  cardTransitAccount: string; // Geldtransit EC / SumUp
  bankTransitAccount: string; // Geldtransit Bank (Einlagen / Entnahmen)
  invoiceReceivableAccount: string; // Forderungen / Rechnung
  revenue19Account: string; // Erlöse 19% USt (Automatikkonto)
  revenue7Account: string; // Erlöse 7% USt (Automatikkonto)
  revenue0Account: string; // Erlöse 0% / steuerfrei
  cashDiffExpenseAccount: string; // Kassendifferenz (Fehlbetrag / Aufwand)
  cashDiffIncomeAccount: string; // Kassendifferenz (Überschuss / Ertrag)
}

export interface AccountingExportConfig {
  chart: ChartOfAccounts;
  granularity: ExportGranularity;
  dateFrom: string; // YYYY-MM-DD (empty = no lower bound)
  dateTo: string; // YYYY-MM-DD (empty = no upper bound)
  consultantNumber: string; // DATEV Beraternummer (1001..9999999)
  clientNumber: string; // DATEV Mandantennummer (1..99999)
  fiscalYearStart: string; // YYYYMMDD (auto-derived if blank)
  label: string; // Stapelbezeichnung
  accounts: AccountMapping;
}

export interface ExportBookingRow {
  dateIso: string; // YYYY-MM-DD
  docRef: string; // Z-0001 or R00001
  text: string;
  amount: number; // Always positive
  debitAccount: string; // Sollkonto
  creditAccount: string; // Habenkonto
  taxRate: number; // 19, 7, 0
  netAmount: number;
  taxAmount: number;
  currency: string;
  /** Empty for DATEV automatic VAT accounts (8400/4400/8300/4300), explicit key for Lexware informational column */
  datevBuKey: string;
  lexwareTaxKey: string;
  tseTxNumber?: string | null;
  cashBalanceAfter?: number | null;
}

export interface ExportGenerationResult {
  format: ExportFormat;
  filename: string;
  content: string;
  rowCount: number;
  totalGrossVolume: number;
  dateFrom: string;
  dateTo: string;
  sourceRecordsCount: number;
}

export const SKR03_DEFAULT_ACCOUNTS: AccountMapping = {
  cashAccount: '1000',
  cardTransitAccount: '1360',
  bankTransitAccount: '1361',
  invoiceReceivableAccount: '1400',
  revenue19Account: '8400',
  revenue7Account: '8300',
  revenue0Account: '8100',
  cashDiffExpenseAccount: '2300',
  cashDiffIncomeAccount: '2700',
};

export const SKR04_DEFAULT_ACCOUNTS: AccountMapping = {
  cashAccount: '1600',
  cardTransitAccount: '1460',
  bankTransitAccount: '1461',
  invoiceReceivableAccount: '1200',
  revenue19Account: '4400',
  revenue7Account: '4300',
  revenue0Account: '4100',
  cashDiffExpenseAccount: '6895',
  cashDiffIncomeAccount: '4989',
};

export const EXPORT_CONFIG_STORAGE_KEY = 'quixpos_kassenbuch_export_cfg_v1';

export function getDefaultAccounts(chart: ChartOfAccounts): AccountMapping {
  return chart === 'SKR04' ? { ...SKR04_DEFAULT_ACCOUNTS } : { ...SKR03_DEFAULT_ACCOUNTS };
}

export function loadSavedExportConfig(): AccountingExportConfig {
  const fallback: AccountingExportConfig = {
    chart: 'SKR03',
    granularity: 'z_reports',
    dateFrom: '',
    dateTo: '',
    consultantNumber: '1001',
    clientNumber: '1',
    fiscalYearStart: '',
    label: 'QuixPOS Kassenbuch',
    accounts: getDefaultAccounts('SKR03'),
  };
  try {
    const raw = localStorage.getItem(EXPORT_CONFIG_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AccountingExportConfig>;
    const chart: ChartOfAccounts = parsed.chart === 'SKR04' ? 'SKR04' : 'SKR03';
    return {
      ...fallback,
      ...parsed,
      chart,
      granularity: parsed.granularity === 'receipts' ? 'receipts' : 'z_reports',
      accounts: {
        ...getDefaultAccounts(chart),
        ...(parsed.accounts ?? {}),
      },
    };
  } catch {
    return fallback;
  }
}

export function saveExportConfig(config: AccountingExportConfig): void {
  try {
    localStorage.setItem(EXPORT_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage failures
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function formatDecimalDe(val: number): string {
  return round2(val).toFixed(2).replace('.', ',');
}

function escapeCsvCell(val: string, forceQuote = false): string {
  const cleaned = val.replace(/\r?\n/g, ' ').trim();
  if (forceQuote || cleaned.includes(';') || cleaned.includes('"')) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

function truncate(text: string, maxLen: number): string {
  const s = text.replace(/\r?\n/g, ' ').trim();
  return s.length <= maxLen ? s : s.slice(0, maxLen);
}

function isoToYmdCompact(isoDate: string): string {
  return isoDate.replace(/-/g, '').slice(0, 8);
}

function isoToDatevBelegdatum(isoDate: string): string {
  // DATEV Belegdatum is DDMM (4 digits, leading zero kept if day < 10)
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return '';
  return `${parts[2]}${parts[1]}`;
}

function isoToGermanDate(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function formatDatevTimestamp(date: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}000`
  );
}

function revenueAccountForRate(rate: number, accounts: AccountMapping): string {
  if (Math.abs(rate - 19) < 0.01) return accounts.revenue19Account;
  if (Math.abs(rate - 7) < 0.01) return accounts.revenue7Account;
  return accounts.revenue0Account;
}

function lexwareTaxKeyForRate(rate: number): string {
  if (Math.abs(rate - 19) < 0.01) return '3';
  if (Math.abs(rate - 7) < 0.01) return '2';
  return '0';
}

interface ZReportRow {
  s3_key: string;
  reconciliation_id: string | number;
  created_at: string;
  currency: string;
  first_receipt_id: string | null;
  last_receipt_id: string | null;
  gross_total: number;
  net_total: number;
  tax_total: number;
  payment_cash: number;
  payment_card: number;
  payment_other: number;
  deposits: number;
  deposits_count: number;
  withdrawals: number;
  withdrawals_count: number;
  cash_difference: number;
  cash_balance_new: number;
}

interface ZTaxRow {
  s3_key: string;
  rate: number;
  net: number;
  tax: number;
  gross: number;
}

interface ReceiptExportRow {
  s3_key: string;
  doc_type: string;
  receipt_id: string | null;
  completed_at: string | null;
  created_at: string | null;
  currency: string | null;
  total: number;
  net_total: number;
  tax_total: number;
  tax_19_gross: number;
  tax_19_net: number;
  tax_19_tax: number;
  tax_7_gross: number;
  tax_7_net: number;
  tax_7_tax: number;
  tax_0_gross: number;
  payment_method: string | null;
  reconciliation_id: string | number | null;
  tse_transaction_number: string | null;
  sumup_card_type: string | null;
}

export async function buildBookingRowsFromDb(
  db: DbAdapter,
  bucket: string,
  config: AccountingExportConfig,
): Promise<{
  rows: ExportBookingRow[];
  sourceRecordsCount: number;
  effectiveDateFrom: string;
  effectiveDateTo: string;
}> {
  const acc = config.accounts;
  const rows: ExportBookingRow[] = [];

  if (config.granularity === 'z_reports') {
    const whereParts = ['bucket = ?'];
    const params: (string | number)[] = [bucket];
    if (config.dateFrom) {
      whereParts.push('substr(created_at, 1, 10) >= ?');
      params.push(config.dateFrom);
    }
    if (config.dateTo) {
      whereParts.push('substr(created_at, 1, 10) <= ?');
      params.push(config.dateTo);
    }

    const zReports = await db.select<ZReportRow>(
      `SELECT
         s3_key, reconciliation_id, created_at, currency,
         first_receipt_id, last_receipt_id,
         gross_total, net_total, tax_total,
         payment_cash, payment_card, payment_other,
         deposits, deposits_count, withdrawals, withdrawals_count,
         cash_difference, cash_balance_new
       FROM z_reports
       WHERE ${whereParts.join(' AND ')}
       ORDER BY created_at ASC, s3_key ASC`,
      params,
    );

    const taxRowsAll = await db.select<ZTaxRow>(
      `SELECT s3_key, rate, net, tax, gross
       FROM z_report_tax_rows
       WHERE bucket = ?
       ORDER BY rate DESC`,
      [bucket],
    );
    const taxByZ = new Map<string, ZTaxRow[]>();
    for (const tr of taxRowsAll) {
      const list = taxByZ.get(tr.s3_key) ?? [];
      list.push(tr);
      taxByZ.set(tr.s3_key, list);
    }

    for (const z of zReports) {
      const dateIso = String(z.created_at ?? '').slice(0, 10);
      if (!dateIso) continue;
      const zLabel = formatZReportId(z.reconciliation_id);
      const docRef = formatZReportDocRef(z.reconciliation_id);
      const currency = z.currency || 'EUR';
      const rangeSuffix =
        z.first_receipt_id && z.last_receipt_id
          ? ` (${z.first_receipt_id}-${z.last_receipt_id})`
          : '';

      // 1. Gross revenue postings split by VAT rate (Debit Kasse, Credit Erlöse)
      const zTaxRows = taxByZ.get(z.s3_key) ?? [];
      if (zTaxRows.length > 0) {
        for (const tr of zTaxRows) {
          const gross = round2(num(tr.gross));
          if (Math.abs(gross) < 0.005) continue;
          const revAcc = revenueAccountForRate(num(tr.rate), acc);
          const isPositive = gross > 0;
          rows.push({
            dateIso,
            docRef,
            text: truncate(`Tagesumsatz ${num(tr.rate)}% ${zLabel}${rangeSuffix}`, 60),
            amount: Math.abs(gross),
            debitAccount: isPositive ? acc.cashAccount : revAcc,
            creditAccount: isPositive ? revAcc : acc.cashAccount,
            taxRate: num(tr.rate),
            netAmount: Math.abs(round2(num(tr.net))),
            taxAmount: Math.abs(round2(num(tr.tax))),
            currency,
            datevBuKey: '', // Automatic VAT account in SKR03/SKR04
            lexwareTaxKey: lexwareTaxKeyForRate(num(tr.rate)),
            cashBalanceAfter: round2(num(z.cash_balance_new)),
          });
        }
      } else if (Math.abs(num(z.gross_total)) >= 0.005) {
        const gross = round2(num(z.gross_total));
        const isPositive = gross > 0;
        rows.push({
          dateIso,
          docRef,
          text: truncate(`Tagesumsatz ${zLabel}${rangeSuffix}`, 60),
          amount: Math.abs(gross),
          debitAccount: isPositive ? acc.cashAccount : acc.revenue19Account,
          creditAccount: isPositive ? acc.revenue19Account : acc.cashAccount,
          taxRate: 19,
          netAmount: Math.abs(round2(num(z.net_total))),
          taxAmount: Math.abs(round2(num(z.tax_total))),
          currency,
          datevBuKey: '',
          lexwareTaxKey: '3',
          cashBalanceAfter: round2(num(z.cash_balance_new)),
        });
      }

      // 2. Non-cash card payments transfer (Debit EC/SumUp Transit, Credit Kasse)
      // Keeps Kasse closing balance exact while preserving multi-rate VAT revenue splits.
      const cardTotal = round2(num(z.payment_card) + num(z.payment_other));
      if (Math.abs(cardTotal) >= 0.005) {
        const isPositive = cardTotal > 0;
        rows.push({
          dateIso,
          docRef,
          text: truncate(`Kartenzahlungen SumUp ${zLabel}`, 60),
          amount: Math.abs(cardTotal),
          debitAccount: isPositive ? acc.cardTransitAccount : acc.cashAccount,
          creditAccount: isPositive ? acc.cashAccount : acc.cardTransitAccount,
          taxRate: 0,
          netAmount: Math.abs(cardTotal),
          taxAmount: 0,
          currency,
          datevBuKey: '',
          lexwareTaxKey: '0',
          cashBalanceAfter: round2(num(z.cash_balance_new)),
        });
      }

      // 3. Cash deposits (Debit Kasse, Credit Bank Transit)
      const deposits = round2(num(z.deposits));
      if (deposits >= 0.005) {
        rows.push({
          dateIso,
          docRef,
          text: truncate(
            `Kasseneinlage (${num(z.deposits_count)}x) ${zLabel}`,
            60,
          ),
          amount: deposits,
          debitAccount: acc.cashAccount,
          creditAccount: acc.bankTransitAccount,
          taxRate: 0,
          netAmount: deposits,
          taxAmount: 0,
          currency,
          datevBuKey: '',
          lexwareTaxKey: '0',
          cashBalanceAfter: round2(num(z.cash_balance_new)),
        });
      }

      // 4. Cash withdrawals (Debit Bank Transit, Credit Kasse)
      const withdrawals = round2(num(z.withdrawals));
      if (withdrawals >= 0.005) {
        rows.push({
          dateIso,
          docRef,
          text: truncate(
            `Kassenentnahme (${num(z.withdrawals_count)}x) ${zLabel}`,
            60,
          ),
          amount: withdrawals,
          debitAccount: acc.bankTransitAccount,
          creditAccount: acc.cashAccount,
          taxRate: 0,
          netAmount: withdrawals,
          taxAmount: 0,
          currency,
          datevBuKey: '',
          lexwareTaxKey: '0',
          cashBalanceAfter: round2(num(z.cash_balance_new)),
        });
      }

      // 5. Cash count difference (if non-zero)
      const cashDiff = round2(num(z.cash_difference));
      if (Math.abs(cashDiff) >= 0.005) {
        const isSurplus = cashDiff > 0;
        rows.push({
          dateIso,
          docRef,
          text: truncate(
            `Kassendifferenz (${isSurplus ? 'Überschuss' : 'Fehlbetrag'}) ${zLabel}`,
            60,
          ),
          amount: Math.abs(cashDiff),
          debitAccount: isSurplus ? acc.cashAccount : acc.cashDiffExpenseAccount,
          creditAccount: isSurplus ? acc.cashDiffIncomeAccount : acc.cashAccount,
          taxRate: 0,
          netAmount: Math.abs(cashDiff),
          taxAmount: 0,
          currency,
          datevBuKey: '',
          lexwareTaxKey: '0',
          cashBalanceAfter: round2(num(z.cash_balance_new)),
        });
      }
    }

    const effectiveDateFrom =
      config.dateFrom || (zReports[0]?.created_at ?? '').slice(0, 10);
    const effectiveDateTo =
      config.dateTo || (zReports[zReports.length - 1]?.created_at ?? '').slice(0, 10);

    return {
      rows,
      sourceRecordsCount: zReports.length,
      effectiveDateFrom,
      effectiveDateTo,
    };
  }

  // Granularity = individual receipts (receipt, retoure, invoice, deposit, withdrawal; excludes cancelled stornos)
  const whereParts = [
    '_rn = 1',
    "doc_type IN ('receipt', 'retoure', 'invoice', 'deposit', 'withdrawal')",
  ];
  const params: (string | number)[] = [bucket];
  if (config.dateFrom) {
    whereParts.push('substr(COALESCE(completed_at, created_at), 1, 10) >= ?');
    params.push(config.dateFrom);
  }
  if (config.dateTo) {
    whereParts.push('substr(COALESCE(completed_at, created_at), 1, 10) <= ?');
    params.push(config.dateTo);
  }

  const receipts = await db.select<ReceiptExportRow>(
    `WITH canonical_receipts AS (
       SELECT
         *,
         ROW_NUMBER() OVER (
           PARTITION BY COALESCE(NULLIF(receipt_id, ''), s3_key)
           ORDER BY
             CASE WHEN doc_type = 'storno' OR status = 'cancelled' THEN 1 ELSE 0 END DESC,
             CASE WHEN tse_transaction_number IS NOT NULL AND tse_transaction_number <> '' THEN 1 ELSE 0 END DESC,
             COALESCE(backed_up_at, completed_at, created_at, '') DESC,
             s3_key DESC
         ) AS _rn
       FROM receipts
       WHERE bucket = ?
     )
     SELECT
       s3_key, doc_type, receipt_id, completed_at, created_at, currency,
       total, net_total, tax_total,
       tax_19_gross, tax_19_net, tax_19_tax,
       tax_7_gross, tax_7_net, tax_7_tax,
       tax_0_gross,
       payment_method, reconciliation_id, tse_transaction_number, sumup_card_type
     FROM canonical_receipts
     WHERE ${whereParts.join(' AND ')}
     ORDER BY COALESCE(completed_at, created_at) ASC, receipt_id ASC`,
    params,
  );

  for (const r of receipts) {
    const dateIso = String(r.completed_at || r.created_at || '').slice(0, 10);
    if (!dateIso) continue;
    const docRef = truncate(r.receipt_id || r.s3_key.split('/').pop() || 'BELEG', 36);
    const currency = r.currency || 'EUR';

    if (r.doc_type === 'deposit' || r.doc_type === 'withdrawal') {
      const amt = Math.abs(round2(num(r.total)));
      if (amt < 0.005) continue;
      const isDeposit = r.doc_type === 'deposit';
      rows.push({
        dateIso,
        docRef,
        text: truncate(`${isDeposit ? 'Kasseneinlage' : 'Kassenentnahme'} ${docRef}`, 60),
        amount: amt,
        debitAccount: isDeposit ? acc.cashAccount : acc.bankTransitAccount,
        creditAccount: isDeposit ? acc.bankTransitAccount : acc.cashAccount,
        taxRate: 0,
        netAmount: amt,
        taxAmount: 0,
        currency,
        datevBuKey: '',
        lexwareTaxKey: '0',
        tseTxNumber: r.tse_transaction_number,
      });
      continue;
    }

    const pm = String(r.payment_method ?? '').toLowerCase();
    const counterAssetAccount =
      pm === 'card'
        ? acc.cardTransitAccount
        : pm === 'invoice' || r.doc_type === 'invoice'
          ? acc.invoiceReceivableAccount
          : acc.cashAccount;

    const pmLabel =
      pm === 'card'
        ? r.sumup_card_type
          ? `Karte/${r.sumup_card_type}`
          : 'Karte'
        : pm === 'invoice' || r.doc_type === 'invoice'
          ? 'Rechnung'
          : 'Bar';

    const taxBuckets: Array<{ rate: number; gross: number; net: number; tax: number }> = [
      { rate: 19, gross: round2(num(r.tax_19_gross)), net: round2(num(r.tax_19_net)), tax: round2(num(r.tax_19_tax)) },
      { rate: 7, gross: round2(num(r.tax_7_gross)), net: round2(num(r.tax_7_net)), tax: round2(num(r.tax_7_tax)) },
      { rate: 0, gross: round2(num(r.tax_0_gross)), net: round2(num(r.tax_0_gross)), tax: 0 },
    ].filter((b) => Math.abs(b.gross) >= 0.005);

    if (taxBuckets.length === 0 && Math.abs(num(r.total)) >= 0.005) {
      taxBuckets.push({
        rate: 19,
        gross: round2(num(r.total)),
        net: round2(num(r.net_total)),
        tax: round2(num(r.tax_total)),
      });
    }

    for (const tb of taxBuckets) {
      const revAcc = revenueAccountForRate(tb.rate, acc);
      const isPositive = tb.gross > 0;
      const prefix = r.doc_type === 'retoure' ? 'Retoure' : r.doc_type === 'invoice' ? 'Rechnung' : 'Beleg';
      rows.push({
        dateIso,
        docRef,
        text: truncate(`${prefix} ${docRef} ${pmLabel} ${tb.rate}%`, 60),
        amount: Math.abs(tb.gross),
        debitAccount: isPositive ? counterAssetAccount : revAcc,
        creditAccount: isPositive ? revAcc : counterAssetAccount,
        taxRate: tb.rate,
        netAmount: Math.abs(tb.net),
        taxAmount: Math.abs(tb.tax),
        currency,
        datevBuKey: '',
        lexwareTaxKey: lexwareTaxKeyForRate(tb.rate),
        tseTxNumber: r.tse_transaction_number,
      });
    }
  }

  const effectiveDateFrom =
    config.dateFrom || String(receipts[0]?.completed_at || receipts[0]?.created_at || '').slice(0, 10);
  const effectiveDateTo =
    config.dateTo ||
    String(
      receipts[receipts.length - 1]?.completed_at || receipts[receipts.length - 1]?.created_at || '',
    ).slice(0, 10);

  return {
    rows,
    sourceRecordsCount: receipts.length,
    effectiveDateFrom,
    effectiveDateTo,
  };
}

/**
 * Generates an official DATEV EXTF Buchungsstapel CSV (v700, Format-Kategorie 21).
 */
export function formatDatevExtfCsv(
  rows: ExportBookingRow[],
  config: AccountingExportConfig,
  effectiveDateFrom: string,
  effectiveDateTo: string,
  sourceRecordsCount: number,
  now = new Date(),
): ExportGenerationResult {
  const fromCompact = isoToYmdCompact(effectiveDateFrom) || `${now.getFullYear()}0101`;
  const toCompact = isoToYmdCompact(effectiveDateTo) || `${now.getFullYear()}1231`;
  const wjBeginn =
    config.fiscalYearStart.replace(/\D/g, '').slice(0, 8) || `${fromCompact.slice(0, 4)}0101`;
  const consultant = config.consultantNumber.replace(/\D/g, '') || '1001';
  const client = config.clientNumber.replace(/\D/g, '') || '1';
  const skrCode = config.chart === 'SKR04' ? '04' : '03';
  const label = truncate(config.label || 'QuixPOS Kassenbuch', 30);

  // Line 1: Official DATEV EXTF v700 header (31 fields)
  const extfHeader = [
    '"EXTF"',
    '700',
    '21',
    '"Buchungsstapel"',
    '13',
    formatDatevTimestamp(now),
    '',
    '"RE"',
    '"QuixPosKassenbuch"',
    '""',
    consultant,
    client,
    wjBeginn,
    '4',
    fromCompact,
    toCompact,
    escapeCsvCell(label, true),
    '""',
    '1',
    '0',
    '0',
    '"EUR"',
    '',
    '',
    '',
    '""',
    escapeCsvCell(skrCode, true),
    '',
    '',
    '""',
    '""',
  ].join(';');

  // Line 2: Official DATEV Buchungsstapel column header names
  const columnsHeader = [
    'Umsatz (ohne Soll/Haben-Kz)',
    'Soll/Haben-Kz',
    'WKZ Umsatz',
    'Kurs',
    'Basis-Umsatz',
    'WKZ Basis-Umsatz',
    'Konto',
    'Gegenkonto (ohne BU-Schlüssel)',
    'BU-Schlüssel',
    'Belegdatum',
    'Belegfeld 1',
    'Belegfeld 2',
    'Skonto',
    'Buchungstext',
  ].join(';');

  let totalGrossVolume = 0;
  const dataLines = rows.map((row) => {
    totalGrossVolume += row.amount;
    return [
      formatDecimalDe(row.amount),
      '"S"',
      escapeCsvCell(row.currency || 'EUR', true),
      '',
      '',
      '',
      row.debitAccount,
      row.creditAccount,
      row.datevBuKey,
      isoToDatevBelegdatum(row.dateIso),
      escapeCsvCell(truncate(row.docRef, 36), true),
      '',
      '',
      escapeCsvCell(truncate(row.text, 60), true),
    ].join(';');
  });

  const bom = '\uFEFF';
  const content = `${bom}${[extfHeader, columnsHeader, ...dataLines].join('\r\n')}\r\n`;
  const scopeTag = config.granularity === 'z_reports' ? 'ZBerichte' : 'Belege';
  const filename = `EXTF_Buchungsstapel_${config.chart}_${scopeTag}_${fromCompact}_${toCompact}.csv`;

  return {
    format: 'datev',
    filename,
    content,
    rowCount: rows.length,
    totalGrossVolume: round2(totalGrossVolume),
    dateFrom: effectiveDateFrom,
    dateTo: effectiveDateTo,
    sourceRecordsCount,
  };
}

/**
 * Generates a Lexware buchhalter / Lexware Office compatible ASCII/CSV Buchungsdaten export.
 */
export function formatLexwareCsv(
  rows: ExportBookingRow[],
  config: AccountingExportConfig,
  effectiveDateFrom: string,
  effectiveDateTo: string,
  sourceRecordsCount: number,
  now = new Date(),
): ExportGenerationResult {
  const fromCompact = isoToYmdCompact(effectiveDateFrom) || `${now.getFullYear()}0101`;
  const toCompact = isoToYmdCompact(effectiveDateTo) || `${now.getFullYear()}1231`;

  const header = [
    'Belegdatum',
    'Buchungsdatum',
    'Belegnummer',
    'Buchungstext',
    'Buchungsbetrag',
    'Sollkonto',
    'Habenkonto',
    'Steuerschluessel',
    'Steuersatz',
    'Nettobetrag',
    'Steuerbetrag',
    'Waehrung',
    'Kassenbestand',
    'TSE_Transaktionsnr',
  ].join(';');

  let totalGrossVolume = 0;
  const dataLines = rows.map((row) => {
    totalGrossVolume += row.amount;
    const dateDe = isoToGermanDate(row.dateIso);
    return [
      dateDe,
      dateDe,
      escapeCsvCell(row.docRef),
      escapeCsvCell(truncate(row.text, 80)),
      formatDecimalDe(row.amount),
      row.debitAccount,
      row.creditAccount,
      row.lexwareTaxKey,
      formatDecimalDe(row.taxRate),
      formatDecimalDe(row.netAmount),
      formatDecimalDe(row.taxAmount),
      row.currency || 'EUR',
      row.cashBalanceAfter !== null && row.cashBalanceAfter !== undefined
        ? formatDecimalDe(row.cashBalanceAfter)
        : '',
      row.tseTxNumber ? escapeCsvCell(row.tseTxNumber) : '',
    ].join(';');
  });

  const bom = '\uFEFF';
  const content = `${bom}${[header, ...dataLines].join('\r\n')}\r\n`;
  const scopeTag = config.granularity === 'z_reports' ? 'ZBerichte' : 'Belege';
  const filename = `Lexware_Buchungsdaten_${config.chart}_${scopeTag}_${fromCompact}_${toCompact}.csv`;

  return {
    format: 'lexware',
    filename,
    content,
    rowCount: rows.length,
    totalGrossVolume: round2(totalGrossVolume),
    dateFrom: effectiveDateFrom,
    dateTo: effectiveDateTo,
    sourceRecordsCount,
  };
}

export async function generateAccountingExport(
  db: DbAdapter,
  bucket: string,
  format: ExportFormat,
  config: AccountingExportConfig,
): Promise<ExportGenerationResult> {
  const { rows, sourceRecordsCount, effectiveDateFrom, effectiveDateTo } =
    await buildBookingRowsFromDb(db, bucket, config);

  if (format === 'datev') {
    return formatDatevExtfCsv(
      rows,
      config,
      effectiveDateFrom,
      effectiveDateTo,
      sourceRecordsCount,
    );
  }
  return formatLexwareCsv(
    rows,
    config,
    effectiveDateFrom,
    effectiveDateTo,
    sourceRecordsCount,
  );
}
