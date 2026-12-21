import fs from 'node:fs/promises';
import path from 'node:path';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedRegistry.ts';
import type { StaticPublicFeedsMeta } from './buildStaticApi.ts';

const HEAD_TIMEOUT_MS = 12_000;

export interface PublicFeedChangeResult {
  changed: boolean;
  reason: string;
}

async function fetchUpstreamValidators(
  url: string,
  fetcher: typeof fetch
): Promise<{ etag: string | null; lastModified: string | null }> {
  const res = await fetcher(url, {
    method: 'HEAD',
    redirect: 'follow',
    signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
    headers: {
      'User-Agent': 'SleepWithMeFeedWatcher/1.0 (+https://sleepwithmepodcast.com)',
    },
  });

  if (!res.ok) {
    throw new Error(`HEAD ${url} returned HTTP ${res.status}`);
  }

  return {
    etag: res.headers.get('etag'),
    lastModified: res.headers.get('last-modified'),
  };
}

function validatorChanged(
  deployed: { etag: string | null; lastModified: string | null } | undefined,
  upstream: { etag: string | null; lastModified: string | null }
): boolean {
  if (!deployed) return true;
  if (upstream.etag && deployed.etag) {
    return upstream.etag !== deployed.etag;
  }
  if (upstream.lastModified && deployed.lastModified) {
    return upstream.lastModified !== deployed.lastModified;
  }
  return true;
}

/**
 * Compares upstream public PRX RSS feed ETags against the live static site's
 * `/api/public-feed/meta.json` so scheduled GitHub Actions only trigger a static
 * CDN deploy when a feed actually changed (avoiding unnecessary builds).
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
      signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
      headers: { 'Cache-Control': 'no-cache' },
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
    fetchUpstreamValidators(FREE_PUBLIC_FULL_URL, fetcher),
    fetchUpstreamValidators(FREE_PUBLIC_STORY_URL, fetcher),
  ]);

  if (validatorChanged(deployedMeta.feeds.full, fullUpstream)) {
    return { changed: true, reason: 'Public Full RSS feed ETag changed.' };
  }
  if (validatorChanged(deployedMeta.feeds.story, storyUpstream)) {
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

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isEntrypoint) {
  main().catch((err) => {
    console.error('[check-public-feeds] Failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
