import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReceiptListSummary, ZReportListSummary } from '../db';
import { formatZReportId } from '../qrParser';
import type { BackupCategory, ParsedBackupDoc, S3ObjectSummary, UiLocale } from '../types';

export interface IndexedS3Object {
  obj: S3ObjectSummary;
  category: BackupCategory;
  filename: string;
  monthKey: string;
  effectiveDate: string;
  sortTimeMs: number;
  searchHaystack: string;
}

const ROW_HEIGHT = 78;
const ROW_GAP = 5;
const ROW_STRIDE = ROW_HEIGHT + ROW_GAP;
const OVERSCAN_ROWS = 8;

const DATE_FORMATTERS: Record<UiLocale, Intl.DateTimeFormat> = {
  de: new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' }),
  en: new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'short' }),
};

function formatShortDateFast(iso: string, locale: UiLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return DATE_FORMATTERS[locale].format(d);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export interface VirtualizedObjectListProps {
  items: IndexedS3Object[];
  totalCount: number;
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
  loadingList: boolean;
  locale: UiLocale;
  categoryLabel: (cat: BackupCategory, locale: UiLocale) => string;
  receiptSummaries: Record<string, ReceiptListSummary>;
  zReportSummaries: Record<string, ZReportListSummary>;
  docCache: Record<string, ParsedBackupDoc>;
}

export const VirtualizedObjectList: React.FC<VirtualizedObjectListProps> = React.memo(
  ({
    items,
    totalCount,
    selectedKey,
    onSelectKey,
    loadingList,
    locale,
    categoryLabel,
    receiptSummaries,
    zReportSummaries,
    docCache,
  }) => {
    const de = locale === 'de';
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(600);
    const rafRef = useRef<number | null>(null);
    const lastItemsRef = useRef<IndexedS3Object[]>(items);

    // Track viewport height with ResizeObserver
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const updateHeight = () => {
        setViewportHeight(el.clientHeight || 600);
      };
      updateHeight();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(updateHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    // Reset scroll to top when the filtered list identity changes meaningfully (filter/search)
    useEffect(() => {
      if (lastItemsRef.current !== items) {
        const prevLen = lastItemsRef.current.length;
        lastItemsRef.current = items;
        const el = containerRef.current;
        if (el && (items.length !== prevLen || el.scrollTop > items.length * ROW_STRIDE)) {
          el.scrollTop = 0;
          setScrollTop(0);
        }
      }
    }, [items]);

    // Ensure selectedKey is scrolled into view when changed externally (e.g. from Statistics tab)
    useEffect(() => {
      if (!selectedKey) return;
      const el = containerRef.current;
      if (!el) return;
      const idx = items.findIndex((item) => item.obj.key === selectedKey);
      if (idx < 0) return;

      const itemTop = idx * ROW_STRIDE;
      const itemBottom = itemTop + ROW_HEIGHT;
      const viewTop = el.scrollTop;
      const viewBottom = viewTop + el.clientHeight;

      if (itemTop < viewTop || itemBottom > viewBottom) {
        const target = Math.max(0, itemTop - Math.floor(el.clientHeight / 3));
        el.scrollTop = target;
        setScrollTop(target);
      }
    }, [selectedKey, items]);

    useEffect(() => {
      return () => {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
        }
      };
    }, []);

    const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
      const nextTop = e.currentTarget.scrollTop;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setScrollTop(nextTop);
      });
    }, []);

    const scrollToTop = useCallback(() => {
      const el = containerRef.current;
      if (el) {
        el.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, []);

    const totalHeight = items.length > 0 ? items.length * ROW_STRIDE - ROW_GAP : 0;

    const { startIndex, endIndex, visibleFirst, visibleLast } = useMemo(() => {
      if (items.length === 0) {
        return { startIndex: 0, endIndex: -1, visibleFirst: 0, visibleLast: 0 };
      }
      const rawStart = Math.floor(scrollTop / ROW_STRIDE);
      const visibleCount = Math.ceil(viewportHeight / ROW_STRIDE);
      const start = Math.max(0, rawStart - OVERSCAN_ROWS);
      const end = Math.min(items.length - 1, rawStart + visibleCount + OVERSCAN_ROWS);
      const vFirst = Math.min(items.length, rawStart + 1);
      const vLast = Math.min(items.length, rawStart + visibleCount);
      return { startIndex: start, endIndex: end, visibleFirst: vFirst, visibleLast: vLast };
    }, [items.length, scrollTop, viewportHeight]);

    const visibleSlice = useMemo(() => {
      if (endIndex < startIndex) return [];
      return items.slice(startIndex, endIndex + 1);
    }, [items, startIndex, endIndex]);

    return (
      <>
        <div
          ref={containerRef}
          className="object-list virtual-object-list"
          onScroll={handleScroll}
        >
          {loadingList && totalCount === 0 && (
            <div className="center-state">
              <div className="spinner" />
              <p>{de ? 'Lade S3-Bucket…' : 'Loading S3 bucket…'}</p>
            </div>
          )}

          {!loadingList && items.length === 0 && (
            <div className="empty-list">
              {totalCount === 0
                ? de
                  ? 'Keine Dateien im Bucket gefunden.'
                  : 'No files found in this bucket.'
                : de
                  ? 'Keine Treffer für den aktuellen Filter.'
                  : 'No files match the current filter.'}
            </div>
          )}

          {items.length > 0 && (
            <div className="virtual-spacer" style={{ height: `${totalHeight}px` }}>
              {visibleSlice.map((entry, offset) => {
                const idx = startIndex + offset;
                const { obj, category: cat, filename, effectiveDate } = entry;
                const cached = docCache[obj.key];
                const dbSummary = receiptSummaries[obj.key];
                const zSummary = zReportSummaries[obj.key];
                const recReport =
                  cached?.kind === 'reconciliation' && cached.doc.report
                    ? (cached.doc.report as Record<string, unknown>)
                    : null;

                const totalValue =
                  cached?.kind === 'receipt' && cached.doc.receipt?.total !== undefined
                    ? Number(cached.doc.receipt.total)
                    : dbSummary?.total !== null && dbSummary?.total !== undefined
                      ? Number(dbSummary.total)
                      : recReport?.grossTotal !== undefined && Number.isFinite(Number(recReport.grossTotal))
                        ? Number(recReport.grossTotal)
                        : zSummary?.gross_total !== null && zSummary?.gross_total !== undefined
                          ? Number(zSummary.gross_total)
                          : null;
                const currencyValue =
                  (cached?.kind === 'receipt' ? cached.doc.receipt?.currency : null) ||
                  (typeof recReport?.currency === 'string' ? recReport.currency : null) ||
                  dbSummary?.currency ||
                  zSummary?.currency ||
                  'EUR';
                const totalLabel =
                  totalValue !== null ? `${totalValue.toFixed(2)} ${currencyValue}` : null;

                const zId =
                  (cached?.kind === 'reconciliation' ? cached.doc.reconciliation?.id : undefined) ??
                  zSummary?.reconciliation_id;
                const rowTitle = dbSummary?.receipt_id
                  ? `${dbSummary.receipt_id} · ${filename}`
                  : zId !== null && zId !== undefined
                    ? `${formatZReportId(zId)} · ${filename}`
                    : filename;
                const isSelected = obj.key === selectedKey;

                return (
                  <button
                    key={obj.key}
                    type="button"
                    className={`object-row virtual-row ${isSelected ? 'selected' : ''}`}
                    style={{
                      transform: `translateY(${idx * ROW_STRIDE}px)`,
                      height: `${ROW_HEIGHT}px`,
                    }}
                    onClick={() => onSelectKey(obj.key)}
                  >
                    <div className="object-row-top">
                      <span className={`cat-badge cat-${cat}`}>
                        {categoryLabel(cat, locale)}
                      </span>
                      <span className="object-date">
                        {formatShortDateFast(effectiveDate, locale)}
                      </span>
                    </div>
                    <div className="object-key" title={obj.key}>
                      {rowTitle}
                    </div>
                    <div className="object-row-bottom">
                      <span>{formatSize(obj.size)}</span>
                      {totalLabel && <span className="row-amount">{totalLabel}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="sidebar-footer">
            <span>
              {de
                ? `Zeilen ${visibleFirst.toLocaleString('de-DE')}–${visibleLast.toLocaleString('de-DE')} von ${items.length.toLocaleString('de-DE')}`
                : `Rows ${visibleFirst.toLocaleString('en-US')}–${visibleLast.toLocaleString('en-US')} of ${items.length.toLocaleString('en-US')}`}
              {items.length !== totalCount && (
                <> ({totalCount.toLocaleString(de ? 'de-DE' : 'en-US')})</>
              )}
            </span>
            {scrollTop > ROW_STRIDE * 3 && (
              <button
                type="button"
                className="btn-link-xs"
                onClick={scrollToTop}
                title={de ? 'Nach oben scrollen' : 'Scroll to top'}
              >
                ↑ {de ? 'Oben' : 'Top'}
              </button>
            )}
          </div>
        )}
      </>
    );
  },
);

VirtualizedObjectList.displayName = 'VirtualizedObjectList';
