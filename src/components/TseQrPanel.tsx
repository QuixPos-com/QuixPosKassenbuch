import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { parseDocTimestampMs } from '../qrParser';
import type {
  ReceiptBackupDoc,
  ReceiptRecord,
  ReconciliationBackupDoc,
  TseDeviceSnapshot,
  UiLocale,
} from '../types';

type QrEccLevel = 'L' | 'M' | 'Q';

interface ParsedDsfinvkQr {
  version: string;
  clientId: string;
  processType: string;
  processData: string;
  transactionNumber: string;
  signatureCounter: string;
  startTime: string;
  logTime: string;
  signatureAlgorithm: string;
  logTimeFormat: string;
  signatureValue: string;
  publicKey: string;
  extraFields: string[];
}

interface ResolvedTseContext {
  receiptId: string | null;
  docType: string | null;
  completedAt: string | null;
  cashRegisterId: string | null;
  transactionNumber: string | null;
  signatureCounter: string | null;
  startLogTime: string | null;
  finishLogTime: string | null;
  processType: string | null;
  processData: string | null;
  serial: string | null;
  algorithm: string | null;
  source: string | null;
  publicKey: string | null;
  qrString: string | null;
  error: string | null;
}

function normalizeDsfinvkTimeFormat(
  rawQr: string | null,
  fixUtcToUnix: boolean,
): {
  effectiveQr: string | null;
  hasUtcTimeBug: boolean;
  wasCorrected: boolean;
} {
  if (!rawQr) {
    return { effectiveQr: null, hasUtcTimeBug: false, wasCorrected: false };
  }
  const parts = rawQr.trim().split(';');
  const hasUtcTimeBug = parts.length >= 10 && parts[0] === 'V0' && parts[9] === 'utcTime';
  if (!hasUtcTimeBug || !fixUtcToUnix) {
    return { effectiveQr: rawQr.trim(), hasUtcTimeBug, wasCorrected: false };
  }
  const fixedParts = [...parts];
  fixedParts[9] = 'unixTime';
  return {
    effectiveQr: fixedParts.join(';'),
    hasUtcTimeBug: true,
    wasCorrected: true,
  };
}

export interface TseQrPanelProps {
  receiptDoc?: ReceiptBackupDoc;
  reconciliationDoc?: ReconciliationBackupDoc;
  linkedReceipt?: ReceiptRecord | null;
  onSelectLinkedReceipt?: (receipt: ReceiptRecord | null, device?: TseDeviceSnapshot | null) => void;
  locale: UiLocale;
  fileBaseName: string;
}

function parseDsfinvkQrString(raw: string): ParsedDsfinvkQr | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(';');
  if (parts.length < 10) return null;
  return {
    version: parts[0] ?? '',
    clientId: parts[1] ?? '',
    processType: parts[2] ?? '',
    processData: parts[3] ?? '',
    transactionNumber: parts[4] ?? '',
    signatureCounter: parts[5] ?? '',
    startTime: parts[6] ?? '',
    logTime: parts[7] ?? '',
    signatureAlgorithm: parts[8] ?? '',
    logTimeFormat: parts[9] ?? '',
    signatureValue: parts[10] ?? '',
    publicKey: parts[11] ?? '',
    extraFields: parts.slice(12),
  };
}

function asNonEmptyString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  return str ? str : null;
}

function formatDateTime(iso: string | null, locale: UiLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(d);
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

function resolveFromReceiptBackup(doc: ReceiptBackupDoc): ResolvedTseContext {
  const tse = doc.tse;
  const rec = doc.receipt ?? {};
  const start = (tse?.start ?? rec.tseStart ?? null) as Record<string, unknown> | null;
  const finish = (tse?.finish ?? rec.tseFinish ?? null) as Record<string, unknown> | null;
  const ctx = (tse?.context ?? rec.tseContext ?? null) as Record<string, unknown> | null;
  const device = tse?.device ?? null;

  return {
    receiptId: asNonEmptyString(rec.id),
    docType: asNonEmptyString(doc.type),
    completedAt: asNonEmptyString(rec.completedAt) ?? asNonEmptyString(rec.createdAt),
    cashRegisterId: asNonEmptyString(doc.cashRegisterId) ?? asNonEmptyString(ctx?.clientId),
    transactionNumber:
      asNonEmptyString(tse?.transactionNumber) ??
      asNonEmptyString(rec.tseTransactionNumber) ??
      asNonEmptyString(start?.transactionNumber),
    signatureCounter:
      asNonEmptyString(finish?.signatureCounter) ?? asNonEmptyString(start?.signatureCounter),
    startLogTime: asNonEmptyString(start?.logTime),
    finishLogTime: asNonEmptyString(finish?.logTime),
    processType: asNonEmptyString(finish?.processType),
    processData: asNonEmptyString(ctx?.processData),
    serial: asNonEmptyString(device?.serial) ?? asNonEmptyString(start?.serialNumber),
    algorithm: asNonEmptyString(device?.algorithm) ?? asNonEmptyString(ctx?.algorithm),
    source: asNonEmptyString(device?.source),
    publicKey: asNonEmptyString(device?.publicKey) ?? asNonEmptyString(ctx?.publicKey),
    qrString: asNonEmptyString(tse?.qrString) ?? asNonEmptyString(rec.tseQrString),
    error: asNonEmptyString(tse?.error) ?? asNonEmptyString(rec.tseError),
  };
}

function resolveFromLinkedReceipt(
  rec: ReceiptRecord,
  fallbackDevice?: TseDeviceSnapshot | null,
): ResolvedTseContext {
  const start = (rec.tseStart ?? null) as Record<string, unknown> | null;
  const finish = (rec.tseFinish ?? null) as Record<string, unknown> | null;
  const ctx = (rec.tseContext ?? null) as Record<string, unknown> | null;

  return {
    receiptId: asNonEmptyString(rec.id),
    docType: asNonEmptyString(rec.status),
    completedAt: asNonEmptyString(rec.completedAt) ?? asNonEmptyString(rec.createdAt),
    cashRegisterId: asNonEmptyString(ctx?.clientId),
    transactionNumber:
      asNonEmptyString(rec.tseTransactionNumber) ?? asNonEmptyString(start?.transactionNumber),
    signatureCounter:
      asNonEmptyString(finish?.signatureCounter) ?? asNonEmptyString(start?.signatureCounter),
    startLogTime: asNonEmptyString(start?.logTime),
    finishLogTime: asNonEmptyString(finish?.logTime),
    processType: asNonEmptyString(finish?.processType),
    processData: asNonEmptyString(ctx?.processData),
    serial: asNonEmptyString(start?.serialNumber) ?? asNonEmptyString(fallbackDevice?.serial),
    algorithm: asNonEmptyString(ctx?.algorithm) ?? asNonEmptyString(fallbackDevice?.algorithm),
    source: asNonEmptyString(fallbackDevice?.source),
    publicKey: asNonEmptyString(ctx?.publicKey) ?? asNonEmptyString(fallbackDevice?.publicKey),
    qrString: asNonEmptyString(rec.tseQrString),
    error: asNonEmptyString(rec.tseError),
  };
}

function triggerDownload(href: string, filename: string): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const TseQrPanel: React.FC<TseQrPanelProps> = ({
  receiptDoc,
  reconciliationDoc,
  linkedReceipt,
  onSelectLinkedReceipt,
  locale,
  fileBaseName,
}) => {
  const de = locale === 'de';
  const [eccLevel, setEccLevel] = useState<QrEccLevel>('L');
  const [fixUtcToUnix, setFixUtcToUnix] = useState(true);
  const [svgMarkup, setSvgMarkup] = useState<string | null>(null);
  const [qrRenderError, setQrRenderError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const reconciliationReceipts = useMemo(() => {
    if (!Array.isArray(reconciliationDoc?.receipts)) return [];
    return [...reconciliationDoc.receipts].sort((a, b) => {
      const aMs = parseDocTimestampMs(a.completedAt ?? a.createdAt);
      const bMs = parseDocTimestampMs(b.completedAt ?? b.createdAt);
      if (bMs !== aMs) return bMs - aMs;
      const aId = String(a.id ?? '');
      const bId = String(b.id ?? '');
      return bId < aId ? -1 : bId > aId ? 1 : 0;
    });
  }, [reconciliationDoc]);

  // For reconciliations: if no linked receipt is selected yet, default to the first receipt with a TSE QR
  const activeReconciliationReceipt = useMemo<ReceiptRecord | null>(() => {
    if (!reconciliationDoc) return null;
    if (linkedReceipt) return linkedReceipt;
    return (
      reconciliationReceipts.find((r) => Boolean(asNonEmptyString(r.tseQrString))) ??
      reconciliationReceipts[0] ??
      null
    );
  }, [reconciliationDoc, linkedReceipt, reconciliationReceipts]);

  const activeReconciliationIndex = useMemo(() => {
    if (!activeReconciliationReceipt) return -1;
    return reconciliationReceipts.findIndex((r) => r === activeReconciliationReceipt || (r.id && r.id === activeReconciliationReceipt.id));
  }, [activeReconciliationReceipt, reconciliationReceipts]);

  const reconciliationTseStats = useMemo(() => {
    let withQr = 0;
    let withErr = 0;
    for (const rec of reconciliationReceipts) {
      if (asNonEmptyString(rec.tseQrString)) withQr += 1;
      if (asNonEmptyString(rec.tseError)) withErr += 1;
    }
    return { total: reconciliationReceipts.length, withQr, withErr };
  }, [reconciliationReceipts]);

  const tseCtx = useMemo<ResolvedTseContext | null>(() => {
    if (receiptDoc) return resolveFromReceiptBackup(receiptDoc);
    if (reconciliationDoc && activeReconciliationReceipt) {
      return resolveFromLinkedReceipt(activeReconciliationReceipt, reconciliationDoc.tse?.device);
    }
    return null;
  }, [receiptDoc, reconciliationDoc, activeReconciliationReceipt]);

  const rawQrString = tseCtx?.qrString ?? null;

  const { effectiveQr: qrString, hasUtcTimeBug, wasCorrected } = useMemo(
    () => normalizeDsfinvkTimeFormat(rawQrString, fixUtcToUnix),
    [rawQrString, fixUtcToUnix],
  );

  const parsedQr = useMemo(
    () => (qrString ? parseDsfinvkQrString(qrString) : null),
    [qrString],
  );

  const logTimeShiftWarning = useMemo(() => {
    if (!tseCtx?.completedAt || !parsedQr?.logTime) return null;
    const compMs = Date.parse(tseCtx.completedAt);
    const logMs = Date.parse(parsedQr.logTime);
    if (Number.isNaN(compMs) || Number.isNaN(logMs)) return null;
    const diffSec = Math.round((logMs - compMs) / 1000);
    // Flag ~+1h (CET) or ~+2h (CEST) localtime-formatted-as-Z drift
    if (Math.abs(diffSec - 3600) <= 600 || Math.abs(diffSec - 7200) <= 600) {
      return diffSec;
    }
    return null;
  }, [tseCtx?.completedAt, parsedQr?.logTime]);

  useEffect(() => {
    if (!qrString) {
      setSvgMarkup(null);
      setQrRenderError(null);
      return;
    }

    let cancelled = false;
    QRCode.toString(qrString, {
      type: 'svg',
      errorCorrectionLevel: eccLevel,
      margin: 4,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((svg) => {
        if (!cancelled) {
          setSvgMarkup(svg);
          setQrRenderError(null);
        }
      })
      .catch((err) => {
        console.error('[QuixPosKassenbuch/TseQrPanel] QR code generation failed:', err);
        if (!cancelled) {
          setSvgMarkup(null);
          setQrRenderError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [qrString, eccLevel]);

  const svgDataUri = useMemo(() => {
    if (!svgMarkup) return null;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  }, [svgMarkup]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch (err) {
      console.error('[QuixPosKassenbuch/TseQrPanel] Copy failed:', err);
    }
  };

  const downloadFilenameBase = useMemo(() => {
    const suffix = tseCtx?.receiptId ? `_${tseCtx.receiptId}` : '';
    return `${fileBaseName}${suffix}_tse_qr`;
  }, [fileBaseName, tseCtx?.receiptId]);

  const handleDownloadSvg = () => {
    if (!svgMarkup) return;
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `${downloadFilenameBase}.svg`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadPng = async () => {
    if (!qrString) return;
    try {
      const pngUrl = await QRCode.toDataURL(qrString, {
        width: 720,
        margin: 4,
        errorCorrectionLevel: eccLevel,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      });
      triggerDownload(pngUrl, `${downloadFilenameBase}.png`);
    } catch (err) {
      console.error('[QuixPosKassenbuch/TseQrPanel] PNG export failed:', err);
    }
  };

  const handlePrintQr = async () => {
    if (!qrString) return;
    try {
      const pngUrl = await QRCode.toDataURL(qrString, {
        width: 560,
        margin: 4,
        errorCorrectionLevel: eccLevel,
      });
      const win = window.open('', '_blank', 'width=520,height=720');
      if (!win) return;
      const title = tseCtx?.receiptId
        ? `TSE QR – ${tseCtx.receiptId}`
        : `TSE QR – ${fileBaseName}`;
      win.document.write(`<!doctype html>
<html>
<head>
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a; text-align: center; }
    h1 { font-size: 16px; margin: 0 0 6px; }
    .sub { font-size: 12px; color: #475569; margin-bottom: 16px; }
    img { width: 320px; height: 320px; image-rendering: pixelated; border: 1px solid #e2e8f0; border-radius: 8px; }
    .payload { margin-top: 16px; padding: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; font-family: ui-monospace, Consolas, monospace; font-size: 10px; word-break: break-all; text-align: left; }
    @media print { body { padding: 12px; } }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="sub">KassenSichV / DSFinV-K · Tx #${escapeHtml(tseCtx?.transactionNumber ?? '—')} · Sig #${escapeHtml(tseCtx?.signatureCounter ?? '—')}</div>
  <img src="${pngUrl}" alt="TSE QR Code" />
  <div class="payload">${escapeHtml(qrString)}</div>
  <script>window.onload = function() { window.print(); window.close(); };</script>
</body>
</html>`);
      win.document.close();
    } catch (err) {
      console.error('[QuixPosKassenbuch/TseQrPanel] Print failed:', err);
    }
  };

  const selectRecByIndex = (idx: number) => {
    if (!reconciliationDoc || !onSelectLinkedReceipt) return;
    const rec = reconciliationReceipts[idx];
    if (rec) {
      onSelectLinkedReceipt(rec, reconciliationDoc.tse?.device);
    }
  };

  return (
    <div className="tse-tab-container">
      {reconciliationDoc && (
        <div className="tse-recon-bar">
          <div className="tse-recon-bar-info">
            <span className="tse-recon-bar-title">
              {de ? 'Beleg aus Tagesabschluss:' : 'Receipt from Reconciliation:'}
            </span>
            <span className="pill pill-ok">
              {reconciliationTseStats.withQr}/{reconciliationTseStats.total}{' '}
              {de ? 'mit TSE-QR' : 'with TSE QR'}
            </span>
            {reconciliationTseStats.withErr > 0 && (
              <span className="pill pill-warn">
                {reconciliationTseStats.withErr} {de ? 'TSE-Fehler' : 'TSE errors'}
              </span>
            )}
          </div>
          {reconciliationReceipts.length > 0 && (
            <div className="tse-recon-bar-controls">
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={activeReconciliationIndex <= 0}
                onClick={() => selectRecByIndex(activeReconciliationIndex - 1)}
              >
                ←
              </button>
              <select
                className="tse-recon-select"
                aria-label={de ? 'Beleg auswählen' : 'Select receipt'}
                value={activeReconciliationIndex >= 0 ? String(activeReconciliationIndex) : ''}
                onChange={(e) => selectRecByIndex(Number(e.target.value))}
              >
                {reconciliationReceipts.map((rec, idx) => {
                  const hasQr = Boolean(asNonEmptyString(rec.tseQrString));
                  const tx = asNonEmptyString(rec.tseTransactionNumber);
                  return (
                    <option key={rec.id || idx} value={String(idx)}>
                      {rec.id || `#${idx + 1}`} · {formatMoney(rec.total, rec.currency || 'EUR', locale)}
                      {tx ? ` · Tx #${tx}` : ''}
                      {!hasQr ? (de ? ' (kein QR)' : ' (no QR)') : ''}
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={
                  activeReconciliationIndex < 0 ||
                  activeReconciliationIndex >= reconciliationReceipts.length - 1
                }
                onClick={() => selectRecByIndex(activeReconciliationIndex + 1)}
              >
                →
              </button>
            </div>
          )}
        </div>
      )}

      <div className="tse-qr-layout">
        <div className="tse-qr-stage">
          <div className="info-card tse-qr-card">
            <div className="card-header-row">
              <h3>{de ? 'TSE QR-Code (KassenSichV)' : 'TSE QR Code (KassenSichV)'}</h3>
              {qrString && (
                <div className="tse-ecc-group" role="group" aria-label={de ? 'Fehlerkorrektur' : 'Error correction'}>
                  <span className="tse-ecc-label">ECC</span>
                  {(['L', 'M', 'Q'] as QrEccLevel[]).map((level) => (
                    <button
                      key={level}
                      type="button"
                      className={`tse-ecc-btn ${eccLevel === level ? 'active' : ''}`}
                      onClick={() => setEccLevel(level)}
                      title={
                        level === 'L'
                          ? de
                            ? 'Niedrig (7% – DSFinV-K Standard, leicht scanbar)'
                            : 'Low (7% – DSFinV-K standard, easiest to scan)'
                          : level === 'M'
                            ? de
                              ? 'Mittel (15%)'
                              : 'Medium (15%)'
                            : de
                              ? 'Quartil (25%)'
                              : 'Quartile (25%)'
                      }
                    >
                      {level}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {qrRenderError && <div className="alert-error">{qrRenderError}</div>}

            {!qrString ? (
              <div className="tse-qr-empty">
                <div className="tse-qr-empty-icon" aria-hidden="true">
                  ⊘
                </div>
                <div className="tse-qr-empty-title">
                  {de
                    ? 'Kein TSE QR-Code vorhanden'
                    : 'No TSE QR Code Available'}
                </div>
                <p className="tse-qr-empty-desc">
                  {tseCtx?.error
                    ? `${de ? 'TSE-Fehler' : 'TSE Error'}: ${tseCtx.error}`
                    : de
                      ? 'Dieses Dokument enthält keinen gespeicherten DSFinV-K QR-Payload.'
                      : 'This document does not contain a stored DSFinV-K QR payload.'}
                </p>
              </div>
            ) : (
              <>
                <div className="tse-qr-frame">
                  {svgDataUri ? (
                    <img
                      src={svgDataUri}
                      alt={
                        de
                          ? `TSE QR-Code für Beleg ${tseCtx?.receiptId || fileBaseName}`
                          : `TSE QR Code for receipt ${tseCtx?.receiptId || fileBaseName}`
                      }
                      className="tse-qr-image"
                    />
                  ) : (
                    <div className="spinner" />
                  )}
                </div>

                <div className="tse-qr-meta-badges">
                  <span className="thermal-cols-badge">
                    {parsedQr?.version ? `DSFinV-K ${parsedQr.version}` : 'TSE QR'} ·{' '}
                    {qrString.length} {de ? 'Zeichen' : 'chars'} · ECC {eccLevel}
                  </span>
                  {tseCtx?.transactionNumber && (
                    <span className="pill pill-ok">Tx #{tseCtx.transactionNumber}</span>
                  )}
                </div>

                {hasUtcTimeBug && (
                  <div className={`tse-fix-banner ${wasCorrected ? 'is-fixed' : 'is-raw'}`}>
                    <label className="checkbox-label tse-fix-toggle">
                      <input
                        type="checkbox"
                        checked={fixUtcToUnix}
                        onChange={(e) => setFixUtcToUnix(e.target.checked)}
                      />
                      <span>
                        {de
                          ? 'Zeitformat korrigieren (utcTime → unixTime)'
                          : 'Fix time format (utcTime → unixTime)'}
                      </span>
                    </label>
                    <div className="tse-fix-note">
                      {wasCorrected
                        ? de
                          ? 'Die Swissbit-TSE signiert logTime als unixTime. Der angezeigte QR-Code verwendet unixTime, damit Prüf-Apps die Signatur erfolgreich verifizieren.'
                          : 'The Swissbit TSE signs logTime as unixTime. The displayed QR uses unixTime so verification apps validate the signature.'
                        : de
                          ? 'Original-Rohwert (utcTime) aktiv — Prüf-Apps melden hierdurch „Signatur ungültig“.'
                          : 'Showing unmodified raw value (utcTime) — verification apps will report "signature invalid".'}
                    </div>
                  </div>
                )}

                {logTimeShiftWarning !== null && (
                  <div className="tse-warn-banner">
                    <strong>
                      {de
                        ? `Zeitstempel-Versatz erkannt (+${Math.round(logTimeShiftWarning / 60)} Min.)`
                        : `Timestamp drift detected (+${Math.round(logTimeShiftWarning / 60)} min)`}
                    </strong>
                    <div>
                      {de
                        ? 'TSE-logTime liegt gegenüber dem Belegzeitstempel verschoben (z. B. lokale Zeit als UTC/Z). Falls der TSE-Server zusätzlich processData Base64-dekodiert hat, kann dieser QR-Code clientseitig nicht repariert werden.'
                        : 'TSE logTime is shifted relative to the receipt timestamp (e.g. local time formatted as UTC/Z). If the TSE server also Base64-decoded processData, this signature cannot be repaired client-side.'}
                    </div>
                  </div>
                )}

                <div className="tse-qr-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void copyText(qrString, 'qr-payload')}
                  >
                    {copiedKey === 'qr-payload'
                      ? de
                        ? 'Payload kopiert ✓'
                        : 'Payload copied ✓'
                      : de
                        ? 'Payload kopieren'
                        : 'Copy Payload'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleDownloadPng()}
                  >
                    PNG
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleDownloadSvg}
                    disabled={!svgMarkup}
                  >
                    SVG
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handlePrintQr()}
                  >
                    {de ? 'Drucken' : 'Print'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="info-column">
          {tseCtx?.error && (
            <div className="alert-error">
              <strong>{de ? 'TSE-Fehler:' : 'TSE Error:'}</strong> {tseCtx.error}
            </div>
          )}

          {parsedQr && (
            <section className="info-card">
              <h3>
                {de
                  ? 'Dekodierte DSFinV-K QR-Felder (BSI TR-03153)'
                  : 'Decoded DSFinV-K QR Fields (BSI TR-03153)'}
              </h3>
              <dl className="kv-grid tse-kv-grid">
                <dt>{de ? 'QR-Version' : 'QR Version'}</dt>
                <dd className="mono">{parsedQr.version || '—'}</dd>

                <dt>{de ? 'Kassen-Seriennr. (Client-ID)' : 'Register Serial (Client ID)'}</dt>
                <dd className="mono break-all">{parsedQr.clientId || '—'}</dd>

                <dt>{de ? 'Prozesstyp' : 'Process Type'}</dt>
                <dd className="mono">{parsedQr.processType || '—'}</dd>

                <dt>{de ? 'Prozessdaten' : 'Process Data'}</dt>
                <dd className="mono break-all">{parsedQr.processData || '—'}</dd>

                <dt>{de ? 'Transaktionsnr.' : 'Transaction #'}</dt>
                <dd className="mono">{parsedQr.transactionNumber || '—'}</dd>

                <dt>{de ? 'Signaturzähler' : 'Signature Counter'}</dt>
                <dd className="mono">{parsedQr.signatureCounter || '—'}</dd>

                <dt>{de ? 'Startzeit' : 'Start Time'}</dt>
                <dd>
                  <div>{formatDateTime(parsedQr.startTime || null, locale)}</div>
                  {parsedQr.startTime && (
                    <div className="tse-sub-mono mono">{parsedQr.startTime}</div>
                  )}
                </dd>

                <dt>{de ? 'Log-Zeit (Ende)' : 'Log Time (Finish)'}</dt>
                <dd>
                  <div>{formatDateTime(parsedQr.logTime || null, locale)}</div>
                  {parsedQr.logTime && (
                    <div className="tse-sub-mono mono">{parsedQr.logTime}</div>
                  )}
                </dd>

                <dt>{de ? 'Signaturalgorithmus' : 'Signature Algorithm'}</dt>
                <dd className="mono">{parsedQr.signatureAlgorithm || '—'}</dd>

                <dt>{de ? 'Zeitformat' : 'Time Format'}</dt>
                <dd className="mono">
                  {parsedQr.logTimeFormat || '—'}
                  {wasCorrected && (
                    <span className="tse-corrected-tag">
                      {' '}
                      ({de ? 'korrigiert aus utcTime' : 'corrected from utcTime'})
                    </span>
                  )}
                </dd>

                <dt>{de ? 'Signaturwert' : 'Signature Value'}</dt>
                <dd className="mono break-all tse-long-val">
                  {parsedQr.signatureValue || '—'}
                </dd>

                <dt>{de ? 'Öffentl. Schlüssel' : 'Public Key'}</dt>
                <dd className="mono break-all tse-long-val">
                  {parsedQr.publicKey || '—'}
                </dd>
              </dl>
            </section>
          )}

          <section className="info-card">
            <h3>{de ? 'TSE-Gerät & Metadaten' : 'TSE Device & Metadata'}</h3>
            <dl className="kv-grid tse-kv-grid">
              {tseCtx?.receiptId && (
                <>
                  <dt>{de ? 'Beleg-ID' : 'Receipt ID'}</dt>
                  <dd className="mono">{tseCtx.receiptId}</dd>
                </>
              )}
              <dt>{de ? 'Kassen-ID' : 'Register ID'}</dt>
              <dd className="mono break-all">{tseCtx?.cashRegisterId || '—'}</dd>

              <dt>{de ? 'TSE-Seriennr.' : 'TSE Serial'}</dt>
              <dd className="mono break-all">{tseCtx?.serial || '—'}</dd>

              <dt>{de ? 'TSE-Quelle' : 'TSE Source'}</dt>
              <dd className="mono">{tseCtx?.source || '—'}</dd>

              <dt>{de ? 'Algorithmus' : 'Algorithm'}</dt>
              <dd className="mono">{tseCtx?.algorithm || '—'}</dd>

              {!parsedQr && (
                <>
                  <dt>{de ? 'Transaktionsnr.' : 'Transaction #'}</dt>
                  <dd className="mono">{tseCtx?.transactionNumber || '—'}</dd>

                  <dt>{de ? 'Signaturzähler' : 'Signature Counter'}</dt>
                  <dd className="mono">{tseCtx?.signatureCounter || '—'}</dd>

                  <dt>{de ? 'TSE-Start' : 'TSE Start'}</dt>
                  <dd>{formatDateTime(tseCtx?.startLogTime ?? null, locale)}</dd>

                  <dt>{de ? 'TSE-Ende' : 'TSE Finish'}</dt>
                  <dd>{formatDateTime(tseCtx?.finishLogTime ?? null, locale)}</dd>
                </>
              )}
            </dl>

            {qrString && (
              <div className="tse-qr-box">
                <div className="card-header-row tse-raw-header">
                  <div className="tse-qr-label">
                    {wasCorrected
                      ? de
                        ? 'Korrigierter DSFinV-K QR-Payload (unixTime)'
                        : 'Corrected DSFinV-K QR Payload (unixTime)'
                      : de
                        ? 'Rohdaten DSFinV-K QR-Payload'
                        : 'Raw DSFinV-K QR Payload'}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => void copyText(qrString, 'raw-payload')}
                  >
                    {copiedKey === 'raw-payload'
                      ? de
                        ? 'Kopiert ✓'
                        : 'Copied ✓'
                      : de
                        ? 'Kopieren'
                        : 'Copy'}
                  </button>
                </div>
                <code className="tse-qr-code">{qrString}</code>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
