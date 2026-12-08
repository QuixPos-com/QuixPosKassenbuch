import type { S3QrCredentials } from './types';

export const VAULT_STORAGE_KEY = 'quixpos_kassenbuch_s3_vault_v1';
export const LEGACY_PLAINTEXT_STORAGE_KEY = 'quixpos_kassenbuch_s3_creds_v1';

const VAULT_VERSION = 1;
const KDF_NAME = 'PBKDF2-SHA256';
const KDF_ITERATIONS = 250_000;
const CIPHER_NAME = 'AES-256-GCM';
const MAC_NAME = 'HMAC-SHA256';
const AAD_CONTEXT = 'quixpos-kassenbuch-vault-v1';

export const MIN_PIN_LENGTH = 4;

export interface EncryptedCredentialVault {
  version: number;
  kdf: string;
  iterations: number;
  cipher: string;
  macAlg: string;
  salt: string; // base64 (16 bytes)
  iv: string; // base64 (12 bytes)
  ciphertext: string; // base64 (AES-GCM ciphertext + 16-byte tag)
  signature: string; // base64 (32-byte HMAC-SHA256 over envelope + ciphertext)
  createdAt: string;
}

export class InvalidPinError extends Error {
  constructor(message = 'Invalid PIN or tampered vault data') {
    super(message);
    this.name = 'InvalidPinError';
  }
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function requireWebCrypto(): SubtleCrypto {
  if (typeof globalThis.crypto?.subtle === 'undefined' || typeof globalThis.crypto?.getRandomValues !== 'function') {
    throw new Error(
      'Web Crypto API is unavailable in this context. Please open the app over HTTPS or localhost.',
    );
  }
  return globalThis.crypto.subtle;
}

function buildSigningInput(fields: {
  version: number;
  kdf: string;
  iterations: number;
  cipher: string;
  macAlg: string;
  salt: string;
  iv: string;
  ciphertext: string;
}): Uint8Array {
  const canonical = [
    AAD_CONTEXT,
    String(fields.version),
    fields.kdf,
    String(fields.iterations),
    fields.cipher,
    fields.macAlg,
    fields.salt,
    fields.iv,
    fields.ciphertext,
  ].join('|');
  return textEncoder.encode(canonical);
}

async function deriveKeys(
  pin: string,
  salt: Uint8Array,
  iterations: number,
): Promise<{ encKey: CryptoKey; macKey: CryptoKey }> {
  const subtle = requireWebCrypto();
  const keyMaterial = await subtle.importKey(
    'raw',
    toArrayBuffer(textEncoder.encode(pin)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  // Derive 512 bits: 256-bit AES-GCM key + 256-bit HMAC-SHA256 signing key.
  const bits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    512,
  );

  const derived = new Uint8Array(bits);
  const encKeyBytes = derived.slice(0, 32);
  const macKeyBytes = derived.slice(32, 64);

  const [encKey, macKey] = await Promise.all([
    subtle.importKey('raw', toArrayBuffer(encKeyBytes), { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ]),
    subtle.importKey(
      'raw',
      toArrayBuffer(macKeyBytes),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    ),
  ]);

  return { encKey, macKey };
}

export function validatePin(pin: string): string | null {
  const trimmed = pin.trim();
  if (trimmed.length < MIN_PIN_LENGTH) {
    return `PIN must be at least ${MIN_PIN_LENGTH} characters long.`;
  }
  return null;
}

export async function encryptCredentialsWithPin(
  credentials: S3QrCredentials,
  pin: string,
): Promise<EncryptedCredentialVault> {
  const subtle = requireWebCrypto();
  const normalizedPin = pin.trim();
  if (normalizedPin.length < MIN_PIN_LENGTH) {
    throw new Error(`PIN must be at least ${MIN_PIN_LENGTH} characters long.`);
  }

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const { encKey, macKey } = await deriveKeys(normalizedPin, salt, KDF_ITERATIONS);

  const payloadJson = JSON.stringify({
    bucket: credentials.bucket,
    region: credentials.region,
    role: credentials.role ?? 'read-only',
    accessKeyId: credentials.accessKeyId,
    secretAccessKey: credentials.secretAccessKey,
  });
  const plaintext = textEncoder.encode(payloadJson);

  const cipherBuffer = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(textEncoder.encode(AAD_CONTEXT)),
    },
    encKey,
    toArrayBuffer(plaintext),
  );

  const saltB64 = bytesToBase64(salt);
  const ivB64 = bytesToBase64(iv);
  const ciphertextB64 = bytesToBase64(new Uint8Array(cipherBuffer));

  const signingInput = buildSigningInput({
    version: VAULT_VERSION,
    kdf: KDF_NAME,
    iterations: KDF_ITERATIONS,
    cipher: CIPHER_NAME,
    macAlg: MAC_NAME,
    salt: saltB64,
    iv: ivB64,
    ciphertext: ciphertextB64,
  });

  const sigBuffer = await subtle.sign('HMAC', macKey, toArrayBuffer(signingInput));
  const signatureB64 = bytesToBase64(new Uint8Array(sigBuffer));

  return {
    version: VAULT_VERSION,
    kdf: KDF_NAME,
    iterations: KDF_ITERATIONS,
    cipher: CIPHER_NAME,
    macAlg: MAC_NAME,
    salt: saltB64,
    iv: ivB64,
    ciphertext: ciphertextB64,
    signature: signatureB64,
    createdAt: new Date().toISOString(),
  };
}

export async function decryptCredentialsWithPin(
  vault: EncryptedCredentialVault,
  pin: string,
): Promise<S3QrCredentials> {
  const subtle = requireWebCrypto();
  const normalizedPin = pin.trim();
  if (!normalizedPin) {
    throw new InvalidPinError();
  }

  if (
    vault.version !== VAULT_VERSION ||
    vault.kdf !== KDF_NAME ||
    vault.cipher !== CIPHER_NAME ||
    vault.macAlg !== MAC_NAME ||
    typeof vault.iterations !== 'number' ||
    vault.iterations < 10_000
  ) {
    throw new Error('Unsupported or corrupted credential vault format.');
  }

  let salt: Uint8Array;
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  let storedSignature: Uint8Array;
  try {
    salt = base64ToBytes(vault.salt);
    iv = base64ToBytes(vault.iv);
    ciphertext = base64ToBytes(vault.ciphertext);
    storedSignature = base64ToBytes(vault.signature);
  } catch {
    throw new Error('Corrupted credential vault encoding.');
  }

  const { encKey, macKey } = await deriveKeys(normalizedPin, salt, vault.iterations);

  // 1. Verify HMAC-SHA256 signature before attempting decryption (encrypt-then-MAC).
  const signingInput = buildSigningInput({
    version: vault.version,
    kdf: vault.kdf,
    iterations: vault.iterations,
    cipher: vault.cipher,
    macAlg: vault.macAlg,
    salt: vault.salt,
    iv: vault.iv,
    ciphertext: vault.ciphertext,
  });
  const computedSig = new Uint8Array(
    await subtle.sign('HMAC', macKey, toArrayBuffer(signingInput)),
  );
  if (!constantTimeEqual(computedSig, storedSignature)) {
    throw new InvalidPinError();
  }

  // 2. Decrypt AES-256-GCM payload (also verifies GCM authentication tag + AAD).
  let plaintextBuffer: ArrayBuffer;
  try {
    plaintextBuffer = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(textEncoder.encode(AAD_CONTEXT)),
      },
      encKey,
      toArrayBuffer(ciphertext),
    );
  } catch {
    throw new InvalidPinError();
  }

  let parsed: Partial<S3QrCredentials>;
  try {
    const json = textDecoder.decode(new Uint8Array(plaintextBuffer));
    parsed = JSON.parse(json) as Partial<S3QrCredentials>;
  } catch {
    throw new InvalidPinError('Decrypted vault payload is invalid.');
  }

  if (!parsed?.bucket || !parsed?.region || !parsed?.accessKeyId || !parsed?.secretAccessKey) {
    throw new Error('Decrypted S3 credentials are incomplete.');
  }

  return {
    bucket: parsed.bucket,
    region: parsed.region,
    role: parsed.role,
    accessKeyId: parsed.accessKeyId,
    secretAccessKey: parsed.secretAccessKey,
  };
}

export function loadStoredVault(): EncryptedCredentialVault | null {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EncryptedCredentialVault>;
    if (
      parsed &&
      parsed.version === VAULT_VERSION &&
      typeof parsed.salt === 'string' &&
      typeof parsed.iv === 'string' &&
      typeof parsed.ciphertext === 'string' &&
      typeof parsed.signature === 'string'
    ) {
      return parsed as EncryptedCredentialVault;
    }
    return null;
  } catch (err) {
    console.error('[QuixPosKassenbuch/vault] Failed reading stored vault:', err);
    return null;
  }
}

export function loadLegacyPlaintextCredentials(): S3QrCredentials | null {
  try {
    const raw = localStorage.getItem(LEGACY_PLAINTEXT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<S3QrCredentials>;
    if (parsed?.bucket && parsed?.region && parsed?.accessKeyId && parsed?.secretAccessKey) {
      return parsed as S3QrCredentials;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveCredentialsToVault(
  credentials: S3QrCredentials,
  pin: string,
): Promise<EncryptedCredentialVault> {
  const vault = await encryptCredentialsWithPin(credentials, pin);
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(vault));
  // Ensure any legacy plaintext entry is removed once encrypted vault is persisted.
  try {
    localStorage.removeItem(LEGACY_PLAINTEXT_STORAGE_KEY);
  } catch {
    // ignore
  }
  return vault;
}

export function wipeStoredCredentials(): void {
  try {
    localStorage.removeItem(VAULT_STORAGE_KEY);
    localStorage.removeItem(LEGACY_PLAINTEXT_STORAGE_KEY);
  } catch (err) {
    console.error('[QuixPosKassenbuch/vault] Failed wiping stored credentials:', err);
  }
}
