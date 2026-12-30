import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { Request, Response } from 'express';

export interface CompressedPayload {
  raw: Buffer;
  gzip: Buffer;
  etag: string;
  gzipEtag?: string;
}

export interface SendCompressedOptions {
  contentType: string;
  cacheControl: string;
  extraHeaders?: Record<string, string>;
}

const GZIP_MIN_BYTES = 256;

export function computeStrongEtag(body: Buffer): string {
  const digest = crypto.createHash('sha256').update(body).digest('hex').slice(0, 24);
  return `"${digest}"`;
}

function deriveGzipEtag(baseEtag: string): string {
  const trimmed = baseEtag.trim();
  if (trimmed.endsWith('"')) {
    return `${trimmed.slice(0, -1)}-gzip"`;
  }
  return `${trimmed}-gzip`;
}

export function buildCompressedPayload(
  body: Buffer | string,
  etagOverride?: string
): CompressedPayload {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  const gzip =
    raw.length >= GZIP_MIN_BYTES ? zlib.gzipSync(raw, { level: 6 }) : raw;
  const etag = etagOverride?.trim() || computeStrongEtag(raw);
  const hasSmallerGzip = gzip !== raw && gzip.length < raw.length;
  const gzipEtag = hasSmallerGzip ? deriveGzipEtag(etag) : etag;
  return { raw, gzip, etag, gzipEtag };
}

const QVALUE_RE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

export function acceptsGzip(acceptEncodingHeader: string | string[] | undefined): boolean {
  const raw = Array.isArray(acceptEncodingHeader)
    ? acceptEncodingHeader.join(',')
    : acceptEncodingHeader || '';
  if (!raw) return false;

  let explicitGzipQ: number | null = null;
  let wildcardQ: number | null = null;

  for (const part of raw.split(',')) {
    const [encodingRaw = '', ...params] = part.trim().toLowerCase().split(';');
    const encoding = encodingRaw.trim();
    if (encoding !== 'gzip' && encoding !== 'x-gzip' && encoding !== '*') continue;

    let q = 1;
    let seenQ = false;
    for (const p of params) {
      const eqIdx = p.indexOf('=');
      if (eqIdx === -1) {
        if (p.trim() === 'q') {
          q = 0;
          seenQ = true;
          break;
        }
        continue;
      }
      const k = p.slice(0, eqIdx).trim();
      const v = p.slice(eqIdx + 1).trim();
      if (k === 'q') {
        if (seenQ || !QVALUE_RE.test(v)) {
          q = 0;
          seenQ = true;
          break;
        }
        seenQ = true;
        q = Number(v);
      }
    }

    if (encoding === '*') {
      wildcardQ = wildcardQ === null ? q : Math.max(wildcardQ, q);
    } else {
      explicitGzipQ = explicitGzipQ === null ? q : Math.max(explicitGzipQ, q);
    }
  }

  if (explicitGzipQ !== null) return explicitGzipQ > 0;
  if (wildcardQ !== null) return wildcardQ > 0;
  return false;
}

function normalizeEtagValue(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith('W/') || trimmed.startsWith('w/') ? trimmed.slice(2).trim() : trimmed;
}

export function matchesIfNoneMatch(
  ifNoneMatchHeader: string | string[] | undefined,
  currentEtag: string
): boolean {
  const raw = Array.isArray(ifNoneMatchHeader)
    ? ifNoneMatchHeader.join(',')
    : ifNoneMatchHeader || '';
  if (!raw || !currentEtag) return false;

  const target = normalizeEtagValue(currentEtag);
  for (const token of raw.split(',')) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    if (trimmed === '*') return true;
    if (normalizeEtagValue(trimmed) === target) return true;
  }
  return false;
}

export function sendCompressedPayload(
  req: Request,
  res: Response,
  payload: CompressedPayload,
  options: SendCompressedOptions
): void {
  const useGzip =
    payload.gzip !== payload.raw &&
    payload.gzip.length < payload.raw.length &&
    acceptsGzip(req.headers['accept-encoding']);
  const responseEtag = useGzip
    ? (payload.gzipEtag ?? deriveGzipEtag(payload.etag))
    : payload.etag;

  res.setHeader('Content-Type', options.contentType);
  res.setHeader('Cache-Control', options.cacheControl);
  res.setHeader('ETag', responseEtag);
  res.setHeader('Vary', 'Accept-Encoding');

  if (options.extraHeaders) {
    for (const [k, v] of Object.entries(options.extraHeaders)) {
      res.setHeader(k, v);
    }
  }

  if (matchesIfNoneMatch(req.headers['if-none-match'], responseEtag)) {
    res.status(304).end();
    return;
  }

  const body = useGzip ? payload.gzip : payload.raw;
  if (useGzip) {
    res.setHeader('Content-Encoding', 'gzip');
  }
  res.setHeader('Content-Length', String(body.length));

  if (req.method === 'HEAD') {
    res.status(200).end();
    return;
  }
  res.status(200).end(body);
}
