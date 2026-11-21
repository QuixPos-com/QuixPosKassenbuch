import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { parseS3QrPayload } from '../qrParser';
import type { S3QrCredentials, UiLocale } from '../types';

type TabMode = 'camera' | 'image' | 'paste';

interface QrScannerModalProps {
  open: boolean;
  locale: UiLocale;
  initialCredentials: S3QrCredentials | null;
  onClose: () => void;
  onConnect: (credentials: S3QrCredentials, warning?: string) => Promise<void>;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  locale,
  initialCredentials,
  onClose,
  onConnect,
}) => {
  const [tab, setTab] = useState<TabMode>('camera');
  const [pasteText, setPasteText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const handledScanRef = useRef(false);

  const de = locale === 'de';

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const submitRawPayload = useCallback(
    async (raw: string) => {
      setError(null);
      setConnecting(true);
      try {
        const { credentials, warning } = parseS3QrPayload(raw);
        stopCamera();
        await onConnect(credentials, warning);
        onClose();
      } catch (err) {
        console.error('[QuixPosKassenbuch/QrScannerModal] Connect failed:', err);
        setError(err instanceof Error ? err.message : String(err));
        handledScanRef.current = false;
      } finally {
        setConnecting(false);
      }
    },
    [onClose, onConnect, stopCamera],
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      setError(null);
      setStatusMessage(null);
      handledScanRef.current = false;
      return;
    }
    if (initialCredentials) {
      setPasteText(
        JSON.stringify(
          {
            bucket: initialCredentials.bucket,
            region: initialCredentials.region,
            role: initialCredentials.role ?? 'read-only',
            accessKeyId: initialCredentials.accessKeyId,
            secretAccessKey: initialCredentials.secretAccessKey,
          },
          null,
          2,
        ),
      );
    }
  }, [open, initialCredentials, stopCamera]);

  useEffect(() => {
    if (!open || tab !== 'camera') {
      stopCamera();
      return;
    }

    let cancelled = false;
    handledScanRef.current = false;
    setError(null);
    setStatusMessage(de ? 'Kamera wird gestartet…' : 'Starting camera…');

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        const msg = de
          ? 'Kamera-API nicht verfügbar. Nutzen Sie "QR-Bild laden" oder "JSON einfügen".'
          : 'Camera API not available. Use "Load QR Image" or "Paste JSON".';
        console.error('[QuixPosKassenbuch/QrScannerModal] mediaDevices.getUserMedia unavailable');
        setError(msg);
        setStatusMessage(null);
        return;
      }

      try {
        const constraints: MediaStreamConstraints = {
          audio: false,
          video: selectedCameraId
            ? { deviceId: { exact: selectedCameraId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const devices = await navigator.mediaDevices.enumerateDevices().catch((e) => {
          console.error('[QuixPosKassenbuch/QrScannerModal] enumerateDevices failed:', e);
          return [];
        });
        if (!cancelled) {
          const videoDevices = devices.filter((d) => d.kind === 'videoinput');
          setCameras(videoDevices);
          if (!selectedCameraId && videoDevices.length > 0) {
            const activeTrack = stream.getVideoTracks()[0];
            const activeId = activeTrack?.getSettings?.().deviceId;
            if (activeId) {
              setSelectedCameraId(activeId);
            }
          }
        }

        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        if (cancelled) return;

        setCameraActive(true);
        setStatusMessage(
          de
            ? 'Halten Sie den Read-Only S3 QR-Code vor die Kamera…'
            : 'Hold the read-only S3 QR code in front of the camera…',
        );

        const scanFrame = () => {
          if (cancelled || handledScanRef.current) return;
          const vid = videoRef.current;
          const canvas = canvasRef.current;
          if (vid && canvas && vid.readyState === vid.HAVE_ENOUGH_DATA && vid.videoWidth > 0) {
            canvas.width = vid.videoWidth;
            canvas.height = vid.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'attemptBoth',
              });
              if (decoded?.data) {
                handledScanRef.current = true;
                setStatusMessage(
                  de ? 'QR-Code erkannt, verbinde mit S3…' : 'QR code detected, connecting to S3…',
                );
                void submitRawPayload(decoded.data);
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };
        rafRef.current = requestAnimationFrame(scanFrame);
      } catch (err) {
        if (cancelled) return;
        console.error('[QuixPosKassenbuch/QrScannerModal] Camera error:', err);
        setStatusMessage(null);
        setError(
          de
            ? `Kamera konnte nicht geöffnet werden (${err instanceof Error ? err.message : String(err)}). Nutzen Sie alternativ "QR-Bild laden" oder "JSON einfügen".`
            : `Could not open camera (${err instanceof Error ? err.message : String(err)}). You can use "Load QR Image" or "Paste JSON" instead.`,
        );
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, tab, selectedCameraId, de, stopCamera, submitRawPayload]);

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setStatusMessage(null);

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json') || lower.endsWith('.txt') || file.type.startsWith('text/')) {
      try {
        const text = await file.text();
        await submitRawPayload(text);
      } catch (err) {
        console.error('[QuixPosKassenbuch/QrScannerModal] Failed reading text file:', err);
        setError(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    try {
      const bitmapUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = async () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            throw new Error('Canvas 2D-Kontext nicht verfügbar.');
          }
          ctx.drawImage(img, 0, 0);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'attemptBoth',
          });
          if (!decoded?.data) {
            const noQrErr = new Error(
              de
                ? 'In diesem Bild wurde kein lesbarer QR-Code gefunden.'
                : 'No readable QR code was found in this image.',
            );
            console.error('[QuixPosKassenbuch/QrScannerModal] jsQR returned null for image:', file.name);
            setError(noQrErr.message);
            return;
          }
          await submitRawPayload(decoded.data);
        } catch (err) {
          console.error('[QuixPosKassenbuch/QrScannerModal] Image decode error:', err);
          setError(err instanceof Error ? err.message : String(err));
        } finally {
          URL.revokeObjectURL(bitmapUrl);
        }
      };
      img.onerror = (ev) => {
        URL.revokeObjectURL(bitmapUrl);
        console.error('[QuixPosKassenbuch/QrScannerModal] Image load error:', ev);
        setError(
          de
            ? 'Bilddatei konnte nicht geladen werden.'
            : 'Image file could not be loaded.',
        );
      };
      img.src = bitmapUrl;
    } catch (err) {
      console.error('[QuixPosKassenbuch/QrScannerModal] File handling error:', err);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>{de ? 'S3-Bucket per QR-Code verbinden' : 'Connect S3 Bucket via QR Code'}</h2>
            <p className="modal-subtitle">
              {de
                ? 'Scannen Sie den Read-Only S3 QR-Code, laden Sie ein QR-Bild oder fügen Sie das JSON ein.'
                : 'Scan the read-only S3 QR code, load a QR image, or paste the JSON payload.'}
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-tabs">
          <button
            className={`tab-btn ${tab === 'camera' ? 'active' : ''}`}
            onClick={() => setTab('camera')}
          >
            {de ? 'Kamera scannen' : 'Scan Camera'}
          </button>
          <button
            className={`tab-btn ${tab === 'image' ? 'active' : ''}`}
            onClick={() => setTab('image')}
          >
            {de ? 'QR-Bild / Datei' : 'QR Image / File'}
          </button>
          <button
            className={`tab-btn ${tab === 'paste' ? 'active' : ''}`}
            onClick={() => setTab('paste')}
          >
            {de ? 'JSON einfügen' : 'Paste JSON'}
          </button>
        </div>

        <div className="modal-body">
          {tab === 'camera' && (
            <div className="camera-panel">
              {cameras.length > 1 && (
                <div className="camera-picker">
                  <label htmlFor="camera-select">{de ? 'Kamera:' : 'Camera:'}</label>
                  <select
                    id="camera-select"
                    value={selectedCameraId}
                    onChange={(e) => setSelectedCameraId(e.target.value)}
                  >
                    {cameras.map((cam, idx) => (
                      <option key={cam.deviceId} value={cam.deviceId}>
                        {cam.label || `${de ? 'Kamera' : 'Camera'} ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="camera-viewport">
                <video ref={videoRef} playsInline muted className="camera-video" />
                <canvas ref={canvasRef} style={{ display: 'none' }} />
                {cameraActive && (
                  <div className="scan-reticle">
                    <div className="scan-corner tl" />
                    <div className="scan-corner tr" />
                    <div className="scan-corner bl" />
                    <div className="scan-corner br" />
                  </div>
                )}
              </div>
              {statusMessage && <div className="status-hint">{statusMessage}</div>}
            </div>
          )}

          {tab === 'image' && (
            <label
              className="dropzone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0] ?? null;
                void handleFileSelected(file);
              }}
            >
              <input
                type="file"
                accept="image/*,.json,.txt"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  void handleFileSelected(file);
                  e.target.value = '';
                }}
              />
              <div className="dropzone-title">
                {de ? 'QR-Bild (PNG/JPG) oder JSON-Datei hier ablegen' : 'Drop QR image (PNG/JPG) or JSON file here'}
              </div>
              <div className="dropzone-sub">
                {de ? 'oder klicken, um eine Datei auszuwählen' : 'or click to browse a file'}
              </div>
            </label>
          )}

          {tab === 'paste' && (
            <div className="paste-panel">
              <textarea
                className="json-textarea"
                rows={7}
                spellCheck={false}
                placeholder='{"bucket":"<bucket>","region":"eu-central-1","role":"read-only","accessKeyId":"AKIA...","secretAccessKey":"..."}'
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <div className="paste-actions">
                <button
                  className="btn btn-primary"
                  disabled={connecting || !pasteText.trim()}
                  onClick={() => void submitRawPayload(pasteText)}
                >
                  {connecting
                    ? de
                      ? 'Verbinde…'
                      : 'Connecting…'
                    : de
                      ? 'Mit S3 verbinden'
                      : 'Connect to S3'}
                </button>
              </div>
            </div>
          )}

          {error && <div className="alert-error">{error}</div>}

          <div className="format-hint">
            <span>{de ? 'Erwartetes QR-Format:' : 'Expected QR format:'}</span>
            <code>
              {`{"bucket":"<bucket>","region":"<region>","role":"read-only","accessKeyId":"<key>","secretAccessKey":"<secret>"}`}
            </code>
          </div>
        </div>
      </div>
    </div>
  );
};
