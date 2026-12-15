import { formatZReportId } from './qrParser';
import type { ReceiptRecord, ReconciliationBackupDoc, UiLocale } from './types';

export type SanityStatus = 'pass' | 'warn' | 'fail' | 'info';

export interface SanityCheckItem {
  id: string;
  label: string;
  status: SanityStatus;
  summary: string;
  detail?: string;
}

export interface DbReconciliationCrossCheck {
  reconciliationId: string;
  cachedTotalObjectsForBucket: number;
  catalogTotalObjectsForBucket: number;
  dbReceiptCount: number;
  dbRawFileCount?: number;
  dbSalesCount: number;
  dbSalesGross: number;
  dbReturnsCount: number;
  dbReturnsGross: number;
  dbInvoiceCount: number;
  dbInvoiceGross: number;
  dbStornoCount: number;
  dbDepositsCount: number;
  dbDepositsGross: number;
  dbWithdrawalsCount: number;
  dbWithdrawalsGross: number;
  dbCashGross: number;
  dbCardGross: number;
  dbTseErrorCount: number;
  prevZReportId: string | null;
  prevZCashBalanceNew: number | null;
}

export interface SanityCheckReport {
  overallStatus: SanityStatus;
  passedCount: number;
  warnCount: number;
  failCount: number;
  checks: SanityCheckItem[];
}

const EPS = 0.015; // 1.5 cent tolerance for floating-point rounding

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function approxEq(a: number, b: number, tol = EPS): boolean {
  return Math.abs(a - b) <= tol;
}

function fmtMoney(v: number, currency: string, locale: UiLocale): string {
  try {
    return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
      style: 'currency',
      currency: currency || 'EUR',
    }).format(v);
  } catch {
    return `${v.toFixed(2)} ${currency}`;
  }
}

function fmtDelta(diff: number, currency: string, locale: UiLocale): string {
  const sign = diff > 0 ? '+' : '';
  return `${sign}${fmtMoney(diff, currency, locale)}`;
}

type EmbeddedKind = 'sale' | 'return' | 'storno' | 'deposit' | 'withdrawal' | 'invoice';

function classifyEmbeddedReceipt(r: ReceiptRecord): EmbeddedKind {
  const status = String(r.status ?? '').toLowerCase();
  if (status === 'cancelled') return 'storno';

  const lines = Array.isArray(r.lines) ? r.lines : [];
  for (const line of lines) {
    const cm = String((line as Record<string, unknown>).cashMovement ?? '').toLowerCase();
    if (cm === 'deposit') return 'deposit';
    if (cm === 'withdrawal') return 'withdrawal';
  }

  const pm = String(r.paymentMethod ?? '').toLowerCase();
  if (pm === 'invoice') return 'invoice';

  if (r.returnOf || num(r.total) < 0) return 'return';
  return 'sale';
}

export function runReconciliationSanityChecks(
  doc: ReconciliationBackupDoc,
  locale: UiLocale,
  dbCross?: DbReconciliationCrossCheck | null,
): SanityCheckReport {
  const de = locale === 'de';
  const rep = (doc.report ?? {}) as Record<string, unknown>;
  const currency = String(rep.currency ?? 'EUR');
  const embedded = Array.isArray(doc.receipts) ? doc.receipts : [];
  const checks: SanityCheckItem[] = [];

  // Classify embedded receipts
  let embSalesCnt = 0;
  let embSalesGross = 0;
  let embRetCnt = 0;
  let embRetGross = 0;
  let embInvCnt = 0;
  let embInvGross = 0;
  let embStornoCnt = 0;
  let embDepositCnt = 0;
  let embDepositGross = 0;
  let embWithdrawalCnt = 0;
  let embWithdrawalGross = 0;
  let embCashGross = 0;
  let embCardGross = 0;
  let embTseErrors = 0;
  let embMissingTseTx = 0;

  for (const r of embedded) {
    const kind = classifyEmbeddedReceipt(r);
    const total = num(r.total);
    const pm = String(r.paymentMethod ?? '').toLowerCase();

    if (r.tseError) embTseErrors += 1;
    if (!r.tseTransactionNumber && !r.tseError) embMissingTseTx += 1;

    switch (kind) {
      case 'sale':
        embSalesCnt += 1;
        embSalesGross += total;
        if (pm === 'cash') embCashGross += total;
        else if (pm === 'card') embCardGross += total;
        break;
      case 'return':
        embRetCnt += 1;
        embRetGross += total;
        if (pm === 'cash') embCashGross += total;
        else if (pm === 'card') embCardGross += total;
        break;
      case 'invoice':
        embInvCnt += 1;
        embInvGross += total;
        break;
      case 'storno':
        embStornoCnt += 1;
        break;
      case 'deposit':
        embDepositCnt += 1;
        embDepositGross += Math.abs(total);
        break;
      case 'withdrawal':
        embWithdrawalCnt += 1;
        embWithdrawalGross += Math.abs(total);
        break;
    }
  }

  embSalesGross = round2(embSalesGross);
  embRetGross = round2(embRetGross);
  embInvGross = round2(embInvGross);
  embDepositGross = round2(embDepositGross);
  embWithdrawalGross = round2(embWithdrawalGross);
  embCashGross = round2(embCashGross);
  embCardGross = round2(embCardGross);

  const repSalesCount = num(rep.salesCount);
  const repSalesGross = round2(num(rep.salesGross));
  const repReturnsCount = num(rep.returnsCount);
  const repReturnsGross = round2(num(rep.returnsGross));
  const repGrossTotal = round2(num(rep.grossTotal));
  const repNetTotal = round2(num(rep.netTotal));
  const repTaxTotal = round2(num(rep.taxTotal));
  const repPaymentTotal = round2(num(rep.paymentTotal));
  const payTotals = (rep.paymentTotals ?? {}) as Record<string, unknown>;
  const repPayCash = round2(num(payTotals.cash));
  const repPayCard = round2(num(payTotals.card));
  const repPayOther = round2(
    Object.entries(payTotals)
      .filter(([k]) => k !== 'cash' && k !== 'card')
      .reduce((s, [, v]) => s + num(v), 0),
  );

  // 1. Embedded receipts vs Z-report sales & gross total
  const embPosGross = round2(embSalesGross + embRetGross);
  const salesCountOk = embSalesCnt === repSalesCount;
  const salesGrossOk = approxEq(embSalesGross, repSalesGross);
  const returnsCountOk = embRetCnt === repReturnsCount;
  const returnsGrossOk = approxEq(Math.abs(embRetGross), Math.abs(repReturnsGross));
  const grossMatchOk = approxEq(embPosGross, repGrossTotal);

  const invNote =
    embInvCnt > 0
      ? de
        ? ` (+ ${embInvCnt} Rechnung(en) über ${fmtMoney(embInvGross, currency, locale)} separat außerhalb Kassenumsatz)`
        : ` (+ ${embInvCnt} invoice(s) totaling ${fmtMoney(embInvGross, currency, locale)} excluded from POS cash/card total)`
      : '';

  if (salesCountOk && salesGrossOk && returnsCountOk && returnsGrossOk && grossMatchOk) {
    checks.push({
      id: 'embedded-receipts-totals',
      label: de ? 'Belege vs. Z-Bericht Umsatz' : 'Embedded Receipts vs. Report Totals',
      status: 'pass',
      summary: de
        ? `${embSalesCnt} Verkäufe (${fmtMoney(embSalesGross, currency, locale)}), ${embRetCnt} Retouren → ${fmtMoney(repGrossTotal, currency, locale)}`
        : `${embSalesCnt} sales (${fmtMoney(embSalesGross, currency, locale)}), ${embRetCnt} returns → ${fmtMoney(repGrossTotal, currency, locale)}`,
      detail: invNote ? invNote.trim() : undefined,
    });
  } else {
    const delta = round2(embPosGross - repGrossTotal);
    checks.push({
      id: 'embedded-receipts-totals',
      label: de ? 'Belege vs. Z-Bericht Umsatz' : 'Embedded Receipts vs. Report Totals',
      status: 'fail',
      summary: de
        ? `Abweichung ${fmtDelta(delta, currency, locale)} (Belege: ${embSalesCnt}/${fmtMoney(embPosGross, currency, locale)} vs. Bericht: ${repSalesCount}/${fmtMoney(repGrossTotal, currency, locale)})`
        : `Mismatch ${fmtDelta(delta, currency, locale)} (Receipts: ${embSalesCnt}/${fmtMoney(embPosGross, currency, locale)} vs. Report: ${repSalesCount}/${fmtMoney(repGrossTotal, currency, locale)})`,
      detail: invNote ? invNote.trim() : undefined,
    });
  }

  // 2. Payment split check (report internal + embedded receipt payment methods)
  const repPaySum = round2(repPayCash + repPayCard + repPayOther);
  const payInternalOk = approxEq(repPaySum, repPaymentTotal) && approxEq(repPaymentTotal, repGrossTotal);
  const payReceiptsOk = approxEq(embCashGross, repPayCash) && approxEq(embCardGross, repPayCard);

  if (payInternalOk && payReceiptsOk) {
    checks.push({
      id: 'payment-totals',
      label: de ? 'Zahlungsarten (Bar / Karte)' : 'Payment Methods (Cash / Card)',
      status: 'pass',
      summary: de
        ? `Bar ${fmtMoney(repPayCash, currency, locale)} + Karte ${fmtMoney(repPayCard, currency, locale)} = ${fmtMoney(repPaymentTotal, currency, locale)}`
        : `Cash ${fmtMoney(repPayCash, currency, locale)} + Card ${fmtMoney(repPayCard, currency, locale)} = ${fmtMoney(repPaymentTotal, currency, locale)}`,
    });
  } else {
    checks.push({
      id: 'payment-totals',
      label: de ? 'Zahlungsarten (Bar / Karte)' : 'Payment Methods (Cash / Card)',
      status: 'fail',
      summary: de
        ? `Abweichung: Bericht Bar ${fmtMoney(repPayCash, currency, locale)} / Karte ${fmtMoney(repPayCard, currency, locale)} vs. Belege Bar ${fmtMoney(embCashGross, currency, locale)} / Karte ${fmtMoney(embCardGross, currency, locale)}`
        : `Mismatch: Report Cash ${fmtMoney(repPayCash, currency, locale)} / Card ${fmtMoney(repPayCard, currency, locale)} vs. Receipts Cash ${fmtMoney(embCashGross, currency, locale)} / Card ${fmtMoney(embCardGross, currency, locale)}`,
    });
  }

  // 3. Tax math check (net + tax === gross, and taxRows sum matches)
  const taxRows = Array.isArray(rep.taxRows) ? (rep.taxRows as Record<string, unknown>[]) : [];
  const taxRowsNet = round2(taxRows.reduce((s, t) => s + num(t.net), 0));
  const taxRowsTax = round2(taxRows.reduce((s, t) => s + num(t.tax), 0));
  const taxRowsGross = round2(taxRows.reduce((s, t) => s + num(t.gross), 0));
  const netPlusTaxOk = approxEq(round2(repNetTotal + repTaxTotal), repGrossTotal);
  const taxRowsOk =
    taxRows.length === 0 ||
    (approxEq(taxRowsNet, repNetTotal) &&
      approxEq(taxRowsTax, repTaxTotal) &&
      approxEq(taxRowsGross, repGrossTotal));

  checks.push({
    id: 'tax-math',
    label: de ? 'Steuer- & Netto/Brutto-Rechnung' : 'VAT & Net/Gross Math',
    status: netPlusTaxOk && taxRowsOk ? 'pass' : 'fail',
    summary:
      netPlusTaxOk && taxRowsOk
        ? de
          ? `Netto ${fmtMoney(repNetTotal, currency, locale)} + MwSt ${fmtMoney(repTaxTotal, currency, locale)} = Brutto ${fmtMoney(repGrossTotal, currency, locale)}`
          : `Net ${fmtMoney(repNetTotal, currency, locale)} + VAT ${fmtMoney(repTaxTotal, currency, locale)} = Gross ${fmtMoney(repGrossTotal, currency, locale)}`
        : de
          ? `Abweichung in Steuerzeilen oder Netto+MwSt ≠ Brutto (${fmtMoney(repNetTotal + repTaxTotal, currency, locale)} vs. ${fmtMoney(repGrossTotal, currency, locale)})`
          : `VAT breakdown mismatch (${fmtMoney(repNetTotal + repTaxTotal, currency, locale)} vs. ${fmtMoney(repGrossTotal, currency, locale)})`,
  });

  // 4. Cash drawer balance equation + deposits/withdrawals match
  const cashOld = round2(num(rep.cashBalanceOld));
  const cashGross = round2(num(rep.cashGross));
  const repDeposits = round2(num(rep.deposits));
  const repDepositsCnt = num(rep.depositsCount);
  const repWithdrawals = round2(num(rep.withdrawals));
  const repWithdrawalsCnt = num(rep.withdrawalsCount);
  const nonCashChange = round2(num(rep.nonCashChange));
  const cashExpected = round2(cashOld + cashGross + repDeposits - repWithdrawals - nonCashChange);
  const cashBalance = round2(num(rep.cashBalance));
  const cashCounted = round2(num(rep.cashCounted));
  const cashDiff = round2(num(rep.cashDifference));
  const cashNew = round2(num(rep.cashBalanceNew));

  const drawerEqOk =
    approxEq(cashExpected, cashBalance) &&
    approxEq(round2(cashCounted - cashBalance), cashDiff) &&
    approxEq(cashNew, cashCounted);
  const movementsOk =
    embDepositCnt === repDepositsCnt &&
    approxEq(embDepositGross, repDeposits) &&
    embWithdrawalCnt === repWithdrawalsCnt &&
    approxEq(embWithdrawalGross, repWithdrawals);
  const hasCashDiff = !approxEq(cashDiff, 0);

  if (drawerEqOk && movementsOk && !hasCashDiff) {
    checks.push({
      id: 'cash-drawer',
      label: de ? 'Kassenbestand & Bargeldbewegungen' : 'Cash Drawer & Movements',
      status: 'pass',
      summary: de
        ? `${fmtMoney(cashOld, currency, locale)} → ${fmtMoney(cashNew, currency, locale)} (Differenz ${fmtMoney(cashDiff, currency, locale)})`
        : `${fmtMoney(cashOld, currency, locale)} → ${fmtMoney(cashNew, currency, locale)} (Diff ${fmtMoney(cashDiff, currency, locale)})`,
      detail:
        repDepositsCnt > 0 || repWithdrawalsCnt > 0
          ? de
            ? `Einlagen: ${repDepositsCnt} (${fmtMoney(repDeposits, currency, locale)}) · Entnahmen: ${repWithdrawalsCnt} (${fmtMoney(repWithdrawals, currency, locale)})`
            : `Deposits: ${repDepositsCnt} (${fmtMoney(repDeposits, currency, locale)}) · Withdrawals: ${repWithdrawalsCnt} (${fmtMoney(repWithdrawals, currency, locale)})`
          : undefined,
    });
  } else if (drawerEqOk && movementsOk && hasCashDiff) {
    checks.push({
      id: 'cash-drawer',
      label: de ? 'Kassenbestand & Bargeldbewegungen' : 'Cash Drawer & Movements',
      status: 'warn',
      summary: de
        ? `Kassendifferenz beim Zählen: ${fmtDelta(cashDiff, currency, locale)} (Soll ${fmtMoney(cashBalance, currency, locale)} vs. Ist ${fmtMoney(cashCounted, currency, locale)})`
        : `Cash count variance: ${fmtDelta(cashDiff, currency, locale)} (Expected ${fmtMoney(cashBalance, currency, locale)} vs. Counted ${fmtMoney(cashCounted, currency, locale)})`,
    });
  } else {
    checks.push({
      id: 'cash-drawer',
      label: de ? 'Kassenbestand & Bargeldbewegungen' : 'Cash Drawer & Movements',
      status: 'fail',
      summary: de
        ? `Kassenformel oder Ein-/Entnahmen stimmen nicht überein (Soll ${fmtMoney(cashExpected, currency, locale)} vs. Bericht ${fmtMoney(cashBalance, currency, locale)})`
        : `Cash equation or deposits/withdrawals mismatch (Computed ${fmtMoney(cashExpected, currency, locale)} vs. Report ${fmtMoney(cashBalance, currency, locale)})`,
    });
  }

  // 5. Cancelled / storno consistency
  const cancelledArr = Array.isArray(rep.cancelled) ? rep.cancelled : [];
  const cancelledOk = cancelledArr.length === embStornoCnt;
  checks.push({
    id: 'stornos',
    label: de ? 'Stornos (Bericht vs. Belege)' : 'Cancellations (Report vs. Receipts)',
    status: cancelledOk ? 'pass' : 'fail',
    summary: cancelledOk
      ? de
        ? `${cancelledArr.length} Storno(s) übereinstimmend`
        : `${cancelledArr.length} cancellation(s) matched`
      : de
        ? `Bericht listet ${cancelledArr.length} Stornos, Belege enthalten ${embStornoCnt}`
        : `Report lists ${cancelledArr.length} cancellations, receipts contain ${embStornoCnt}`,
  });

  // 6. TSE signature health within this Z-report
  if (embTseErrors === 0 && embMissingTseTx === 0) {
    checks.push({
      id: 'tse-health',
      label: de ? 'TSE-Signaturen (KassenSichV)' : 'TSE Signatures (KassenSichV)',
      status: 'pass',
      summary: de
        ? `Alle ${embedded.length} Belege vollständig TSE-signiert`
        : `All ${embedded.length} receipts cleanly TSE-signed`,
    });
  } else {
    checks.push({
      id: 'tse-health',
      label: de ? 'TSE-Signaturen (KassenSichV)' : 'TSE Signatures (KassenSichV)',
      status: 'warn',
      summary: de
        ? `${embTseErrors} TSE-Fehler, ${embMissingTseTx} ohne Transaktionsnr. von ${embedded.length} Belegen`
        : `${embTseErrors} TSE error(s), ${embMissingTseTx} missing tx # out of ${embedded.length} receipts`,
    });
  }

  // 7. SQLite Cross-Checks (standalone S3 receipt files + previous Z-report carryover)
  if (dbCross) {
    const dbPosGross = round2(dbCross.dbSalesGross + dbCross.dbReturnsGross);
    const cacheComplete =
      dbCross.catalogTotalObjectsForBucket > 0 &&
      dbCross.cachedTotalObjectsForBucket >= dbCross.catalogTotalObjectsForBucket;

    if (dbCross.dbReceiptCount === 0 && !cacheComplete) {
      checks.push({
        id: 'sqlite-s3-cross',
        label: de ? 'S3-Einzelbelege (SQLite-Abgleich)' : 'S3 Individual Files (SQLite Cross-Check)',
        status: 'info',
        summary: de
          ? `Noch keine Einzelbelege für ${formatZReportId(dbCross.reconciliationId)} in SQLite gecacht („Alle lokal cachen“ ausführen)`
          : `No individual receipts cached in SQLite for ${formatZReportId(dbCross.reconciliationId)} yet (run "Cache All Locally")`,
      });
    } else if (dbCross.dbReceiptCount < embedded.length && !cacheComplete) {
      checks.push({
        id: 'sqlite-s3-cross',
        label: de ? 'S3-Einzelbelege (SQLite-Abgleich)' : 'S3 Individual Files (SQLite Cross-Check)',
        status: 'info',
        summary: de
          ? `Teilweise gecacht: ${dbCross.dbReceiptCount}/${embedded.length} Einzelbelege in SQLite`
          : `Partially cached: ${dbCross.dbReceiptCount}/${embedded.length} individual receipts in SQLite`,
      });
    } else {
      const dbCountOk = dbCross.dbReceiptCount === embedded.length;
      const dbGrossOk = approxEq(dbPosGross, repGrossTotal);
      const dbPayOk =
        approxEq(round2(dbCross.dbCashGross), repPayCash) &&
        approxEq(round2(dbCross.dbCardGross), repPayCard);

      const rawFiles = dbCross.dbRawFileCount ?? dbCross.dbReceiptCount;
      const extraSnapshots = Math.max(0, rawFiles - dbCross.dbReceiptCount);
      const snapshotDetail =
        extraSnapshots > 0
          ? de
            ? `${rawFiles} S3-Dateien für ${dbCross.dbReceiptCount} Belege (${extraSnapshots} aktualisierte Backfill-Snapshots dedupliziert)`
            : `${rawFiles} S3 files for ${dbCross.dbReceiptCount} receipts (${extraSnapshots} superseded backfill snapshot(s) deduplicated)`
          : undefined;

      checks.push({
        id: 'sqlite-s3-cross',
        label: de ? 'S3-Einzelbelege (SQLite-Abgleich)' : 'S3 Individual Files (SQLite Cross-Check)',
        status: dbCountOk && dbGrossOk && dbPayOk ? 'pass' : 'fail',
        summary:
          dbCountOk && dbGrossOk && dbPayOk
            ? de
              ? `${dbCross.dbReceiptCount} S3-Einzeldateien stimmen exakt mit ${formatZReportId(dbCross.reconciliationId)} überein (${fmtMoney(dbPosGross, currency, locale)})`
              : `${dbCross.dbReceiptCount} standalone S3 files match ${formatZReportId(dbCross.reconciliationId)} exactly (${fmtMoney(dbPosGross, currency, locale)})`
            : de
              ? `Abweichung zu S3-Einzeldateien: ${dbCross.dbReceiptCount} vs. ${embedded.length} Belege, ${fmtMoney(dbPosGross, currency, locale)} vs. ${fmtMoney(repGrossTotal, currency, locale)}`
              : `Mismatch vs. S3 files: ${dbCross.dbReceiptCount} vs. ${embedded.length} receipts, ${fmtMoney(dbPosGross, currency, locale)} vs. ${fmtMoney(repGrossTotal, currency, locale)}`,
        detail: snapshotDetail,
      });
    }

    // Previous Z-report cash balance continuity
    const prevRecMeta = (rep.previousReconciliation ?? null) as Record<string, unknown> | null;
    if (prevRecMeta && prevRecMeta.id !== undefined && prevRecMeta.id !== null) {
      if (dbCross.prevZCashBalanceNew !== null) {
        const carryDiff = round2(cashOld - dbCross.prevZCashBalanceNew);
        const carryOk = approxEq(cashOld, dbCross.prevZCashBalanceNew);
        checks.push({
          id: 'cash-carryover',
          label: de ? 'Kassen-Übertrag vom Vorabschluss' : 'Cash Carryover from Previous Z-Report',
          status: carryOk ? 'pass' : 'fail',
          summary: carryOk
            ? de
              ? `${formatZReportId(dbCross.prevZReportId)} Endbestand (${fmtMoney(dbCross.prevZCashBalanceNew, currency, locale)}) = Anfangsbestand (${fmtMoney(cashOld, currency, locale)})`
              : `${formatZReportId(dbCross.prevZReportId)} closing (${fmtMoney(dbCross.prevZCashBalanceNew, currency, locale)}) = opening (${fmtMoney(cashOld, currency, locale)})`
            : de
              ? `Übertragsbruch zu ${formatZReportId(dbCross.prevZReportId)}: ${fmtDelta(carryDiff, currency, locale)}`
              : `Carryover break from ${formatZReportId(dbCross.prevZReportId)}: ${fmtDelta(carryDiff, currency, locale)}`,
        });
      } else {
        checks.push({
          id: 'cash-carryover',
          label: de ? 'Kassen-Übertrag vom Vorabschluss' : 'Cash Carryover from Previous Z-Report',
          status: 'info',
          summary: de
            ? `Vorabschluss ${formatZReportId(String(prevRecMeta.id))} noch nicht in SQLite gecacht`
            : `Previous report ${formatZReportId(String(prevRecMeta.id))} not cached in SQLite yet`,
        });
      }
    }
  }

  let passedCount = 0;
  let warnCount = 0;
  let failCount = 0;
  for (const c of checks) {
    if (c.status === 'pass') passedCount += 1;
    else if (c.status === 'warn') warnCount += 1;
    else if (c.status === 'fail') failCount += 1;
  }

  const overallStatus: SanityStatus =
    failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';

  return {
    overallStatus,
    passedCount,
    warnCount,
    failCount,
    checks,
  };
}
