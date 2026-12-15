import type { DbReconciliationCrossCheck } from '../reconciliationChecks';
import type { DbAdapter } from './types';

export interface MonthlyStatRow {
  month: string;
  zCount: number;
  salesCount: number;
  grossTotal: number;
  netTotal: number;
  taxTotal: number;
  paymentCash: number;
  paymentCard: number;
  cardPct: number;
  avgDailyGross: number;
  momDailyGrowthPct: number | null;
  deposits: number;
  withdrawals: number;
}

export interface DailyZPoint {
  s3Key: string;
  reconciliationId: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
  salesCount: number;
  grossTotal: number;
  netTotal: number;
  taxTotal: number;
  paymentCash: number;
  paymentCard: number;
  cashBalanceOld: number;
  cashBalanceNew: number;
  cashDifference: number;
  deposits: number;
  withdrawals: number;
  cancelledCount: number;
  returnsCount: number;
  currency: string;
}

export interface WeekdayStatRow {
  weekdayIndex: number; // 0 = Sun, 1 = Mon, ... 6 = Sat
  daysCount: number;
  receiptCount: number;
  grossTotal: number;
  avgPerDay: number;
}

export interface HourlyStatRow {
  hour: number; // 0..23
  receiptCount: number;
  grossTotal: number;
}

export interface CardBrandStatRow {
  cardType: string;
  txCount: number;
  sharePct: number;
  grossTotal: number;
}

export interface TopProductStatRow {
  name: string;
  sku: string | null;
  qtyTotal: number;
  grossTotal: number;
  avgPrice: number;
}

export interface DashboardAnalytics {
  currency: string;
  totalCatalogObjects: number;
  cachedObjects: number;
  zReportCount: number;
  receiptCount: number;
  invoiceCount: number;
  invoiceGrossTotal: number;

  // Revenue KPIs
  grossRevenue: number;
  netRevenue: number;
  taxRevenue: number;
  totalSalesCount: number;
  totalReturnsCount: number;
  totalReturnsGross: number;
  totalStornoCount: number;
  totalStornoGross: number;
  avgDailyRevenue: number;
  avgTicketSize: number;
  avgItemsPerReceipt: number;
  firstDate: string | null;
  lastDate: string | null;

  // Midterm revenue growth (recent 30 Z-days vs prior 30 Z-days, or 2nd half vs 1st half if < 60 Z-days)
  midtermWindowDays: number;
  midtermRecentGross: number;
  midtermPriorGross: number;
  midtermRecentAvgDay: number;
  midtermPriorAvgDay: number;
  midtermGrowthPct: number | null;

  // Cashbook & Cash Balance KPIs
  latestZReportId: string | null;
  latestZReportDate: string | null;
  latestZReportKey: string | null;
  currentCashBalance: number | null;
  openingCashBalance: number | null;
  totalDeposits: number;
  totalDepositsCount: number;
  totalWithdrawals: number;
  totalWithdrawalsCount: number;
  cumulativeCashDifference: number;
  cashDiffDaysCount: number;
  cashChainBreakCount: number;

  // Payment / Card KPIs
  paymentCashTotal: number;
  paymentCardTotal: number;
  paymentOtherTotal: number;
  cardPct: number;
  recentCardPct: number | null;
  priorCardPct: number | null;
  cardPctDeltaPp: number | null;

  // Compliance / TSE health
  tseErrorCount: number;
  tseTotalDocs: number;
  tseErrorRatePct: number;

  // Breakdowns
  monthly: MonthlyStatRow[];
  dailySeries: DailyZPoint[];
  weekdays: WeekdayStatRow[];
  hourly: HourlyStatRow[];
  cardBrands: CardBrandStatRow[];
  topProducts: TopProductStatRow[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

const CANONICAL_RECEIPT_RANK_SQL = `
  ROW_NUMBER() OVER (
    PARTITION BY COALESCE(NULLIF(receipt_id, ''), s3_key)
    ORDER BY
      CASE WHEN doc_type = 'storno' OR status = 'cancelled' THEN 1 ELSE 0 END DESC,
      CASE WHEN tse_transaction_number IS NOT NULL AND tse_transaction_number <> '' THEN 1 ELSE 0 END DESC,
      COALESCE(backed_up_at, completed_at, created_at, '') DESC,
      s3_key DESC
  ) AS _rn
`;

export async function loadReconciliationCrossCheck(
  db: DbAdapter,
  bucket: string,
  reconciliationId: string,
  previousReconciliationId?: string | null,
  embeddedReceiptIds?: string[],
): Promise<DbReconciliationCrossCheck> {
  const [objRow] = await db.select<{ total: number; cached: number }>(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN raw_content IS NOT NULL THEN 1 ELSE 0 END) AS cached
     FROM s3_objects
     WHERE bucket = ?`,
    [bucket],
  );

  const cleanIds = Array.from(
    new Set((embeddedReceiptIds ?? []).map((id) => String(id ?? '').trim()).filter(Boolean)),
  );
  const useInlineIds = cleanIds.length > 0 && cleanIds.length <= 900;
  const inlineIdsClause = useInlineIds
    ? `OR receipt_id IN (${cleanIds.map(() => '?').join(', ')})`
    : '';
  const matchParams: (string | number)[] = [
    bucket,
    reconciliationId,
    bucket,
    reconciliationId,
    ...(useInlineIds ? cleanIds : []),
  ];

  const [recRow] = await db.select<Record<string, unknown>>(
    `WITH matched_files AS (
       SELECT
         doc_type,
         status,
         receipt_id,
         s3_key,
         total,
         payment_method,
         tse_error,
         tse_transaction_number,
         backed_up_at,
         completed_at,
         created_at,
         ${CANONICAL_RECEIPT_RANK_SQL}
       FROM receipts
       WHERE bucket = ?
         AND (
           CAST(reconciliation_id AS TEXT) = ?
           OR (
             reconciliation_id IS NULL
             AND (
               receipt_id IN (
                 SELECT zr.receipt_id
                 FROM z_report_receipts zr
                 WHERE zr.bucket = ? AND CAST(zr.reconciliation_id AS TEXT) = ?
               )
               ${inlineIdsClause}
             )
           )
         )
     )
     SELECT
       COUNT(*) AS raw_file_cnt,
       COALESCE(SUM(CASE WHEN _rn = 1 THEN 1 ELSE 0 END), 0) AS total_cnt,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'receipt' THEN 1 ELSE 0 END), 0) AS sales_cnt,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'receipt' THEN total ELSE 0 END), 0) AS sales_gross,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'retoure' THEN 1 ELSE 0 END), 0) AS ret_cnt,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'retoure' THEN total ELSE 0 END), 0) AS ret_gross,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'invoice' THEN 1 ELSE 0 END), 0) AS inv_cnt,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'invoice' THEN total ELSE 0 END), 0) AS inv_gross,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'storno' THEN 1 ELSE 0 END), 0) AS storno_cnt,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'deposit' THEN 1 ELSE 0 END), 0) AS dep_cnt,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'deposit' THEN ABS(total) ELSE 0 END), 0) AS dep_gross,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'withdrawal' THEN 1 ELSE 0 END), 0) AS wdr_cnt,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type = 'withdrawal' THEN ABS(total) ELSE 0 END), 0) AS wdr_gross,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type IN ('receipt', 'retoure') AND payment_method = 'cash' THEN total ELSE 0 END), 0) AS cash_gross,
       COALESCE(SUM(CASE WHEN _rn = 1 AND doc_type IN ('receipt', 'retoure') AND payment_method = 'card' THEN total ELSE 0 END), 0) AS card_gross,
       COALESCE(SUM(CASE WHEN _rn = 1 AND tse_error IS NOT NULL AND tse_error <> '' THEN 1 ELSE 0 END), 0) AS tse_err_cnt
     FROM matched_files`,
    matchParams,
  );

  let prevZReportId: string | null = null;
  let prevZCashBalanceNew: number | null = null;
  if (previousReconciliationId !== null && previousReconciliationId !== undefined && previousReconciliationId !== '') {
    const [prevRow] = await db.select<{
      reconciliation_id: string | number;
      cash_balance_new: number | null;
    }>(
      `SELECT reconciliation_id, cash_balance_new
       FROM z_reports
       WHERE bucket = ? AND CAST(reconciliation_id AS TEXT) = ?
       LIMIT 1`,
      [bucket, String(previousReconciliationId)],
    );
    if (prevRow && prevRow.cash_balance_new !== null) {
      prevZReportId = String(prevRow.reconciliation_id);
      prevZCashBalanceNew = Number(prevRow.cash_balance_new);
    }
  }

  return {
    reconciliationId,
    cachedTotalObjectsForBucket: num(objRow?.cached),
    catalogTotalObjectsForBucket: num(objRow?.total),
    dbReceiptCount: num(recRow?.total_cnt),
    dbRawFileCount: num(recRow?.raw_file_cnt),
    dbSalesCount: num(recRow?.sales_cnt),
    dbSalesGross: round2(num(recRow?.sales_gross)),
    dbReturnsCount: num(recRow?.ret_cnt),
    dbReturnsGross: round2(num(recRow?.ret_gross)),
    dbInvoiceCount: num(recRow?.inv_cnt),
    dbInvoiceGross: round2(num(recRow?.inv_gross)),
    dbStornoCount: num(recRow?.storno_cnt),
    dbDepositsCount: num(recRow?.dep_cnt),
    dbDepositsGross: round2(num(recRow?.dep_gross)),
    dbWithdrawalsCount: num(recRow?.wdr_cnt),
    dbWithdrawalsGross: round2(num(recRow?.wdr_gross)),
    dbCashGross: round2(num(recRow?.cash_gross)),
    dbCardGross: round2(num(recRow?.card_gross)),
    dbTseErrorCount: num(recRow?.tse_err_cnt),
    prevZReportId,
    prevZCashBalanceNew,
  };
}

export async function loadDashboardAnalytics(
  db: DbAdapter,
  bucket: string,
): Promise<DashboardAnalytics> {
  const [
    objStatsRows,
    zRows,
    recAggRows,
    lineAggRows,
    cardBrandRows,
    topProductRows,
    receiptTimeRows,
  ] = await Promise.all([
    db.select<{ total: number; cached: number }>(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN raw_content IS NOT NULL THEN 1 ELSE 0 END) AS cached
       FROM s3_objects
       WHERE bucket = ?`,
      [bucket],
    ),
    db.select<Record<string, unknown>>(
      `SELECT
         s3_key, reconciliation_id, created_at, currency,
         sales_count, gross_total, net_total, tax_total,
         returns_count, returns_gross,
         cancelled_count, cancelled_gross_total,
         payment_cash, payment_card, payment_other,
         cash_balance_old, cash_balance_new, cash_difference,
         deposits, deposits_count, withdrawals, withdrawals_count
       FROM z_reports
       WHERE bucket = ?
       ORDER BY created_at ASC, s3_key ASC`,
      [bucket],
    ),
    db.select<Record<string, unknown>>(
      `WITH canonical_receipts AS (
         SELECT *, ${CANONICAL_RECEIPT_RANK_SQL}
         FROM receipts
         WHERE bucket = ?
       )
       SELECT
         COUNT(*) AS total_docs,
         SUM(CASE WHEN doc_type = 'receipt' THEN 1 ELSE 0 END) AS sales_cnt,
         COALESCE(SUM(CASE WHEN doc_type = 'receipt' THEN total ELSE 0 END), 0) AS sales_gross,
         COALESCE(SUM(CASE WHEN doc_type IN ('receipt', 'retoure') THEN net_total ELSE 0 END), 0) AS net_sum,
         COALESCE(SUM(CASE WHEN doc_type IN ('receipt', 'retoure') THEN tax_total ELSE 0 END), 0) AS tax_sum,
         SUM(CASE WHEN doc_type = 'retoure' THEN 1 ELSE 0 END) AS ret_cnt,
         COALESCE(SUM(CASE WHEN doc_type = 'retoure' THEN total ELSE 0 END), 0) AS ret_gross,
         SUM(CASE WHEN doc_type = 'storno' THEN 1 ELSE 0 END) AS storno_cnt,
         COALESCE(SUM(CASE WHEN doc_type = 'storno' THEN total ELSE 0 END), 0) AS storno_gross,
         SUM(CASE WHEN doc_type = 'invoice' THEN 1 ELSE 0 END) AS inv_cnt,
         COALESCE(SUM(CASE WHEN doc_type = 'invoice' THEN total ELSE 0 END), 0) AS inv_gross,
         COALESCE(SUM(CASE WHEN doc_type IN ('receipt', 'retoure') AND payment_method = 'cash' THEN total ELSE 0 END), 0) AS cash_sum,
         COALESCE(SUM(CASE WHEN doc_type IN ('receipt', 'retoure') AND payment_method = 'card' THEN total ELSE 0 END), 0) AS card_sum,
         SUM(CASE WHEN tse_error IS NOT NULL AND tse_error <> '' THEN 1 ELSE 0 END) AS tse_err_cnt,
         AVG(CASE WHEN doc_type = 'receipt' THEN item_qty_total END) AS avg_items
       FROM canonical_receipts
       WHERE _rn = 1`,
      [bucket],
    ),
    db.select<{ total_lines: number }>(
      `SELECT COUNT(*) AS total_lines FROM receipt_lines WHERE bucket = ?`,
      [bucket],
    ),
    db.select<{ card_type: string; tx_count: number; gross_total: number }>(
      `WITH canonical_receipts AS (
         SELECT sumup_card_type, sumup_id, doc_type, total, ${CANONICAL_RECEIPT_RANK_SQL}
         FROM receipts
         WHERE bucket = ?
       )
       SELECT
         COALESCE(NULLIF(TRIM(sumup_card_type), ''), 'UNKNOWN') AS card_type,
         COUNT(*) AS tx_count,
         ROUND(COALESCE(SUM(total), 0), 2) AS gross_total
       FROM canonical_receipts
       WHERE _rn = 1 AND sumup_id IS NOT NULL AND doc_type IN ('receipt', 'retoure')
       GROUP BY card_type
       ORDER BY tx_count DESC`,
      [bucket],
    ),
    db.select<{ name: string; sku: string | null; qty_total: number; gross_total: number }>(
      `WITH canonical_receipts AS (
         SELECT s3_key, doc_type, ${CANONICAL_RECEIPT_RANK_SQL}
         FROM receipts
         WHERE bucket = ?
       )
       SELECT
         COALESCE(NULLIF(TRIM(rl.name), ''), rl.sku, 'Unbekannt') AS name,
         MAX(rl.sku) AS sku,
         ROUND(SUM(rl.qty), 2) AS qty_total,
         ROUND(SUM(rl.gross_amount), 2) AS gross_total
       FROM receipt_lines rl
       JOIN canonical_receipts r ON r.s3_key = rl.s3_key AND r._rn = 1
       WHERE rl.bucket = ? AND r.doc_type IN ('receipt', 'retoure') AND rl.cash_movement IS NULL
       GROUP BY name
       ORDER BY gross_total DESC
       LIMIT 12`,
      [bucket, bucket],
    ),
    db.select<{ completed_at: string; total: number }>(
      `WITH canonical_receipts AS (
         SELECT completed_at, total, doc_type, ${CANONICAL_RECEIPT_RANK_SQL}
         FROM receipts
         WHERE bucket = ?
       )
       SELECT completed_at, total
       FROM canonical_receipts
       WHERE _rn = 1 AND doc_type IN ('receipt', 'retoure') AND completed_at IS NOT NULL`,
      [bucket],
    ),
  ]);

  void lineAggRows; // reserved if needed later
  const objStats = objStatsRows[0] ?? { total: 0, cached: 0 };
  const recAgg = recAggRows[0] ?? {};

  const dailySeries: DailyZPoint[] = zRows.map((row) => {
    const createdAt = String(row.created_at ?? '');
    return {
      s3Key: String(row.s3_key ?? ''),
      reconciliationId: String(row.reconciliation_id ?? ''),
      date: createdAt.slice(0, 10),
      createdAt,
      salesCount: num(row.sales_count),
      grossTotal: round2(num(row.gross_total)),
      netTotal: round2(num(row.net_total)),
      taxTotal: round2(num(row.tax_total)),
      paymentCash: round2(num(row.payment_cash)),
      paymentCard: round2(num(row.payment_card)),
      cashBalanceOld: round2(num(row.cash_balance_old)),
      cashBalanceNew: round2(num(row.cash_balance_new)),
      cashDifference: round2(num(row.cash_difference)),
      deposits: round2(num(row.deposits)),
      withdrawals: round2(num(row.withdrawals)),
      cancelledCount: num(row.cancelled_count),
      returnsCount: num(row.returns_count),
      currency: String(row.currency ?? 'EUR'),
    };
  });

  const currency = dailySeries[dailySeries.length - 1]?.currency || 'EUR';
  const hasZ = dailySeries.length > 0;

  // Primary revenue/payment totals come from Z-reports when available, falling back to receipts
  const grossRevenue = hasZ
    ? round2(dailySeries.reduce((s, d) => s + d.grossTotal, 0))
    : round2(num(recAgg.sales_gross) + num(recAgg.ret_gross));
  const netRevenue = hasZ
    ? round2(dailySeries.reduce((s, d) => s + d.netTotal, 0))
    : round2(num(recAgg.net_sum));
  const taxRevenue = hasZ
    ? round2(dailySeries.reduce((s, d) => s + d.taxTotal, 0))
    : round2(num(recAgg.tax_sum));
  const totalSalesCount = hasZ
    ? dailySeries.reduce((s, d) => s + d.salesCount, 0)
    : num(recAgg.sales_cnt);
  const totalReturnsCount = hasZ
    ? dailySeries.reduce((s, d) => s + d.returnsCount, 0)
    : num(recAgg.ret_cnt);
  const totalReturnsGross = hasZ
    ? round2(zRows.reduce((s, r) => s + num(r.returns_gross), 0))
    : round2(num(recAgg.ret_gross));
  const totalStornoCount = hasZ
    ? dailySeries.reduce((s, d) => s + d.cancelledCount, 0)
    : num(recAgg.storno_cnt);
  const totalStornoGross = hasZ
    ? round2(zRows.reduce((s, r) => s + num(r.cancelled_gross_total), 0))
    : round2(num(recAgg.storno_gross));

  const paymentCashTotal = hasZ
    ? round2(dailySeries.reduce((s, d) => s + d.paymentCash, 0))
    : round2(num(recAgg.cash_sum));
  const paymentCardTotal = hasZ
    ? round2(dailySeries.reduce((s, d) => s + d.paymentCard, 0))
    : round2(num(recAgg.card_sum));
  const paymentOtherTotal = hasZ
    ? round2(zRows.reduce((s, r) => s + num(r.payment_other), 0))
    : 0;
  const paymentSum = paymentCashTotal + paymentCardTotal + paymentOtherTotal;
  const cardPct = paymentSum > 0 ? round2((paymentCardTotal / paymentSum) * 100) : 0;

  // Cashbook continuity & balance audit across all Z-reports
  let cashChainBreakCount = 0;
  let cashDiffDaysCount = 0;
  let cumulativeCashDifference = 0;
  let totalDeposits = 0;
  let totalDepositsCount = 0;
  let totalWithdrawals = 0;
  let totalWithdrawalsCount = 0;

  for (let i = 0; i < dailySeries.length; i += 1) {
    const z = dailySeries[i];
    const rawZ = zRows[i];
    totalDeposits += z.deposits;
    totalDepositsCount += num(rawZ.deposits_count);
    totalWithdrawals += z.withdrawals;
    totalWithdrawalsCount += num(rawZ.withdrawals_count);
    cumulativeCashDifference += z.cashDifference;
    if (Math.abs(z.cashDifference) > 0.015) cashDiffDaysCount += 1;
    if (i > 0) {
      const prev = dailySeries[i - 1];
      if (Math.abs(z.cashBalanceOld - prev.cashBalanceNew) > 0.015) {
        cashChainBreakCount += 1;
      }
    }
  }

  // Midterm revenue growth & card-share shift (recent N Z-days vs immediately preceding N Z-days, N = min(30, floor(len/2)))
  const midtermWindowDays = dailySeries.length >= 4 ? Math.min(30, Math.floor(dailySeries.length / 2)) : 0;
  let midtermRecentGross = 0;
  let midtermPriorGross = 0;
  let midtermRecentAvgDay = 0;
  let midtermPriorAvgDay = 0;
  let midtermGrowthPct: number | null = null;
  let recentCardPct: number | null = null;
  let priorCardPct: number | null = null;
  let cardPctDeltaPp: number | null = null;

  if (midtermWindowDays > 0) {
    const recentSlice = dailySeries.slice(dailySeries.length - midtermWindowDays);
    const priorSlice = dailySeries.slice(
      dailySeries.length - midtermWindowDays * 2,
      dailySeries.length - midtermWindowDays,
    );
    midtermRecentGross = round2(recentSlice.reduce((s, d) => s + d.grossTotal, 0));
    midtermPriorGross = round2(priorSlice.reduce((s, d) => s + d.grossTotal, 0));
    midtermRecentAvgDay = round2(midtermRecentGross / midtermWindowDays);
    midtermPriorAvgDay = round2(midtermPriorGross / midtermWindowDays);
    if (midtermPriorGross > 0) {
      midtermGrowthPct = round2(((midtermRecentGross - midtermPriorGross) / midtermPriorGross) * 100);
    }

    const rCard = recentSlice.reduce((s, d) => s + d.paymentCard, 0);
    const rTotal = recentSlice.reduce((s, d) => s + d.paymentCash + d.paymentCard, 0);
    const pCard = priorSlice.reduce((s, d) => s + d.paymentCard, 0);
    const pTotal = priorSlice.reduce((s, d) => s + d.paymentCash + d.paymentCard, 0);
    if (rTotal > 0 && pTotal > 0) {
      recentCardPct = round2((rCard / rTotal) * 100);
      priorCardPct = round2((pCard / pTotal) * 100);
      cardPctDeltaPp = round2(recentCardPct - priorCardPct);
    }
  }

  // Monthly breakdown from Z-reports
  const monthMap = new Map<
    string,
    {
      zCount: number;
      salesCount: number;
      grossTotal: number;
      netTotal: number;
      taxTotal: number;
      paymentCash: number;
      paymentCard: number;
      deposits: number;
      withdrawals: number;
    }
  >();

  for (const d of dailySeries) {
    const ym = d.date.slice(0, 7);
    if (!ym) continue;
    const entry = monthMap.get(ym) ?? {
      zCount: 0,
      salesCount: 0,
      grossTotal: 0,
      netTotal: 0,
      taxTotal: 0,
      paymentCash: 0,
      paymentCard: 0,
      deposits: 0,
      withdrawals: 0,
    };
    entry.zCount += 1;
    entry.salesCount += d.salesCount;
    entry.grossTotal += d.grossTotal;
    entry.netTotal += d.netTotal;
    entry.taxTotal += d.taxTotal;
    entry.paymentCash += d.paymentCash;
    entry.paymentCard += d.paymentCard;
    entry.deposits += d.deposits;
    entry.withdrawals += d.withdrawals;
    monthMap.set(ym, entry);
  }

  const sortedMonths = [...monthMap.entries()].sort(([a], [b]) => a.localeCompare(b));
  const monthly: MonthlyStatRow[] = [];
  for (let i = 0; i < sortedMonths.length; i += 1) {
    const [month, m] = sortedMonths[i];
    const avgDailyGross = m.zCount > 0 ? round2(m.grossTotal / m.zCount) : 0;
    const prevAvgDaily = i > 0 ? monthly[i - 1].avgDailyGross : 0;
    const momDailyGrowthPct =
      i > 0 && prevAvgDaily > 0
        ? round2(((avgDailyGross - prevAvgDaily) / prevAvgDaily) * 100)
        : null;
    const payTot = m.paymentCash + m.paymentCard;
    monthly.push({
      month,
      zCount: m.zCount,
      salesCount: m.salesCount,
      grossTotal: round2(m.grossTotal),
      netTotal: round2(m.netTotal),
      taxTotal: round2(m.taxTotal),
      paymentCash: round2(m.paymentCash),
      paymentCard: round2(m.paymentCard),
      cardPct: payTot > 0 ? round2((m.paymentCard / payTot) * 100) : 0,
      avgDailyGross,
      momDailyGrowthPct,
      deposits: round2(m.deposits),
      withdrawals: round2(m.withdrawals),
    });
  }

  // Weekday & Hourly distributions (using local time from receipt timestamps, or Z-report dates if receipts not yet synced)
  const weekdayBuckets = Array.from({ length: 7 }, (_, idx) => ({
    weekdayIndex: idx,
    dateSet: new Set<string>(),
    receiptCount: 0,
    grossTotal: 0,
  }));
  const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    receiptCount: 0,
    grossTotal: 0,
  }));

  if (receiptTimeRows.length > 0) {
    for (const row of receiptTimeRows) {
      const dt = new Date(row.completed_at);
      if (Number.isNaN(dt.getTime())) continue;
      const wd = dt.getDay();
      const hr = dt.getHours();
      const dayKey = `${dt.getFullYear()}-${dt.getMonth() + 1}-${dt.getDate()}`;
      weekdayBuckets[wd].dateSet.add(dayKey);
      weekdayBuckets[wd].receiptCount += 1;
      weekdayBuckets[wd].grossTotal += num(row.total);

      hourlyBuckets[hr].receiptCount += 1;
      hourlyBuckets[hr].grossTotal += num(row.total);
    }
  } else {
    for (const z of dailySeries) {
      const dt = new Date(z.createdAt);
      if (Number.isNaN(dt.getTime())) continue;
      const wd = dt.getDay();
      weekdayBuckets[wd].dateSet.add(z.date);
      weekdayBuckets[wd].receiptCount += z.salesCount;
      weekdayBuckets[wd].grossTotal += z.grossTotal;
    }
  }

  // Order Monday (1) .. Saturday (6) .. Sunday (0)
  const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
  const weekdays: WeekdayStatRow[] = weekdayOrder.map((idx) => {
    const b = weekdayBuckets[idx];
    const daysCount = b.dateSet.size;
    return {
      weekdayIndex: idx,
      daysCount,
      receiptCount: b.receiptCount,
      grossTotal: round2(b.grossTotal),
      avgPerDay: daysCount > 0 ? round2(b.grossTotal / daysCount) : 0,
    };
  });

  const hourly: HourlyStatRow[] = hourlyBuckets
    .map((h) => ({
      hour: h.hour,
      receiptCount: h.receiptCount,
      grossTotal: round2(h.grossTotal),
    }))
    .filter((h) => h.receiptCount > 0);

  const totalCardTx = cardBrandRows.reduce((s, r) => s + num(r.tx_count), 0);
  const cardBrands: CardBrandStatRow[] = cardBrandRows.map((r) => ({
    cardType: r.card_type,
    txCount: num(r.tx_count),
    sharePct: totalCardTx > 0 ? round2((num(r.tx_count) / totalCardTx) * 100) : 0,
    grossTotal: round2(num(r.gross_total)),
  }));

  const topProducts: TopProductStatRow[] = topProductRows.map((r) => {
    const qty = num(r.qty_total);
    const gross = round2(num(r.gross_total));
    return {
      name: r.name,
      sku: r.sku,
      qtyTotal: qty,
      grossTotal: gross,
      avgPrice: qty > 0 ? round2(gross / qty) : 0,
    };
  });

  const latestZ = dailySeries[dailySeries.length - 1] ?? null;
  const firstZ = dailySeries[0] ?? null;
  const tseTotalDocs = num(recAgg.total_docs);
  const tseErrorCount = num(recAgg.tse_err_cnt);

  return {
    currency,
    totalCatalogObjects: num(objStats.total),
    cachedObjects: num(objStats.cached),
    zReportCount: dailySeries.length,
    receiptCount: tseTotalDocs,
    invoiceCount: num(recAgg.inv_cnt),
    invoiceGrossTotal: round2(num(recAgg.inv_gross)),

    grossRevenue,
    netRevenue,
    taxRevenue,
    totalSalesCount,
    totalReturnsCount,
    totalReturnsGross,
    totalStornoCount,
    totalStornoGross,
    avgDailyRevenue: dailySeries.length > 0 ? round2(grossRevenue / dailySeries.length) : 0,
    avgTicketSize: totalSalesCount > 0 ? round2(grossRevenue / totalSalesCount) : 0,
    avgItemsPerReceipt: round2(num(recAgg.avg_items)),
    firstDate: firstZ?.date ?? null,
    lastDate: latestZ?.date ?? null,

    midtermWindowDays,
    midtermRecentGross,
    midtermPriorGross,
    midtermRecentAvgDay,
    midtermPriorAvgDay,
    midtermGrowthPct,

    latestZReportId: latestZ?.reconciliationId ?? null,
    latestZReportDate: latestZ?.createdAt ?? null,
    latestZReportKey: latestZ?.s3Key ?? null,
    currentCashBalance: latestZ ? latestZ.cashBalanceNew : null,
    openingCashBalance: firstZ ? firstZ.cashBalanceOld : null,
    totalDeposits: round2(totalDeposits),
    totalDepositsCount,
    totalWithdrawals: round2(totalWithdrawals),
    totalWithdrawalsCount,
    cumulativeCashDifference: round2(cumulativeCashDifference),
    cashDiffDaysCount,
    cashChainBreakCount,

    paymentCashTotal,
    paymentCardTotal,
    paymentOtherTotal,
    cardPct,
    recentCardPct,
    priorCardPct,
    cardPctDeltaPp,

    tseErrorCount,
    tseTotalDocs,
    tseErrorRatePct: tseTotalDocs > 0 ? round2((tseErrorCount / tseTotalDocs) * 100) : 0,

    monthly,
    dailySeries,
    weekdays,
    hourly,
    cardBrands,
    topProducts,
  };
}
