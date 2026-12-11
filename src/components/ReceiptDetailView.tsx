import React, { useEffect, useMemo, useState } from 'react';
import { getDatabase, loadReconciliationCrossCheck } from '../db';
import {
  extractParsedDocDate,
  extractTimestampFromKey,
  parseDocTimestampMs,
} from '../qrParser';
import {
  computeReceiptLineTotal,
  getLineQty,
  normalizeTaxRatePct,
  renderReceiptFromBackup,
  renderReconciliationFromBackup,
  renderStandaloneReceiptRecord,
} from '../receiptRenderer';
import {
  runReconciliationSanityChecks,
  type DbReconciliationCrossCheck,
  type SanityStatus,
} from '../reconciliationChecks';
import type {
  ParsedBackupDoc,
  ReceiptRecord,
  RenderedReceiptText,
  S3ObjectSummary,
  SettingsBackupDoc,
  TseDeviceSnapshot,
  UiLocale,
} from '../types';
import { TseQrPanel } from './TseQrPanel';

type DetailTab = 'preview' | 'tse' | 'raw';

interface ReceiptDetailViewProps {
  bucket: string;
  cacheVersion?: number;
  objectSummary: S3ObjectSummary;
  parsedDoc: ParsedBackupDoc | null;
  loadingContent: boolean;
  contentError: string | null;
  latestSettings: SettingsBackupDoc | null;
  locale: UiLocale;
  onBackToList?: () => void;
}

function formatMoney(amount: unknown, currency = 'EUR', locale: UiLocale = 'de'): string {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '—';
  try {
    return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
      style: 'currency',
      currency: currency || 'EUR',
    }).format(num);
  } catch {
    return `${num.toFixed(2)} ${currency}`;
  }
}

function formatDateTime(iso: unknown, locale: UiLocale): string {
  const str = String(iso ?? '').trim();
  if (!str) return '—';
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(d);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isSensitiveSettingKey(key: string): boolean {
  const k = key.toLowerCase();
  return (
    k.includes('secret') ||
    k.includes('password') ||
    k.includes('apikey') ||
    k.includes('token') ||
    k.includes('pin')
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const ReceiptDetailView: React.FC<ReceiptDetailViewProps> = ({
  bucket,
  cacheVersion = 0,
  objectSummary,
  parsedDoc,
  loadingContent,
  contentError,
  latestSettings,
  locale,
  onBackToList,
}) => {
  const de = locale === 'de';
  const [tab, setTab] = useState<DetailTab>('preview');
  const [settingsSearch, setSettingsSearch] = useState('');
  const [revealSecrets, setRevealSecrets] = useState(false);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [dbCrossCheck, setDbCrossCheck] = useState<DbReconciliationCrossCheck | null>(null);

  // For reconciliations: clicking a linked receipt renders that receipt as monospaced text
  const [linkedReceipt, setLinkedReceipt] = useState<ReceiptRecord | null>(null);
  const [linkedDevice, setLinkedDevice] = useState<TseDeviceSnapshot | null | undefined>(
    undefined,
  );

  useEffect(() => {
    setLinkedReceipt(null);
    setLinkedDevice(undefined);
    setSettingsSearch('');
  }, [objectSummary.key]);

  const supportsTseTab =
    parsedDoc?.kind === 'receipt' || parsedDoc?.kind === 'reconciliation';

  useEffect(() => {
    if (parsedDoc && tab === 'tse' && !supportsTseTab) {
      setTab('preview');
    }
  }, [parsedDoc, tab, supportsTseTab]);

  const tseTabBadge = useMemo(() => {
    if (parsedDoc?.kind === 'receipt') {
      const hasQr = Boolean(parsedDoc.doc.tse?.qrString || parsedDoc.doc.receipt.tseQrString);
      const hasErr = Boolean(parsedDoc.doc.tse?.error || parsedDoc.doc.receipt.tseError);
      if (hasQr) return { text: 'QR', variant: 'ok' as const };
      if (hasErr) return { text: '!', variant: 'warn' as const };
      return null;
    }
    if (parsedDoc?.kind === 'reconciliation') {
      const list = parsedDoc.doc.receipts ?? [];
      const count = list.filter((r) => Boolean(r.tseQrString && String(r.tseQrString).trim())).length;
      if (count > 0) return { text: String(count), variant: 'ok' as const };
      return null;
    }
    return null;
  }, [parsedDoc]);

  useEffect(() => {
    if (parsedDoc?.kind !== 'reconciliation') {
      setDbCrossCheck(null);
      return;
    }
    const rep = (parsedDoc.doc.report ?? {}) as Record<string, unknown>;
    const recMeta = (rep.reconciliation ?? parsedDoc.doc.reconciliation ?? {}) as Record<
      string,
      unknown
    >;
    const recId = Number(recMeta.id);
    if (!Number.isFinite(recId)) {
      setDbCrossCheck(null);
      return;
    }
    const prevRec = (rep.previousReconciliation ?? null) as Record<string, unknown> | null;
    const prevRecId =
      prevRec && prevRec.id !== null && prevRec.id !== undefined && Number.isFinite(Number(prevRec.id))
        ? Number(prevRec.id)
        : null;

    const embeddedReceiptIds = Array.isArray(parsedDoc.doc.receipts)
      ? parsedDoc.doc.receipts
          .map((r) => (typeof r?.id === 'string' ? r.id.trim() : ''))
          .filter(Boolean)
      : [];

    let cancelled = false;
    getDatabase()
      .then(({ db }) =>
        loadReconciliationCrossCheck(db, bucket, recId, prevRecId, embeddedReceiptIds),
      )
      .then((res) => {
        if (!cancelled) setDbCrossCheck(res);
      })
      .catch((err) => {
        console.warn('[QuixPosKassenbuch/ReceiptDetailView] SQLite cross-check failed:', err);
        if (!cancelled) setDbCrossCheck(null);
      });

    return () => {
      cancelled = true;
    };
  }, [bucket, cacheVersion, parsedDoc]);

  const sanityReport = useMemo(() => {
    if (parsedDoc?.kind !== 'reconciliation') return null;
    return runReconciliationSanityChecks(parsedDoc.doc, locale, dbCrossCheck);
  }, [parsedDoc, locale, dbCrossCheck]);

  const statusIcon = (status: SanityStatus): string => {
    switch (status) {
      case 'pass':
        return '✓';
      case 'warn':
        return '!';
      case 'fail':
        return '✕';
      case 'info':
        return 'i';
    }
  };

  const { rendered, renderError } = useMemo<{
    rendered: RenderedReceiptText | null;
    renderError: string | null;
  }>(() => {
    if (!parsedDoc) return { rendered: null, renderError: null };
    try {
      if (parsedDoc.kind === 'receipt') {
        return {
          rendered: renderReceiptFromBackup(parsedDoc.doc, latestSettings, locale),
          renderError: null,
        };
      }
      if (parsedDoc.kind === 'reconciliation') {
        if (linkedReceipt) {
          return {
            rendered: renderStandaloneReceiptRecord(
              linkedReceipt,
              linkedDevice,
              latestSettings,
              locale,
            ),
            renderError: null,
          };
        }
        return {
          rendered: renderReconciliationFromBackup(parsedDoc.doc, latestSettings, locale),
          renderError: null,
        };
      }
      return { rendered: null, renderError: null };
    } catch (err) {
      console.error('[QuixPosKassenbuch/ReceiptDetailView] Text render failed:', err);
      return {
        rendered: null,
        renderError: err instanceof Error ? err.message : String(err),
      };
    }
  }, [parsedDoc, latestSettings, locale, linkedReceipt, linkedDevice]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel(null), 1800);
    } catch (err) {
      console.error('[QuixPosKassenbuch/ReceiptDetailView] Clipboard copy failed:', err);
    }
  };

  const downloadTextFile = (text: string, filename: string) => {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const printMonospaceReceipt = (receiptText: RenderedReceiptText, title: string) => {
    const win = window.open('', '_blank', 'width=480,height=800');
    if (!win) {
      console.error('[QuixPosKassenbuch/ReceiptDetailView] Print window blocked');
      return;
    }
    win.document.write(`<!doctype html>
<html>
<head>
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; padding: 14px; display: flex; justify-content: center; background: #fff; color: #000; }
    pre {
      font-family: 'Cascadia Mono', 'Consolas', 'Courier New', monospace;
      font-size: 11px;
      line-height: 1.35;
      margin: 0;
      white-space: pre;
    }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <pre>${escapeHtml(receiptText.plainText)}</pre>
  <script>window.onload = function() { window.print(); window.close(); };</script>
</body>
</html>`);
    win.document.close();
  };

  const filteredSettingsEntries = useMemo(() => {
    if (parsedDoc?.kind !== 'settings') return [];
    const needle = settingsSearch.trim().toLowerCase();
    return Object.entries(parsedDoc.doc.settings)
      .sort(([a], [b]) => a.localeCompare(b))
      .filter(([k, v]) => {
        if (!needle) return true;
        return k.toLowerCase().includes(needle) || String(v).toLowerCase().includes(needle);
      });
  }, [parsedDoc, settingsSearch]);

  const baseFileName = (objectSummary.key.split('/').pop() || 'beleg').replace(/\.txt$/i, '');

  const effectiveDocDate = useMemo(
    () =>
      extractParsedDocDate(parsedDoc) ||
      objectSummary.docDate ||
      extractTimestampFromKey(objectSummary.key) ||
      objectSummary.lastModified,
    [parsedDoc, objectSummary],
  );

  const sortedReconciliationReceipts = useMemo<ReceiptRecord[]>(() => {
    if (parsedDoc?.kind !== 'reconciliation' || !Array.isArray(parsedDoc.doc.receipts)) {
      return [];
    }
    return [...parsedDoc.doc.receipts].sort((a, b) => {
      const aMs = parseDocTimestampMs(a.completedAt ?? a.createdAt);
      const bMs = parseDocTimestampMs(b.completedAt ?? b.createdAt);
      if (bMs !== aMs) return bMs - aMs;
      const aId = String(a.id ?? '');
      const bId = String(b.id ?? '');
      return bId < aId ? -1 : bId > aId ? 1 : 0;
    });
  }, [parsedDoc]);

  const renderPaperCard = (textDoc: RenderedReceiptText) => (
    <div className="thermal-paper thermal-paper-text">
      <div className="thermal-paper-toolbar">
        <span className="thermal-cols-badge">
          {textDoc.lineWidth} {de ? 'Zeichen' : 'cols'} · {textDoc.lines.length}{' '}
          {de ? 'Zeilen' : 'lines'}
        </span>
        <button
          className="btn btn-secondary btn-xs"
          onClick={() => void copyText(textDoc.plainText, 'receipt')}
        >
          {copiedLabel === 'receipt'
            ? de
              ? 'Kopiert ✓'
              : 'Copied ✓'
            : de
              ? 'Beleg kopieren'
              : 'Copy Receipt'}
        </button>
      </div>
      <pre className="receipt-mono" role="document" aria-label={objectSummary.key}>
        {textDoc.lines.map((line, idx) => {
          const classes = ['receipt-line'];
          if (line.bold) classes.push('is-bold');
          if (line.heading) classes.push('is-heading');
          if (line.small) classes.push('is-small');
          if (line.isTseBlock) classes.push('is-tse');
          return (
            <React.Fragment key={idx}>
              <span className={classes.join(' ')}>{line.text}</span>
              {idx < textDoc.lines.length - 1 ? '\n' : ''}
            </React.Fragment>
          );
        })}
      </pre>
    </div>
  );

  return (
    <div className="detail-pane">
      {onBackToList && (
        <div className="mobile-detail-topbar">
          <button
            type="button"
            className="mobile-back-btn"
            onClick={onBackToList}
          >
            <span aria-hidden="true">←</span>
            <span>{de ? 'Alle Belege' : 'All Receipts'}</span>
          </button>
          <span className="mobile-detail-filename mono" title={objectSummary.key}>
            {objectSummary.key.split('/').pop() || objectSummary.key}
          </span>
        </div>
      )}
      <div className="detail-header">
        <div className="detail-title-group">
          <h2 className="detail-key" title={objectSummary.key}>
            {objectSummary.key}
          </h2>
          <div className="detail-meta">
            <span
              title={
                objectSummary.lastModified
                  ? `${de ? 'S3-Upload' : 'S3 upload'}: ${formatDateTime(objectSummary.lastModified, locale)}`
                  : undefined
              }
            >
              {formatDateTime(effectiveDocDate, locale)}
            </span>
            <span>•</span>
            <span>{formatBytes(objectSummary.size)}</span>
            {parsedDoc?.kind === 'receipt' && parsedDoc.doc.receipt?.id && (
              <>
                <span>•</span>
                <span className="meta-strong">
                  {de ? 'Beleg-Nr.' : 'Receipt #'}: {parsedDoc.doc.receipt.id}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="detail-actions">
          {rendered && (
            <>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => void copyText(rendered.plainText, 'receipt-top')}
              >
                {copiedLabel === 'receipt-top'
                  ? de
                    ? 'Beleg kopiert ✓'
                    : 'Copied ✓'
                  : de
                    ? 'Beleg kopieren'
                    : 'Copy Receipt'}
              </button>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  downloadTextFile(`${rendered.plainText}\n`, `${baseFileName}_beleg.txt`)
                }
              >
                {de ? 'Beleg .txt' : 'Save .txt'}
              </button>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => printMonospaceReceipt(rendered, objectSummary.key)}
              >
                {de ? 'Drucken' : 'Print'}
              </button>
            </>
          )}
          {parsedDoc && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={() =>
                downloadTextFile(
                  parsedDoc.rawText,
                  objectSummary.key.split('/').pop() || 'backup.txt',
                )
              }
            >
              {de ? 'Rohdatei' : 'Raw File'}
            </button>
          )}
        </div>
      </div>

      <div className="detail-tabs">
        <button
          className={`tab-btn ${tab === 'preview' ? 'active' : ''}`}
          onClick={() => setTab('preview')}
        >
          <span className="nav-label-full">
            {parsedDoc?.kind === 'settings'
              ? de
                ? 'Einstellungen'
                : 'Settings'
              : parsedDoc?.kind === 'reconciliation'
                ? de
                  ? 'Tagesabschluss & Belege'
                  : 'Reconciliation & Receipts'
                : de
                  ? 'Belegansicht'
                  : 'Receipt View'}
          </span>
          <span className="nav-label-short">
            {parsedDoc?.kind === 'settings'
              ? de
                ? 'Einstellungen'
                : 'Settings'
              : parsedDoc?.kind === 'reconciliation'
                ? de
                  ? 'Abschluss'
                  : 'Z-Report'
                : de
                  ? 'Beleg'
                  : 'Receipt'}
          </span>
        </button>
        {supportsTseTab && (
          <button
            className={`tab-btn ${tab === 'tse' ? 'active' : ''}`}
            onClick={() => setTab('tse')}
          >
            <span className="nav-label-full">{de ? 'TSE QR-Code' : 'TSE QR Code'}</span>
            <span className="nav-label-short">TSE QR</span>
            {tseTabBadge && (
              <span className={`tab-badge tab-badge-${tseTabBadge.variant}`}>
                {tseTabBadge.text}
              </span>
            )}
          </button>
        )}
        <button
          className={`tab-btn ${tab === 'raw' ? 'active' : ''}`}
          onClick={() => setTab('raw')}
        >
          <span className="nav-label-full">
            {de ? 'Rohdaten (JSON / Text)' : 'Raw Data (JSON / Text)'}
          </span>
          <span className="nav-label-short">{de ? 'Rohdaten' : 'Raw'}</span>
        </button>
      </div>

      <div className="detail-body">
        {loadingContent && (
          <div className="center-state">
            <div className="spinner" />
            <p>{de ? 'Lade Objekt aus S3…' : 'Loading object from S3…'}</p>
          </div>
        )}

        {!loadingContent && contentError && (
          <div className="alert-error">{contentError}</div>
        )}

        {!loadingContent && !contentError && parsedDoc && tab === 'tse' && supportsTseTab && (
          <TseQrPanel
            receiptDoc={parsedDoc.kind === 'receipt' ? parsedDoc.doc : undefined}
            reconciliationDoc={parsedDoc.kind === 'reconciliation' ? parsedDoc.doc : undefined}
            linkedReceipt={linkedReceipt}
            onSelectLinkedReceipt={(rec, dev) => {
              setLinkedReceipt(rec);
              setLinkedDevice(dev);
            }}
            locale={locale}
            fileBaseName={baseFileName}
          />
        )}

        {!loadingContent && !contentError && parsedDoc && tab === 'raw' && (
          <div className="raw-view">
            <div className="raw-toolbar">
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => void copyText(parsedDoc.rawText, 'raw')}
              >
                {copiedLabel === 'raw'
                  ? de
                    ? 'Kopiert ✓'
                    : 'Copied ✓'
                  : de
                    ? 'In Zwischenablage kopieren'
                    : 'Copy to Clipboard'}
              </button>
            </div>
            <pre className="raw-pre">
              {parsedDoc.kind === 'raw' && parsedDoc.json !== null
                ? JSON.stringify(parsedDoc.json, null, 2)
                : parsedDoc.rawText}
            </pre>
          </div>
        )}

        {!loadingContent && !contentError && parsedDoc && tab === 'preview' && (
          <>
            {parsedDoc.kind === 'receipt' && (
              <div className="receipt-layout">
                <div className="receipt-stage">
                  <div className="stage-label">
                    {de ? 'Belegtext (Monospace · Kopierbar)' : 'Receipt Text (Monospaced · Copyable)'}
                  </div>
                  {renderError && <div className="alert-error">{renderError}</div>}
                  {rendered && renderPaperCard(rendered)}
                </div>

                <div className="info-column">
                  <section className="info-card">
                    <h3>{de ? 'Belegdaten' : 'Receipt Details'}</h3>
                    <dl className="kv-grid">
                      <dt>{de ? 'Typ' : 'Type'}</dt>
                      <dd className="mono">{parsedDoc.doc.type}</dd>
                      <dt>{de ? 'Beleg-ID' : 'Receipt ID'}</dt>
                      <dd className="mono">{parsedDoc.doc.receipt.id || '—'}</dd>
                      <dt>{de ? 'Status' : 'Status'}</dt>
                      <dd>{parsedDoc.doc.receipt.status || '—'}</dd>
                      <dt>{de ? 'Gesamtbetrag' : 'Total'}</dt>
                      <dd className="amount-strong">
                        {formatMoney(
                          parsedDoc.doc.receipt.total,
                          parsedDoc.doc.receipt.currency || 'EUR',
                          locale,
                        )}
                      </dd>
                      <dt>{de ? 'Zahlungsart' : 'Payment'}</dt>
                      <dd>{parsedDoc.doc.receipt.paymentMethod || '—'}</dd>
                      <dt>{de ? 'Abgeschlossen' : 'Completed'}</dt>
                      <dd>
                        {formatDateTime(
                          parsedDoc.doc.receipt.completedAt || parsedDoc.doc.receipt.createdAt,
                          locale,
                        )}
                      </dd>
                      {parsedDoc.doc.company && (
                        <>
                          <dt>{de ? 'Firma' : 'Company'}</dt>
                          <dd>{parsedDoc.doc.company}</dd>
                        </>
                      )}
                      {parsedDoc.doc.locationName && (
                        <>
                          <dt>{de ? 'Filiale' : 'Location'}</dt>
                          <dd>{parsedDoc.doc.locationName}</dd>
                        </>
                      )}
                      {parsedDoc.doc.receipt.returnOf && (
                        <>
                          <dt>{de ? 'Retoure zu' : 'Return Of'}</dt>
                          <dd className="mono">{parsedDoc.doc.receipt.returnOf}</dd>
                        </>
                      )}
                      {parsedDoc.doc.receipt.customerNumber && (
                        <>
                          <dt>{de ? 'Kundennr.' : 'Customer #'}</dt>
                          <dd className="mono">{parsedDoc.doc.receipt.customerNumber}</dd>
                        </>
                      )}
                      {parsedDoc.doc.receipt.externalOrderNumber && (
                        <>
                          <dt>{de ? 'Auftragsnr.' : 'Order #'}</dt>
                          <dd className="mono">{parsedDoc.doc.receipt.externalOrderNumber}</dd>
                        </>
                      )}
                    </dl>
                  </section>

                  {Array.isArray(parsedDoc.doc.receipt.lines) &&
                    parsedDoc.doc.receipt.lines.length > 0 && (
                      <section className="info-card">
                        <h3>
                          {de ? 'Positionen' : 'Line Items'} ({parsedDoc.doc.receipt.lines.length})
                        </h3>
                        <div className="table-scroll">
                          <table className="data-table">
                            <thead>
                              <tr>
                                <th>{de ? 'Artikel' : 'Item'}</th>
                                <th className="num">{de ? 'Menge' : 'Qty'}</th>
                                <th className="num">{de ? 'MwSt' : 'Tax'}</th>
                                <th className="num">{de ? 'Betrag' : 'Total'}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {parsedDoc.doc.receipt.lines.map((line, idx) => (
                                <tr key={line.id || idx}>
                                  <td>
                                    {line.name || '—'}
                                    {line.rebatePct ? ` (-${line.rebatePct}%)` : ''}
                                  </td>
                                  <td className="num">{getLineQty(line)}</td>
                                  <td className="num">
                                    {line.taxRate !== undefined
                                      ? `${normalizeTaxRatePct(line.taxRate)}%`
                                      : '—'}
                                  </td>
                                  <td className="num">
                                    {formatMoney(
                                      computeReceiptLineTotal(line),
                                      parsedDoc.doc.receipt.currency || 'EUR',
                                      locale,
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    )}

                  {parsedDoc.doc.sumupTransaction && (
                    <section className="info-card">
                      <h3>{de ? 'Kartenzahlung (SumUp)' : 'Card Payment (SumUp)'}</h3>
                      <dl className="kv-grid">
                        <dt>{de ? 'Transaktionscode' : 'Transaction Code'}</dt>
                        <dd className="mono">
                          {parsedDoc.doc.sumupTransaction.transactionCode || '—'}
                        </dd>
                        <dt>{de ? 'Karte' : 'Card'}</dt>
                        <dd>
                          {[
                            parsedDoc.doc.sumupTransaction.cardType,
                            parsedDoc.doc.sumupTransaction.cardLast4
                              ? `•••• ${parsedDoc.doc.sumupTransaction.cardLast4}`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' ') || '—'}
                        </dd>
                        <dt>{de ? 'Eingabeart' : 'Entry Mode'}</dt>
                        <dd>{parsedDoc.doc.sumupTransaction.entryMode || '—'}</dd>
                      </dl>
                    </section>
                  )}

                  <section className="info-card">
                    <div className="card-header-row">
                      <h3>{de ? 'TSE-Daten (KassenSichV)' : 'TSE Signature Data'}</h3>
                      <div className="card-header-actions">
                        {(parsedDoc.doc.tse?.qrString || parsedDoc.doc.receipt.tseQrString) && (
                          <>
                            <button
                              className="btn btn-primary btn-xs"
                              onClick={() => setTab('tse')}
                            >
                              {de ? 'Als QR anzeigen' : 'Show QR'}
                            </button>
                            <button
                              className="btn btn-secondary btn-xs"
                              onClick={() =>
                                void copyText(
                                  parsedDoc.doc.tse?.qrString ||
                                    parsedDoc.doc.receipt.tseQrString ||
                                    '',
                                  'tse',
                                )
                              }
                            >
                              {copiedLabel === 'tse'
                                ? de
                                  ? 'QR kopiert ✓'
                                  : 'QR copied ✓'
                                : de
                                  ? 'TSE-QR kopieren'
                                  : 'Copy TSE QR'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <dl className="kv-grid">
                      <dt>{de ? 'Kassen-ID' : 'Register ID'}</dt>
                      <dd className="mono">{parsedDoc.doc.cashRegisterId || '—'}</dd>
                      <dt>{de ? 'Transaktionsnr.' : 'Tx Number'}</dt>
                      <dd className="mono">
                        {parsedDoc.doc.tse?.transactionNumber ??
                          parsedDoc.doc.receipt.tseTransactionNumber ??
                          '—'}
                      </dd>
                      <dt>{de ? 'TSE-Seriennr.' : 'TSE Serial'}</dt>
                      <dd className="mono break-all">
                        {parsedDoc.doc.tse?.device?.serial || '—'}
                      </dd>
                      <dt>{de ? 'Signaturzähler' : 'Sig Counter'}</dt>
                      <dd className="mono">
                        {String(
                          (parsedDoc.doc.tse?.finish as Record<string, unknown> | null)
                            ?.signatureCounter ?? '—',
                        )}
                      </dd>
                      <dt>{de ? 'Algorithmus' : 'Algorithm'}</dt>
                      <dd className="mono">
                        {parsedDoc.doc.tse?.device?.algorithm || '—'}
                      </dd>
                      {parsedDoc.doc.tse?.error && (
                        <>
                          <dt>{de ? 'TSE-Fehler' : 'TSE Error'}</dt>
                          <dd className="text-danger">{parsedDoc.doc.tse.error}</dd>
                        </>
                      )}
                    </dl>
                    {parsedDoc.doc.tse?.qrString && (
                      <div className="tse-qr-box">
                        <div className="tse-qr-label">DSFinV-K / QR-Payload</div>
                        <code className="tse-qr-code">{parsedDoc.doc.tse.qrString}</code>
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {parsedDoc.kind === 'reconciliation' && (
              <div className="receipt-layout">
                <div className="receipt-stage">
                  <div className="stage-label">
                    {linkedReceipt
                      ? `${de ? 'Beleg aus Abschluss' : 'Linked Receipt'}: ${linkedReceipt.id || ''}`
                      : de
                        ? 'Tagesabschluss (Monospace · Kopierbar)'
                        : 'Daily Reconciliation (Monospaced · Copyable)'}
                  </div>
                  {linkedReceipt && (
                    <button
                      className="btn btn-secondary btn-sm back-btn"
                      onClick={() => {
                        setLinkedReceipt(null);
                        setLinkedDevice(undefined);
                      }}
                    >
                      ← {de ? 'Zurück zum Tagesabschluss' : 'Back to Reconciliation'}
                    </button>
                  )}

                  {renderError && <div className="alert-error">{renderError}</div>}
                  {rendered && renderPaperCard(rendered)}
                </div>

                <div className="info-column">
                  {sanityReport && (
                    <section className="info-card sanity-card">
                      <div className="card-header-row">
                        <h3>{de ? 'Plausibilitätsprüfungen' : 'Sanity Checks'}</h3>
                        <span className={`sanity-pill sanity-${sanityReport.overallStatus}`}>
                          {sanityReport.overallStatus === 'pass'
                            ? de
                              ? `Alle OK (${sanityReport.passedCount})`
                              : `All Passed (${sanityReport.passedCount})`
                            : sanityReport.overallStatus === 'warn'
                              ? de
                                ? `${sanityReport.warnCount} Hinweis(e)`
                                : `${sanityReport.warnCount} Warning(s)`
                              : de
                                ? `${sanityReport.failCount} Abweichung(en)`
                                : `${sanityReport.failCount} Issue(s)`}
                        </span>
                      </div>
                      <ul className="sanity-list">
                        {sanityReport.checks.map((check) => (
                          <li key={check.id} className={`sanity-row sanity-${check.status}`}>
                            <span className={`sanity-icon sanity-${check.status}`} aria-hidden="true">
                              {statusIcon(check.status)}
                            </span>
                            <div className="sanity-text">
                              <div className="sanity-label">{check.label}</div>
                              <div className="sanity-summary">{check.summary}</div>
                              {check.detail && <div className="sanity-detail">{check.detail}</div>}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  <section className="info-card">
                    <h3>{de ? 'Tagesabschluss-Übersicht' : 'Reconciliation Summary'}</h3>
                    <dl className="kv-grid">
                      <dt>{de ? 'Abschluss-ID' : 'Report ID'}</dt>
                      <dd className="mono">{parsedDoc.doc.reconciliation?.id || '—'}</dd>
                      <dt>{de ? 'Erstellt am' : 'Created At'}</dt>
                      <dd>
                        {formatDateTime(
                          parsedDoc.doc.reconciliation?.createdAt || parsedDoc.doc.backedUpAt,
                          locale,
                        )}
                      </dd>
                      <dt>{de ? 'Enthaltene Belege' : 'Linked Receipts'}</dt>
                      <dd>{parsedDoc.doc.receipts?.length ?? 0}</dd>
                      {parsedDoc.doc.tse?.device?.serial && (
                        <>
                          <dt>{de ? 'TSE-Seriennr.' : 'TSE Serial'}</dt>
                          <dd className="mono break-all">
                            {parsedDoc.doc.tse.device.serial}
                          </dd>
                        </>
                      )}
                    </dl>
                  </section>

                  {sortedReconciliationReceipts.length > 0 && (
                      <section className="info-card">
                        <h3>
                          {de
                            ? 'Belege in diesem Tagesabschluss (Klick zum Anzeigen)'
                            : 'Receipts in this Reconciliation (Click to View)'}
                        </h3>
                        <div className="table-scroll">
                          <table className="data-table clickable">
                            <thead>
                              <tr>
                                <th>{de ? 'Beleg-ID' : 'Receipt ID'}</th>
                                <th>{de ? 'Zeit' : 'Time'}</th>
                                <th>{de ? 'Status' : 'Status'}</th>
                                <th>{de ? 'Zahlung' : 'Payment'}</th>
                                <th className="num">{de ? 'Betrag' : 'Total'}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {sortedReconciliationReceipts.map((rec, idx) => {
                                const isSelected = linkedReceipt?.id === rec.id;
                                const recIso = rec.completedAt || rec.createdAt;
                                return (
                                  <tr
                                    key={rec.id || idx}
                                    className={isSelected ? 'selected-row' : ''}
                                    onClick={() => {
                                      setLinkedReceipt(rec);
                                      setLinkedDevice(parsedDoc.doc.tse?.device);
                                    }}
                                  >
                                    <td className="mono">{rec.id || `#${idx + 1}`}</td>
                                    <td>{recIso ? formatDateTime(recIso, locale) : '—'}</td>
                                    <td>{rec.status || '—'}</td>
                                    <td>{rec.paymentMethod || '—'}</td>
                                    <td className="num">
                                      {formatMoney(rec.total, rec.currency || 'EUR', locale)}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    )}
                </div>
              </div>
            )}

            {parsedDoc.kind === 'settings' && (
              <div className="settings-inspector">
                <div className="settings-toolbar">
                  <input
                    type="search"
                    className="search-input"
                    placeholder={
                      de ? 'Einstellungen durchsuchen…' : 'Filter settings…'
                    }
                    value={settingsSearch}
                    onChange={(e) => setSettingsSearch(e.target.value)}
                  />
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={revealSecrets}
                      onChange={(e) => setRevealSecrets(e.target.checked)}
                    />
                    <span>{de ? 'Geheime Werte anzeigen' : 'Reveal secret values'}</span>
                  </label>
                </div>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{de ? 'Schlüssel' : 'Key'}</th>
                        <th>{de ? 'Wert' : 'Value'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSettingsEntries.map(([key, value]) => {
                        const masked =
                          !revealSecrets && isSensitiveSettingKey(key) && String(value).length > 0;
                        return (
                          <tr key={key}>
                            <td className="mono">{key}</td>
                            <td className="mono break-all">
                              {masked ? '••••••••••••' : String(value)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {parsedDoc.kind === 'raw' && (
              <div className="raw-view">
                <pre className="raw-pre">
                  {parsedDoc.json !== null
                    ? JSON.stringify(parsedDoc.json, null, 2)
                    : parsedDoc.rawText}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
