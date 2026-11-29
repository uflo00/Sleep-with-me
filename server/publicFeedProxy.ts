import type { Request, Response } from 'express';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedConfig.ts';

const PUBLIC_FEED_URLS: Readonly<Record<string, string>> = {
  full: FREE_PUBLIC_FULL_URL,
  story: FREE_PUBLIC_STORY_URL,
};

const PUBLIC_FEED_CACHE_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_FETCH_TIMEOUT_MS = 15_000;

interface CachedFeed {
  xml: string;
  fetchedAt: number;
}

const publicFeedCache = new Map<string, CachedFeed>();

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
    publicFeedCache.set(kind, { xml, fetchedAt: Date.now() });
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
