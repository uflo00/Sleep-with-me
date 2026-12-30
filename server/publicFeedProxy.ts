import type { Request, Response } from 'express';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedRegistry.ts';
import {
  buildCompressedPayload,
  sendCompressedPayload,
  type CompressedPayload,
} from './httpCompression.ts';

const PUBLIC_FEED_URLS: Readonly<Record<string, string>> = {
  full: FREE_PUBLIC_FULL_URL,
  story: FREE_PUBLIC_STORY_URL,
};

export const PUBLIC_FEED_USER_AGENT =
  'SleepWithMePlayer/1.0 (+https://github.com/uflo00/Sleep-with-me)';
export const PUBLIC_FEED_CACHE_TTL_MS = 15 * 60 * 1000;
export const PUBLIC_FEED_FAILURE_BACKOFF_MS = 60 * 1000;
export const PUBLIC_FEED_COLD_FAILURE_THRESHOLD = 4;
export const MAX_UPSTREAM_FEED_BYTES = 25 * 1024 * 1024;
const UPSTREAM_FETCH_TIMEOUT_MS = 15_000;
const FEED_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=600';
const RSS_ITEM_TAG_RE = /<item(?:\s[^>]*)?>/i;

type FetchResponse = Awaited<ReturnType<typeof fetch>>;

interface CachedFeed {
  payload: CompressedPayload;
  fetchedAt: number;
  nextRetryAt: number;
  upstreamEtag: string | null;
  upstreamLastModified: string | null;
}

interface ColdFailureState {
  count: number;
  failedAt: number;
  nextRetryAt: number;
}

export interface PublicFeedProxyOptions {
  fetcher?: typeof fetch;
  now?: () => number;
  cacheTtlMs?: number;
  failureBackoffMs?: number;
  coldFailureThreshold?: number;
  coldFailureBackoffMs?: number;
  maxUpstreamBytes?: number;
  timeoutMs?: number;
  feedUrls?: Readonly<Record<string, string>>;
}

export interface PublicFeedProxyController {
  handler: (req: Request, res: Response) => Promise<void>;
  clearCache: () => void;
}

async function readResponseTextWithLimit(
  upstream: FetchResponse,
  maxBytes: number
): Promise<string> {
  const contentLengthHeader = upstream.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader.trim());
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await upstream.body?.cancel().catch(() => {});
      throw new Error(`Upstream public feed exceeded ${maxBytes} byte limit`);
    }
  }

  if (upstream.body) {
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Upstream public feed exceeded ${maxBytes} byte limit`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
  }

  if (typeof upstream.arrayBuffer === 'function') {
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error(`Upstream public feed exceeded ${maxBytes} byte limit`);
    }
    return buf.toString('utf8');
  }

  const text = await upstream.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error(`Upstream public feed exceeded ${maxBytes} byte limit`);
  }
  return text;
}

export function createPublicFeedProxy(
  options: PublicFeedProxyOptions = {}
): PublicFeedProxyController {
  const fetchFn: typeof fetch =
    options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const cacheTtlMs = options.cacheTtlMs ?? PUBLIC_FEED_CACHE_TTL_MS;
  const failureBackoffMs = options.failureBackoffMs ?? PUBLIC_FEED_FAILURE_BACKOFF_MS;
  const coldFailureThreshold = Math.max(
    1,
    Math.floor(options.coldFailureThreshold ?? PUBLIC_FEED_COLD_FAILURE_THRESHOLD)
  );
  const coldFailureBackoffMs = options.coldFailureBackoffMs ?? failureBackoffMs;
  const maxUpstreamBytes = options.maxUpstreamBytes ?? MAX_UPSTREAM_FEED_BYTES;
  const timeoutMs = options.timeoutMs ?? UPSTREAM_FETCH_TIMEOUT_MS;
  const feedUrls = options.feedUrls ?? PUBLIC_FEED_URLS;

  const publicFeedCache = new Map<string, CachedFeed>();
  const coldFailures = new Map<string, ColdFailureState>();
  const inFlightRefreshes = new Map<string, Promise<CachedFeed>>();
  let cacheEpoch = 0;

  async function refreshPublicFeed(kind: string, targetUrl: string): Promise<CachedFeed> {
    const existingInFlight = inFlightRefreshes.get(kind);
    if (existingInFlight) return existingInFlight;

    const epoch = cacheEpoch;
    const refreshPromise: Promise<CachedFeed> = Promise.resolve().then(async () => {
      const cached = publicFeedCache.get(kind);
      const headers: Record<string, string> = {
        'User-Agent': PUBLIC_FEED_USER_AGENT,
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      };
      if (cached?.upstreamEtag) {
        headers['If-None-Match'] = cached.upstreamEtag;
      }
      if (cached?.upstreamLastModified) {
        headers['If-Modified-Since'] = cached.upstreamLastModified;
      }

      try {
        const upstream = await fetchFn(targetUrl, {
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs),
          headers,
        });

        if (upstream.status === 304 && cached) {
          await upstream.body?.cancel().catch(() => {});
          const refreshed: CachedFeed = {
            ...cached,
            fetchedAt: now(),
            nextRetryAt: 0,
            upstreamEtag: upstream.headers.get('etag') ?? cached.upstreamEtag,
            upstreamLastModified:
              upstream.headers.get('last-modified') ?? cached.upstreamLastModified,
          };
          if (epoch === cacheEpoch) {
            publicFeedCache.set(kind, refreshed);
            coldFailures.delete(kind);
          }
          return refreshed;
        }

        if (!upstream.ok) {
          await upstream.body?.cancel().catch(() => {});
          throw new Error(`Upstream public feed returned HTTP ${upstream.status}`);
        }

        const xml = await readResponseTextWithLimit(upstream, maxUpstreamBytes);
        if (!RSS_ITEM_TAG_RE.test(xml)) {
          throw new Error('Upstream public feed response did not contain valid RSS items');
        }

        const upstreamEtag = upstream.headers.get('etag');
        const upstreamLastModified = upstream.headers.get('last-modified');
        const entry: CachedFeed = {
          payload: buildCompressedPayload(xml, upstreamEtag ?? undefined),
          fetchedAt: now(),
          nextRetryAt: 0,
          upstreamEtag,
          upstreamLastModified,
        };
        if (epoch === cacheEpoch) {
          publicFeedCache.set(kind, entry);
          coldFailures.delete(kind);
        }
        return entry;
      } catch (err) {
        if (cached && epoch === cacheEpoch) {
          console.warn(`[publicFeedProxy] Failed to refresh "${kind}" feed; serving stale cache:`, err);
          const backedOff: CachedFeed = {
            ...cached,
            nextRetryAt: now() + failureBackoffMs,
          };
          publicFeedCache.set(kind, backedOff);
          return backedOff;
        }
        if (!cached && epoch === cacheEpoch) {
          const failTime = now();
          const prev = coldFailures.get(kind);
          const windowReset =
            !prev ||
            failTime < prev.failedAt ||
            (prev.nextRetryAt > 0 && failTime >= prev.nextRetryAt);
          const nextCount = windowReset ? 1 : prev.count + 1;
          coldFailures.set(kind, {
            count: nextCount,
            failedAt: failTime,
            nextRetryAt: nextCount >= coldFailureThreshold ? failTime + coldFailureBackoffMs : 0,
          });
        }
        throw err;
      } finally {
        if (inFlightRefreshes.get(kind) === refreshPromise) {
          inFlightRefreshes.delete(kind);
        }
      }
    });

    inFlightRefreshes.set(kind, refreshPromise);
    return refreshPromise;
  }

  async function handler(req: Request, res: Response): Promise<void> {
    const kind = String(req.params.kind || '')
      .toLowerCase()
      .replace(/\.xml$/, '');
    const targetUrl = Object.hasOwn(feedUrls, kind) ? feedUrls[kind] : undefined;

    if (!targetUrl) {
      res.status(404).json({ error: 'Unknown public feed.' });
      return;
    }

    const currentTime = now();
    const cached = publicFeedCache.get(kind);
    if (
      cached &&
      (currentTime - cached.fetchedAt < cacheTtlMs || currentTime < cached.nextRetryAt)
    ) {
      sendCompressedPayload(req, res, cached.payload, {
        contentType: 'application/rss+xml; charset=utf-8',
        cacheControl: FEED_CACHE_CONTROL,
      });
      return;
    }

    if (!cached) {
      const failState = coldFailures.get(kind);
      if (
        failState &&
        failState.count >= coldFailureThreshold &&
        currentTime >= failState.failedAt &&
        currentTime < failState.nextRetryAt
      ) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(502).json({
          error: 'Unable to fetch public RSS feed.',
        });
        return;
      }
    }

    try {
      const fresh = await refreshPublicFeed(kind, targetUrl);
      sendCompressedPayload(req, res, fresh.payload, {
        contentType: 'application/rss+xml; charset=utf-8',
        cacheControl: FEED_CACHE_CONTROL,
      });
    } catch (err) {
      console.error(`[publicFeedProxy] Failed to fetch "${kind}" feed:`, err);
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({
        error: 'Unable to fetch public RSS feed.',
      });
    }
  }

  function clearCache(): void {
    cacheEpoch += 1;
    publicFeedCache.clear();
    coldFailures.clear();
    inFlightRefreshes.clear();
  }

  return { handler, clearCache };
}

const defaultProxy = createPublicFeedProxy();

export function resetPublicFeedCache(): void {
  defaultProxy.clearCache();
}

export async function handlePublicFeedProxy(req: Request, res: Response): Promise<void> {
  return defaultProxy.handler(req, res);
}
