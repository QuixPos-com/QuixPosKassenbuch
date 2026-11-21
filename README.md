# QuixPosKassenbuch

A Tauri v2 desktop application for connecting to a **read-only QuixPOS S3 backup bucket** via QR code, browsing all archived business transactions (`receipt`, `retoure`, `storno`, `invoice`, `deposit`, `withdrawal`, `reconciliation`, `settings`), and rendering receipts & daily reconciliations as **copyable 48-column monospaced text**.

## Download (Current Release)

These links always point to the **latest release** automatically:

- **Windows (x64 Installer):** [Download QuixPosKassenbuch-windows-x64.exe](https://github.com/QuixPos-com/QuixPosKassenbuch/releases/latest/download/QuixPosKassenbuch-windows-x64.exe)
- **macOS (Apple Silicon Disk Image):** [Download QuixPosKassenbuch-macos.dmg](https://github.com/QuixPos-com/QuixPosKassenbuch/releases/latest/download/QuixPosKassenbuch-macos.dmg)
- **All Releases & Release Notes:** [GitHub Releases (Latest)](https://github.com/QuixPos-com/QuixPosKassenbuch/releases/latest)

## Try It with the Demo QR Code

You can test **QuixPosKassenbuch** right away using this **read-only** demo S3 bucket QR code (scan it with your webcam or download the image and load it via **QR-Bild / Datei**):

<img src="docs/screenshots/demoreadkey.png" alt="Demo Read-Only S3 QR Code" width="360" />

## Features

- **QR Code S3 Onboarding**: Scan a read-only S3 QR code with your webcam, load a QR image/JSON file, or paste JSON directly:
  ```json
  {"bucket":"<bucket>","region":"<region>","role":"read-only","accessKeyId":"<key>","secretAccessKey":"<secret>"}
  ```
- **Native Rust SigV4 S3 Client**: Lists (`ListObjectsV2` with pagination) and fetches (`GetObject`) directly from S3 via Tauri IPC without browser CORS issues.
- **Copyable Monospaced Receipt Renderer**: Renders receipts and daily reconciliations (`Tagesabschluss`) in authentic 48-column QuixPOS layout using the latest archived `settings_*.txt` snapshot (company, branch, address, tax ID, custom templates) with one-click **Copy Receipt**, **Save .txt**, and **Print**.
- **KassenSichV TSE & Raw JSON Inspection**: Displays transaction numbers, signature counters, TSS serials, DSFinV-K QR payloads, line items, SumUp card payment details, searchable settings (with secret masking), and raw JSON.

## Screenshots

### 1. S3 QR-Code Connection
![QR Code S3 Connection](docs/screenshots/01-qr-connect.png)

### 2. Monospaced Receipt Preview & TSE Details
![Receipt View](docs/screenshots/02-receipt-view.png)

### 3. Daily Reconciliation (Tagesabschluss) & Linked Receipts
![Reconciliation View](docs/screenshots/03-reconciliation-view.png)

### 4. Archived Settings Inspector
![Settings Inspector](docs/screenshots/04-settings-inspector.png)

## Development

```bash
npm install
npm run tauri dev
```

## Production Build

```bash
npm run tauri build
```

## Creating a New Release

Tag and push a new version (`v1`, `v2`, etc.) — GitHub Actions automatically builds the macOS `.dmg` and Windows `.exe` and publishes them to the release so the **Current Release** download links above stay up to date:

```bash
git tag v2
git push origin v2
```

## Regenerating README Screenshots

```bash
npm run build
node scripts/generate-screenshots.mjs
```
