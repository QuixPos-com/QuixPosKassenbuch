import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { AccountingExportModal } from './components/AccountingExportModal';
import { PinSetupModal, PinUnlockStage } from './components/PinVault';
import { QrScannerModal } from './components/QrScannerModal';
import { ReceiptDetailView } from './components/ReceiptDetailView';
import { StatisticsDashboard } from './components/StatisticsDashboard';
import {
  VirtualizedObjectList,
  type IndexedS3Object,
} from './components/VirtualizedObjectList';
import type { ExportFormat } from './export/accountingExport';
import {
  decryptCredentialsWithPin,
  loadLegacyPlaintextCredentials,
  loadStoredVault,
  saveCredentialsToVault,
  wipeStoredCredentials,
  type EncryptedCredentialVault,
} from './credentialVault';
import {
  cacheSingleDocument,
  getBucketCacheStats,
  getCachedDocument,
  getDatabase,
  loadCachedCatalog,
  loadLatestCachedSettings,
  loadObjectBackedUpDateMap,
  loadReceiptSummaryMap,
  loadZReportSummaryMap,
  syncBucketToLocalDb,
  upsertS3Catalog,
  type BucketCacheStats,
  type DbInfo,
  type ReceiptListSummary,
  type SyncProgress,
  type ZReportListSummary,
} from './db';
import {
  classifyKeyCategory,
  extractParsedDocDate,
  extractTimestampFromKey,
  parseBackupDocument,
  parseDocTimestampMs,
} from './qrParser';
import { getS3Object, hasTauriIpc, listS3Objects } from './s3Api';
import type {
  BackupCategory,
  ParsedBackupDoc,
  S3ObjectSummary,
  S3QrCredentials,
  SettingsBackupDoc,
  UiLocale,
} from './types';

const STORAGE_LOCALE_KEY = 'quixpos_kassenbuch_locale_v1';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

type MainTab = 'documents' | 'statistics';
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

function loadSavedLocale(): UiLocale {
  try {
    const val = localStorage.getItem(STORAGE_LOCALE_KEY);
    return val === 'en' ? 'en' : 'de';
  } catch {
    return 'de';
  }
}

function extractMonthKey(obj: S3ObjectSummary): string {
  const parts = obj.key.split('/');
  for (const part of parts) {
    if (/^\d{4}-\d{2}$/.test(part)) return part;
  }
  const filename = parts[parts.length - 1] ?? obj.key;
  const fnameMatch = /_(\d{4})(\d{2})\d{2}T/.exec(filename);
  if (fnameMatch) return `${fnameMatch[1]}-${fnameMatch[2]}`;
  if (/^\d{4}-\d{2}/.test(obj.lastModified)) return obj.lastModified.slice(0, 7);
  return '';
}

function formatMonthLabel(monthKey: string, locale: UiLocale): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  if (Number.isNaN(d.getTime())) return monthKey;
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

export const App: React.FC = () => {
  const [locale, setLocale] = useState<UiLocale>(loadSavedLocale);
  const [storedVault, setStoredVault] = useState<EncryptedCredentialVault | null>(loadStoredVault);
  const [credentials, setCredentials] = useState<S3QrCredentials | null>(null);
  const [pendingPinCreds, setPendingPinCreds] = useState<S3QrCredentials | null>(() =>
    loadStoredVault() ? null : loadLegacyPlaintextCredentials(),
  );
  const [isLegacyMigration, setIsLegacyMigration] = useState<boolean>(
    () => !loadStoredVault() && loadLegacyPlaintextCredentials() !== null,
  );
  const [effectiveRegion, setEffectiveRegion] = useState<string | null>(null);
  const [bucketPrefix, setBucketPrefix] = useState<string>('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [objects, setObjects] = useState<S3ObjectSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [bannerWarning, setBannerWarning] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const [docCache, setDocCache] = useState<Record<string, ParsedBackupDoc>>({});
  const [loadingObjectKey, setLoadingObjectKey] = useState<string | null>(null);
  const [objectError, setObjectError] = useState<string | null>(null);
  const [latestSettings, setLatestSettings] = useState<SettingsBackupDoc | null>(null);

  const [dbInfo, setDbInfo] = useState<DbInfo | null>(null);
  const [cacheStats, setCacheStats] = useState<BucketCacheStats | null>(null);
  const [cacheVersion, setCacheVersion] = useState(0);
  const [mainTab, setMainTab] = useState<MainTab>('documents');
  const [mobileView, setMobileView] = useState<'list' | 'detail'>('list');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportInitialFormat, setExportInitialFormat] = useState<ExportFormat>('datev');
  const [receiptSummaries, setReceiptSummaries] = useState<Record<string, ReceiptListSummary>>({});
  const [zReportSummaries, setZReportSummaries] = useState<Record<string, ZReportListSummary>>({});
  const [backedUpDates, setBackedUpDates] = useState<Record<string, string>>({});
  const [syncProgress, setSyncProgress] = useState<SyncProgress | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);

  const docCacheRef = useRef(docCache);
  docCacheRef.current = docCache;
  const objectsRef = useRef(objects);
  objectsRef.current = objects;
  const syncAbortRef = useRef<AbortController | null>(null);

  const de = locale === 'de';

  useEffect(() => {
    let mounted = true;
    getDatabase()
      .then(({ info }) => {
        if (!mounted) return;
        setDbInfo(info);
        if (info.warning) {
          setBannerWarning((prev) => prev ?? info.warning ?? null);
        }
      })
      .catch((err) => {
        console.error('[QuixPosKassenbuch/db] Failed to initialize SQLite:', err);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (hasTauriIpc()) return;
    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPromptEvent(event as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setInstallPromptEvent(null);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallPwa = useCallback(async () => {
    if (!installPromptEvent) return;
    try {
      await installPromptEvent.prompt();
      await installPromptEvent.userChoice;
    } catch (err) {
      console.warn('[QuixPosKassenbuch/pwa] Install prompt dismissed or failed:', err);
    } finally {
      setInstallPromptEvent(null);
    }
  }, [installPromptEvent]);

  const refreshDbSummaries = useCallback(async (bucket: string) => {
    try {
      const { db } = await getDatabase();
      const [stats, summaries, zSummaries, objDates] = await Promise.all([
        getBucketCacheStats(db, bucket),
        loadReceiptSummaryMap(db, bucket),
        loadZReportSummaryMap(db, bucket),
        loadObjectBackedUpDateMap(db, bucket),
      ]);
      setCacheStats(stats);
      setReceiptSummaries(summaries);
      setZReportSummaries(zSummaries);
      setBackedUpDates(objDates);
      setCacheVersion((v) => v + 1);
    } catch (err) {
      console.error('[QuixPosKassenbuch/db] Failed refreshing DB summaries:', err);
    }
  }, []);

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

      // 1. Check local SQLite cache first before hitting S3
      try {
        const { db } = await getDatabase();
        const cached = await getCachedDocument(db, creds.bucket, key);
        if (cached) {
          setDocCache((prev) => ({ ...prev, [key]: cached }));
          return cached;
        }
      } catch (err) {
        console.warn('[QuixPosKassenbuch/db] Cache lookup failed, falling back to S3:', err);
      }

      // 2. Cache miss -> download from S3, then persist raw file + summary rows into SQLite
      const res = await getS3Object(creds, key);
      const summary = objectsRef.current.find((o) => o.key === key);
      let parsed: ParsedBackupDoc;
      try {
        const { db } = await getDatabase();
        parsed = await cacheSingleDocument(db, {
          bucket: creds.bucket,
          key,
          rawContent: res.content,
          contentType: res.contentType,
          size: res.size || summary?.size,
          lastModified: summary?.lastModified,
          etag: summary?.etag,
        });
        void refreshDbSummaries(creds.bucket);
      } catch (err) {
        console.warn('[QuixPosKassenbuch/db] Failed writing downloaded object to SQLite:', err);
        parsed = parseBackupDocument(res.content);
      }

      setDocCache((prev) => ({ ...prev, [key]: parsed }));
      return parsed;
    },
    [refreshDbSummaries],
  );

  const refreshBucket = useCallback(
    async (creds: S3QrCredentials) => {
      setLoadingList(true);
      setListError(null);

      // Hydrate immediately from local SQLite cache if available
      try {
        const { db } = await getDatabase();
        const [cachedCatalog, cachedSettings] = await Promise.all([
          loadCachedCatalog(db, creds.bucket),
          loadLatestCachedSettings(db, creds.bucket),
        ]);
        if (cachedCatalog.length > 0) {
          setObjects(cachedCatalog);
        }
        if (cachedSettings) {
          setLatestSettings(cachedSettings);
        }
        void refreshDbSummaries(creds.bucket);
      } catch (err) {
        console.warn('[QuixPosKassenbuch/db] Failed reading local catalog cache:', err);
      }

      try {
        const res = await listS3Objects(creds);
        setEffectiveRegion(res.effectiveRegion);
        setBucketPrefix(res.prefix);

        let orderedObjects = res.objects;

        // Persist S3 catalog metadata into SQLite and merge known in-document timestamps
        try {
          const { db } = await getDatabase();
          await upsertS3Catalog(db, creds.bucket, res.objects);
          const merged = await loadCachedCatalog(db, creds.bucket);
          if (merged.length > 0) {
            orderedObjects = merged;
          }
          void refreshDbSummaries(creds.bucket);
        } catch (err) {
          console.warn('[QuixPosKassenbuch/db] Failed persisting S3 catalog:', err);
        }

        setObjects(orderedObjects);

        // Automatically select the newest receipt/reconciliation by document date (or newest object)
        setSelectedKey((prev) => {
          if (prev && orderedObjects.some((o) => o.key === prev)) return prev;
          const preferred =
            orderedObjects.find((o) => {
              const cat = classifyKeyCategory(o.key);
              return cat !== 'settings' && cat !== 'other';
            }) ?? orderedObjects[0];
          return preferred?.key ?? null;
        });

        // Preload latest settings snapshot (ordered by document timestamp, not S3 upload date)
        const newestSettingsObj = orderedObjects.find(
          (o) => classifyKeyCategory(o.key) === 'settings',
        );
        if (newestSettingsObj) {
          fetchObjectContent(creds, newestSettingsObj.key)
            .then((parsed) => {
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
    [fetchObjectContent, refreshDbSummaries],
  );

  const handleSyncAll = useCallback(async () => {
    if (!credentials || isSyncing) return;
    const controller = new AbortController();
    syncAbortRef.current = controller;
    setIsSyncing(true);
    try {
      const { db } = await getDatabase();
      await syncBucketToLocalDb(db, credentials, {
        signal: controller.signal,
        onProgress: (p) => setSyncProgress(p),
      });
      await refreshDbSummaries(credentials.bucket);
      const cachedSettings = await loadLatestCachedSettings(db, credentials.bucket);
      if (cachedSettings) {
        setLatestSettings(cachedSettings);
      }
    } catch (err) {
      console.error('[QuixPosKassenbuch/sync] Bucket sync failed:', err);
      setBannerWarning(
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      syncAbortRef.current = null;
      setIsSyncing(false);
    }
  }, [credentials, isSyncing, refreshDbSummaries]);

  const handleCancelSync = useCallback(() => {
    syncAbortRef.current?.abort();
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

  const clearSessionState = useCallback(() => {
    syncAbortRef.current?.abort();
    syncAbortRef.current = null;
    setIsSyncing(false);
    setSyncProgress(null);
    setCacheStats(null);
    setCacheVersion(0);
    setMainTab('documents');
    setMobileView('list');
    setMobileMenuOpen(false);
    setExportModalOpen(false);
    setReceiptSummaries({});
    setZReportSummaries({});
    setBackedUpDates({});
    setCredentials(null);
    setEffectiveRegion(null);
    setBucketPrefix('');
    setObjects([]);
    setMonthFilter('all');
    setCategoryFilter('all');
    setSearchQuery('');
    setSelectedKey(null);
    setDocCache({});
    setLatestSettings(null);
    setListError(null);
    setObjectError(null);
    setBannerWarning(null);
    setScannerOpen(false);
  }, []);

  const handleConnect = async (creds: S3QrCredentials, warning?: string) => {
    setDocCache({});
    setLatestSettings(null);
    setMonthFilter('all');
    setCategoryFilter('all');
    setSearchQuery('');
    setSelectedKey(null);
    setMobileView('list');
    setMobileMenuOpen(false);
    setBannerWarning(warning ?? null);

    // Verify S3 access immediately before asking for a PIN to persist credentials
    await refreshBucket(creds);

    setCredentials(creds);
    setIsLegacyMigration(false);
    setPendingPinCreds(creds);
  };

  const handleSavePin = async (pin: string) => {
    if (!pendingPinCreds) return;
    const targetCreds = pendingPinCreds;
    const vault = await saveCredentialsToVault(targetCreds, pin);
    setStoredVault(vault);
    setPendingPinCreds(null);
    const wasMigration = isLegacyMigration;
    setIsLegacyMigration(false);

    if (wasMigration) {
      setCredentials(targetCreds);
      void refreshBucket(targetCreds).catch(() => {
        // already logged & surfaced in listError
      });
    }
  };

  const handleSkipOrWipePin = () => {
    // Never leave unencrypted or mismatched credentials persisted in localStorage
    wipeStoredCredentials();
    setStoredVault(null);
    setPendingPinCreds(null);
    setIsLegacyMigration(false);
  };

  const handleUnlock = async (pin: string) => {
    if (!storedVault) {
      throw new Error('No stored credential vault found.');
    }
    const creds = await decryptCredentialsWithPin(storedVault, pin);
    setCredentials(creds);
    void refreshBucket(creds).catch(() => {
      // already logged & surfaced in listError
    });
  };

  const handleLock = () => {
    clearSessionState();
  };

  const handleDisconnect = () => {
    wipeStoredCredentials();
    setStoredVault(null);
    setPendingPinCreds(null);
    setIsLegacyMigration(false);
    clearSessionState();
  };

  const indexedObjects = useMemo<IndexedS3Object[]>(() => {
    const items = objects.map((obj) => {
      const filename = obj.key.split('/').pop() || obj.key;
      const cached = docCache[obj.key];
      const recSum = receiptSummaries[obj.key];
      const zSum = zReportSummaries[obj.key];
      const effectiveDate =
        extractParsedDocDate(cached) ||
        recSum?.completed_at ||
        zSum?.created_at ||
        backedUpDates[obj.key] ||
        obj.docDate ||
        extractTimestampFromKey(obj.key) ||
        obj.lastModified;
      const sortTimeMs = parseDocTimestampMs(effectiveDate);
      const monthKey = /^\d{4}-\d{2}/.test(effectiveDate)
        ? effectiveDate.slice(0, 7)
        : extractMonthKey(obj);
      return {
        obj,
        category: classifyKeyCategory(obj.key),
        filename,
        monthKey,
        effectiveDate,
        sortTimeMs,
        searchHaystack: `${obj.key.toLowerCase()}\n${effectiveDate.toLowerCase()}`,
      };
    });

    items.sort((a, b) => {
      const diff = b.sortTimeMs - a.sortTimeMs;
      if (diff !== 0) return diff;
      if (b.obj.key !== a.obj.key) {
        return b.obj.key < a.obj.key ? -1 : 1;
      }
      return 0;
    });

    return items;
  }, [objects, docCache, receiptSummaries, zReportSummaries, backedUpDates]);

  const availableMonths = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of indexedObjects) {
      if (item.monthKey) {
        counts.set(item.monthKey, (counts.get(item.monthKey) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month, count]) => ({ month, count }));
  }, [indexedObjects]);

  const monthScopedObjects = useMemo(() => {
    if (monthFilter === 'all') return indexedObjects;
    return indexedObjects.filter((item) => item.monthKey === monthFilter);
  }, [indexedObjects, monthFilter]);

  const countsByCategory = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: monthScopedObjects.length,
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
    for (const item of monthScopedObjects) {
      counts[item.category] += 1;
    }
    return counts;
  }, [monthScopedObjects]);

  const categoryScopedObjects = useMemo(() => {
    if (categoryFilter === 'all') return monthScopedObjects;
    return monthScopedObjects.filter((item) => item.category === categoryFilter);
  }, [monthScopedObjects, categoryFilter]);

  const filteredObjects = useMemo(() => {
    const needle = deferredSearchQuery.trim().toLowerCase();
    if (!needle) return categoryScopedObjects;
    return categoryScopedObjects.filter((item) => {
      if (item.searchHaystack.includes(needle)) {
        return true;
      }
      const key = item.obj.key;
      const dbSummary = receiptSummaries[key];
      if (dbSummary) {
        if (
          String(dbSummary.receipt_id ?? '').toLowerCase().includes(needle) ||
          String(dbSummary.payment_method ?? '').toLowerCase().includes(needle)
        ) {
          return true;
        }
      }
      const zSummary = zReportSummaries[key];
      if (zSummary && zSummary.reconciliation_id !== null) {
        const zIdStr = String(zSummary.reconciliation_id).toLowerCase();
        if (zIdStr.includes(needle) || `z#${zIdStr}`.includes(needle)) {
          return true;
        }
      }
      const cached = docCache[key];
      if (cached?.kind === 'receipt') {
        const r = cached.doc.receipt;
        return (
          String(r.id ?? '').toLowerCase().includes(needle) ||
          String(r.customerNumber ?? '').toLowerCase().includes(needle) ||
          String(r.externalOrderNumber ?? '').toLowerCase().includes(needle) ||
          String(cached.doc.company ?? '').toLowerCase().includes(needle)
        );
      }
      if (cached?.kind === 'reconciliation') {
        const zId = cached.doc.reconciliation?.id;
        if (zId !== undefined && zId !== null) {
          const zIdStr = String(zId).toLowerCase();
          return zIdStr.includes(needle) || `z#${zIdStr}`.includes(needle);
        }
      }
      return false;
    });
  }, [categoryScopedObjects, deferredSearchQuery, docCache, receiptSummaries, zReportSummaries]);

  const handleSelectKey = useCallback((key: string) => {
    setSelectedKey(key);
    setMobileView('detail');
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const selectedSummary = useMemo(
    () => objects.find((o) => o.key === selectedKey) ?? null,
    [objects, selectedKey],
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">QP</div>
          <div className="brand-text">
            <div className="brand-name">QuixPosKassenbuch</div>
            <div className="brand-sub">
              {credentials
                ? `s3://${credentials.bucket}/${bucketPrefix} (${effectiveRegion || credentials.region})`
                : storedVault
                  ? de
                    ? 'Gesperrt (PIN erforderlich)'
                    : 'Locked (PIN required)'
                  : de
                    ? 'S3 Beleg- & Kassenbuch-Archiv'
                    : 'S3 Receipt & Cashbook Archive'}
            </div>
          </div>
        </div>

        <div className="topbar-actions topbar-actions-desktop">
          {installPromptEvent && (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => void handleInstallPwa()}
              title={de ? 'Als App installieren (PWA)' : 'Install as App (PWA)'}
            >
              {de ? 'App installieren' : 'Install App'}
            </button>
          )}
          {dbInfo && (
            <span
              className="status-pill db-pill"
              title={`${dbInfo.engine} (SQLite ${dbInfo.sqliteVersion}) · ${dbInfo.location}`}
            >
              SQLite {dbInfo.sqliteVersion} ·{' '}
              {dbInfo.persistence === 'file'
                ? 'Native'
                : dbInfo.persistence === 'opfs-sahpool'
                  ? 'OPFS'
                  : 'RAM'}
            </span>
          )}
          {credentials && (
            <>
              <span className="status-pill connected">
                <span className="dot" />
                {cacheStats
                  ? `${cacheStats.cachedObjects}/${objects.length} ${de ? 'gecacht' : 'cached'}`
                  : `${objects.length} ${de ? 'Dateien' : 'Files'}`}
              </span>
              {isSyncing ? (
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={handleCancelSync}
                >
                  {de ? 'Sync stoppen' : 'Stop Sync'}
                  {syncProgress && syncProgress.total > 0
                    ? ` (${syncProgress.completed}/${syncProgress.total})`
                    : ''}
                </button>
              ) : (
                objects.length > 0 &&
                (!cacheStats || cacheStats.cachedObjects < objects.length) && (
                  <button
                    className="btn btn-secondary btn-sm"
                    disabled={loadingList}
                    onClick={() => void handleSyncAll()}
                  >
                    {de ? 'Alle lokal cachen' : 'Cache All Locally'}
                  </button>
                )
              )}
              <button
                className="btn btn-secondary btn-sm"
                disabled={loadingList || isSyncing}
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
          {(credentials || !storedVault) && (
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
          )}
          {credentials && storedVault && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={handleLock}
            >
              {de ? 'Sperren' : 'Lock'}
            </button>
          )}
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

        <div className="topbar-actions-mobile">
          {credentials ? (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-icon-mobile"
                disabled={loadingList || isSyncing}
                onClick={() => void refreshBucket(credentials).catch(() => {})}
                aria-label={de ? 'Aktualisieren' : 'Refresh'}
                title={de ? 'Aktualisieren' : 'Refresh'}
              >
                <span className={loadingList ? 'spin-glyph' : ''}>↻</span>
              </button>
              <button
                type="button"
                className={`btn btn-secondary btn-icon-mobile ${mobileMenuOpen ? 'is-open' : ''}`}
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-label={de ? 'Menü öffnen' : 'Open menu'}
                aria-expanded={mobileMenuOpen}
              >
                <span>{mobileMenuOpen ? '✕' : '☰'}</span>
                {isSyncing && <span className="mobile-menu-dot" />}
              </button>
            </>
          ) : (
            <>
              {!storedVault && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setScannerOpen(true)}
                >
                  {de ? 'QR scannen' : 'Scan QR'}
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={toggleLocale}
                title="DE / EN"
              >
                {locale.toUpperCase()}
              </button>
            </>
          )}
        </div>
      </header>

      {mobileMenuOpen && credentials && (
        <div
          className="mobile-menu-backdrop"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="mobile-menu-sheet"
            role="menu"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mobile-menu-status">
              <div className="mobile-menu-bucket mono">
                s3://{credentials.bucket}/{bucketPrefix}
                {effectiveRegion || credentials.region
                  ? ` (${effectiveRegion || credentials.region})`
                  : ''}
              </div>
              <div className="mobile-menu-pills">
                <span className="status-pill connected">
                  <span className="dot" />
                  {cacheStats
                    ? `${cacheStats.cachedObjects}/${objects.length} ${de ? 'gecacht' : 'cached'}`
                    : `${objects.length} ${de ? 'Dateien' : 'Files'}`}
                </span>
                {dbInfo && (
                  <span className="status-pill db-pill">
                    SQLite {dbInfo.sqliteVersion} ·{' '}
                    {dbInfo.persistence === 'file'
                      ? 'Native'
                      : dbInfo.persistence === 'opfs-sahpool'
                        ? 'OPFS'
                        : 'RAM'}
                  </span>
                )}
              </div>
            </div>

            <div className="mobile-menu-grid">
              {isSyncing ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mobile-menu-btn-full"
                  onClick={() => {
                    handleCancelSync();
                    setMobileMenuOpen(false);
                  }}
                >
                  {de ? 'Sync stoppen' : 'Stop Sync'}
                  {syncProgress && syncProgress.total > 0
                    ? ` (${syncProgress.completed}/${syncProgress.total})`
                    : ''}
                </button>
              ) : (
                objects.length > 0 &&
                (!cacheStats || cacheStats.cachedObjects < objects.length) && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm mobile-menu-btn-full"
                    disabled={loadingList}
                    onClick={() => {
                      setMobileMenuOpen(false);
                      void handleSyncAll();
                    }}
                  >
                    {de ? 'Alle lokal cachen' : 'Cache All Locally'}
                  </button>
                )
              )}

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setExportInitialFormat('datev');
                  setExportModalOpen(true);
                }}
              >
                DATEV Export
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setExportInitialFormat('lexware');
                  setExportModalOpen(true);
                }}
              >
                Lexware Export
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setScannerOpen(true);
                }}
              >
                {de ? 'QR wechseln' : 'Switch QR'}
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  toggleLocale();
                  setMobileMenuOpen(false);
                }}
              >
                {de ? 'Sprache: DE → EN' : 'Language: EN → DE'}
              </button>

              {installPromptEvent && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm mobile-menu-btn-full"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void handleInstallPwa();
                  }}
                >
                  {de ? 'Als App installieren (PWA)' : 'Install as App (PWA)'}
                </button>
              )}

              {storedVault && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleLock();
                  }}
                >
                  {de ? 'Sperren' : 'Lock'}
                </button>
              )}

              <button
                type="button"
                className={`btn btn-danger-outline btn-sm ${!storedVault ? 'mobile-menu-btn-full' : ''}`}
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleDisconnect();
                }}
              >
                {de ? 'Trennen' : 'Disconnect'}
              </button>
            </div>
          </div>
        </div>
      )}

      {bannerWarning && (
        <div className="banner-warning">
          <span>{bannerWarning}</span>
          <button className="icon-btn" onClick={() => setBannerWarning(null)}>
            ✕
          </button>
        </div>
      )}

      {!credentials && storedVault ? (
        <PinUnlockStage
          locale={locale}
          vaultCreatedAt={storedVault.createdAt}
          onUnlock={handleUnlock}
          onWipeData={handleDisconnect}
        />
      ) : !credentials ? (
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
        <>
          <nav className="main-nav-bar" aria-label={de ? 'Hauptansichten' : 'Main views'}>
            <div className="main-nav-tabs">
              <button
                className={`main-nav-tab ${mainTab === 'documents' ? 'active' : ''}`}
                onClick={() => setMainTab('documents')}
              >
                <span className="nav-label-full">
                  {de ? 'Belege & Tagesabschlüsse' : 'Receipts & Z-Reports'}
                </span>
                <span className="nav-label-short">
                  {de ? 'Belege' : 'Receipts'}
                </span>
                <span className="main-nav-count">{objects.length}</span>
              </button>
              <button
                className={`main-nav-tab ${mainTab === 'statistics' ? 'active' : ''}`}
                onClick={() => setMainTab('statistics')}
              >
                <span className="nav-label-full">
                  {de ? 'Statistiken & Kassenbuch' : 'Statistics & Cashbook'}
                </span>
                <span className="nav-label-short">
                  {de ? 'Statistiken' : 'Statistics'}
                </span>
                {cacheStats && cacheStats.zReportCount > 0 && (
                  <span className="main-nav-count">{cacheStats.zReportCount} Z</span>
                )}
              </button>
            </div>
            <div className="main-nav-actions">
              <button
                type="button"
                className="btn btn-secondary btn-xs nav-export-desktop"
                onClick={() => {
                  setExportInitialFormat('lexware');
                  setExportModalOpen(true);
                }}
              >
                Lexware Export
              </button>
              <button
                type="button"
                className="btn btn-primary btn-xs nav-export-desktop"
                onClick={() => {
                  setExportInitialFormat('datev');
                  setExportModalOpen(true);
                }}
              >
                DATEV Export
              </button>
              <button
                type="button"
                className="btn btn-primary btn-xs nav-export-mobile"
                onClick={() => {
                  setExportInitialFormat('datev');
                  setExportModalOpen(true);
                }}
              >
                Export
              </button>
            </div>
          </nav>

          {mainTab === 'statistics' ? (
            <StatisticsDashboard
              bucket={credentials.bucket}
              cacheVersion={cacheVersion}
              locale={locale}
              isSyncing={isSyncing}
              syncProgress={syncProgress}
              onSyncAll={() => void handleSyncAll()}
              onCancelSync={handleCancelSync}
              onOpenExport={(fmt) => {
                setExportInitialFormat(fmt);
                setExportModalOpen(true);
              }}
              onOpenObject={(key) => {
                if (!filteredObjects.some((item) => item.obj.key === key)) {
                  setMonthFilter('all');
                  setCategoryFilter('all');
                  setSearchQuery('');
                }
                setSelectedKey(key);
                setMobileView('detail');
                setMainTab('documents');
              }}
            />
          ) : (
            <main
              className={`workspace ${
                mobileView === 'detail' && selectedSummary
                  ? 'mobile-show-detail'
                  : 'mobile-show-list'
              }`}
            >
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
              {availableMonths.length > 1 && (
                <div className="sidebar-month-row">
                  <label className="sidebar-month-label" htmlFor="sidebar-month-select">
                    {de ? 'Monat' : 'Month'}
                  </label>
                  <select
                    id="sidebar-month-select"
                    className="sidebar-month-select"
                    value={monthFilter}
                    onChange={(e) => setMonthFilter(e.target.value)}
                  >
                    <option value="all">
                      {de ? 'Alle Monate' : 'All Months'} ({objects.length.toLocaleString(de ? 'de-DE' : 'en-US')})
                    </option>
                    {availableMonths.map(({ month, count }) => (
                      <option key={month} value={month}>
                        {formatMonthLabel(month, locale)} ({month}) · {count.toLocaleString(de ? 'de-DE' : 'en-US')}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="filter-chips">
                {CATEGORY_ORDER.filter(
                  (cat) =>
                    cat === 'all' || cat === categoryFilter || countsByCategory[cat] > 0,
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

            <VirtualizedObjectList
              items={filteredObjects}
              totalCount={objects.length}
              selectedKey={selectedKey}
              onSelectKey={handleSelectKey}
              loadingList={loadingList}
              locale={locale}
              categoryLabel={categoryLabel}
              receiptSummaries={receiptSummaries}
              zReportSummaries={zReportSummaries}
              docCache={docCache}
            />
          </aside>

          <section className="content-area">
            {selectedSummary ? (
              <ReceiptDetailView
                bucket={credentials.bucket}
                cacheVersion={cacheVersion}
                objectSummary={selectedSummary}
                parsedDoc={docCache[selectedSummary.key] ?? null}
                loadingContent={loadingObjectKey === selectedSummary.key}
                contentError={objectError}
                latestSettings={latestSettings}
                locale={locale}
                onBackToList={() => setMobileView('list')}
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
        </>
      )}

      <QrScannerModal
        open={scannerOpen}
        locale={locale}
        initialCredentials={credentials}
        onClose={() => setScannerOpen(false)}
        onConnect={handleConnect}
      />

      <PinSetupModal
        open={pendingPinCreds !== null}
        locale={locale}
        bucketLabel={pendingPinCreds ? `s3://${pendingPinCreds.bucket}` : ''}
        isMigration={isLegacyMigration}
        onSaveWithPin={handleSavePin}
        onSkipOrWipe={handleSkipOrWipePin}
      />

      {credentials && (
        <AccountingExportModal
          open={exportModalOpen}
          bucket={credentials.bucket}
          cacheVersion={cacheVersion}
          cacheStats={cacheStats}
          totalObjects={objects.length}
          initialFormat={exportInitialFormat}
          locale={locale}
          isSyncing={isSyncing}
          onSyncAll={() => void handleSyncAll()}
          onClose={() => setExportModalOpen(false)}
        />
      )}
    </div>
  );
};

export default App;
