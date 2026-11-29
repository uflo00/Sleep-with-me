import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { Request, Response } from 'express';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedConfig.ts';

const PUBLIC_FEED_URLS: Readonly<Record<string, string>> = {
  full: FREE_PUBLIC_FULL_URL,
  story: FREE_PUBLIC_STORY_URL,
};

const PUBLIC_FEED_CACHE_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_FETCH_TIMEOUT_MS = 15_000;
const AUDIO_FETCH_TIMEOUT_MS = 10 * 60 * 1000;
const ALLOWLIST_MIN_REFRESH_INTERVAL_MS = 60_000;

interface CachedFeed {
  xml: string;
  fetchedAt: number;
  enclosureUrls: Set<string>;
}

const publicFeedCache = new Map<string, CachedFeed>();
let lastAllowlistRefreshAt = 0;

function decodeBasicXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/**
 * Extracts HTTP(S) `<enclosure url="...">` audio links from an RSS feed XML document.
 * Used to strictly allowlist public audio proxy targets and prevent SSRF.
 */
export function extractEnclosureUrlsFromRss(xml: string): string[] {
  const urls: string[] = [];
  const tagRegex = /<enclosure\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(xml)) !== null) {
    const tag = match[0];
    const urlMatch = /\burl\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
    const raw = urlMatch?.[1] ?? urlMatch?.[2];
    if (!raw) continue;
    const decoded = decodeBasicXmlEntities(raw.trim());
    if (/^https?:\/\//i.test(decoded)) {
      urls.push(decoded);
    }
  }
  return urls;
}

async function fetchAndCachePublicFeed(kind: string): Promise<CachedFeed | null> {
  const targetUrl = Object.hasOwn(PUBLIC_FEED_URLS, kind) ? PUBLIC_FEED_URLS[kind] : undefined;
  if (!targetUrl) return null;

  const cached = publicFeedCache.get(kind);
  if (cached && Date.now() - cached.fetchedAt < PUBLIC_FEED_CACHE_TTL_MS) {
    return cached;
  }

  try {
    const upstream = await fetch(targetUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': 'SleepWithMePlayer/1.0 (+https://sleepwithmepodcast.com)',
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });

    if (!upstream.ok) {
      return cached ?? null;
    }

    const xml = await upstream.text();
    const entry: CachedFeed = {
      xml,
      fetchedAt: Date.now(),
      enclosureUrls: new Set(extractEnclosureUrlsFromRss(xml)),
    };
    publicFeedCache.set(kind, entry);
    return entry;
  } catch {
    return cached ?? null;
  }
}

function isUrlInCachedPublicFeeds(url: string): boolean {
  for (const cached of publicFeedCache.values()) {
    if (cached.enclosureUrls.has(url)) return true;
  }
  return false;
}

async function isAllowedPublicAudioUrl(url: string): Promise<boolean> {
  if (isUrlInCachedPublicFeeds(url)) return true;

  // Populate or refresh the public feed cache if empty or not refreshed recently
  const now = Date.now();
  if (publicFeedCache.size < Object.keys(PUBLIC_FEED_URLS).length || now - lastAllowlistRefreshAt > ALLOWLIST_MIN_REFRESH_INTERVAL_MS) {
    lastAllowlistRefreshAt = now;
    await Promise.all(Object.keys(PUBLIC_FEED_URLS).map((kind) => fetchAndCachePublicFeed(kind)));
  }

  return isUrlInCachedPublicFeeds(url);
}

export async function handlePublicFeedProxy(req: Request, res: Response): Promise<void> {
  const kind = String(req.params.kind || '').toLowerCase();
  const targetUrl = Object.hasOwn(PUBLIC_FEED_URLS, kind) ? PUBLIC_FEED_URLS[kind] : undefined;

  if (!targetUrl) {
    res.status(404).json({ error: 'Unknown public feed.' });
    return;
  }

  const cached = publicFeedCache.get(kind);
  if (cached && Date.now() - cached.fetchedAt < PUBLIC_FEED_CACHE_TTL_MS) {
    res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(cached.xml);
    return;
  }

  try {
    const upstream = await fetch(targetUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': 'SleepWithMePlayer/1.0 (+https://sleepwithmepodcast.com)',
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });

    if (!upstream.ok) {
      if (cached) {
        res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
        res.send(cached.xml);
        return;
      }
      res.status(502).json({
        error: `Upstream public feed returned HTTP ${upstream.status}`,
      });
      return;
    }

    const xml = await upstream.text();
    publicFeedCache.set(kind, {
      xml,
      fetchedAt: Date.now(),
      enclosureUrls: new Set(extractEnclosureUrlsFromRss(xml)),
    });
    res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(xml);
  } catch (err) {
    if (cached) {
      res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
      res.send(cached.xml);
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch public RSS feed.',
    });
  }
}

/**
 * Streams a public-feed audio enclosure through the same origin so offline downloads work
 * even when upstream podcast CDNs omit CORS headers. Strictly allowlisted to URLs present
 * in the official free public Sleep With Me RSS feeds.
 */
export async function handlePublicAudioProxy(req: Request, res: Response): Promise<void> {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    res.status(400).json({ error: 'Missing or invalid audio URL.' });
    return;
  }

  const allowed = await isAllowedPublicAudioUrl(rawUrl);
  if (!allowed) {
    res.status(403).json({ error: 'Audio URL is not part of the public Sleep With Me feeds.' });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AUDIO_FETCH_TIMEOUT_MS);
  res.on('close', () => {
    clearTimeout(timeout);
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    const upstream = await fetch(rawUrl, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'SleepWithMePlayer/1.0 (+https://sleepwithmepodcast.com)',
        Accept: 'audio/*, application/octet-stream;q=0.9, */*;q=0.5',
      },
    });

    if (!upstream.ok || !upstream.body) {
      clearTimeout(timeout);
      res.status(502).json({ error: `Upstream audio returned HTTP ${upstream.status}` });
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
    const contentLength = upstream.headers.get('content-length');
    res.setHeader('Content-Type', contentType);
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');

    const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
    nodeStream.on('error', () => {
      clearTimeout(timeout);
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.destroy();
      }
    });
    nodeStream.on('end', () => {
      clearTimeout(timeout);
    });
    nodeStream.pipe(res);
  } catch (err) {
    clearTimeout(timeout);
    if (controller.signal.aborted || res.writableEnded) return;
    if (!res.headersSent) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to download public audio.',
      });
    } else {
      res.destroy();
    }
  }
}

