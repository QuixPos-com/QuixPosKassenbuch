# QuixPosKassenbuch

[![Release QuixPosKassenbuch](https://github.com/QuixPos-com/QuixPosKassenbuch/actions/workflows/release.yml/badge.svg)](https://github.com/QuixPos-com/QuixPosKassenbuch/actions/workflows/release.yml)

A desktop application for connecting to a **read-only QuixPOS S3 backup bucket**, browsing all archived business transaction.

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
- **Native Rust SigV4 S3 Client**
- **KassenSichV TSE & Raw Data Inspection**: Displays transaction numbers, signature counters, TSS serials, DSFinV-K QR payloads, line items, SumUp card payment details.

## Screenshots

### 1. S3 QR-Code Connection
![QR Code S3 Connection](docs/screenshots/01-qr-connect.png)

### 2. Monospaced Receipt Preview & TSE Details
![Receipt View](docs/screenshots/02-receipt-view.png)

### 3. Daily Reconciliation (Tagesabschluss) & Linked Receipts
![Reconciliation View](docs/screenshots/03-reconciliation-view.png)

### 4. Archived Settings Inspector
![Settings Inspector](docs/screenshots/04-settings-inspector.png)
