import React, { useEffect, useMemo, useState } from 'react';
import {
  getDatabase,
  loadDashboardAnalytics,
  type DashboardAnalytics,
  type SyncProgress,
} from '../db';
import type { ExportFormat } from '../export/accountingExport';
import { formatZReportId } from '../qrParser';
import type { UiLocale } from '../types';

interface StatisticsDashboardProps {
  bucket: string;
  cacheVersion: number;
  locale: UiLocale;
  isSyncing: boolean;
  syncProgress: SyncProgress | null;
  onSyncAll: () => void;
  onCancelSync: () => void;
  onOpenExport: (format: ExportFormat) => void;
  onOpenObject: (key: string) => void;
}

function fmtMoney(amount: number | null | undefined, currency = 'EUR', locale: UiLocale = 'de'): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  try {
    return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
      style: 'currency',
      currency: currency || 'EUR',
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

function fmtInt(val: number, locale: UiLocale): string {
  return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    maximumFractionDigits: 0,
  }).format(val);
}

function fmtPct(val: number | null | undefined, locale: UiLocale, signed = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = signed && val > 0 ? '+' : '';
  return `${sign}${new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(val)}%`;
}

function fmtShortDate(iso: string | null | undefined, locale: UiLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    dateStyle: 'medium',
  }).format(d);
}

function weekdayName(idx: number, locale: UiLocale): string {
  const deNames = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const enNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return (locale === 'de' ? deNames : enNames)[idx] ?? String(idx);
}

export const StatisticsDashboard: React.FC<StatisticsDashboardProps> = ({
  bucket,
  cacheVersion,
  locale,
  isSyncing,
  syncProgress,
  onSyncAll,
  onCancelSync,
  onOpenExport,
  onOpenObject,
}) => {
  const de = locale === 'de';
  const [data, setData] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAllLedger, setShowAllLedger] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    getDatabase()
      .then(({ db }) => loadDashboardAnalytics(db, bucket))
      .then((analytics) => {
        if (!cancelled) {
          setData(analytics);
          setLoading(false);
        }
      })
      .catch((err) => {
        console.error('[QuixPosKassenbuch/stats] Failed loading dashboard analytics:', err);
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [bucket, cacheVersion]);

  const dailyChart = useMemo(() => {
    if (!data || data.dailySeries.length === 0) return null;
    const pts = data.dailySeries;
    const maxVal = Math.max(...pts.map((p) => p.grossTotal), 1);
    const width = 920;
    const height = 220;
    const padLeft = 56;
    const padRight = 16;
    const padTop = 16;
    const padBottom = 30;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const barSlot = plotW / pts.length;
    const barW = Math.max(2, Math.min(18, barSlot * 0.72));

    // Helper for trailing simple moving average (O(n) sliding window)
    const buildSma = (windowSize: number) => {
      const points: string[] = [];
      const values: number[] = [];
      let sum = 0;
      for (let i = 0; i < pts.length; i += 1) {
        sum += pts[i].grossTotal;
        if (i >= windowSize) {
          sum -= pts[i - windowSize].grossTotal;
        }
        const count = Math.min(i + 1, windowSize);
        const avg = sum / count;
        values.push(avg);
        const x = padLeft + i * barSlot + barSlot / 2;
        const y = padTop + plotH - (avg / maxVal) * plotH;
        points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      }
      return { polyline: points.join(' '), values };
    };

    const sma14 = buildSma(14);
    const sma100 = buildSma(100);

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
      val: maxVal * frac,
      y: padTop + plotH - frac * plotH,
    }));

    const xLabelStep = Math.max(1, Math.ceil(pts.length / 7));

    return {
      width,
      height,
      padLeft,
      padTop,
      plotH,
      plotW,
      barSlot,
      barW,
      maxVal,
      pts,
      ma14Polyline: sma14.polyline,
      ma14Values: sma14.values,
      ma100Polyline: sma100.polyline,
      ma100Values: sma100.values,
      yTicks,
      xLabelStep,
    };
  }, [data]);

  if (loading && !data) {
    return (
      <div className="stats-shell">
        <div className="center-state">
          <div className="spinner" />
          <p>{de ? 'Berechne Statistiken aus SQLite…' : 'Computing statistics from SQLite…'}</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="stats-shell">
        <div className="alert-error">{error}</div>
      </div>
    );
  }

  if (!data) return null;

  const cachePct =
    data.totalCatalogObjects > 0
      ? Math.round((data.cachedObjects / data.totalCatalogObjects) * 100)
      : 0;
  const isPartiallyCached =
    data.totalCatalogObjects > 0 && data.cachedObjects < data.totalCatalogObjects;

  const maxWeekdayAvg = Math.max(...data.weekdays.map((w) => w.avgPerDay), 1);
  const maxHourGross = Math.max(...data.hourly.map((h) => h.grossTotal), 1);
  const maxProductGross = Math.max(...data.topProducts.map((p) => p.grossTotal), 1);

  const ledgerDesc = [...data.dailySeries].reverse();
  const visibleLedger = showAllLedger ? ledgerDesc : ledgerDesc.slice(0, 25);

  const auditClean = data.cashChainBreakCount === 0 && data.cashDiffDaysCount === 0;

  return (
    <div className="stats-shell">
      <div className="stats-container">
        <div className="stats-toolbar">
          <div>
            <h2 className="stats-title">
              {de ? 'Statistiken & Kassenbuch-Übersicht' : 'Statistics & Cashbook Overview'}
            </h2>
            <p className="stats-toolbar-sub">
              {data.firstDate && data.lastDate
                ? `${data.firstDate} – ${data.lastDate} · ${data.zReportCount} ${de ? 'Z-Berichte' : 'Z-reports'} · ${fmtInt(data.receiptCount, locale)} ${de ? 'Belege' : 'receipts'}`
                : de
                  ? 'Auswertung aus dem lokalen SQLite-Cache'
                  : 'Computed locally from SQLite cache'}
            </p>
          </div>
          <div className="stats-toolbar-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onOpenExport('lexware')}
            >
              {de ? 'Lexware Export (.csv)' : 'Lexware Export (.csv)'}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenExport('datev')}
            >
              {de ? 'DATEV Export (EXTF)' : 'DATEV Export (EXTF)'}
            </button>
          </div>
        </div>

        {/* Cache Coverage / Sync Banner */}
        {(isPartiallyCached || isSyncing) && (
          <div className="stats-sync-banner">
            <div className="stats-sync-text">
              <strong>
                {de ? 'Lokaler SQLite-Cache:' : 'Local SQLite Cache:'}{' '}
                {fmtInt(data.cachedObjects, locale)} / {fmtInt(data.totalCatalogObjects, locale)}{' '}
                {de ? 'Dateien' : 'files'} ({cachePct}%)
              </strong>
              <span>
                {isSyncing && syncProgress
                  ? de
                    ? `Synchronisiere… ${syncProgress.completed}/${syncProgress.total} (${syncProgress.downloaded} neu geladen)`
                    : `Syncing… ${syncProgress.completed}/${syncProgress.total} (${syncProgress.downloaded} newly downloaded)`
                  : de
                    ? 'Für vollständige Umsatz-, Z-Berichts- und Produktstatistiken alle S3-Dateien lokal cachen.'
                    : 'Cache all S3 files locally for complete revenue, Z-report, and product statistics.'}
              </span>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${
                      isSyncing && syncProgress && syncProgress.total > 0
                        ? Math.round((syncProgress.completed / syncProgress.total) * 100)
                        : cachePct
                    }%`,
                  }}
                />
              </div>
            </div>
            <div className="stats-sync-actions">
              {isSyncing ? (
                <button className="btn btn-secondary btn-sm" onClick={onCancelSync}>
                  {de ? 'Sync stoppen' : 'Stop Sync'}
                </button>
              ) : (
                <button className="btn btn-primary btn-sm" onClick={onSyncAll}>
                  {de ? 'Alle Dateien jetzt cachen' : 'Cache All Files Now'}
                </button>
              )}
            </div>
          </div>
        )}

        {data.zReportCount === 0 && data.receiptCount === 0 ? (
          <div className="stats-empty-card">
            <h2>{de ? 'Noch keine Daten im lokalen SQLite-Cache' : 'No Data Cached in SQLite Yet'}</h2>
            <p>
              {de
                ? 'Klicken Sie auf „Alle Dateien jetzt cachen“, um alle Z-Berichte, Belege und Positionen aus S3 herunterzuladen und sofort auszuwerten.'
                : 'Click "Cache All Files Now" to download and index all Z-reports, receipts, and line items from S3 into SQLite.'}
            </p>
            {!isSyncing && data.totalCatalogObjects > 0 && (
              <button className="btn btn-primary btn-lg" onClick={onSyncAll}>
                {de ? 'S3-Bucket in SQLite synchronisieren' : 'Sync S3 Bucket into SQLite'}
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Headline KPI Grid */}
            <section className="kpi-grid">
              {/* 1. Total Revenue */}
              <div className="kpi-card">
                <div className="kpi-label">{de ? 'Gesamtumsatz (Brutto)' : 'Total Revenue (Gross)'}</div>
                <div className="kpi-value">{fmtMoney(data.grossRevenue, data.currency, locale)}</div>
                <div className="kpi-sub">
                  {de ? 'Netto' : 'Net'} {fmtMoney(data.netRevenue, data.currency, locale)} ·{' '}
                  {de ? 'MwSt' : 'VAT'} {fmtMoney(data.taxRevenue, data.currency, locale)}
                </div>
                <div className="kpi-meta">
                  {data.zReportCount} {de ? 'Z-Tage' : 'Z-days'} · Ø{' '}
                  {fmtMoney(data.avgDailyRevenue, data.currency, locale)}/
                  {de ? 'Tag' : 'day'}
                  {data.firstDate && data.lastDate
                    ? ` (${data.firstDate} – ${data.lastDate})`
                    : ''}
                </div>
              </div>

              {/* 2. Midterm Revenue Growth */}
              <div className="kpi-card">
                <div className="kpi-label">
                  {de ? 'Mittelfristiges Wachstum' : 'Midterm Revenue Growth'}
                </div>
                <div className="kpi-value-row">
                  <span className="kpi-value">
                    {fmtPct(data.midtermGrowthPct, locale, true)}
                  </span>
                  {data.midtermGrowthPct !== null && (
                    <span
                      className={`trend-badge ${
                        data.midtermGrowthPct >= 0 ? 'trend-up' : 'trend-down'
                      }`}
                    >
                      {data.midtermGrowthPct >= 0 ? '▲' : '▼'}{' '}
                      {data.midtermWindowDays}d vs. {data.midtermWindowDays}d
                    </span>
                  )}
                </div>
                <div className="kpi-sub">
                  {data.midtermWindowDays > 0
                    ? de
                      ? `Letzte ${data.midtermWindowDays} Z-Tage: ${fmtMoney(data.midtermRecentGross, data.currency, locale)} (${fmtMoney(data.midtermRecentAvgDay, data.currency, locale)}/Tag)`
                      : `Last ${data.midtermWindowDays} Z-days: ${fmtMoney(data.midtermRecentGross, data.currency, locale)} (${fmtMoney(data.midtermRecentAvgDay, data.currency, locale)}/day)`
                    : de
                      ? 'Mindestens 4 Z-Berichte erforderlich'
                      : 'Requires at least 4 Z-reports'}
                </div>
                {data.midtermWindowDays > 0 && (
                  <div className="kpi-meta">
                    {de ? 'Vorperiode:' : 'Prior window:'}{' '}
                    {fmtMoney(data.midtermPriorGross, data.currency, locale)} (
                    {fmtMoney(data.midtermPriorAvgDay, data.currency, locale)}/
                    {de ? 'Tag' : 'day'})
                  </div>
                )}
              </div>

              {/* 3. Current Cash Balance */}
              <div className="kpi-card">
                <div className="kpi-label">
                  {de ? 'Aktueller Kassenbestand' : 'Current Cash Balance'}
                </div>
                <div className="kpi-value">
                  {fmtMoney(data.currentCashBalance, data.currency, locale)}
                </div>
                <div className="kpi-sub">
                  {data.latestZReportId !== null
                    ? de
                      ? `Stand ${formatZReportId(data.latestZReportId)} (${fmtShortDate(data.latestZReportDate, locale)})`
                      : `As of ${formatZReportId(data.latestZReportId)} (${fmtShortDate(data.latestZReportDate, locale)})`
                    : '—'}
                </div>
                <div className="kpi-meta">
                  {de ? 'Einlagen:' : 'Deposits:'} +{fmtMoney(data.totalDeposits, data.currency, locale)} ({data.totalDepositsCount}) ·{' '}
                  {de ? 'Entnahmen:' : 'Withdrawals:'} −{fmtMoney(data.totalWithdrawals, data.currency, locale)} ({data.totalWithdrawalsCount})
                </div>
              </div>

              {/* 4. Card Percentage */}
              <div className="kpi-card">
                <div className="kpi-label">{de ? 'Kartenanteil' : 'Card Share'}</div>
                <div className="kpi-value-row">
                  <span className="kpi-value">{fmtPct(data.cardPct, locale)}</span>
                  {data.cardPctDeltaPp !== null && (
                    <span
                      className={`trend-badge ${
                        data.cardPctDeltaPp >= 0 ? 'trend-neutral-up' : 'trend-neutral-down'
                      }`}
                    >
                      {data.cardPctDeltaPp >= 0 ? '+' : ''}
                      {data.cardPctDeltaPp.toFixed(1)} pp
                    </span>
                  )}
                </div>
                <div className="split-bar" title={`Card ${data.cardPct}% / Cash ${(100 - data.cardPct).toFixed(1)}%`}>
                  <div className="split-bar-card" style={{ width: `${data.cardPct}%` }} />
                </div>
                <div className="kpi-meta">
                  {de ? 'Karte' : 'Card'} {fmtMoney(data.paymentCardTotal, data.currency, locale)} ·{' '}
                  {de ? 'Bar' : 'Cash'} {fmtMoney(data.paymentCashTotal, data.currency, locale)}
                </div>
              </div>

              {/* 5. Average Ticket & Volume */}
              <div className="kpi-card">
                <div className="kpi-label">
                  {de ? 'Ø Bon-Wert & Volumen' : 'Avg. Receipt & Volume'}
                </div>
                <div className="kpi-value">{fmtMoney(data.avgTicketSize, data.currency, locale)}</div>
                <div className="kpi-sub">
                  {fmtInt(data.totalSalesCount, locale)} {de ? 'Verkäufe' : 'sales'}
                  {data.avgItemsPerReceipt > 0
                    ? ` · Ø ${data.avgItemsPerReceipt.toFixed(2)} ${de ? 'Artikel/Bon' : 'items/receipt'}`
                    : ''}
                </div>
                <div className="kpi-meta">
                  {de ? 'Retouren:' : 'Returns:'} {data.totalReturnsCount} (
                  {fmtMoney(data.totalReturnsGross, data.currency, locale)}) ·{' '}
                  {de ? 'Stornos:' : 'Stornos:'} {data.totalStornoCount}
                </div>
              </div>

              {/* 6. Cashbook & TSE Audit Health */}
              <div className="kpi-card">
                <div className="kpi-label">
                  {de ? 'Kassenbuch- & TSE-Audit' : 'Cashbook & TSE Audit'}
                </div>
                <div className="kpi-value-row">
                  <span className="kpi-value">
                    {auditClean ? (de ? 'Lückenlos' : 'Intact') : de ? 'Prüfen' : 'Review'}
                  </span>
                  <span className={`sanity-pill ${auditClean ? 'sanity-pass' : 'sanity-warn'}`}>
                    {data.cashChainBreakCount} {de ? 'Brüche' : 'breaks'}
                  </span>
                </div>
                <div className="kpi-sub">
                  {de ? 'Kassendifferenz gesamt:' : 'Cumulative cash diff:'}{' '}
                  {fmtMoney(data.cumulativeCashDifference, data.currency, locale)} (
                  {data.cashDiffDaysCount} {de ? 'Tage' : 'days'})
                </div>
                <div className="kpi-meta">
                  {de ? 'TSE-Fehler:' : 'TSE errors:'} {data.tseErrorCount} /{' '}
                  {fmtInt(data.tseTotalDocs, locale)} ({fmtPct(data.tseErrorRatePct, locale)})
                  {data.invoiceCount > 0
                    ? ` · ${data.invoiceCount} ${de ? 'Rechnung' : 'invoice'} (${fmtMoney(data.invoiceGrossTotal, data.currency, locale)})`
                    : ''}
                </div>
              </div>
            </section>

            {/* Daily Revenue Trend Chart */}
            {dailyChart && (
              <section className="stats-card">
                <div className="card-header-row">
                  <div>
                    <h3>
                      {de
                        ? 'Tagesumsatz-Verlauf & gleitende Durchschnitte (Z-Berichte)'
                        : 'Daily Revenue Trend & Moving Averages (Z-Reports)'}
                    </h3>
                    <p className="stats-card-sub">
                      {de
                        ? 'Klicken Sie auf einen Balken, um den zugehörigen Tagesabschluss mit Plausibilitätsprüfungen zu öffnen.'
                        : 'Click any bar to open that Z-report and inspect its sanity checks.'}
                    </p>
                  </div>
                  <div className="chart-legend">
                    <span className="legend-item">
                      <span className="legend-swatch bar-swatch" />
                      {de ? 'Tagesumsatz (Brutto)' : 'Daily Gross'}
                    </span>
                    <span className="legend-item">
                      <span className="legend-swatch line-swatch" />
                      {de ? '14T SMA' : '14d SMA'}
                    </span>
                    <span className="legend-item">
                      <span className="legend-swatch line-swatch-100" />
                      {de ? '100T SMA' : '100d SMA'}
                    </span>
                  </div>
                </div>
                <div className="chart-wrap">
                  <svg
                    viewBox={`0 0 ${dailyChart.width} ${dailyChart.height}`}
                    className="daily-svg"
                    role="img"
                    aria-label={de ? 'Tagesumsatz-Diagramm' : 'Daily Revenue Chart'}
                  >
                    {dailyChart.yTicks.map((t, idx) => (
                      <g key={idx}>
                        <line
                          x1={dailyChart.padLeft}
                          x2={dailyChart.width - 16}
                          y1={t.y}
                          y2={t.y}
                          stroke="#e2e8f0"
                          strokeDasharray={idx === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={dailyChart.padLeft - 8}
                          y={t.y + 4}
                          textAnchor="end"
                          fontSize="10"
                          fill="#64748b"
                        >
                          {Math.round(t.val)}€
                        </text>
                      </g>
                    ))}
                    {dailyChart.pts.map((p, i) => {
                      const barH = Math.max(1, (p.grossTotal / dailyChart.maxVal) * dailyChart.plotH);
                      const x = dailyChart.padLeft + i * dailyChart.barSlot + (dailyChart.barSlot - dailyChart.barW) / 2;
                      const y = dailyChart.padTop + dailyChart.plotH - barH;
                      return (
                        <g key={p.s3Key}>
                          <rect
                            x={x}
                            y={y}
                            width={dailyChart.barW}
                            height={barH}
                            rx={1.5}
                            className="chart-bar"
                            onClick={() => onOpenObject(p.s3Key)}
                          >
                            <title>
                              {`${formatZReportId(p.reconciliationId)} (${p.date}): ${fmtMoney(p.grossTotal, p.currency, locale)} · ${p.salesCount} ${de ? 'Verkäufe' : 'sales'} · 14d SMA: ${fmtMoney(dailyChart.ma14Values[i], p.currency, locale)} · 100d SMA: ${fmtMoney(dailyChart.ma100Values[i], p.currency, locale)}`}
                            </title>
                          </rect>
                          {i % dailyChart.xLabelStep === 0 && (
                            <text
                              x={x + dailyChart.barW / 2}
                              y={dailyChart.height - 8}
                              textAnchor="middle"
                              fontSize="10"
                              fill="#64748b"
                            >
                              {p.date.slice(5)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                    <polyline
                      fill="none"
                      stroke="#0f766e"
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      pointerEvents="none"
                      points={dailyChart.ma14Polyline}
                    />
                    <polyline
                      fill="none"
                      stroke="#ea580c"
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      pointerEvents="none"
                      points={dailyChart.ma100Polyline}
                    />
                  </svg>
                </div>
              </section>
            )}

            {/* Monthly Breakdown Table */}
            {data.monthly.length > 0 && (
              <section className="stats-card">
                <h3>
                  {de
                    ? 'Monatsübersicht: Umsatz, Wachstum & Kartenanteil'
                    : 'Monthly Summary: Revenue, Growth & Card Share'}
                </h3>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{de ? 'Monat' : 'Month'}</th>
                        <th className="num">{de ? 'Z-Tage' : 'Z-Days'}</th>
                        <th className="num">{de ? 'Belege' : 'Sales'}</th>
                        <th className="num">{de ? 'Brutto' : 'Gross'}</th>
                        <th className="num">{de ? 'Ø / Tag' : 'Avg / Day'}</th>
                        <th className="num">{de ? 'MoM Ø/Tag' : 'MoM Avg/Day'}</th>
                        <th>{de ? 'Bar vs. Karte' : 'Cash vs. Card'}</th>
                        <th className="num">{de ? 'Karten-%' : 'Card %'}</th>
                        <th className="num">{de ? 'Entnahmen' : 'Withdrawals'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.monthly.map((m) => (
                        <tr key={m.month}>
                          <td className="mono">{m.month}</td>
                          <td className="num">{m.zCount}</td>
                          <td className="num">{fmtInt(m.salesCount, locale)}</td>
                          <td className="num amount-strong">
                            {fmtMoney(m.grossTotal, data.currency, locale)}
                          </td>
                          <td className="num">
                            {fmtMoney(m.avgDailyGross, data.currency, locale)}
                          </td>
                          <td className="num">
                            {m.momDailyGrowthPct !== null ? (
                              <span
                                className={
                                  m.momDailyGrowthPct >= 0 ? 'text-positive' : 'text-negative'
                                }
                              >
                                {fmtPct(m.momDailyGrowthPct, locale, true)}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td style={{ minWidth: 110 }}>
                            <div className="split-bar compact">
                              <div className="split-bar-card" style={{ width: `${m.cardPct}%` }} />
                            </div>
                          </td>
                          <td className="num">{fmtPct(m.cardPct, locale)}</td>
                          <td className="num">
                            {fmtMoney(m.withdrawals, data.currency, locale)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* 2x2 Operational Insights Grid */}
            <div className="insights-grid">
              {/* Weekday Performance */}
              <section className="stats-card">
                <h3>
                  {de
                    ? 'Wochentags-Performance (Ø Umsatz pro Tag)'
                    : 'Weekday Performance (Avg. Revenue per Day)'}
                </h3>
                <div className="hbar-list">
                  {data.weekdays.map((w) => (
                    <div key={w.weekdayIndex} className="hbar-row">
                      <span className="hbar-label">{weekdayName(w.weekdayIndex, locale)}</span>
                      <div className="hbar-track">
                        <div
                          className="hbar-fill"
                          style={{ width: `${(w.avgPerDay / maxWeekdayAvg) * 100}%` }}
                        />
                      </div>
                      <span className="hbar-val">
                        {fmtMoney(w.avgPerDay, data.currency, locale)}
                      </span>
                      <span className="hbar-meta">
                        ({w.daysCount}d · {fmtInt(w.receiptCount, locale)})
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Hourly Sales Distribution */}
              <section className="stats-card">
                <h3>
                  {de ? 'Umsatz nach Tageszeit (Stunden)' : 'Sales Profile by Hour of Day'}
                </h3>
                {data.hourly.length === 0 ? (
                  <p className="stats-muted">
                    {de
                      ? 'Belege cachen, um Stundenverteilung zu berechnen.'
                      : 'Cache individual receipts to view hourly distribution.'}
                  </p>
                ) : (
                  <div className="hbar-list compact">
                    {data.hourly.map((h) => (
                      <div key={h.hour} className="hbar-row">
                        <span className="hbar-label mono">
                          {String(h.hour).padStart(2, '0')}:00
                        </span>
                        <div className="hbar-track">
                          <div
                            className="hbar-fill accent-soft"
                            style={{ width: `${(h.grossTotal / maxHourGross) * 100}%` }}
                          />
                        </div>
                        <span className="hbar-val">
                          {fmtMoney(h.grossTotal, data.currency, locale)}
                        </span>
                        <span className="hbar-meta">{fmtInt(h.receiptCount, locale)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Card Brands (SumUp) */}
              <section className="stats-card">
                <h3>{de ? 'Kartenarten (SumUp)' : 'Card Networks (SumUp)'}</h3>
                {data.cardBrands.length === 0 ? (
                  <p className="stats-muted">
                    {de
                      ? 'Belege cachen, um SumUp-Kartenarten anzuzeigen.'
                      : 'Cache individual receipts to view SumUp card networks.'}
                  </p>
                ) : (
                  <div className="hbar-list">
                    {data.cardBrands.map((b) => (
                      <div key={b.cardType} className="hbar-row">
                        <span className="hbar-label wide mono">{b.cardType}</span>
                        <div className="hbar-track">
                          <div
                            className="hbar-fill card-fill"
                            style={{ width: `${b.sharePct}%` }}
                          />
                        </div>
                        <span className="hbar-val">{fmtPct(b.sharePct, locale)}</span>
                        <span className="hbar-meta">
                          {fmtInt(b.txCount, locale)} · {fmtMoney(b.grossTotal, data.currency, locale)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Top Products */}
              <section className="stats-card">
                <h3>{de ? 'Top 12 Artikel nach Umsatz' : 'Top 12 Products by Revenue'}</h3>
                {data.topProducts.length === 0 ? (
                  <p className="stats-muted">
                    {de
                      ? 'Belege cachen, um Artikel-Rankings anzuzeigen.'
                      : 'Cache individual receipts to view top products.'}
                  </p>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>{de ? 'Artikel' : 'Product'}</th>
                          <th className="num">{de ? 'Menge' : 'Qty'}</th>
                          <th className="num">{de ? 'Ø Preis' : 'Avg'}</th>
                          <th className="num">{de ? 'Umsatz' : 'Revenue'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.topProducts.map((p) => (
                          <tr key={`${p.name}-${p.sku ?? ''}`}>
                            <td>
                              <div className="prod-name">{p.name}</div>
                              <div className="prod-bar-track">
                                <div
                                  className="prod-bar-fill"
                                  style={{ width: `${(p.grossTotal / maxProductGross) * 100}%` }}
                                />
                              </div>
                            </td>
                            <td className="num">{fmtInt(p.qtyTotal, locale)}</td>
                            <td className="num">{fmtMoney(p.avgPrice, data.currency, locale)}</td>
                            <td className="num amount-strong">
                              {fmtMoney(p.grossTotal, data.currency, locale)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            {/* Z-Report Cashbook Ledger */}
            {ledgerDesc.length > 0 && (
              <section className="stats-card">
                <div className="card-header-row">
                  <h3>
                    {de ? 'Z-Berichte / Kassenbuch-Übersicht' : 'Z-Report Cashbook Ledger'} (
                    {ledgerDesc.length})
                  </h3>
                  {ledgerDesc.length > 25 && (
                    <button
                      className="btn btn-secondary btn-xs"
                      onClick={() => setShowAllLedger((prev) => !prev)}
                    >
                      {showAllLedger
                        ? de
                          ? 'Nur letzte 25 anzeigen'
                          : 'Show Latest 25'
                        : de
                          ? `Alle ${ledgerDesc.length} anzeigen`
                          : `Show All ${ledgerDesc.length}`}
                    </button>
                  )}
                </div>
                <div className="table-scroll">
                  <table className="data-table clickable">
                    <thead>
                      <tr>
                        <th>Z-#</th>
                        <th>{de ? 'Datum' : 'Date'}</th>
                        <th className="num">{de ? 'Verkäufe' : 'Sales'}</th>
                        <th className="num">{de ? 'Brutto' : 'Gross'}</th>
                        <th className="num">{de ? 'Bar' : 'Cash'}</th>
                        <th className="num">{de ? 'Karte' : 'Card'}</th>
                        <th className="num">{de ? 'Kasse Alt' : 'Cash Open'}</th>
                        <th className="num">{de ? 'Kasse Neu' : 'Cash Close'}</th>
                        <th className="num">{de ? 'Diff.' : 'Diff'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleLedger.map((z) => {
                        const hasDiff = Math.abs(z.cashDifference) > 0.015;
                        return (
                          <tr key={z.s3Key} onClick={() => onOpenObject(z.s3Key)}>
                            <td className="mono">{formatZReportId(z.reconciliationId)}</td>
                            <td className="mono">{z.date}</td>
                            <td className="num">{z.salesCount}</td>
                            <td className="num amount-strong">
                              {fmtMoney(z.grossTotal, z.currency, locale)}
                            </td>
                            <td className="num">{fmtMoney(z.paymentCash, z.currency, locale)}</td>
                            <td className="num">{fmtMoney(z.paymentCard, z.currency, locale)}</td>
                            <td className="num">
                              {fmtMoney(z.cashBalanceOld, z.currency, locale)}
                            </td>
                            <td className="num">
                              {fmtMoney(z.cashBalanceNew, z.currency, locale)}
                            </td>
                            <td className={`num ${hasDiff ? 'text-negative' : ''}`}>
                              {fmtMoney(z.cashDifference, z.currency, locale)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
};
