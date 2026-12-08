import React, { useEffect, useRef, useState } from 'react';
import { InvalidPinError, MIN_PIN_LENGTH } from '../credentialVault';
import type { UiLocale } from '../types';

interface PinSetupModalProps {
  open: boolean;
  locale: UiLocale;
  bucketLabel: string;
  isMigration?: boolean;
  onSaveWithPin: (pin: string) => Promise<void>;
  onSkipOrWipe: () => void;
}

export const PinSetupModal: React.FC<PinSetupModalProps> = ({
  open,
  locale,
  bucketLabel,
  isMigration = false,
  onSaveWithPin,
  onSkipOrWipe,
}) => {
  const de = locale === 'de';
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setPin('');
      setConfirmPin('');
      setError(null);
      setSaving(false);
      return;
    }
    const timer = setTimeout(() => pinInputRef.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmed = pin.trim();
    if (trimmed.length < MIN_PIN_LENGTH) {
      setError(
        de
          ? `Der PIN muss mindestens ${MIN_PIN_LENGTH} Zeichen lang sein.`
          : `PIN must be at least ${MIN_PIN_LENGTH} characters long.`,
      );
      return;
    }
    if (trimmed !== confirmPin.trim()) {
      setError(de ? 'Die beiden PINs stimmen nicht überein.' : 'The two PINs do not match.');
      return;
    }

    setSaving(true);
    try {
      await onSaveWithPin(trimmed);
    } catch (err) {
      console.error('[QuixPosKassenbuch/PinSetupModal] Failed encrypting credentials:', err);
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card pin-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>
              {isMigration
                ? de
                  ? 'Zugangsdaten mit PIN schützen'
                  : 'Protect Saved Keys with a PIN'
                : de
                  ? 'PIN zum Speichern festlegen'
                  : 'Set a PIN to Save Keys'}
            </h2>
            <p className="modal-subtitle">
              {de
                ? 'Ihre S3-Zugangsdaten werden mit diesem PIN lokal verschlüsselt und signiert gespeichert (PBKDF2 + AES-256-GCM + HMAC-SHA256).'
                : 'Your S3 credentials will be encrypted and signed locally with this PIN (PBKDF2 + AES-256-GCM + HMAC-SHA256).'}
            </p>
          </div>
        </div>

        <form className="modal-body" onSubmit={(e) => void handleSubmit(e)}>
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={bucketLabel || 'quixpos-kassenbuch'}
            readOnly
            hidden
            aria-hidden="true"
            tabIndex={-1}
          />
          <div className="pin-bucket-badge">
            <span className="pin-bucket-label">Bucket</span>
            <code className="mono">{bucketLabel}</code>
          </div>

          <label className="pin-field">
            <span>{de ? `Neuer PIN (mind. ${MIN_PIN_LENGTH} Zeichen)` : `New PIN (min. ${MIN_PIN_LENGTH} characters)`}</span>
            <input
              ref={pinInputRef}
              type="password"
              className="pin-input"
              autoComplete="new-password"
              placeholder={de ? 'PIN eingeben…' : 'Enter PIN…'}
              value={pin}
              disabled={saving}
              onChange={(e) => setPin(e.target.value)}
            />
          </label>

          <label className="pin-field">
            <span>{de ? 'PIN bestätigen' : 'Confirm PIN'}</span>
            <input
              type="password"
              className="pin-input"
              autoComplete="new-password"
              placeholder={de ? 'PIN erneut eingeben…' : 'Re-enter PIN…'}
              value={confirmPin}
              disabled={saving}
              onChange={(e) => setConfirmPin(e.target.value)}
            />
          </label>

          {error && <div className="alert-error">{error}</div>}

          <div className="pin-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving}
              onClick={onSkipOrWipe}
            >
              {isMigration
                ? de
                  ? 'Gespeicherte Daten löschen'
                  : 'Wipe Saved Data'
                : de
                  ? 'Nicht speichern (nur diese Sitzung)'
                  : "Don't save (this session only)"}
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={saving || !pin.trim() || !confirmPin.trim()}
            >
              {saving
                ? de
                  ? 'Verschlüssele…'
                  : 'Encrypting…'
                : de
                  ? 'Mit PIN verschlüsselt speichern'
                  : 'Encrypt & Save with PIN'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface PinUnlockStageProps {
  locale: UiLocale;
  vaultCreatedAt?: string;
  onUnlock: (pin: string) => Promise<void>;
  onWipeData: () => void;
}

export const PinUnlockStage: React.FC<PinUnlockStageProps> = ({
  locale,
  vaultCreatedAt,
  onUnlock,
  onWipeData,
}) => {
  const de = locale === 'de';
  const [pin, setPin] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = pin.trim();
    if (!trimmed) return;

    setUnlocking(true);
    setError(null);
    try {
      await onUnlock(trimmed);
    } catch (err) {
      setFailedAttempts((prev) => prev + 1);
      setPin('');
      if (err instanceof InvalidPinError) {
        setError(
          de
            ? 'Falscher PIN. Signaturprüfung oder Entschlüsselung fehlgeschlagen.'
            : 'Incorrect PIN. Signature verification or decryption failed.',
        );
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
      setTimeout(() => inputRef.current?.focus(), 20);
    } finally {
      setUnlocking(false);
    }
  };

  const formattedSavedAt = (() => {
    if (!vaultCreatedAt) return null;
    const d = new Date(vaultCreatedAt);
    if (Number.isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat(de ? 'de-DE' : 'en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(d);
  })();

  return (
    <main className="welcome-stage">
      <div className="welcome-card unlock-card">
        <div className="welcome-icon">🔒</div>
        <h1>{de ? 'Kassenbuch entsperren' : 'Unlock Kassenbuch'}</h1>
        <p>
          {de
            ? 'Geben Sie Ihren PIN ein, um die verschlüsselten und signierten S3-Zugangsdaten zu prüfen und zu entschlüsseln.'
            : 'Enter your PIN to verify and decrypt your locally stored S3 credentials.'}
        </p>

        <form className="unlock-form" onSubmit={(e) => void handleSubmit(e)}>
          <input
            type="text"
            name="username"
            autoComplete="username"
            value="quixpos-kassenbuch"
            readOnly
            hidden
            aria-hidden="true"
            tabIndex={-1}
          />
          <input
            ref={inputRef}
            type="password"
            className="pin-input pin-input-lg"
            autoComplete="current-password"
            placeholder={de ? 'PIN eingeben…' : 'Enter PIN…'}
            value={pin}
            disabled={unlocking}
            onChange={(e) => setPin(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-primary btn-lg unlock-submit-btn"
            disabled={unlocking || !pin.trim()}
          >
            {unlocking
              ? de
                ? 'Prüfe PIN…'
                : 'Verifying PIN…'
              : de
                ? 'Entsperren'
                : 'Unlock'}
          </button>
        </form>

        {error && (
          <div className="alert-error unlock-error">
            {error}
            {failedAttempts > 1 && (
              <div className="unlock-attempts">
                {de ? `Fehlversuche: ${failedAttempts}` : `Failed attempts: ${failedAttempts}`}
              </div>
            )}
          </div>
        )}

        {formattedSavedAt && (
          <div className="unlock-meta">
            {de ? 'Gespeichert am' : 'Saved on'}: {formattedSavedAt}
          </div>
        )}

        <div className="unlock-wipe-section">
          {!confirmWipe ? (
            <button
              type="button"
              className="btn btn-danger-outline btn-sm"
              disabled={unlocking}
              onClick={() => setConfirmWipe(true)}
            >
              {de ? 'PIN vergessen? Gespeicherte Daten löschen' : 'Forgot PIN? Wipe Saved Data'}
            </button>
          ) : (
            <div className="wipe-confirm-box">
              <p className="wipe-confirm-text">
                {de
                  ? 'Alle lokal gespeicherten, verschlüsselten S3-Zugangsdaten unwiderruflich löschen? Sie können danach einen QR-Code neu scannen.'
                  : 'Permanently delete all locally stored encrypted S3 credentials? You can scan a QR code again afterwards.'}
              </p>
              <div className="wipe-confirm-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmWipe(false)}
                >
                  {de ? 'Abbrechen' : 'Cancel'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    setConfirmWipe(false);
                    onWipeData();
                  }}
                >
                  {de ? 'Ja, Daten löschen' : 'Yes, Wipe Data'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
