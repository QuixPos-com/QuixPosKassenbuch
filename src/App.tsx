import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QrScannerModal } from './components/QrScannerModal';
import { ReceiptDetailView } from './components/ReceiptDetailView';
import { classifyKeyCategory, parseBackupDocument } from './qrParser';
import { getS3Object, listS3Objects } from './s3Api';
import type {
  BackupCategory,
  ParsedBackupDoc,
  S3ObjectSummary,
  S3QrCredentials,
  SettingsBackupDoc,
  UiLocale,
} from './types';

const STORAGE_CREDS_KEY = 'quixpos_kassenbuch_s3_creds_v1';
const STORAGE_LOCALE_KEY = 'quixpos_kassenbuch_locale_v1';

type CategoryFilter = 'all' | BackupCategory;

const CATEGORY_ORDER: CategoryFilter[] = [
  'all',
  'receipt',
  'retoure',
  'storno',
  'invoice',
  'deposit',
  'withdrawal',
  'reconciliation',
  'settings',
  'other',
];

function categoryLabel(cat: CategoryFilter, locale: UiLocale): string {
  const de = locale === 'de';
  switch (cat) {
    case 'all':
      return de ? 'Alle' : 'All';
    case 'receipt':
      return de ? 'Belege' : 'Receipts';
    case 'retoure':
      return de ? 'Retouren' : 'Returns';
    case 'storno':
      return de ? 'Stornos' : 'Cancelled';
    case 'invoice':
      return de ? 'Rechnungen' : 'Invoices';
    case 'deposit':
      return de ? 'Einlagen' : 'Deposits';
    case 'withdrawal':
      return de ? 'Entnahmen' : 'Withdrawals';
    case 'reconciliation':
      return de ? 'Abschlüsse' : 'Reconciliations';
    case 'settings':
      return de ? 'Einstellungen' : 'Settings';
    case 'other':
      return de ? 'Sonstige' : 'Other';
  }
}

function loadSavedCredentials(): S3QrCredentials | null {
  try {
    const raw = localStorage.getItem(STORAGE_CREDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as S3QrCredentials;
    if (parsed?.bucket && parsed?.region && parsed?.accessKeyId && parsed?.secretAccessKey) {
      return parsed;
    }
    return null;
  } catch (err) {
    console.error('[QuixPosKassenbuch] Failed to read saved credentials:', err);
    return null;
  }
}

function loadSavedLocale(): UiLocale {
  try {
    const val = localStorage.getItem(STORAGE_LOCALE_KEY);
    return val === 'en' ? 'en' : 'de';
  } catch {
    return 'de';
  }
}

function formatShortDate(iso: string, locale: UiLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(d);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const App: React.FC = () => {
  const [locale, setLocale] = useState<UiLocale>(loadSavedLocale);
  const [credentials, setCredentials] = useState<S3QrCredentials | null>(loadSavedCredentials);
  const [effectiveRegion, setEffectiveRegion] = useState<string | null>(null);
  const [bucketPrefix, setBucketPrefix] = useState<string>('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [objects, setObjects] = useState<S3ObjectSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [bannerWarning, setBannerWarning] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const [docCache, setDocCache] = useState<Record<string, ParsedBackupDoc>>({});
  const [loadingObjectKey, setLoadingObjectKey] = useState<string | null>(null);
  const [objectError, setObjectError] = useState<string | null>(null);
  const [latestSettings, setLatestSettings] = useState<SettingsBackupDoc | null>(null);

  const docCacheRef = useRef(docCache);
  docCacheRef.current = docCache;

  const de = locale === 'de';

  const toggleLocale = () => {
    const next: UiLocale = locale === 'de' ? 'en' : 'de';
    setLocale(next);
    try {
      localStorage.setItem(STORAGE_LOCALE_KEY, next);
    } catch {
      // ignore storage failure
    }
  };

  const fetchObjectContent = useCallback(
    async (creds: S3QrCredentials, key: string): Promise<ParsedBackupDoc> => {
      const existing = docCacheRef.current[key];
      if (existing) return existing;

      const res = await getS3Object(creds, key);
      const parsed = parseBackupDocument(res.content);
      setDocCache((prev) => ({ ...prev, [key]: parsed }));
      return parsed;
    },
    [],
  );

  const refreshBucket = useCallback(
    async (creds: S3QrCredentials) => {
      setLoadingList(true);
      setListError(null);
      try {
        const res = await listS3Objects(creds);
        setObjects(res.objects);
        setEffectiveRegion(res.effectiveRegion);
        setBucketPrefix(res.prefix);

        // Automatically select the first receipt/reconciliation (or first object)
        setSelectedKey((prev) => {
          if (prev && res.objects.some((o) => o.key === prev)) return prev;
          const preferred =
            res.objects.find((o) => {
              const cat = classifyKeyCategory(o.key);
              return cat !== 'settings' && cat !== 'other';
            }) ?? res.objects[0];
          return preferred?.key ?? null;
        });

        // Preload latest settings snapshot in the background so receipt rendering has company/address/templates
        const newestSettingsObj = res.objects.find(
          (o) => classifyKeyCategory(o.key) === 'settings',
        );
        if (newestSettingsObj) {
          getS3Object(creds, newestSettingsObj.key)
            .then((obj) => {
              const parsed = parseBackupDocument(obj.content);
              setDocCache((prev) => ({ ...prev, [newestSettingsObj.key]: parsed }));
              if (parsed.kind === 'settings') {
                setLatestSettings(parsed.doc);
              }
            })
            .catch((err) => {
              console.error(
                '[QuixPosKassenbuch] Failed to preload latest settings snapshot:',
                err,
              );
            });
        } else {
          setLatestSettings(null);
        }
      } catch (err) {
        console.error('[QuixPosKassenbuch] Failed to list S3 bucket:', err);
        setListError(err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        setLoadingList(false);
      }
    },
    [],
  );

  // Initial load if credentials were stored
  useEffect(() => {
    if (credentials) {
      void refreshBucket(credentials).catch(() => {
        // already logged & surfaced in listError
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load selected object content on demand
  useEffect(() => {
    if (!credentials || !selectedKey) {
      setObjectError(null);
      return;
    }
    if (docCacheRef.current[selectedKey]) {
      setObjectError(null);
      setLoadingObjectKey(null);
      return;
    }

    let cancelled = false;
    setLoadingObjectKey(selectedKey);
    setObjectError(null);

    fetchObjectContent(credentials, selectedKey)
      .then(() => {
        if (!cancelled) {
          setLoadingObjectKey(null);
        }
      })
      .catch((err) => {
        console.error(`[QuixPosKassenbuch] Failed loading S3 key ${selectedKey}:`, err);
        if (!cancelled) {
          setLoadingObjectKey(null);
          setObjectError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [credentials, selectedKey, fetchObjectContent]);

  const handleConnect = async (creds: S3QrCredentials, warning?: string) => {
    setDocCache({});
    setLatestSettings(null);
    setSelectedKey(null);
    setBannerWarning(warning ?? null);

    // Verify S3 access immediately before persisting credentials
    await refreshBucket(creds);

    setCredentials(creds);
    try {
      localStorage.setItem(STORAGE_CREDS_KEY, JSON.stringify(creds));
    } catch (err) {
      console.error('[QuixPosKassenbuch] Failed to persist credentials:', err);
    }
  };

  const handleDisconnect = () => {
    setCredentials(null);
    setEffectiveRegion(null);
    setBucketPrefix('');
    setObjects([]);
    setSelectedKey(null);
    setDocCache({});
    setLatestSettings(null);
    setListError(null);
    setObjectError(null);
    setBannerWarning(null);
    try {
      localStorage.removeItem(STORAGE_CREDS_KEY);
    } catch (err) {
      console.error('[QuixPosKassenbuch] Failed to clear credentials:', err);
    }
  };

  const countsByCategory = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: objects.length,
      receipt: 0,
      retoure: 0,
      storno: 0,
      invoice: 0,
      deposit: 0,
      withdrawal: 0,
      reconciliation: 0,
      settings: 0,
      other: 0,
    };
    for (const obj of objects) {
      counts[classifyKeyCategory(obj.key)] += 1;
    }
    return counts;
  }, [objects]);

  const filteredObjects = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return objects.filter((obj) => {
      const cat = classifyKeyCategory(obj.key);
      if (categoryFilter !== 'all' && cat !== categoryFilter) {
        return false;
      }
      if (!needle) return true;
      if (
        obj.key.toLowerCase().includes(needle) ||
        obj.lastModified.toLowerCase().includes(needle)
      ) {
        return true;
      }
      const cached = docCache[obj.key];
      if (cached?.kind === 'receipt') {
        const r = cached.doc.receipt;
        return (
          String(r.id ?? '').toLowerCase().includes(needle) ||
          String(r.customerNumber ?? '').toLowerCase().includes(needle) ||
          String(r.externalOrderNumber ?? '').toLowerCase().includes(needle) ||
          String(cached.doc.company ?? '').toLowerCase().includes(needle)
        );
      }
      return false;
    });
  }, [objects, categoryFilter, searchQuery, docCache]);

  const selectedSummary = useMemo(
    () => objects.find((o) => o.key === selectedKey) ?? null,
    [objects, selectedKey],
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">QP</div>
          <div>
            <div className="brand-name">QuixPosKassenbuch</div>
            <div className="brand-sub">
              {credentials
                ? `s3://${credentials.bucket}/${bucketPrefix} (${effectiveRegion || credentials.region})`
                : de
                  ? 'S3 Beleg- & Kassenbuch-Archiv'
                  : 'S3 Receipt & Cashbook Archive'}
            </div>
          </div>
        </div>

        <div className="topbar-actions">
          {credentials && (
            <>
              <span className="status-pill connected">
                <span className="dot" />
                {objects.length} {de ? 'Dateien' : 'Files'}
              </span>
              <button
                className="btn btn-secondary btn-sm"
                disabled={loadingList}
                onClick={() => void refreshBucket(credentials).catch(() => {})}
              >
                {loadingList
                  ? de
                    ? 'Aktualisiere…'
                    : 'Refreshing…'
                  : de
                    ? 'Aktualisieren'
                    : 'Refresh'}
              </button>
            </>
          )}
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setScannerOpen(true)}
          >
            {credentials
              ? de
                ? 'QR wechseln'
                : 'Switch QR'
              : de
                ? 'QR-Code scannen'
                : 'Scan QR Code'}
          </button>
          {credentials && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={handleDisconnect}
            >
              {de ? 'Trennen' : 'Disconnect'}
            </button>
          )}
          <button
            className="btn btn-ghost btn-sm"
            onClick={toggleLocale}
            title="DE / EN"
          >
            {locale.toUpperCase()}
          </button>
        </div>
      </header>

      {bannerWarning && (
        <div className="banner-warning">
          <span>{bannerWarning}</span>
          <button className="icon-btn" onClick={() => setBannerWarning(null)}>
            ✕
          </button>
        </div>
      )}

      {!credentials ? (
        <main className="welcome-stage">
          <div className="welcome-card">
            <div className="welcome-icon">📷</div>
            <h1>QuixPosKassenbuch</h1>
            <p>
              {de
                ? 'Verbinden Sie Ihren Read-Only S3-Backup-Bucket per QR-Code, um alle QuixPOS-Belege, Retouren, Stornos, Tagesabschlüsse und Einstellungen anzuzeigen und im Original-Belegformat zu rendern.'
                : 'Connect your read-only S3 backup bucket via QR code to browse all QuixPOS receipts, returns, cancellations, reconciliations, and settings with native receipt rendering.'}
            </p>
            <button
              className="btn btn-primary btn-lg"
              onClick={() => setScannerOpen(true)}
            >
              {de ? 'S3 QR-Code scannen oder laden' : 'Scan or Load S3 QR Code'}
            </button>
            <div className="welcome-format">
              <span>{de ? 'Unterstütztes QR-Format:' : 'Supported QR format:'}</span>
              <code>
                {`{"bucket":"<bucket>","region":"<region>","role":"read-only","accessKeyId":"<key>","secretAccessKey":"<secret>"}`}
              </code>
            </div>
          </div>
        </main>
      ) : (
        <main className="workspace">
          <aside className="sidebar">
            <div className="sidebar-controls">
              <input
                type="search"
                className="search-input"
                placeholder={
                  de ? 'Suche nach Datei, Datum, Beleg-Nr.…' : 'Search file, date, receipt #…'
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <div className="filter-chips">
                {CATEGORY_ORDER.filter(
                  (cat) => cat === 'all' || countsByCategory[cat] > 0,
                ).map((cat) => (
                  <button
                    key={cat}
                    className={`chip ${categoryFilter === cat ? 'active' : ''}`}
                    onClick={() => setCategoryFilter(cat)}
                  >
                    <span>{categoryLabel(cat, locale)}</span>
                    <span className="chip-count">{countsByCategory[cat]}</span>
                  </button>
                ))}
              </div>
            </div>

            {listError && <div className="sidebar-error">{listError}</div>}

            <div className="object-list">
              {loadingList && objects.length === 0 && (
                <div className="center-state">
                  <div className="spinner" />
                  <p>{de ? 'Lade S3-Bucket…' : 'Loading S3 bucket…'}</p>
                </div>
              )}

              {!loadingList && filteredObjects.length === 0 && (
                <div className="empty-list">
                  {objects.length === 0
                    ? de
                      ? 'Keine Dateien im Bucket gefunden.'
                      : 'No files found in this bucket.'
                    : de
                      ? 'Keine Treffer für den aktuellen Filter.'
                      : 'No files match the current filter.'}
                </div>
              )}

              {filteredObjects.map((obj) => {
                const cat = classifyKeyCategory(obj.key);
                const filename = obj.key.split('/').pop() || obj.key;
                const cached = docCache[obj.key];
                const totalLabel =
                  cached?.kind === 'receipt' && cached.doc.receipt?.total !== undefined
                    ? `${Number(cached.doc.receipt.total).toFixed(2)} ${cached.doc.receipt.currency || 'EUR'}`
                    : null;
                const isSelected = obj.key === selectedKey;

                return (
                  <button
                    key={obj.key}
                    className={`object-row ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedKey(obj.key)}
                  >
                    <div className="object-row-top">
                      <span className={`cat-badge cat-${cat}`}>
                        {categoryLabel(cat, locale)}
                      </span>
                      <span className="object-date">
                        {formatShortDate(obj.lastModified, locale)}
                      </span>
                    </div>
                    <div className="object-key" title={obj.key}>
                      {filename}
                    </div>
                    <div className="object-row-bottom">
                      <span>{formatSize(obj.size)}</span>
                      {totalLabel && <span className="row-amount">{totalLabel}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="content-area">
            {selectedSummary ? (
              <ReceiptDetailView
                objectSummary={selectedSummary}
                parsedDoc={docCache[selectedSummary.key] ?? null}
                loadingContent={loadingObjectKey === selectedSummary.key}
                contentError={objectError}
                latestSettings={latestSettings}
                locale={locale}
              />
            ) : (
              <div className="center-state">
                <p>
                  {de
                    ? 'Wählen Sie links eine Datei aus, um den Beleg anzuzeigen.'
                    : 'Select a file on the left to inspect and render it.'}
                </p>
              </div>
            )}
          </section>
        </main>
      )}

      <QrScannerModal
        open={scannerOpen}
        locale={locale}
        initialCredentials={credentials}
        onClose={() => setScannerOpen(false)}
        onConnect={handleConnect}
      />
    </div>
  );
};

export default App;
