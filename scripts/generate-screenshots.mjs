/**
 * Generates README screenshots of QuixPosKassenbuch using synthetic dummy data.
 * Serves the built `dist/` bundle locally and injects a mock Tauri IPC bridge.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const outDir = path.join(projectRoot, 'docs', 'screenshots');

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright-core'));
} catch {
  // Fallback to sibling Pos420 playwright-core when run without installing playwright locally
  ({ chromium } = require(path.resolve(projectRoot, '../Pos420/node_modules/playwright-core')));
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let filePath = path.join(rootDir, reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

// Synthetic demo data (no real credentials or customer data)
const DUMMY_CREDS = {
  bucket: 'quixpos-demo-backup',
  region: 'eu-central-1',
  role: 'read-only',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};

const DUMMY_TSE_DEVICE = {
  source: 'epson-tse',
  serial: '9B4F2C8E10A7D3F56E21B8C904A17E3D55C80F12A94B63D1E70C28F4A1B9D302',
  algorithm: 'ecdsa-plain-SHA384',
  publicKey: 'BPoDemoPublicKeyBase64ExampleNotARealKey0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ==',
  timeFormat: 'unixTime',
  signingTimeFormat: 'unixTime',
};

const DUMMY_OBJECTS_CONTENT = {
  'receipt_20261121T142218410Z.txt': JSON.stringify(
    {
      schemaVersion: 1,
      type: 'receipt',
      backedUpAt: '2026-11-21T14:22:19.012Z',
      cashRegisterId: 'KASSE-01-BERLIN',
      company: 'Musterbäckerei & Café GmbH',
      locationName: 'Filiale Mitte',
      receipt: {
        id: '2026-0418',
        status: 'paid',
        currency: 'EUR',
        total: 24.4,
        createdAt: '2026-11-21T14:21:40.000Z',
        completedAt: '2026-11-21T14:22:18.000Z',
        paymentMethod: 'card',
        customerNumber: 'KD-1042',
        lines: [
          { id: 'l1', name: 'Cappuccino Groß', qty: 2, price: 4.5, taxRate: 19 },
          { id: 'l2', name: 'Sauerteigbrot 750g', qty: 1, price: 5.8, taxRate: 7 },
          { id: 'l3', name: 'Buttercroissant', qty: 3, price: 2.2, taxRate: 7 },
          { id: 'l4', name: 'Käsekuchen Stück', qty: 1, price: 4.0, rebatePct: 25, taxRate: 7 },
        ],
        tseTransactionNumber: 1842,
        tseStart: { logTime: '2026-11-21T14:21:41Z', signatureCounter: 3683 },
        tseFinish: { logTime: '2026-11-21T14:22:18Z', signatureCounter: 3684 },
      },
      tse: {
        transactionNumber: 1842,
        start: { logTime: '2026-11-21T14:21:41Z', signatureCounter: 3683 },
        finish: { logTime: '2026-11-21T14:22:18Z', signatureCounter: 3684 },
        qrString:
          'V0;KASSE-01-BERLIN;Kassenbeleg-V1;Beleg^9.00_15.40_0.00_0.00_0.00^0.00:Bar_24.40:Unbar;1842;3684;2026-11-21T14:21:41.000Z;2026-11-21T14:22:18.000Z;ecdsa-plain-SHA384;unixTime;MEUCIQDemoSigExample001==;BPoDemoPublicKeyBase64Example==',
        device: DUMMY_TSE_DEVICE,
      },
      sumupTransaction: {
        transactionCode: 'TDE9X4K2M8',
        cardType: 'VISA',
        cardLast4: '4821',
        entryMode: 'CONTACTLESS',
        amount: 24.4,
        currency: 'EUR',
        status: 'SUCCESSFUL',
      },
    },
    null,
    2,
  ),

  'receipt_20261121T131504200Z.txt': JSON.stringify(
    {
      schemaVersion: 1,
      type: 'receipt',
      backedUpAt: '2026-11-21T13:15:05.000Z',
      cashRegisterId: 'KASSE-01-BERLIN',
      company: 'Musterbäckerei & Café GmbH',
      locationName: 'Filiale Mitte',
      receipt: {
        id: '2026-0417',
        status: 'paid',
        currency: 'EUR',
        total: 11.6,
        createdAt: '2026-11-21T13:14:30.000Z',
        completedAt: '2026-11-21T13:15:04.000Z',
        paymentMethod: 'cash',
        cashGiven: 20.0,
        cashChange: 8.4,
        lines: [
          { id: 'l1', name: 'Espresso Doppio', qty: 2, price: 3.4, taxRate: 19 },
          { id: 'l2', name: 'Laugenbrezel', qty: 3, price: 1.6, taxRate: 7 },
        ],
        tseTransactionNumber: 1841,
      },
      tse: {
        transactionNumber: 1841,
        finish: { logTime: '2026-11-21T13:15:04Z', signatureCounter: 3682 },
        qrString:
          'V0;KASSE-01-BERLIN;Kassenbeleg-V1;Beleg^6.80_4.80_0.00_0.00_0.00^11.60:Bar;1841;3682;2026-11-21T13:14:30.000Z;2026-11-21T13:15:04.000Z;ecdsa-plain-SHA384;unixTime;MEUCIQDemoSigExample002==;BPoDemoPublicKeyBase64Example==',
        device: DUMMY_TSE_DEVICE,
      },
    },
    null,
    2,
  ),

  'retoure_20261121T124810500Z.txt': JSON.stringify(
    {
      schemaVersion: 1,
      type: 'retoure',
      backedUpAt: '2026-11-21T12:48:11.000Z',
      cashRegisterId: 'KASSE-01-BERLIN',
      company: 'Musterbäckerei & Café GmbH',
      locationName: 'Filiale Mitte',
      receipt: {
        id: '2026-0416',
        status: 'paid',
        currency: 'EUR',
        total: -5.8,
        returnOf: '2026-0412',
        createdAt: '2026-11-21T12:48:00.000Z',
        completedAt: '2026-11-21T12:48:10.000Z',
        paymentMethod: 'cash',
        lines: [{ id: 'l1', name: 'Sauerteigbrot 750g', qty: -1, price: 5.8, taxRate: 7 }],
        tseTransactionNumber: 1840,
      },
      tse: {
        transactionNumber: 1840,
        finish: { logTime: '2026-11-21T12:48:10Z', signatureCounter: 3680 },
        device: DUMMY_TSE_DEVICE,
      },
    },
    null,
    2,
  ),

  'storno_20261121T113209000Z.txt': JSON.stringify(
    {
      schemaVersion: 1,
      type: 'storno',
      backedUpAt: '2026-11-21T11:32:09.500Z',
      reason: 'Fehleingabe Menge',
      cashRegisterId: 'KASSE-01-BERLIN',
      company: 'Musterbäckerei & Café GmbH',
      locationName: 'Filiale Mitte',
      receipt: {
        id: '2026-0415',
        status: 'cancelled',
        currency: 'EUR',
        total: 45.0,
        createdAt: '2026-11-21T11:31:50.000Z',
        completedAt: '2026-11-21T11:32:09.000Z',
        paymentMethod: 'cash',
        lines: [{ id: 'l1', name: 'Cappuccino Groß', qty: 10, price: 4.5, taxRate: 19 }],
        tseTransactionNumber: 1839,
      },
      tse: {
        transactionNumber: 1839,
        finish: { logTime: '2026-11-21T11:32:09Z', signatureCounter: 3678 },
        device: DUMMY_TSE_DEVICE,
      },
    },
    null,
    2,
  ),

  'invoice_20261121T100511000Z.txt': JSON.stringify(
    {
      schemaVersion: 1,
      type: 'invoice',
      backedUpAt: '2026-11-21T10:05:11.800Z',
      cashRegisterId: 'KASSE-01-BERLIN',
      company: 'Musterbäckerei & Café GmbH',
      locationName: 'Filiale Mitte',
      receipt: {
        id: '2026-0414',
        status: 'paid',
        currency: 'EUR',
        total: 84.0,
        paymentMethod: 'invoice',
        customerNumber: 'KD-2088',
        externalOrderNumber: 'AUF-2026-904',
        createdAt: '2026-11-21T10:04:40.000Z',
        completedAt: '2026-11-21T10:05:11.000Z',
        lines: [
          { id: 'l1', name: 'Catering Brötchenplatte (20 Stk)', qty: 2, price: 32.0, taxRate: 7 },
          { id: 'l2', name: 'Thermoskanne Filterkaffee', qty: 2, price: 10.0, taxRate: 19 },
        ],
        tseTransactionNumber: 1838,
      },
      tse: {
        transactionNumber: 1838,
        finish: { logTime: '2026-11-21T10:05:11Z', signatureCounter: 3676 },
        device: DUMMY_TSE_DEVICE,
      },
    },
    null,
    2,
  ),

  'reconciliation_20261120T201500000Z.txt': JSON.stringify(
    {
      schemaVersion: 1,
      type: 'reconciliation',
      backedUpAt: '2026-11-20T20:15:01.000Z',
      reconciliation: {
        id: '42',
        createdAt: '2026-11-20T20:15:00.000Z',
      },
      report: {
        reconciliation: { id: '42', createdAt: '2026-11-20T20:15:00.000Z' },
        previousReconciliation: { id: '41', createdAt: '2026-11-19T20:10:00.000Z' },
        company: 'Musterbäckerei & Café GmbH',
        locationName: 'Filiale Mitte',
        revenueTaxId: 'DE 294 810 375',
        currency: 'EUR',
        cashRegisterId: 'KASSE-01-BERLIN',
        serial: DUMMY_TSE_DEVICE.serial,
        firstReceipt: { id: '2026-0381', completedAt: '2026-11-20T07:12:00.000Z' },
        lastReceipt: { id: '2026-0413', completedAt: '2026-11-20T19:48:00.000Z' },
        salesCount: 31,
        salesNet: 412.64,
        returnsCount: 1,
        returnsNet: -5.42,
        netTotal: 407.22,
        taxTotal: 44.38,
        grossTotal: 451.6,
        cancelled: [
          { id: '2026-0399', reason: 'Kunde abgebrochen', gross: 14.5 },
        ],
        cashBalanceOld: 250.0,
        cashGross: 186.4,
        deposits: 50.0,
        depositsCount: 1,
        withdrawals: -100.0,
        withdrawalsCount: 1,
        nonCashChange: 0,
        tips: 0,
        cashBalance: 386.4,
        cashCounted: 386.4,
        cashDifference: 0,
        cashBalanceNew: 386.4,
        taxRows: [
          { rate: 7, net: 268.22, tax: 18.78, gross: 287.0 },
          { rate: 19, net: 138.32, tax: 26.28, gross: 164.6 },
        ],
        paymentTotals: {
          cash: 186.4,
          card: 265.2,
        },
        paymentTotal: 451.6,
      },
      tse: { device: DUMMY_TSE_DEVICE },
      receipts: [
        {
          id: '2026-0413',
          status: 'paid',
          currency: 'EUR',
          total: 18.9,
          paymentMethod: 'card',
          completedAt: '2026-11-20T19:48:00.000Z',
          lines: [
            { id: 'r1', name: 'Vollkornbrot', qty: 2, price: 4.95, taxRate: 7 },
            { id: 'r2', name: 'Flat White', qty: 2, price: 4.5, taxRate: 19 },
          ],
          tseTransactionNumber: 1837,
        },
        {
          id: '2026-0412',
          status: 'paid',
          currency: 'EUR',
          total: 12.4,
          paymentMethod: 'cash',
          cashGiven: 20.0,
          cashChange: 7.6,
          completedAt: '2026-11-20T18:20:00.000Z',
          lines: [
            { id: 'r3', name: 'Sauerteigbrot 750g', qty: 1, price: 5.8, taxRate: 7 },
            { id: 'r4', name: 'Apfelstrudel', qty: 2, price: 3.3, taxRate: 7 },
          ],
          tseTransactionNumber: 1836,
        },
        {
          id: '2026-0399',
          status: 'cancelled',
          currency: 'EUR',
          total: 14.5,
          paymentMethod: 'cash',
          completedAt: '2026-11-20T15:02:00.000Z',
          lines: [{ id: 'r5', name: 'Frühstücks-Set', qty: 1, price: 14.5, taxRate: 19 }],
          tseTransactionNumber: 1824,
        },
      ],
    },
    null,
    2,
  ),

  'settings_20261121T080000000Z.txt': JSON.stringify(
    {
      schemaVersion: 1,
      type: 'settings',
      backedUpAt: '2026-11-21T08:00:00.000Z',
      source: 'settings-screen',
      settings: {
        address: 'Friedrichstraße 124',
        city: 'Berlin',
        company: 'Musterbäckerei & Café GmbH',
        currency: 'EUR',
        dbversion: '1',
        language: 'de',
        locationname: 'Filiale Mitte',
        printertype: 'epson-ble',
        revenuetaxid: 'DE 294 810 375',
        s3accesskey: 'AKIAIOSFODNN7EXAMPLE',
        s3bucket: 'quixpos-demo-backup',
        s3region: 'eu-central-1',
        s3secretkey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        sumupapikey: 'sup_sk_demo_example_masked_value',
        tsecashregisterid: 'KASSE-01-BERLIN',
        tseprovider: 'epson-tse',
        zip: '10117',
      },
    },
    null,
    2,
  ),
};

const DUMMY_LIST_RESPONSE = {
  bucket: DUMMY_CREDS.bucket,
  prefix: '',
  effectiveRegion: DUMMY_CREDS.region,
  objects: [
    {
      key: 'receipt_20261121T142218410Z.txt',
      lastModified: '2026-11-21T14:22:19.000Z',
      size: Buffer.byteLength(DUMMY_OBJECTS_CONTENT['receipt_20261121T142218410Z.txt']),
      etag: 'demo01',
    },
    {
      key: 'receipt_20261121T131504200Z.txt',
      lastModified: '2026-11-21T13:15:05.000Z',
      size: Buffer.byteLength(DUMMY_OBJECTS_CONTENT['receipt_20261121T131504200Z.txt']),
      etag: 'demo02',
    },
    {
      key: 'retoure_20261121T124810500Z.txt',
      lastModified: '2026-11-21T12:48:11.000Z',
      size: Buffer.byteLength(DUMMY_OBJECTS_CONTENT['retoure_20261121T124810500Z.txt']),
      etag: 'demo03',
    },
    {
      key: 'storno_20261121T113209000Z.txt',
      lastModified: '2026-11-21T11:32:09.000Z',
      size: Buffer.byteLength(DUMMY_OBJECTS_CONTENT['storno_20261121T113209000Z.txt']),
      etag: 'demo04',
    },
    {
      key: 'invoice_20261121T100511000Z.txt',
      lastModified: '2026-11-21T10:05:11.000Z',
      size: Buffer.byteLength(DUMMY_OBJECTS_CONTENT['invoice_20261121T100511000Z.txt']),
      etag: 'demo05',
    },
    {
      key: 'settings_20261121T080000000Z.txt',
      lastModified: '2026-11-21T08:00:00.000Z',
      size: Buffer.byteLength(DUMMY_OBJECTS_CONTENT['settings_20261121T080000000Z.txt']),
      etag: 'demo06',
    },
    {
      key: 'reconciliation_20261120T201500000Z.txt',
      lastModified: '2026-11-20T20:15:01.000Z',
      size: Buffer.byteLength(DUMMY_OBJECTS_CONTENT['reconciliation_20261120T201500000Z.txt']),
      etag: 'demo07',
    },
  ],
};

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function main() {
  if (!fs.existsSync(distDir)) {
    throw new Error(`dist/ not found at ${distDir}. Run "npm run build" first.`);
  }
  fs.mkdirSync(outDir, { recursive: true });

  const { server, url } = await startStaticServer(distDir);
  const browser = await chromium.launch({
    executablePath: findBrowserExecutable(),
    headless: true,
  });

  try {
    // 1) Welcome + QR Connect Modal (Paste JSON tab)
    {
      const context = await browser.newContext({
        viewport: { width: 1320, height: 840 },
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /S3 QR-Code scannen/i }).click();
      await page.getByRole('button', { name: /JSON einfügen/i }).click();
      await page.fill('textarea.json-textarea', JSON.stringify(DUMMY_CREDS, null, 2));
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(outDir, '01-qr-connect.png') });
      await context.close();
    }

    // 2-4) Connected Kassenbuch views with mock Tauri IPC
    {
      const context = await browser.newContext({
        viewport: { width: 1360, height: 860 },
        deviceScaleFactor: 2,
      });
      await context.addInitScript(
        ({ creds, listRes, contentMap }) => {
          localStorage.setItem('quixpos_kassenbuch_s3_creds_v1', JSON.stringify(creds));
          localStorage.setItem('quixpos_kassenbuch_locale_v1', 'de');
          window.isTauri = true;
          window.__TAURI_INTERNALS__ = {
            invoke: async (cmd, args) => {
              if (cmd === 's3_list_objects') {
                return listRes;
              }
              if (cmd === 's3_get_object') {
                const key = args?.key;
                const content = contentMap[key];
                if (content === undefined) {
                  throw `Key not found in demo store: ${key}`;
                }
                return {
                  key,
                  content,
                  contentType: 'text/plain; charset=utf-8',
                  size: content.length,
                };
              }
              throw `Unhandled mock command: ${cmd}`;
            },
          };
        },
        {
          creds: DUMMY_CREDS,
          listRes: DUMMY_LIST_RESPONSE,
          contentMap: DUMMY_OBJECTS_CONTENT,
        },
      );

      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'networkidle' });

      // Wait until the monospaced receipt has rendered with store info from settings
      await page.waitForSelector('.receipt-mono');
      await page.waitForFunction(
        () => document.querySelector('.receipt-mono')?.textContent?.includes('Friedrichstraße 124'),
        { timeout: 5000 },
      );
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(outDir, '02-receipt-view.png') });

      // 3) Daily Reconciliation view
      await page.getByText('reconciliation_20261120T201500000Z.txt').click();
      await page.waitForFunction(
        () => document.querySelector('.receipt-mono')?.textContent?.includes('TAGESABSCHLUSS'),
        { timeout: 5000 },
      );
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(outDir, '03-reconciliation-view.png') });

      // 4) Settings Inspector view
      await page.getByText('settings_20261121T080000000Z.txt').click();
      await page.waitForSelector('.settings-inspector');
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(outDir, '04-settings-inspector.png') });

      await context.close();
    }

    console.log('Generated screenshots in:', outDir);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[generate-screenshots] Failed:', err);
  process.exit(1);
});
