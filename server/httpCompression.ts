import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { Request, Response } from 'express';

export interface CompressedPayload {
  raw: Buffer;
  gzip: Buffer;
  etag: string;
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

export function buildCompressedPayload(
  body: Buffer | string,
  etagOverride?: string
): CompressedPayload {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  const gzip =
    raw.length >= GZIP_MIN_BYTES ? zlib.gzipSync(raw, { level: 6 }) : raw;
  const etag = etagOverride?.trim() || computeStrongEtag(raw);
  return { raw, gzip, etag };
}

export function acceptsGzip(acceptEncodingHeader: string | string[] | undefined): boolean {
  const raw = Array.isArray(acceptEncodingHeader)
    ? acceptEncodingHeader.join(',')
    : acceptEncodingHeader || '';
  if (!raw) return false;

  for (const part of raw.split(',')) {
    const [encodingRaw, ...params] = part.trim().toLowerCase().split(';');
    if (encodingRaw !== 'gzip' && encodingRaw !== 'x-gzip') continue;
    let q = 1;
    for (const p of params) {
      const [k, v] = p.trim().split('=');
      if (k === 'q' && v !== undefined) {
        const parsed = Number.parseFloat(v);
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    if (q > 0) return true;
  }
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
  res.setHeader('Content-Type', options.contentType);
  res.setHeader('Cache-Control', options.cacheControl);
  res.setHeader('ETag', payload.etag);
  res.setHeader('Vary', 'Accept-Encoding');

  if (options.extraHeaders) {
    for (const [k, v] of Object.entries(options.extraHeaders)) {
      res.setHeader(k, v);
    }
  }

  if (matchesIfNoneMatch(req.headers['if-none-match'], payload.etag)) {
    res.status(304).end();
    return;
  }

  const useGzip =
    payload.gzip !== payload.raw &&
    payload.gzip.length < payload.raw.length &&
    acceptsGzip(req.headers['accept-encoding']);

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
