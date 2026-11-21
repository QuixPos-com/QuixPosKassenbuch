import type {
  ReceiptBackupDoc,
  ReceiptLine,
  ReceiptRecord,
  ReconciliationBackupDoc,
  RenderedReceiptText,
  RenderedTextLine,
  SettingsBackupDoc,
  SumUpTransactionRecord,
  TseDeviceSnapshot,
  UiLocale,
} from './types';

export const RECEIPT_LINE_WIDTH = 48;
const RECEIPT_RIGHT_WIDTH = 13;
const RECEIPT_NAME_WIDTH = RECEIPT_LINE_WIDTH - RECEIPT_RIGHT_WIDTH; // 35
const RECEIPT_AMOUNT_WIDTH = 8;
const TAX_RATE_WIDTH = 6;
const TAX_AMOUNT_WIDTH = 12;
const CANCELLED_ID_WIDTH = 10;
const STANDARD_TAX_RATES_PCT = [0, 7, 19];

export const DEFAULT_RECEIPT_TEMPLATE = `<C><H2>$receipt_heading$</H2><BR>
</C>$return_note$<BR>
<L>$customer_no_line$</L><R>$currency$  St <BR></R>
$order_no_line$<BR>
<position>$pos_name$$pos_total$ $pos_tax$<BR></position>
------------------------------------------------<BR>
<B><H2>$sum_label$$sum_right$</H2><BR>
</B>================================================<BR>
$payment_method$<BR>
<F2>$payment_info$</F2><BR>
================================================<BR><F2>
$tax_table_header$<BR>
<taxrows>$tax_row$<BR></taxrows>
$tax_total_row$<BR>
</F2>
<BR>
$receipt_no_label$ $receipt_no$<BR>
$date_label$ $date$ $time$<BR>
$branch_label$ $location$<BR>
$address$, $zip$ $city$<BR>
$taxId$<BR>
<TSEQR/>`;

export const DEFAULT_RETURN_RECEIPT_TEMPLATE = DEFAULT_RECEIPT_TEMPLATE;

export const DEFAULT_RECONCILIATION_TEMPLATE = `<C><B><H2>$report_title$</H2></B></C><BR>
$company_line$<BR>
$location_line$<BR>
$tax_id_line$<BR>
$report_no_line$<BR>
$date_line$<BR>
$cash_register_line$<BR>
$serial_line$<BR>
$last_report_line$<BR>
$receipt_from_line$
$receipt_to_line$
$rule$<BR>
$net_sales_heading$<BR>
$sales_line$<BR>
$returns_line$<BR>
$rule$<BR>
$net_total_line$<BR>
$taxes_line$<BR>
$gross_total_line$<BR>
$double_rule$<BR>
$cancelled_heading$<BR>
$cancelled_columns_line$<BR>
$rule$<BR>
$cancelled_rows$
<BR>
$cash_heading$<BR>
$cash_balance_old_line$<BR>
$cash_gross_line$<BR>
$deposits_line$<BR>
$withdrawals_line$<BR>
$rule$<BR>
$cash_balance_line$<BR>
$rule$<BR>
$tax_breakdown_heading$<BR>
$tax_header_line$<BR>
$tax_rows$
$tax_total_line$<BR>
$rule$<BR>
$payment_breakdown_heading$<BR>
$rule$<BR>
$payment_rows$
$payment_total_line$<BR>`;

const LABELS_DE: Record<string, string> = {
  'format.money': '{{amount}} €',
  'format.moneyOther': '{{amount}} {{currency}}',
  'print.receiptHeading': 'KASSENBON',
  'print.sum': 'SUMME',
  'print.paidAmount': 'GEZAHLT',
  'print.openAmount': 'OFFEN',
  'print.lineRebate': '-{{pct}}%',
  'print.cashPayment': 'Barzahlung',
  'print.cardPayment': 'Kartenzahlung',
  'print.invoicePayment': 'Rechnung',
  'print.receiptNo': 'Bon#',
  'print.date': 'Datum:',
  'print.branch': 'Filiale:',
  'print.customerNo': 'Kd-Nr.: {{number}}',
  'print.orderNo': 'Auftrag: {{number}}',
  'print.taxRateHeader': 'St',
  'print.net': 'Netto',
  'print.tax': 'Steuer',
  'print.gross': 'Brutto',
  'print.totalRow': 'Gesamt',
  'print.item': 'Artikel',
  'print.transaction': 'Txn',
  'receipt.returnOf': 'Retoure zu #{{id}}',
  'receipt.hasReturns': 'Retourniert',
  'receipt.cashGiven': 'Gegeben: {{amount}}',
  'receipt.cashChange': 'Zurück: {{amount}}',
  'recon.reportTitle': 'TAGESABSCHLUSS',
  'recon.company': 'Firma:',
  'recon.location': 'Standort:',
  'recon.taxId': 'Steuernummer:',
  'recon.reportNo': 'Bericht-Nr.: #{{id}}',
  'recon.date': 'Datum:',
  'recon.cashRegister': 'Kasse:',
  'recon.serial': 'Seriennr.:',
  'recon.lastReport': 'Letzter Bericht: #{{id}}',
  'recon.lastReportNone': 'Letzter Bericht: -',
  'recon.receiptFrom': 'Beleg von: #{{id}}',
  'recon.receiptTo': 'Beleg bis: #{{id}}',
  'recon.netSalesHeading': 'Gesamtumsatz netto',
  'recon.sales': 'Verkäufe',
  'recon.returns': 'Retouren',
  'recon.netTotal': 'Nettogesamt:',
  'recon.taxes': 'Steuern:',
  'recon.grossTotal': 'Bruttogesamt:',
  'recon.cancelledHeading': 'Stornierte Belege',
  'recon.cancelledId': 'Bon#',
  'recon.cancelledReason': 'Stornogrund',
  'recon.cancelledGross': 'Brutto',
  'recon.cashHeading': 'Bargeldbestand',
  'recon.cashBalanceOld': 'Kassenbestand(alt)',
  'recon.cashGross': 'BAR Bruttoumsatz',
  'recon.deposits': 'Einlagen',
  'recon.withdrawals': 'Entnahmen',
  'recon.nonCashChange': 'Rückgeld (für nicht Bar)',
  'recon.tips': 'Trinkgeld',
  'recon.cashBalance': 'Kassenbestand',
  'recon.cashCounted': 'Kassenbestand (gezählt)',
  'recon.cashDifference': 'Differenz',
  'recon.cashBalanceNew': 'Kassenbestand (neu)',
  'recon.taxBreakdownHeading': 'Gesamtumsatz nach Steuersätzen',
  'recon.taxRate': 'St',
  'recon.net': 'Netto',
  'recon.tax': 'Steuer',
  'recon.gross': 'Brutto',
  'recon.total': 'Gesamt',
  'recon.paymentBreakdownHeading': 'Gesamtumsatz nach Zahlungsart',
  'recon.paymentCash': 'BAR',
  'recon.paymentCard': 'KARTE',
  'recon.noteHeading': 'Anmerkung',
};

const LABELS_EN: Record<string, string> = {
  'format.money': '€{{amount}}',
  'format.moneyOther': '{{currency}} {{amount}}',
  'print.receiptHeading': 'RECEIPT',
  'print.sum': 'TOTAL',
  'print.paidAmount': 'PAID',
  'print.openAmount': 'OPEN',
  'print.lineRebate': '-{{pct}}%',
  'print.cashPayment': 'Cash payment',
  'print.cardPayment': 'Card payment',
  'print.invoicePayment': 'Invoice',
  'print.receiptNo': 'Receipt:',
  'print.date': 'Date:',
  'print.branch': 'Branch:',
  'print.customerNo': 'Cust. no.: {{number}}',
  'print.orderNo': 'Order: {{number}}',
  'print.taxRateHeader': 'Tax',
  'print.net': 'Net',
  'print.tax': 'Tax',
  'print.gross': 'Gross',
  'print.totalRow': 'Total',
  'print.item': 'Item',
  'print.transaction': 'Txn',
  'receipt.returnOf': 'Return of #{{id}}',
  'receipt.hasReturns': 'Returned',
  'receipt.cashGiven': 'Given: {{amount}}',
  'receipt.cashChange': 'Change: {{amount}}',
  'recon.reportTitle': 'DAILY RECONCILIATION',
  'recon.company': 'Company:',
  'recon.location': 'Location:',
  'recon.taxId': 'Tax number:',
  'recon.reportNo': 'Report no.: #{{id}}',
  'recon.date': 'Date:',
  'recon.cashRegister': 'Register:',
  'recon.serial': 'Serial no.:',
  'recon.lastReport': 'Last report: #{{id}}',
  'recon.lastReportNone': 'Last report: -',
  'recon.receiptFrom': 'Receipt from: #{{id}}',
  'recon.receiptTo': 'Receipt to: #{{id}}',
  'recon.netSalesHeading': 'Net sales',
  'recon.sales': 'Sales',
  'recon.returns': 'Returns',
  'recon.netTotal': 'Net total:',
  'recon.taxes': 'Taxes:',
  'recon.grossTotal': 'Gross total:',
  'recon.cancelledHeading': 'Cancelled receipts',
  'recon.cancelledId': 'Bon#',
  'recon.cancelledReason': 'Cancel reason',
  'recon.cancelledGross': 'Gross',
  'recon.cashHeading': 'Cash on hand',
  'recon.cashBalanceOld': 'Cash balance (old)',
  'recon.cashGross': 'CASH gross sales',
  'recon.deposits': 'Deposits',
  'recon.withdrawals': 'Withdrawals',
  'recon.nonCashChange': 'Change (non-cash)',
  'recon.tips': 'Tips',
  'recon.cashBalance': 'Cash balance',
  'recon.cashCounted': 'Cash balance (counted)',
  'recon.cashDifference': 'Difference',
  'recon.cashBalanceNew': 'Cash balance (new)',
  'recon.taxBreakdownHeading': 'Sales by tax rate',
  'recon.taxRate': 'Tax',
  'recon.net': 'Net',
  'recon.tax': 'Tax',
  'recon.gross': 'Gross',
  'recon.total': 'Total',
  'recon.paymentBreakdownHeading': 'Sales by payment method',
  'recon.paymentCash': 'CASH',
  'recon.paymentCard': 'CARD',
  'recon.noteHeading': 'Note',
};

function t(
  locale: UiLocale,
  key: string,
  params: Record<string, string> = {},
): string {
  const table = locale === 'en' ? LABELS_EN : LABELS_DE;
  let text = table[key] ?? key;
  for (const [name, value] of Object.entries(params)) {
    text = text.split(`{{${name}}}`).join(value);
  }
  return text;
}

function toNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.trim());
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function clampRebatePct(value: unknown): number {
  const r = toNumber(value);
  if (Number.isNaN(r)) return 0;
  return Math.min(100, Math.max(0, r));
}

export function normalizeTaxRatePct(value: unknown): number {
  const r = toNumber(value);
  if (Number.isNaN(r)) return 0;
  if (r > 0 && r < 1) return Math.round(r * 100);
  return Math.round(r);
}

export function getLineQty(line: ReceiptLine): number {
  const q = toNumber(line.qty ?? line.quantity);
  return Number.isNaN(q) ? 0 : q;
}

export function getLinePrice(line: ReceiptLine): number {
  const p = toNumber(line.price ?? line.unitPrice);
  return Number.isNaN(p) ? 0 : p;
}

export function computeReceiptLineTotal(line: ReceiptLine): number {
  const qty = getLineQty(line);
  const price = getLinePrice(line);
  if (qty !== 0 || price !== 0) {
    return qty * price * (1 - clampRebatePct(line.rebatePct) / 100);
  }
  const explicit = toNumber(line.total);
  return Number.isNaN(explicit) ? 0 : explicit;
}

function receiptLineTaxAmount(line: ReceiptLine): number {
  const gross = computeReceiptLineTotal(line);
  const ratePct = normalizeTaxRatePct(line.taxRate);
  if (ratePct <= 0 || gross === 0) return 0;
  const rate = ratePct / 100;
  return gross * (rate / (1 + rate));
}

function formatAmount(amount: number, locale: UiLocale): string {
  const sep = locale === 'en' ? '.' : ',';
  const rounded = Math.round(amount * 100) / 100;
  const neg = rounded < 0;
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs + 1e-9);
  const frac = Math.min(99, Math.max(0, Math.round((abs - whole) * 100)));
  const body = `${whole}${sep}${String(frac).padStart(2, '0')}`;
  return neg ? `-${body}` : body;
}

function currencySymbol(currencyCode: string): string {
  const code = (currencyCode || '').trim().toUpperCase();
  return !code || code === 'EUR' ? '€' : code;
}

function formatMoneyText(
  amount: number,
  currencyCode: string,
  locale: UiLocale,
): string {
  const code = (currencyCode || 'EUR').trim().toUpperCase();
  const amountStr = formatAmount(amount, locale);
  if (code === 'EUR') {
    return t(locale, 'format.money', { amount: amountStr });
  }
  return t(locale, 'format.moneyOther', { amount: amountStr, currency: code });
}

function formatSumRight(
  total: number,
  currencyCode: string,
  locale: UiLocale,
): string {
  const amount = formatAmount(total, locale);
  const symbol = currencySymbol(currencyCode);
  return amount.padStart(RECEIPT_AMOUNT_WIDTH) + ' ' + symbol.padStart(4);
}

function formatDateParts(iso: string | undefined): [string, string] {
  if (!iso || !iso.trim()) return ['', ''];
  const d = new Date(iso.trim());
  if (!Number.isNaN(d.getTime())) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return [
      `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`,
      `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    ];
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso.trim());
  if (!m) return [iso, ''];
  return [`${m[3]}.${m[2]}.${m[1]}`, `${m[4]}:${m[5]}`];
}

function formatReconDateTime(iso: string | undefined): string {
  if (!iso || !iso.trim()) return '-';
  const [date, time] = formatDateParts(iso);
  return time ? `${date}, ${time}` : date || '-';
}

function formatTaxTableLine(cells: string[]): string {
  const rateCell = (text: string) =>
    text.length > TAX_RATE_WIDTH
      ? text.slice(0, TAX_RATE_WIDTH)
      : text.padEnd(TAX_RATE_WIDTH);
  const amountCell = (text: string) =>
    text.length > TAX_AMOUNT_WIDTH
      ? text.slice(-TAX_AMOUNT_WIDTH)
      : text.padStart(TAX_AMOUNT_WIDTH);
  return (
    rateCell(cells[0] ?? '') +
    amountCell(cells[1] ?? '') +
    amountCell(cells[2] ?? '') +
    amountCell(cells[3] ?? '')
  );
}

function formatCardLabel(cardType?: string, cardLast4?: string): string {
  const type = (cardType ?? '').trim();
  const last4 = (cardLast4 ?? '').trim();
  if (type && last4) return `${type} •••• ${last4}`;
  if (type) return type;
  if (last4) return `•••• ${last4}`;
  return '';
}

function formatEntryMode(entryMode?: string): string {
  const value = (entryMode ?? '').trim();
  if (!value) return '';
  return value
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(' ');
}

function strikeText(value: string): string {
  if (!value) return '';
  return Array.from(value)
    .map((ch) => `${ch}\u0336`)
    .join('');
}

function pairLine(left: string, right: string, width = RECEIPT_LINE_WIDTH): string {
  const gap = Math.max(1, width - left.length - right.length);
  return left + ' '.repeat(gap) + right;
}

function tripleColumnLine(
  fixed: string,
  fixedWidth: number,
  middle: string,
  right: string,
  width = RECEIPT_LINE_WIDTH,
): string {
  const fixedCell =
    fixed.length >= fixedWidth
      ? `${fixed.slice(0, fixedWidth)} `
      : fixed.padEnd(fixedWidth);
  const middleMax = Math.max(0, width - fixedCell.length - right.length - 1);
  const mid = middle.length > middleMax ? middle.slice(0, middleMax) : middle;
  const gap = Math.max(1, width - fixedCell.length - mid.length - right.length);
  return fixedCell + mid + ' '.repeat(gap) + right;
}

function wrapPairLine(left: string, right: string, width = RECEIPT_LINE_WIDTH): string {
  if (!right) return pairLine(left, '', width);
  const firstBudget = width - left.length - 1;
  if (firstBudget < 1) {
    const chunks = chunkString(right, width);
    return `${left.trimEnd()}<BR>${chunks.join('<BR>')}`;
  }
  if (right.length <= firstBudget) {
    return pairLine(left, right, width);
  }
  const rest = chunkString(right.slice(firstBudget), width);
  return `${left} ${right.slice(0, firstBudget)}<BR>${rest.join('<BR>')}`;
}

function chunkString(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}

function countLabel(count: number, label: string): string {
  return `${String(count).padEnd(4)}${label}`;
}

function substituteVars(text: string, vars: Record<string, string>): string {
  return text.replace(/\$([a-zA-Z0-9_]+)\$/g, (_, name: string) => vars[name] ?? '');
}

function expandTemplate(
  template: string,
  vars: Record<string, string>,
  positionItems: Array<Record<string, string>>,
  taxRowItems: Array<Record<string, string>>,
): string {
  let expanded = template.replace(/\r?\n/g, '');

  const posMatch = /<position>([\s\S]*?)<\/position>/i.exec(expanded);
  if (posMatch) {
    const posTpl = posMatch[1];
    const rendered = positionItems
      .map((item) => substituteVars(posTpl, { ...vars, ...item }))
      .join('');
    expanded = expanded.replace(/<position>[\s\S]*?<\/position>/i, () => rendered);
  }

  const taxMatch = /<taxrows>([\s\S]*?)<\/taxrows>/i.exec(expanded);
  if (taxMatch) {
    const taxTpl = taxMatch[1];
    const rendered = taxRowItems
      .map((item) => substituteVars(taxTpl, { ...vars, ...item }))
      .join('');
    expanded = expanded.replace(/<taxrows>[\s\S]*?<\/taxrows>/i, () => rendered);
  }

  expanded = expanded.replace(/<discount>[\s\S]*?<\/discount>/gi, '');
  expanded = expanded.replace(/<\/?copy>/gi, '');
  return substituteVars(expanded, vars);
}

interface ParsedSegment {
  text: string;
  bold: boolean;
  heading: boolean;
  small: boolean;
}

interface ParsedLine {
  type: 'text' | 'tse-qr';
  left: ParsedSegment[];
  right: ParsedSegment[];
  align: 'left' | 'center' | 'right';
  emptySmall: boolean;
  emptyHeading: boolean;
}

function parseTemplateLines(
  template: string,
  vars: Record<string, string>,
  positionItems: Array<Record<string, string>>,
  taxRowItems: Array<Record<string, string>>,
): ParsedLine[] {
  const expanded = expandTemplate(template, vars, positionItems, taxRowItems);
  const lines: ParsedLine[] = [];
  let leftSegs: ParsedSegment[] = [];
  let rightSegs: ParsedSegment[] = [];
  let inRight = false;
  let align: 'left' | 'center' | 'right' = 'left';
  let lineAlign: 'left' | 'center' | 'right' | null = null;
  let bold = false;
  let heading = false;
  let small = false;

  const flushLine = () => {
    lines.push({
      type: 'text',
      left: leftSegs,
      right: rightSegs,
      align: lineAlign ?? align,
      emptySmall: small,
      emptyHeading: heading,
    });
    leftSegs = [];
    rightSegs = [];
    inRight = false;
    lineAlign = null;
  };

  const pushText = (text: string) => {
    if (!text) return;
    if (lineAlign === null) {
      lineAlign = align;
    }
    const target = inRight ? rightSegs : leftSegs;
    const last = target[target.length - 1];
    if (last && last.bold === bold && last.heading === heading && last.small === small) {
      last.text += text;
    } else {
      target.push({ text, bold, heading, small });
    }
  };

  let idx = 0;
  while (idx < expanded.length) {
    const rest = expanded.slice(idx);
    if (rest.startsWith('<TSEQR/>')) {
      if (leftSegs.length > 0 || rightSegs.length > 0) flushLine();
      lines.push({
        type: 'tse-qr',
        left: [],
        right: [],
        align: 'left',
        emptySmall: false,
        emptyHeading: false,
      });
      idx += 8;
    } else if (rest.startsWith('<BR>')) {
      flushLine();
      idx += 4;
    } else if (rest.startsWith('<C>')) {
      align = 'center';
      idx += 3;
    } else if (rest.startsWith('</C>')) {
      align = 'left';
      idx += 4;
    } else if (rest.startsWith('<L>')) {
      align = 'left';
      inRight = false;
      idx += 3;
    } else if (rest.startsWith('</L>')) {
      inRight = false;
      idx += 4;
    } else if (rest.startsWith('<R>')) {
      align = 'right';
      inRight = true;
      idx += 3;
    } else if (rest.startsWith('</R>')) {
      align = 'left';
      inRight = false;
      idx += 4;
    } else if (rest.startsWith('<B>')) {
      bold = true;
      idx += 3;
    } else if (rest.startsWith('</B>')) {
      bold = false;
      idx += 4;
    } else if (rest.startsWith('<H2>')) {
      heading = true;
      idx += 4;
    } else if (rest.startsWith('</H2>')) {
      heading = false;
      idx += 5;
    } else if (rest.startsWith('<F2>')) {
      small = true;
      idx += 4;
    } else if (rest.startsWith('</F2>')) {
      small = false;
      idx += 5;
    } else {
      const nextTag = expanded.indexOf('<', idx + 1);
      const chunkEnd = nextTag === -1 ? expanded.length : nextTag;
      const chunk = expanded.slice(idx, chunkEnd);
      const parts = chunk.split('\n');
      parts.forEach((part, pIdx) => {
        if (part) pushText(part);
        if (pIdx < parts.length - 1) {
          if (part || leftSegs.length > 0 || rightSegs.length > 0) {
            flushLine();
          }
        }
      });
      idx = chunkEnd;
    }
  }
  if (leftSegs.length > 0 || rightSegs.length > 0) flushLine();

  return lines.filter((line) => {
    if (line.type === 'tse-qr') return true;
    if (line.left.length > 0 || line.right.length > 0) return true;
    return !line.emptySmall && !line.emptyHeading;
  });
}

function visibleLength(text: string): number {
  // Ignore Unicode combining strikethrough characters when computing column padding
  return text.replace(/\u0336/g, '').length;
}

function formatParsedLineToText(
  line: ParsedLine,
  width = RECEIPT_LINE_WIDTH,
): RenderedTextLine {
  const leftText = line.left.map((s) => s.text).join('');
  const rightText = line.right.map((s) => s.text).join('');
  const allSegs = [...line.left, ...line.right];
  const bold = allSegs.some((s) => s.bold);
  const heading = allSegs.some((s) => s.heading);
  const small = allSegs.length > 0 && allSegs.every((s) => s.small);

  let text = '';
  if (leftText && rightText) {
    const gap = Math.max(1, width - visibleLength(leftText) - visibleLength(rightText));
    text = `${leftText}${' '.repeat(gap)}${rightText}`;
  } else if (rightText) {
    const pad = Math.max(0, width - visibleLength(rightText));
    text = `${' '.repeat(pad)}${rightText}`;
  } else if (line.align === 'center') {
    const trimmed = leftText.trim();
    const pad = Math.max(0, Math.floor((width - visibleLength(trimmed)) / 2));
    text = `${' '.repeat(pad)}${trimmed}`;
  } else if (line.align === 'right') {
    const pad = Math.max(0, width - visibleLength(leftText));
    text = `${' '.repeat(pad)}${leftText}`;
  } else {
    text = leftText;
  }

  return { text, bold, heading, small };
}

function buildTseFooterLines(
  doc: ReceiptBackupDoc,
  locale: UiLocale,
): RenderedTextLine[] {
  const de = locale === 'de';
  const tse = doc.tse;
  const txNo = tse?.transactionNumber ?? doc.receipt.tseTransactionNumber;
  const finish = (tse?.finish ?? doc.receipt.tseFinish ?? {}) as Record<string, unknown>;
  const start = (tse?.start ?? doc.receipt.tseStart ?? {}) as Record<string, unknown>;
  const sigCounter = finish?.signatureCounter;
  const serial = tse?.device?.serial;
  const qrString = tse?.qrString ?? doc.receipt.tseQrString;
  const tseErr = tse?.error ?? doc.receipt.tseError;

  if (!txNo && !serial && !qrString && !tseErr) {
    return [];
  }

  const out: RenderedTextLine[] = [
    { text: '-'.repeat(RECEIPT_LINE_WIDTH), small: true, isTseBlock: true },
    {
      text: de ? 'TSE-SIGNATUR (KassenSichV)' : 'TSE SIGNATURE (KassenSichV)',
      bold: true,
      small: true,
      isTseBlock: true,
    },
  ];

  if (doc.cashRegisterId) {
    out.push({
      text: pairLine(de ? 'Kassen-ID:' : 'Register ID:', doc.cashRegisterId),
      small: true,
      isTseBlock: true,
    });
  }
  if (txNo !== null && txNo !== undefined && String(txNo) !== '') {
    out.push({
      text: pairLine(de ? 'TSE-Transaktion:' : 'TSE Transaction:', String(txNo)),
      small: true,
      isTseBlock: true,
    });
  }
  if (sigCounter !== null && sigCounter !== undefined && String(sigCounter) !== '') {
    out.push({
      text: pairLine(de ? 'Signaturzähler:' : 'Sig. Counter:', String(sigCounter)),
      small: true,
      isTseBlock: true,
    });
  }
  if (start?.logTime) {
    out.push({
      text: pairLine(de ? 'TSE-Start:' : 'TSE Start:', String(start.logTime)),
      small: true,
      isTseBlock: true,
    });
  }
  if (finish?.logTime) {
    out.push({
      text: pairLine(de ? 'TSE-Ende:' : 'TSE Finish:', String(finish.logTime)),
      small: true,
      isTseBlock: true,
    });
  }
  if (serial) {
    for (const chunk of wrapPairLine(
      de ? 'TSE-Seriennr.:' : 'TSE Serial:',
      String(serial),
    ).split('<BR>')) {
      out.push({ text: chunk, small: true, isTseBlock: true });
    }
  }
  if (tseErr) {
    out.push({
      text: `${de ? 'TSE-Fehler' : 'TSE Error'}: ${tseErr}`,
      small: true,
      isTseBlock: true,
    });
  }
  if (qrString) {
    out.push({
      text: de ? 'TSE-QR-Daten:' : 'TSE QR Payload:',
      small: true,
      isTseBlock: true,
    });
    for (const chunk of chunkString(String(qrString), RECEIPT_LINE_WIDTH)) {
      out.push({ text: chunk, small: true, isTseBlock: true });
    }
  }
  return out;
}

function resolveTemplate(stored: string | undefined, fallback: string): string {
  const trimmed = String(stored ?? '').trim();
  return trimmed || fallback;
}

function resolveBaseInfo(
  settingsDoc: SettingsBackupDoc | null,
  overrides?: { company?: string; locationName?: string; currency?: string },
) {
  const s = settingsDoc?.settings ?? {};
  return {
    company: overrides?.company || s.company || '',
    locationName: overrides?.locationName || s.locationname || '',
    address: s.address || '',
    zip: s.zip || '',
    city: s.city || '',
    currency: overrides?.currency || s.currency || 'EUR',
    revenueTaxId: s.revenuetaxid || '',
  };
}

export function renderReceiptFromBackup(
  doc: ReceiptBackupDoc,
  latestSettings: SettingsBackupDoc | null,
  locale: UiLocale,
): RenderedReceiptText {
  const receipt = doc.receipt ?? {};
  const payment: SumUpTransactionRecord | null = doc.sumupTransaction ?? null;
  const baseInfo = resolveBaseInfo(latestSettings, {
    company: doc.company,
    locationName: doc.locationName,
    currency: receipt.currency,
  });

  const lines = Array.isArray(receipt.lines) ? receipt.lines : [];
  const currency = (receipt.currency || baseInfo.currency || 'EUR').trim();
  const computedTotal = lines.reduce((acc, l) => acc + computeReceiptLineTotal(l), 0);
  const total =
    lines.length > 0
      ? computedTotal
      : Number.isFinite(Number(receipt.total))
        ? Number(receipt.total)
        : 0;

  // Tax table
  const activeRateSet = new Set<number>();
  for (const l of lines) {
    if (computeReceiptLineTotal(l) === 0) continue;
    activeRateSet.add(normalizeTaxRatePct(l.taxRate));
  }
  const activeRates = [
    ...STANDARD_TAX_RATES_PCT.filter((r) => activeRateSet.has(r)),
    ...Array.from(activeRateSet)
      .filter((r) => !STANDARD_TAX_RATES_PCT.includes(r))
      .sort((a, b) => a - b),
  ];

  const taxRows = activeRates.map((rate) => {
    const gross = lines.reduce(
      (sum, l) =>
        normalizeTaxRatePct(l.taxRate) === rate ? sum + computeReceiptLineTotal(l) : sum,
      0,
    );
    const tax = lines.reduce(
      (sum, l) =>
        normalizeTaxRatePct(l.taxRate) === rate ? sum + receiptLineTaxAmount(l) : sum,
      0,
    );
    return { rate, net: gross - tax, tax, gross };
  });
  const totalNet = taxRows.reduce((s, r) => s + r.net, 0);
  const totalTax = taxRows.reduce((s, r) => s + r.tax, 0);

  const [date, time] = formatDateParts(receipt.completedAt || receipt.createdAt);

  const method = String(receipt.paymentMethod ?? '').toLowerCase();
  const isInvoice = method === 'invoice' || method === 'rechnung';

  const cardLabel = formatCardLabel(payment?.cardType, payment?.cardLast4);
  const entryMode = formatEntryMode(payment?.entryMode);

  let cashPaymentInfo = '';
  if (method === 'cash') {
    const parts: string[] = [];
    if (receipt.cashGiven !== undefined && receipt.cashGiven !== null && Number.isFinite(Number(receipt.cashGiven))) {
      parts.push(
        t(locale, 'receipt.cashGiven', {
          amount: formatAmount(Number(receipt.cashGiven), locale),
        }),
      );
    }
    if (receipt.cashChange !== undefined && receipt.cashChange !== null && Number.isFinite(Number(receipt.cashChange))) {
      parts.push(
        t(locale, 'receipt.cashChange', {
          amount: formatAmount(Number(receipt.cashChange), locale),
        }),
      );
    }
    cashPaymentInfo = parts.join('  ');
  }

  const paymentInfo =
    cashPaymentInfo ||
    [
      payment?.transactionCode
        ? `${t(locale, 'print.transaction')} ${payment.transactionCode}`
        : '',
      cardLabel,
      entryMode,
    ]
      .filter(Boolean)
      .join('\n');

  const returnOf = String(receipt.returnOf ?? '').trim();
  const hasReturns = Boolean(receipt.hasReturns);
  const returnNote = returnOf
    ? `<C>${t(locale, 'receipt.returnOf', { id: returnOf })}<BR></C>`
    : hasReturns
      ? `<C>${t(locale, 'receipt.hasReturns')}<BR></C>`
      : '<BR>';

  const paymentMethodLabel = isInvoice
    ? t(locale, 'print.invoicePayment')
    : method === 'cash'
      ? t(locale, 'print.cashPayment')
      : method === 'card' || payment
        ? t(locale, 'print.cardPayment')
        : String(receipt.status ?? '').toLowerCase() === 'paid'
          ? t(locale, 'print.cashPayment')
          : '';

  const positionItems = lines.map((line) => {
    const qty = getLineQty(line);
    const name = String(line.name ?? '').trim() || t(locale, 'print.item');
    const qtyLabel = Number.isInteger(qty) ? `${qty}x ` : `${qty}x `;
    const rate = normalizeTaxRatePct(line.taxRate);
    const rebatePct = clampRebatePct(line.rebatePct);
    const rebateMark =
      rebatePct > 0
        ? ` ${t(locale, 'print.lineRebate', {
            pct: Number.isInteger(rebatePct)
              ? String(rebatePct)
              : String(rebatePct).replace('.', ','),
          })}`
        : '';
    let label = `${qtyLabel}${name}${rebateMark}`;
    const fullyReturned = Boolean(line.fullyReturned);
    if (fullyReturned) label = strikeText(label);

    const trimmedLabel =
      visibleLength(label) > RECEIPT_NAME_WIDTH
        ? label.slice(0, RECEIPT_NAME_WIDTH)
        : label + ' '.repeat(Math.max(0, RECEIPT_NAME_WIDTH - visibleLength(label)));

    const totalLabel = formatAmount(computeReceiptLineTotal(line), locale).padStart(
      RECEIPT_AMOUNT_WIDTH,
    );
    const posTotal = fullyReturned
      ? strikeText(totalLabel.trim()).padStart(
          RECEIPT_AMOUNT_WIDTH + totalLabel.trim().length,
        )
      : totalLabel;

    return {
      pos_name: trimmedLabel,
      pos_total: posTotal,
      pos_tax: `${rate}%`.padStart(4),
    };
  });

  const taxRowItems = taxRows.map((row) => ({
    tax_row: formatTaxTableLine([
      `${row.rate}%`,
      formatAmount(isInvoice ? 0 : row.net, locale),
      formatAmount(isInvoice ? 0 : row.tax, locale),
      formatAmount(isInvoice ? 0 : row.gross, locale),
    ]),
  }));

  const [sumLabel, sumRight] = isInvoice
    ? [
        t(locale, 'print.paidAmount').padEnd(RECEIPT_NAME_WIDTH),
        `${formatSumRight(0, currency, locale)}</H2><BR><H2>${t(
          locale,
          'print.openAmount',
        ).padEnd(RECEIPT_NAME_WIDTH)}${formatSumRight(total, currency, locale)}`,
      ]
    : [
        t(locale, 'print.sum').padEnd(RECEIPT_NAME_WIDTH),
        formatSumRight(total, currency, locale),
      ];

  const customerNumber = String(receipt.customerNumber ?? '').trim();
  const orderNumber = String(receipt.externalOrderNumber ?? '').trim();

  const vars: Record<string, string> = {
    receipt_heading: t(locale, 'print.receiptHeading'),
    return_note: returnNote,
    sum_label: sumLabel,
    receipt_no_label: t(locale, 'print.receiptNo'),
    date_label: t(locale, 'print.date'),
    branch_label: t(locale, 'print.branch'),
    customer: baseInfo.company.trim(),
    customer_no_line: customerNumber
      ? t(locale, 'print.customerNo', { number: customerNumber })
      : '',
    order_no_line: orderNumber
      ? t(locale, 'print.orderNo', { number: orderNumber })
      : '',
    currency: currencySymbol(currency),
    total: formatAmount(total, locale),
    money_total: formatMoneyText(total, currency, locale),
    sum_right: sumRight,
    sum_amount: formatAmount(total, locale).padStart(RECEIPT_AMOUNT_WIDTH),
    payment_method: paymentMethodLabel,
    payment_info: paymentInfo,
    receipt_no: String(receipt.id ?? ''),
    date,
    time,
    location: baseInfo.locationName.trim(),
    address: baseInfo.address.trim(),
    zip: baseInfo.zip.trim(),
    city: baseInfo.city.trim(),
    taxId: baseInfo.revenueTaxId.trim(),
    tax_table_header: formatTaxTableLine([
      t(locale, 'print.taxRateHeader'),
      t(locale, 'print.net'),
      t(locale, 'print.tax'),
      t(locale, 'print.gross'),
    ]),
    tax_total_row: formatTaxTableLine([
      t(locale, 'print.totalRow'),
      formatAmount(isInvoice ? 0 : totalNet, locale),
      formatAmount(isInvoice ? 0 : totalTax, locale),
      formatAmount(isInvoice ? 0 : total, locale),
    ]),
  };

  const isReturn = doc.type === 'retoure' || Boolean(returnOf) || total < 0;
  const s = latestSettings?.settings ?? {};
  const template = isReturn
    ? resolveTemplate(s.returnreceipttemplate, DEFAULT_RETURN_RECEIPT_TEMPLATE)
    : resolveTemplate(s.receipttemplate, DEFAULT_RECEIPT_TEMPLATE);

  const parsedLines = parseTemplateLines(template, vars, positionItems, taxRowItems);
  const renderedLines: RenderedTextLine[] = [];

  for (const pl of parsedLines) {
    if (pl.type === 'tse-qr') {
      renderedLines.push(...buildTseFooterLines(doc, locale));
    } else {
      renderedLines.push(formatParsedLineToText(pl));
    }
  }

  // Clean trailing empty lines while keeping intentional internal breaks
  while (
    renderedLines.length > 0 &&
    renderedLines[renderedLines.length - 1].text.trim() === ''
  ) {
    renderedLines.pop();
  }

  return {
    lines: renderedLines,
    plainText: renderedLines.map((l) => l.text).join('\n'),
    lineWidth: RECEIPT_LINE_WIDTH,
    tseQrString: doc.tse?.qrString ?? doc.receipt.tseQrString ?? null,
  };
}

export function renderStandaloneReceiptRecord(
  receipt: ReceiptRecord,
  device: TseDeviceSnapshot | null | undefined,
  latestSettings: SettingsBackupDoc | null,
  locale: UiLocale,
): RenderedReceiptText {
  const syntheticDoc: ReceiptBackupDoc = {
    type:
      String(receipt.status ?? '').toLowerCase() === 'cancelled'
        ? 'storno'
        : String(receipt.returnOf ?? '').trim() || Number(receipt.total ?? 0) < 0
          ? 'retoure'
          : 'receipt',
    receipt,
    tse: {
      transactionNumber: receipt.tseTransactionNumber ?? null,
      start: receipt.tseStart ?? null,
      finish: receipt.tseFinish ?? null,
      context: receipt.tseContext ?? null,
      qrString: receipt.tseQrString ?? null,
      error: receipt.tseError ?? null,
      device: device ?? null,
    },
  };
  return renderReceiptFromBackup(syntheticDoc, latestSettings, locale);
}

export function renderReconciliationFromBackup(
  doc: ReconciliationBackupDoc,
  latestSettings: SettingsBackupDoc | null,
  locale: UiLocale,
): RenderedReceiptText {
  if (!doc.report) {
    throw new Error('Dieser Tagesabschluss enthält kein Report-Objekt zum Rendern.');
  }

  const report = doc.report as Record<string, unknown>;
  const obj = (val: unknown) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? (val as Record<string, unknown>)
      : null;
  const str = (rec: Record<string, unknown> | null, key: string) =>
    rec && rec[key] !== undefined && rec[key] !== null ? String(rec[key]) : '';
  const num = (rec: Record<string, unknown> | null, key: string) => {
    const n = toNumber(rec?.[key]);
    return Number.isNaN(n) ? 0 : n;
  };
  const int = (rec: Record<string, unknown> | null, key: string) =>
    Math.trunc(num(rec, key));

  const reconciliation = obj(report.reconciliation);
  const previous = obj(report.previousReconciliation);
  const currency = str(report, 'currency') || 'EUR';
  const cashRegisterId = str(report, 'cashRegisterId');
  const serial = str(report, 'serial');
  const firstReceipt = obj(report.firstReceipt);
  const lastReceipt = obj(report.lastReceipt);
  const salesCount = int(report, 'salesCount');
  const salesNet = num(report, 'salesNet');
  const returnsCount = int(report, 'returnsCount');
  const returnsNet = num(report, 'returnsNet');
  const netTotal = num(report, 'netTotal');
  const taxTotal = num(report, 'taxTotal');
  const grossTotal = num(report, 'grossTotal');
  const cancelled = Array.isArray(report.cancelled) ? report.cancelled : [];
  const cashBalanceOld = num(report, 'cashBalanceOld');
  const cashGross = num(report, 'cashGross');
  const deposits = num(report, 'deposits');
  const depositsCount = int(report, 'depositsCount');
  const withdrawals = num(report, 'withdrawals');
  const withdrawalsCount = int(report, 'withdrawalsCount');
  const nonCashChange = num(report, 'nonCashChange');
  const tips = num(report, 'tips');
  const cashBalance = num(report, 'cashBalance');
  const cashCounted = num(report, 'cashCounted');
  const cashDifference = num(report, 'cashDifference');
  const cashBalanceNew = num(report, 'cashBalanceNew');
  const taxRows = Array.isArray(report.taxRows) ? report.taxRows : [];
  const paymentTotals = obj(report.paymentTotals);
  const paymentTotal = num(report, 'paymentTotal');

  const lastReportLine = previous
    ? pairLine(
        t(locale, 'recon.lastReport', { id: str(previous, 'id') }),
        formatReconDateTime(str(previous, 'createdAt')),
      )
    : pairLine(t(locale, 'recon.lastReportNone'), '');

  const receiptFromLine = firstReceipt
    ? `${pairLine(
        t(locale, 'recon.receiptFrom', { id: str(firstReceipt, 'id') }),
        formatReconDateTime(
          str(firstReceipt, 'completedAt') || str(firstReceipt, 'createdAt'),
        ),
      )}<BR>`
    : '';

  const receiptToLine = lastReceipt
    ? `${pairLine(
        t(locale, 'recon.receiptTo', { id: str(lastReceipt, 'id') }),
        formatReconDateTime(
          str(lastReceipt, 'completedAt') || str(lastReceipt, 'createdAt'),
        ),
      )}<BR>`
    : '';

  const cancelledRows = cancelled
    .map((el) => {
      const row = obj(el);
      if (!row) return '';
      return `${tripleColumnLine(
        `#${str(row, 'id')}`,
        CANCELLED_ID_WIDTH,
        str(row, 'reason'),
        formatAmount(num(row, 'gross'), locale),
      )}<BR>`;
    })
    .join('');

  const taxRowLines = taxRows
    .map((el) => {
      const row = obj(el);
      if (!row) return '';
      return `${`${int(row, 'rate')}%`.padEnd(6)}${formatAmount(
        num(row, 'net'),
        locale,
      ).padStart(12)}${formatAmount(num(row, 'tax'), locale).padStart(
        12,
      )}${formatAmount(num(row, 'gross'), locale).padStart(12)}<BR>`;
    })
    .join('');

  const paymentRowParts: string[] = [];
  const cashPay = num(paymentTotals, 'cash');
  const cardPay = num(paymentTotals, 'card');
  if (cashPay !== 0) {
    paymentRowParts.push(
      `${pairLine(t(locale, 'recon.paymentCash'), formatAmount(cashPay, locale))}<BR>`,
    );
  }
  if (cardPay !== 0) {
    paymentRowParts.push(
      `${pairLine(t(locale, 'recon.paymentCard'), formatAmount(cardPay, locale))}<BR>`,
    );
  }

  const vars: Record<string, string> = {
    report_title: t(locale, 'recon.reportTitle'),
    company_line: pairLine(t(locale, 'recon.company'), str(report, 'company')),
    location_line: pairLine(t(locale, 'recon.location'), str(report, 'locationName')),
    tax_id_line: pairLine(t(locale, 'recon.taxId'), str(report, 'revenueTaxId')),
    report_no_line: pairLine(
      t(locale, 'recon.reportNo', { id: str(reconciliation, 'id') }),
      '',
    ).trimEnd(),
    date_line: pairLine(
      t(locale, 'recon.date'),
      formatReconDateTime(str(reconciliation, 'createdAt')),
    ),
    cash_register_line: pairLine(
      t(locale, 'recon.cashRegister'),
      cashRegisterId.trim() || '—',
    ),
    serial_line: wrapPairLine(t(locale, 'recon.serial'), serial.trim() || '—'),
    last_report_line: lastReportLine,
    receipt_from_line: receiptFromLine,
    receipt_to_line: receiptToLine,
    rule: '-'.repeat(RECEIPT_LINE_WIDTH),
    double_rule: '='.repeat(RECEIPT_LINE_WIDTH),
    currency: currencySymbol(currency),
    net_sales_heading: pairLine(
      t(locale, 'recon.netSalesHeading'),
      currencySymbol(currency),
    ),
    sales_line: pairLine(
      countLabel(salesCount, t(locale, 'recon.sales')),
      formatAmount(salesNet, locale),
    ),
    returns_line: pairLine(
      countLabel(-Math.abs(returnsCount), t(locale, 'recon.returns')),
      formatAmount(returnsNet, locale),
    ),
    net_total_line: pairLine(
      t(locale, 'recon.netTotal'),
      formatAmount(netTotal, locale),
    ),
    taxes_line: pairLine(t(locale, 'recon.taxes'), formatAmount(taxTotal, locale)),
    gross_total_line: pairLine(
      t(locale, 'recon.grossTotal'),
      formatAmount(grossTotal, locale),
    ),
    cancelled_heading: t(locale, 'recon.cancelledHeading'),
    cancelled_columns_line: tripleColumnLine(
      t(locale, 'recon.cancelledId'),
      CANCELLED_ID_WIDTH,
      t(locale, 'recon.cancelledReason'),
      t(locale, 'recon.cancelledGross'),
    ),
    cancelled_rows: cancelledRows,
    cash_heading: t(locale, 'recon.cashHeading'),
    cash_balance_old_line: pairLine(
      t(locale, 'recon.cashBalanceOld'),
      formatAmount(cashBalanceOld, locale),
    ),
    cash_gross_line: pairLine(
      t(locale, 'recon.cashGross'),
      formatAmount(cashGross, locale),
    ),
    deposits_line: pairLine(
      countLabel(depositsCount, t(locale, 'recon.deposits')),
      formatAmount(deposits, locale),
    ),
    withdrawals_line: pairLine(
      countLabel(withdrawalsCount, t(locale, 'recon.withdrawals')),
      formatAmount(withdrawals, locale),
    ),
    non_cash_change_line: pairLine(
      t(locale, 'recon.nonCashChange'),
      formatAmount(nonCashChange, locale),
    ),
    tips_line: pairLine(t(locale, 'recon.tips'), formatAmount(tips, locale)),
    cash_balance_line: pairLine(
      t(locale, 'recon.cashBalance'),
      formatAmount(cashBalance, locale),
    ),
    cash_counted_line: pairLine(
      t(locale, 'recon.cashCounted'),
      formatAmount(cashCounted, locale),
    ),
    cash_difference_line: pairLine(
      t(locale, 'recon.cashDifference'),
      formatAmount(cashDifference, locale),
    ),
    cash_balance_new_line: pairLine(
      t(locale, 'recon.cashBalanceNew'),
      formatAmount(cashBalanceNew, locale),
    ),
    tax_breakdown_heading: t(locale, 'recon.taxBreakdownHeading'),
    tax_header_line: `${t(locale, 'recon.taxRate').padEnd(6)}${t(
      locale,
      'recon.net',
    ).padStart(12)}${t(locale, 'recon.tax').padStart(12)}${t(
      locale,
      'recon.gross',
    ).padStart(12)}`,
    tax_rows: taxRowLines,
    tax_total_line: `${t(locale, 'recon.total').padEnd(6)}${formatAmount(
      netTotal,
      locale,
    ).padStart(12)}${formatAmount(taxTotal, locale).padStart(12)}${formatAmount(
      grossTotal,
      locale,
    ).padStart(12)}`,
    payment_breakdown_heading: t(locale, 'recon.paymentBreakdownHeading'),
    payment_rows: paymentRowParts.join(''),
    payment_total_line: pairLine(
      t(locale, 'recon.total'),
      formatAmount(paymentTotal, locale),
    ),
    note_heading: t(locale, 'recon.noteHeading'),
  };

  const s = latestSettings?.settings ?? {};
  const template = resolveTemplate(
    s.reconciliationtemplate,
    DEFAULT_RECONCILIATION_TEMPLATE,
  );

  const parsedLines = parseTemplateLines(template, vars, [], []);
  const renderedLines = parsedLines
    .filter((l) => l.type === 'text')
    .map((l) => formatParsedLineToText(l));

  while (
    renderedLines.length > 0 &&
    renderedLines[renderedLines.length - 1].text.trim() === ''
  ) {
    renderedLines.pop();
  }

  return {
    lines: renderedLines,
    plainText: renderedLines.map((l) => l.text).join('\n'),
    lineWidth: RECEIPT_LINE_WIDTH,
  };
}
