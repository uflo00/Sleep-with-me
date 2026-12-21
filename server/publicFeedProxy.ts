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

const PUBLIC_FEED_CACHE_TTL_MS = 15 * 60 * 1000;
const UPSTREAM_FETCH_TIMEOUT_MS = 15_000;
const FEED_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=600';

interface CachedFeed {
  payload: CompressedPayload;
  fetchedAt: number;
  upstreamEtag: string | null;
  upstreamLastModified: string | null;
}

const publicFeedCache = new Map<string, CachedFeed>();
const inFlightRefreshes = new Map<string, Promise<CachedFeed>>();

async function refreshPublicFeed(kind: string, targetUrl: string): Promise<CachedFeed> {
  const existingInFlight = inFlightRefreshes.get(kind);
  if (existingInFlight) return existingInFlight;

  const refreshPromise = (async () => {
    const cached = publicFeedCache.get(kind);
    const headers: Record<string, string> = {
      'User-Agent': 'SleepWithMePlayer/1.0 (+https://sleepwithmepodcast.com)',
      Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
    };
    if (cached?.upstreamEtag) {
      headers['If-None-Match'] = cached.upstreamEtag;
    }
    if (cached?.upstreamLastModified) {
      headers['If-Modified-Since'] = cached.upstreamLastModified;
    }

    try {
      const upstream = await fetch(targetUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
        headers,
      });

      if (upstream.status === 304 && cached) {
        const refreshed: CachedFeed = {
          ...cached,
          fetchedAt: Date.now(),
        };
        publicFeedCache.set(kind, refreshed);
        return refreshed;
      }

      if (!upstream.ok) {
        if (cached) return cached;
        throw new Error(`Upstream public feed returned HTTP ${upstream.status}`);
      }

      const xml = await upstream.text();
      const upstreamEtag = upstream.headers.get('etag');
      const upstreamLastModified = upstream.headers.get('last-modified');
      const entry: CachedFeed = {
        payload: buildCompressedPayload(xml, upstreamEtag ?? undefined),
        fetchedAt: Date.now(),
        upstreamEtag,
        upstreamLastModified,
      };
      publicFeedCache.set(kind, entry);
      return entry;
    } catch (err) {
      if (cached) return cached;
      throw err;
    } finally {
      inFlightRefreshes.delete(kind);
    }
  })();

  inFlightRefreshes.set(kind, refreshPromise);
  return refreshPromise;
}

export async function handlePublicFeedProxy(req: Request, res: Response): Promise<void> {
  const kind = String(req.params.kind || '')
    .toLowerCase()
    .replace(/\.xml$/, '');
  const targetUrl = Object.hasOwn(PUBLIC_FEED_URLS, kind) ? PUBLIC_FEED_URLS[kind] : undefined;

  if (!targetUrl) {
    res.status(404).json({ error: 'Unknown public feed.' });
    return;
  }

  const cached = publicFeedCache.get(kind);
  if (cached && Date.now() - cached.fetchedAt < PUBLIC_FEED_CACHE_TTL_MS) {
    sendCompressedPayload(req, res, cached.payload, {
      contentType: 'application/rss+xml; charset=utf-8',
      cacheControl: FEED_CACHE_CONTROL,
    });
    return;
  }

  try {
    const fresh = await refreshPublicFeed(kind, targetUrl);
    sendCompressedPayload(req, res, fresh.payload, {
      contentType: 'application/rss+xml; charset=utf-8',
      cacheControl: FEED_CACHE_CONTROL,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch public RSS feed.',
    });
  }
}
