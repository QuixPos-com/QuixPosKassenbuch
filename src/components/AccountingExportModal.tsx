import React, { useEffect, useState } from 'react';
import { getDatabase, type BucketCacheStats } from '../db';
import {
  buildBookingRowsFromDb,
  generateAccountingExport,
  getDefaultAccounts,
  loadSavedExportConfig,
  saveExportConfig,
  type AccountingExportConfig,
  type AccountMapping,
  type ChartOfAccounts,
  type ExportBookingRow,
  type ExportFormat,
} from '../export/accountingExport';
import type { UiLocale } from '../types';

interface AccountingExportModalProps {
  open: boolean;
  bucket: string;
  cacheVersion: number;
  cacheStats: BucketCacheStats | null;
  totalObjects: number;
  initialFormat?: ExportFormat;
  locale: UiLocale;
  isSyncing: boolean;
  onSyncAll: () => void;
  onClose: () => void;
}

function fmtMoney(val: number, locale: UiLocale): string {
  return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    style: 'currency',
    currency: 'EUR',
  }).format(val);
}

function downloadCsvFile(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const AccountingExportModal: React.FC<AccountingExportModalProps> = ({
  open,
  bucket,
  cacheVersion,
  cacheStats,
  totalObjects,
  initialFormat = 'datev',
  locale,
  isSyncing,
  onSyncAll,
  onClose,
}) => {
  const de = locale === 'de';
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [config, setConfig] = useState<AccountingExportConfig>(loadSavedExportConfig);
  const [showAccounts, setShowAccounts] = useState(false);

  const [previewRows, setPreviewRows] = useState<ExportBookingRow[]>([]);
  const [previewTotalCount, setPreviewTotalCount] = useState(0);
  const [previewSourceCount, setPreviewSourceCount] = useState(0);
  const [previewRange, setPreviewRange] = useState<{ from: string; to: string }>({
    from: '',
    to: '',
  });
  const [availableMonths, setAvailableMonths] = useState<string[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setFormat(initialFormat);
      setError(null);
      setSuccessNote(null);
    }
  }, [open, initialFormat]);

  // Discover available months from cached Z-reports / receipts
  useEffect(() => {
    if (!open || !bucket) return;
    let cancelled = false;
    getDatabase()
      .then(({ db }) =>
        db.select<{ ym: string }>(
          `SELECT DISTINCT substr(created_at, 1, 7) AS ym
           FROM z_reports
           WHERE bucket = ? AND created_at IS NOT NULL AND length(created_at) >= 7
           ORDER BY ym DESC`,
          [bucket],
        ),
      )
      .then((rows) => {
        if (!cancelled) {
          setAvailableMonths(rows.map((r) => r.ym).filter(Boolean));
        }
      })
      .catch(() => {
        if (!cancelled) setAvailableMonths([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, bucket, cacheVersion]);

  // Refresh live booking preview whenever config or DB cache changes
  useEffect(() => {
    if (!open || !bucket) return;
    let cancelled = false;
    setLoadingPreview(true);
    setError(null);

    getDatabase()
      .then(({ db }) => buildBookingRowsFromDb(db, bucket, config))
      .then((res) => {
        if (cancelled) return;
        setPreviewRows(res.rows.slice(0, 6));
        setPreviewTotalCount(res.rows.length);
        setPreviewSourceCount(res.sourceRecordsCount);
        setPreviewRange({ from: res.effectiveDateFrom, to: res.effectiveDateTo });
        setLoadingPreview(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, bucket, cacheVersion, config]);

  if (!open) return null;

  const updateConfig = (patch: Partial<AccountingExportConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      saveExportConfig(next);
      return next;
    });
    setSuccessNote(null);
  };

  const handleChartChange = (chart: ChartOfAccounts) => {
    updateConfig({
      chart,
      accounts: getDefaultAccounts(chart),
    });
  };

  const updateAccount = (key: keyof AccountMapping, value: string) => {
    setConfig((prev) => {
      const next: AccountingExportConfig = {
        ...prev,
        accounts: {
          ...prev.accounts,
          [key]: value.replace(/[^\d]/g, '').slice(0, 8),
        },
      };
      saveExportConfig(next);
      return next;
    });
    setSuccessNote(null);
  };

  const applyMonthPreset = (ym: string) => {
    if (!ym) {
      updateConfig({ dateFrom: '', dateTo: '' });
      return;
    }
    const [yearStr, monthStr] = ym.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const lastDay = new Date(year, month, 0).getDate();
    updateConfig({
      dateFrom: `${ym}-01`,
      dateTo: `${ym}-${String(lastDay).padStart(2, '0')}`,
    });
  };

  const handleDownload = async (targetFormat: ExportFormat) => {
    setExporting(true);
    setError(null);
    setSuccessNote(null);
    try {
      const { db } = await getDatabase();
      const result = await generateAccountingExport(db, bucket, targetFormat, config);
      if (result.rowCount === 0) {
        setError(
          de
            ? 'Keine Buchungszeilen im gewählten Zeitraum gefunden. Bitte zuerst S3-Dateien cachen oder Zeitraum anpassen.'
            : 'No booking lines found in the selected date range. Cache S3 files first or widen the date range.',
        );
        return;
      }
      downloadCsvFile(result.content, result.filename);
      setSuccessNote(
        de
          ? `${result.filename} heruntergeladen (${result.rowCount} Buchungszeilen aus ${result.sourceRecordsCount} Datensätzen).`
          : `Downloaded ${result.filename} (${result.rowCount} booking lines from ${result.sourceRecordsCount} records).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const isPartiallyCached =
    totalObjects > 0 && (!cacheStats || cacheStats.cachedObjects < totalObjects);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card export-modal"
        role="dialog"
        aria-modal="true"
        aria-label={de ? 'Buchhaltungs-Export (DATEV & Lexware)' : 'Accounting Export (DATEV & Lexware)'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2>{de ? 'Buchhaltungs-Export' : 'Accounting Export'}</h2>
            <p className="export-sub">
              {de
                ? 'DATEV EXTF Buchungsstapel (v700) & Lexware buchhalter / Office CSV direkt aus SQLite'
                : 'DATEV EXTF Booking Batch (v700) & Lexware buchhalter / Office CSV generated from SQLite'}
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="export-body">
          {isPartiallyCached && (
            <div className="export-warn-row">
              <span>
                {de
                  ? `Hinweis: Aktuell sind ${cacheStats?.cachedObjects ?? 0} von ${totalObjects} S3-Dateien in SQLite gecacht.`
                  : `Note: Currently ${cacheStats?.cachedObjects ?? 0} of ${totalObjects} S3 files are cached in SQLite.`}
              </span>
              <button
                className="btn btn-secondary btn-xs"
                disabled={isSyncing}
                onClick={onSyncAll}
              >
                {isSyncing
                  ? de
                    ? 'Synchronisiere…'
                    : 'Syncing…'
                  : de
                    ? 'Alle cachen'
                    : 'Cache All'}
              </button>
            </div>
          )}

          {/* Format selector */}
          <div className="export-format-grid">
            <button
              type="button"
              className={`export-format-card ${format === 'datev' ? 'active' : ''}`}
              onClick={() => setFormat('datev')}
            >
              <div className="export-format-title">DATEV EXTF (Buchungsstapel)</div>
              <div className="export-format-desc">
                {de
                  ? 'Offizielles EXTF v700 CSV mit Header-Zeile, DDMM Belegdatum & Soll/Haben-Kz für DATEV Kanzlei-Rechnungswesen / Unternehmen online.'
                  : 'Official EXTF v700 CSV with metadata header, DDMM dates & Soll/Haben flags for DATEV Kanzlei-Rechnungswesen.'}
              </div>
            </button>
            <button
              type="button"
              className={`export-format-card ${format === 'lexware' ? 'active' : ''}`}
              onClick={() => setFormat('lexware')}
            >
              <div className="export-format-title">Lexware (ASCII / CSV Import)</div>
              <div className="export-format-desc">
                {de
                  ? 'Semikolon-CSV mit DD.MM.YYYY, Sollkonto, Habenkonto, Steuerschlüssel, Netto/MwSt & Kassenbestand für Lexware buchhalter / Office.'
                  : 'Semicolon CSV with DD.MM.YYYY, debit/credit accounts, tax keys, net/VAT & cash balance for Lexware buchhalter / Office.'}
              </div>
            </button>
          </div>

          {/* Granularity & Chart */}
          <div className="export-form-grid">
            <label className="export-field">
              <span>{de ? 'Buchungsebene' : 'Booking Granularity'}</span>
              <select
                value={config.granularity}
                onChange={(e) =>
                  updateConfig({
                    granularity: e.target.value === 'receipts' ? 'receipts' : 'z_reports',
                  })
                }
              >
                <option value="z_reports">
                  {de
                    ? 'Tagesabschlüsse / Z-Berichte (Standard Kassenbuch)'
                    : 'Daily Z-Reports (Standard Retail Cashbook)'}
                </option>
                <option value="receipts">
                  {de
                    ? 'Einzelbelege (Belege, Retouren, Rechnungen, Ein-/Entnahmen)'
                    : 'Individual Receipts (Sales, Returns, Invoices, Cash Movements)'}
                </option>
              </select>
            </label>

            <label className="export-field">
              <span>{de ? 'Kontenrahmen' : 'Chart of Accounts'}</span>
              <select
                value={config.chart}
                onChange={(e) =>
                  handleChartChange(e.target.value === 'SKR04' ? 'SKR04' : 'SKR03')
                }
              >
                <option value="SKR03">SKR03 (Kasse 1000 · Erlöse 8400/8300 · EC 1360)</option>
                <option value="SKR04">SKR04 (Kasse 1600 · Erlöse 4400/4300 · EC 1460)</option>
              </select>
            </label>

            <label className="export-field">
              <span>{de ? 'Datum von' : 'Date From'}</span>
              <input
                type="date"
                value={config.dateFrom}
                onChange={(e) => updateConfig({ dateFrom: e.target.value })}
              />
            </label>

            <label className="export-field">
              <span>{de ? 'Datum bis' : 'Date To'}</span>
              <input
                type="date"
                value={config.dateTo}
                onChange={(e) => updateConfig({ dateTo: e.target.value })}
              />
            </label>
          </div>

          {availableMonths.length > 0 && (
            <div className="month-presets">
              <span className="month-presets-label">{de ? 'Zeitraum:' : 'Quick Range:'}</span>
              <button
                type="button"
                className={`chip ${!config.dateFrom && !config.dateTo ? 'active' : ''}`}
                onClick={() => applyMonthPreset('')}
              >
                {de ? 'Gesamt' : 'All'}
              </button>
              {availableMonths.map((ym) => (
                <button
                  key={ym}
                  type="button"
                  className={`chip ${config.dateFrom.startsWith(ym) && config.dateTo.startsWith(ym) ? 'active' : ''}`}
                  onClick={() => applyMonthPreset(ym)}
                >
                  {ym}
                </button>
              ))}
            </div>
          )}

          {format === 'datev' && (
            <div className="export-form-grid three-col">
              <label className="export-field">
                <span>{de ? 'DATEV Beraternummer' : 'DATEV Consultant #'}</span>
                <input
                  type="text"
                  value={config.consultantNumber}
                  onChange={(e) =>
                    updateConfig({ consultantNumber: e.target.value.replace(/\D/g, '').slice(0, 7) })
                  }
                  placeholder="1001"
                />
              </label>
              <label className="export-field">
                <span>{de ? 'DATEV Mandantennummer' : 'DATEV Client #'}</span>
                <input
                  type="text"
                  value={config.clientNumber}
                  onChange={(e) =>
                    updateConfig({ clientNumber: e.target.value.replace(/\D/g, '').slice(0, 5) })
                  }
                  placeholder="1"
                />
              </label>
              <label className="export-field">
                <span>{de ? 'Stapelbezeichnung' : 'Batch Label'}</span>
                <input
                  type="text"
                  value={config.label}
                  onChange={(e) => updateConfig({ label: e.target.value.slice(0, 30) })}
                  placeholder="QuixPOS Kassenbuch"
                />
              </label>
            </div>
          )}

          {/* Collapsible Account Mapping */}
          <div className="accounts-toggle-row">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => setShowAccounts((prev) => !prev)}
            >
              {showAccounts ? '▾' : '▸'}{' '}
              {de
                ? `Kontenzuordnung anpassen (${config.chart})`
                : `Customize Account Mapping (${config.chart})`}
            </button>
          </div>

          {showAccounts && (
            <div className="export-form-grid three-col accounts-box">
              <label className="export-field">
                <span>{de ? 'Kasse' : 'Cash Register'}</span>
                <input
                  type="text"
                  value={config.accounts.cashAccount}
                  onChange={(e) => updateAccount('cashAccount', e.target.value)}
                />
              </label>
              <label className="export-field">
                <span>{de ? 'EC / SumUp Transit' : 'Card / SumUp Transit'}</span>
                <input
                  type="text"
                  value={config.accounts.cardTransitAccount}
                  onChange={(e) => updateAccount('cardTransitAccount', e.target.value)}
                />
              </label>
              <label className="export-field">
                <span>{de ? 'Bank / Ein- & Entnahmen' : 'Bank Transit (Cash Moves)'}</span>
                <input
                  type="text"
                  value={config.accounts.bankTransitAccount}
                  onChange={(e) => updateAccount('bankTransitAccount', e.target.value)}
                />
              </label>
              <label className="export-field">
                <span>{de ? 'Erlöse 19% USt' : 'Revenue 19% VAT'}</span>
                <input
                  type="text"
                  value={config.accounts.revenue19Account}
                  onChange={(e) => updateAccount('revenue19Account', e.target.value)}
                />
              </label>
              <label className="export-field">
                <span>{de ? 'Erlöse 7% USt' : 'Revenue 7% VAT'}</span>
                <input
                  type="text"
                  value={config.accounts.revenue7Account}
                  onChange={(e) => updateAccount('revenue7Account', e.target.value)}
                />
              </label>
              <label className="export-field">
                <span>{de ? 'Erlöse 0% / steuerfrei' : 'Revenue 0% / Exempt'}</span>
                <input
                  type="text"
                  value={config.accounts.revenue0Account}
                  onChange={(e) => updateAccount('revenue0Account', e.target.value)}
                />
              </label>
              <label className="export-field">
                <span>{de ? 'Forderungen (Rechnung)' : 'Receivables (Invoice)'}</span>
                <input
                  type="text"
                  value={config.accounts.invoiceReceivableAccount}
                  onChange={(e) => updateAccount('invoiceReceivableAccount', e.target.value)}
                />
              </label>
              <label className="export-field">
                <span>{de ? 'Kassendiff. Aufwand' : 'Cash Diff (Shortage)'}</span>
                <input
                  type="text"
                  value={config.accounts.cashDiffExpenseAccount}
                  onChange={(e) => updateAccount('cashDiffExpenseAccount', e.target.value)}
                />
              </label>
              <label className="export-field">
                <span>{de ? 'Kassendiff. Ertrag' : 'Cash Diff (Surplus)'}</span>
                <input
                  type="text"
                  value={config.accounts.cashDiffIncomeAccount}
                  onChange={(e) => updateAccount('cashDiffIncomeAccount', e.target.value)}
                />
              </label>
            </div>
          )}

          {/* Live Preview */}
          <div className="export-preview-box">
            <div className="card-header-row">
              <strong>
                {de ? 'Vorschau Buchungssätze' : 'Booking Entries Preview'}
              </strong>
              <span className="export-preview-meta">
                {loadingPreview
                  ? de
                    ? 'Berechne…'
                    : 'Loading…'
                  : de
                    ? `${previewTotalCount} Zeilen aus ${previewSourceCount} ${config.granularity === 'z_reports' ? 'Z-Berichten' : 'Belegen'}${previewRange.from ? ` (${previewRange.from} – ${previewRange.to})` : ''}`
                    : `${previewTotalCount} lines from ${previewSourceCount} ${config.granularity === 'z_reports' ? 'Z-reports' : 'receipts'}${previewRange.from ? ` (${previewRange.from} – ${previewRange.to})` : ''}`}
              </span>
            </div>
            {previewRows.length > 0 ? (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{de ? 'Datum' : 'Date'}</th>
                      <th>{de ? 'Beleg' : 'Ref'}</th>
                      <th>{de ? 'Soll' : 'Debit'}</th>
                      <th>{de ? 'Haben' : 'Credit'}</th>
                      <th className="num">{de ? 'Betrag' : 'Amount'}</th>
                      <th>{de ? 'Buchungstext' : 'Text'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row, idx) => (
                      <tr key={`${row.docRef}-${idx}`}>
                        <td className="mono">{row.dateIso}</td>
                        <td className="mono">{row.docRef}</td>
                        <td className="mono">{row.debitAccount}</td>
                        <td className="mono">{row.creditAccount}</td>
                        <td className="num">{fmtMoney(row.amount, locale)}</td>
                        <td>{row.text}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="stats-muted">
                {de
                  ? 'Keine Buchungsdaten im gewählten Zeitraum gecacht.'
                  : 'No cached booking data in the selected range.'}
              </div>
            )}
          </div>

          {error && <div className="alert-error">{error}</div>}
          {successNote && <div className="export-success">{successNote}</div>}
        </div>

        <div className="export-footer">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            {de ? 'Schließen' : 'Close'}
          </button>
          <div className="export-footer-actions">
            <button
              type="button"
              className={`btn btn-sm ${format === 'lexware' ? 'btn-primary' : 'btn-secondary'}`}
              disabled={exporting || previewTotalCount === 0}
              onClick={() => void handleDownload('lexware')}
            >
              {de ? 'Lexware CSV exportieren' : 'Export Lexware CSV'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${format === 'datev' ? 'btn-primary' : 'btn-secondary'}`}
              disabled={exporting || previewTotalCount === 0}
              onClick={() => void handleDownload('datev')}
            >
              {de ? 'DATEV EXTF exportieren' : 'Export DATEV EXTF'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
