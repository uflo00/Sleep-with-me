import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedRegistry.ts';
import type { StaticPublicFeedsMeta } from './buildStaticApi.ts';

const REQUEST_TIMEOUT_MS = 12_000;
const WATCHER_USER_AGENT =
  'SleepWithMeFeedWatcher/1.0 (+https://github.com/uflo00/Sleep-with-me)';

export interface PublicFeedChangeResult {
  changed: boolean;
  reason: string;
}

function isDirectEntrypoint(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === path.resolve(fileURLToPath(metaUrl));
}

export function normalizeEtag(etag: string | null | undefined): string | null {
  if (!etag) return null;
  const trimmed = etag.trim();
  if (!trimmed) return null;
  const withoutWeak = trimmed.replace(/^W\//i, '').trim();
  const quotedMatch = withoutWeak.match(/^"(.*)"$/);
  if (quotedMatch) {
    const normalizedInner = quotedMatch[1].replace(/-(?:gzip|br|deflate)$/i, '');
    return `"${normalizedInner}"`;
  }
  return withoutWeak;
}

export function validatorChanged(
  deployed: { etag: string | null; lastModified: string | null } | undefined,
  upstream: { etag: string | null; lastModified: string | null }
): boolean {
  if (!deployed) return true;
  const deployedEtag = normalizeEtag(deployed.etag);
  const upstreamEtag = normalizeEtag(upstream.etag);
  if (upstreamEtag && deployedEtag) {
    return upstreamEtag !== deployedEtag;
  }
  if (upstream.lastModified && deployed.lastModified) {
    const parsedUpstream = Date.parse(upstream.lastModified);
    const parsedDeployed = Date.parse(deployed.lastModified);
    if (Number.isFinite(parsedUpstream) && Number.isFinite(parsedDeployed)) {
      return parsedUpstream !== parsedDeployed;
    }
    return upstream.lastModified.trim() !== deployed.lastModified.trim();
  }
  return true;
}

async function fetchUpstreamValidators(
  url: string,
  deployed: { etag: string | null; lastModified: string | null } | undefined,
  fetcher: typeof fetch
): Promise<{ notModified: boolean; etag: string | null; lastModified: string | null }> {
  const headers: Record<string, string> = {
    'User-Agent': WATCHER_USER_AGENT,
    Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
  };
  if (deployed?.etag) {
    headers['If-None-Match'] = deployed.etag;
  }
  if (deployed?.lastModified) {
    headers['If-Modified-Since'] = deployed.lastModified;
  }

  const res = await fetcher(url, {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers,
  });

  // Never buffer multi-MB RSS XML bodies — cancel stream immediately after headers arrive
  await res.body?.cancel().catch(() => {});

  if (res.status === 304) {
    return {
      notModified: true,
      etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified'),
    };
  }

  if (!res.ok) {
    throw new Error(`GET ${url} returned HTTP ${res.status}`);
  }

  return {
    notModified: false,
    etag: res.headers.get('etag'),
    lastModified: res.headers.get('last-modified'),
  };
}

/**
 * Compares upstream public PRX RSS feed validators against the live static site's
 * `/api/public-feed/meta.json` using conditional GET requests so scheduled GitHub
 * Actions only trigger a static CDN deploy when a feed actually changed.
 */
export async function checkPublicFeedsChanged(
  staticSiteUrl: string,
  fetcher: typeof fetch = fetch
): Promise<PublicFeedChangeResult> {
  const baseUrl = staticSiteUrl.trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return { changed: false, reason: 'STATIC_SITE_URL is not configured.' };
  }

  let deployedMeta: StaticPublicFeedsMeta | null = null;
  try {
    const metaRes = await fetcher(`${baseUrl}/api/public-feed/meta.json`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        'Cache-Control': 'no-cache',
        'User-Agent': WATCHER_USER_AGENT,
      },
    });
    if (metaRes.ok) {
      deployedMeta = (await metaRes.json()) as StaticPublicFeedsMeta;
    }
  } catch {
    return { changed: true, reason: 'Unable to fetch deployed /api/public-feed/meta.json.' };
  }

  if (!deployedMeta?.feeds) {
    return { changed: true, reason: 'Deployed /api/public-feed/meta.json missing feed validators.' };
  }

  const [fullUpstream, storyUpstream] = await Promise.all([
    fetchUpstreamValidators(FREE_PUBLIC_FULL_URL, deployedMeta.feeds.full, fetcher),
    fetchUpstreamValidators(FREE_PUBLIC_STORY_URL, deployedMeta.feeds.story, fetcher),
  ]);

  if (!fullUpstream.notModified && validatorChanged(deployedMeta.feeds.full, fullUpstream)) {
    return { changed: true, reason: 'Public Full RSS feed ETag changed.' };
  }
  if (!storyUpstream.notModified && validatorChanged(deployedMeta.feeds.story, storyUpstream)) {
    return { changed: true, reason: 'Public Story-Only RSS feed ETag changed.' };
  }

  return { changed: false, reason: 'Public RSS feed ETags unchanged.' };
}

async function main(): Promise<void> {
  const url = process.argv[2] || process.env.STATIC_SITE_URL || '';
  const result = await checkPublicFeedsChanged(url);
  console.log(`[check-public-feeds] changed=${result.changed} (${result.reason})`);

  const ghOutput = process.env.GITHUB_OUTPUT;
  if (ghOutput) {
    await fs.appendFile(ghOutput, `changed=${result.changed}\n`, 'utf8');
  }
}

if (isDirectEntrypoint(import.meta.url)) {
  main().catch((err) => {
    console.error('[check-public-feeds] Failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
