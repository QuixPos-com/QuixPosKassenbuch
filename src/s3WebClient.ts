import { extractTimestampFromKey, parseDocTimestampMs } from './qrParser';
import type {
  S3ListResponse,
  S3ObjectContent,
  S3ObjectSummary,
  S3QrCredentials,
} from './types';

const PRESIGN_EXPIRES_SECONDS = '300';
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';

export interface NormalizedTarget {
  bucket: string;
  prefix: string;
  region: string;
}

export interface ParsedListPage {
  objects: S3ObjectSummary[];
  isTruncated: boolean;
  nextContinuationToken: string | null;
}

// Cache discovered effective regions per bucket to avoid repeating 301/400 redirects.
const effectiveRegionCache = new Map<string, string>();

const textEncoder = new TextEncoder();

export function normalizeTarget(creds: S3QrCredentials): NormalizedTarget {
  const raw = creds.bucket.trim();
  if (!raw) {
    throw new Error('S3 bucket name is empty');
  }

  let stripped = raw;
  if (stripped.startsWith('s3://') || stripped.startsWith('S3://')) {
    stripped = stripped.slice(5);
  }
  stripped = stripped.replace(/^\/+|\/+$/g, '');

  const slashIdx = stripped.indexOf('/');
  let bucket: string;
  let prefix = '';
  if (slashIdx >= 0) {
    bucket = stripped.slice(0, slashIdx).trim();
    const rest = stripped.slice(slashIdx + 1).replace(/^\/+|\/+$/g, '');
    prefix = rest ? `${rest}/` : '';
  } else {
    bucket = stripped.trim();
  }

  if (!bucket) {
    throw new Error(`Invalid S3 bucket value: '${raw}'`);
  }

  const region = creds.region.trim() || 'eu-central-1';

  if (!creds.accessKeyId.trim()) {
    throw new Error('S3 accessKeyId is empty');
  }
  if (!creds.secretAccessKey.trim()) {
    throw new Error('S3 secretAccessKey is empty');
  }

  return { bucket, prefix, region };
}

export function rfc3986Encode(input: string): string {
  const bytes = textEncoder.encode(input);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    const isUnreserved =
      (b >= 0x41 && b <= 0x5a) || // A-Z
      (b >= 0x61 && b <= 0x7a) || // a-z
      (b >= 0x30 && b <= 0x39) || // 0-9
      b === 0x2d || // -
      b === 0x5f || // _
      b === 0x2e || // .
      b === 0x7e; // ~
    if (isUnreserved) {
      out += String.fromCharCode(b);
    } else {
      out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

export function encodeS3KeyUri(key: string): string {
  if (!key) return '/';
  return `/${key.split('/').map(rfc3986Encode).join('/')}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

// Pure-JS FIPS 180-4 SHA-256 fallback for non-secure HTTP contexts where crypto.subtle is unavailable.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Sync(data: Uint8Array): Uint8Array {
  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function hmacSha256Sync(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  const k = key.length > blockSize ? sha256Sync(key) : key;
  const keyBlock = new Uint8Array(blockSize);
  keyBlock.set(k);

  const oKeyPad = new Uint8Array(blockSize + 32);
  const iKeyPad = new Uint8Array(blockSize + data.length);
  for (let i = 0; i < blockSize; i += 1) {
    oKeyPad[i] = keyBlock[i] ^ 0x5c;
    iKeyPad[i] = keyBlock[i] ^ 0x36;
  }
  iKeyPad.set(data, blockSize);
  const innerHash = sha256Sync(iKeyPad);
  oKeyPad.set(innerHash, blockSize);
  return sha256Sync(oKeyPad);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto?.subtle !== 'undefined') {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', toArrayBuffer(data));
    return bytesToHex(new Uint8Array(digest));
  }
  return bytesToHex(sha256Sync(data));
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (typeof globalThis.crypto?.subtle !== 'undefined') {
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      'raw',
      toArrayBuffer(key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sig = await globalThis.crypto.subtle.sign('HMAC', cryptoKey, toArrayBuffer(data));
    return new Uint8Array(sig);
  }
  return hmacSha256Sync(key, data);
}

function formatAmzDate(now: Date): { amzDate: string; dateStamp: string } {
  const yyyy = String(now.getUTCFullYear()).padStart(4, '0');
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const mi = String(now.getUTCMinutes()).padStart(2, '0');
  const ss = String(now.getUTCSeconds()).padStart(2, '0');
  const dateStamp = `${yyyy}${mm}${dd}`;
  return { amzDate: `${dateStamp}T${hh}${mi}${ss}Z`, dateStamp };
}

function s3Host(bucket: string, region: string): string {
  return `${bucket}.s3.${region}.amazonaws.com`;
}

/**
 * Builds an AWS SigV4 query-string presigned GET URL.
 * Using query-string signing avoids custom request headers (Authorization / x-amz-*)
 * so browsers treat GET requests as CORS simple requests with zero OPTIONS preflight.
 */
export async function buildPresignedGetUrl(
  host: string,
  region: string,
  accessKeyId: string,
  secretAccessKey: string,
  canonicalUri: string,
  queryParams: Array<[string, string]>,
  now: Date = new Date(),
): Promise<string> {
  const { amzDate, dateStamp } = formatAmzDate(now);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const signedHeaders = 'host';

  const allParams: Array<[string, string]> = [
    ...queryParams,
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${accessKeyId.trim()}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', PRESIGN_EXPIRES_SECONDS],
    ['X-Amz-SignedHeaders', signedHeaders],
  ];

  const encodedParams = allParams
    .map(([k, v]): [string, string] => [rfc3986Encode(k), rfc3986Encode(v)])
    .sort((a, b) => {
      if (a[0] < b[0]) return -1;
      if (a[0] > b[0]) return 1;
      if (a[1] < b[1]) return -1;
      if (a[1] > b[1]) return 1;
      return 0;
    });

  const canonicalQuery = encodedParams.map(([k, v]) => `${k}=${v}`).join('&');
  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    UNSIGNED_PAYLOAD,
  ].join('\n');

  const canonicalRequestHash = await sha256Hex(textEncoder.encode(canonicalRequest));
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    canonicalRequestHash,
  ].join('\n');

  const kDate = await hmacSha256(
    textEncoder.encode(`AWS4${secretAccessKey.trim()}`),
    textEncoder.encode(dateStamp),
  );
  const kRegion = await hmacSha256(kDate, textEncoder.encode(region));
  const kService = await hmacSha256(kRegion, textEncoder.encode('s3'));
  const kSigning = await hmacSha256(kService, textEncoder.encode('aws4_request'));
  const signature = bytesToHex(await hmacSha256(kSigning, textEncoder.encode(stringToSign)));

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

function unescapeXml(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (full, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isFinite(code) ? String.fromCodePoint(code) : full;
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isFinite(code) ? String.fromCodePoint(code) : full;
        }
        return full;
      }
    }
  });
}

function extractXmlTag(xml: string, tag: string): string | null {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const start = xml.indexOf(open);
  if (start < 0) return null;
  const contentStart = start + open.length;
  const end = xml.indexOf(close, contentStart);
  if (end < 0) return null;
  return unescapeXml(xml.slice(contentStart, end));
}

export function formatS3Error(status: number, body: string): string {
  const code = extractXmlTag(body, 'Code') ?? '';
  const message = extractXmlTag(body, 'Message') ?? '';
  if (code || message) {
    return `S3 HTTP ${status} (${code}): ${message}`;
  }
  const preview = body.slice(0, 240).trim();
  return `S3 HTTP ${status}: ${preview}`;
}

export function parseListObjectsV2Xml(xml: string): ParsedListPage {
  const objects: S3ObjectSummary[] = [];
  let offset = 0;

  while (true) {
    const startIdx = xml.indexOf('<Contents>', offset);
    if (startIdx < 0) break;
    const afterStart = startIdx + '<Contents>'.length;
    const endIdx = xml.indexOf('</Contents>', afterStart);
    if (endIdx < 0) {
      throw new Error('Malformed S3 ListObjectsV2 XML: unclosed <Contents>');
    }
    const block = xml.slice(afterStart, endIdx);
    const key = extractXmlTag(block, 'Key');
    if (key !== null) {
      const lastModified = extractXmlTag(block, 'LastModified') ?? '';
      const sizeStr = extractXmlTag(block, 'Size')?.trim() ?? '0';
      const parsedSize = Number.parseInt(sizeStr, 10);
      const size = Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : 0;
      const etag = (extractXmlTag(block, 'ETag') ?? '').replace(/^"+|"+$/g, '');

      objects.push({ key, lastModified, size, etag });
    }
    offset = endIdx + '</Contents>'.length;
  }

  const isTruncated = (extractXmlTag(xml, 'IsTruncated') ?? '').trim().toLowerCase() === 'true';
  const nextToken = extractXmlTag(xml, 'NextContinuationToken');

  return {
    objects,
    isTruncated,
    nextContinuationToken: nextToken && nextToken.length > 0 ? nextToken : null,
  };
}

function detectRedirectRegion(
  headers: Headers,
  bodyText: string,
  currentRegion: string,
): string | null {
  const headerRegion = headers.get('x-amz-bucket-region')?.trim();
  if (headerRegion && headerRegion !== currentRegion) {
    return headerRegion;
  }
  const xmlRegion = extractXmlTag(bodyText, 'Region')?.trim();
  if (xmlRegion && xmlRegion !== currentRegion) {
    return xmlRegion;
  }
  return null;
}

async function signedGetOnce(
  bucket: string,
  region: string,
  creds: S3QrCredentials,
  canonicalUri: string,
  queryParams: Array<[string, string]>,
): Promise<{ status: number; headers: Headers; bytes: Uint8Array }> {
  const host = s3Host(bucket, region);
  const url = await buildPresignedGetUrl(
    host,
    region,
    creds.accessKeyId,
    creds.secretAccessKey,
    canonicalUri,
    queryParams,
  );

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      mode: 'cors',
    });
  } catch (err) {
    const origin =
      typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'this origin';
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Browser-Netzwerk-/CORS-Fehler bei S3 (${host}): ${detail}. ` +
        `Im Webbrowser muss der S3-Bucket eine CORS-Regel für GET-Anfragen von "${origin}" (oder "*") erlauben.`,
    );
  }

  const buffer = await response.arrayBuffer();
  return {
    status: response.status,
    headers: response.headers,
    bytes: new Uint8Array(buffer),
  };
}

async function signedGetWithRegionRetry(
  bucket: string,
  region: string,
  creds: S3QrCredentials,
  canonicalUri: string,
  queryParams: Array<[string, string]>,
): Promise<{ usedRegion: string; headers: Headers; bytes: Uint8Array }> {
  const first = await signedGetOnce(bucket, region, creds, canonicalUri, queryParams);
  if (first.status >= 200 && first.status < 300) {
    return { usedRegion: region, headers: first.headers, bytes: first.bytes };
  }

  const bodyText = new TextDecoder('utf-8', { fatal: false }).decode(first.bytes);
  if (first.status === 301 || first.status === 400) {
    const newRegion = detectRedirectRegion(first.headers, bodyText, region);
    if (newRegion) {
      console.info(
        `[QuixPosKassenbuch/s3Web] Bucket '${bucket}' redirected from region '${region}' to '${newRegion}'; retrying.`,
      );
      const retry = await signedGetOnce(bucket, newRegion, creds, canonicalUri, queryParams);
      if (retry.status >= 200 && retry.status < 300) {
        return { usedRegion: newRegion, headers: retry.headers, bytes: retry.bytes };
      }
      const retryText = new TextDecoder('utf-8', { fatal: false }).decode(retry.bytes);
      throw new Error(formatS3Error(retry.status, retryText));
    }
  }

  throw new Error(formatS3Error(first.status, bodyText));
}

export async function listS3ObjectsWeb(creds: S3QrCredentials): Promise<S3ListResponse> {
  const target = normalizeTarget(creds);
  let effectiveRegion = effectiveRegionCache.get(target.bucket) ?? target.region;
  const objects: S3ObjectSummary[] = [];
  let continuationToken: string | null = null;

  for (let page = 0; page < 50; page += 1) {
    const params: Array<[string, string]> = [
      ['list-type', '2'],
      ['max-keys', '1000'],
    ];
    if (target.prefix) {
      params.push(['prefix', target.prefix]);
    }
    if (continuationToken) {
      params.push(['continuation-token', continuationToken]);
    }

    const { usedRegion, bytes } = await signedGetWithRegionRetry(
      target.bucket,
      effectiveRegion,
      creds,
      '/',
      params,
    );
    effectiveRegion = usedRegion;
    effectiveRegionCache.set(target.bucket, effectiveRegion);

    const xml = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const parsed = parseListObjectsV2Xml(xml);
    objects.push(...parsed.objects);

    if (parsed.isTruncated && parsed.nextContinuationToken) {
      continuationToken = parsed.nextContinuationToken;
      continue;
    }
    break;
  }

  // Sort newest first by embedded document timestamp (falling back to S3 LastModified), then key desc.
  const sortTs = new Map<string, number>();
  for (const obj of objects) {
    const docIso = extractTimestampFromKey(obj.key) ?? obj.lastModified;
    sortTs.set(obj.key, parseDocTimestampMs(docIso));
  }
  objects.sort((a, b) => {
    const diff = (sortTs.get(b.key) ?? 0) - (sortTs.get(a.key) ?? 0);
    if (diff !== 0) return diff;
    if (b.key !== a.key) {
      return b.key < a.key ? -1 : 1;
    }
    return 0;
  });

  return {
    bucket: target.bucket,
    prefix: target.prefix,
    effectiveRegion,
    objects,
  };
}

export async function getS3ObjectWeb(
  creds: S3QrCredentials,
  key: string,
): Promise<S3ObjectContent> {
  const target = normalizeTarget(creds);
  const trimmedKey = key.trim();
  if (!trimmedKey) {
    throw new Error('Object key is empty');
  }

  const region = effectiveRegionCache.get(target.bucket) ?? target.region;
  const canonicalUri = encodeS3KeyUri(trimmedKey);
  const { usedRegion, headers, bytes } = await signedGetWithRegionRetry(
    target.bucket,
    region,
    creds,
    canonicalUri,
    [],
  );
  effectiveRegionCache.set(target.bucket, usedRegion);

  const contentType = headers.get('content-type') || 'text/plain; charset=utf-8';
  const content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);

  return {
    key: trimmedKey,
    content,
    contentType,
    size: bytes.byteLength,
  };
}
