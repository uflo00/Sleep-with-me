import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedRegistry.ts';
import { readMappingFile } from './mappingStore.ts';

const FETCH_TIMEOUT_MS = 25_000;

export interface StaticFeedSnapshotMeta {
  etag: string | null;
  lastModified: string | null;
  sha256: string;
  bytes: number;
}

export interface StaticPublicFeedsMeta {
  builtAt: string;
  mappingUpdatedAt: string;
  episodeCount: number;
  feeds: {
    full?: StaticFeedSnapshotMeta;
    story?: StaticFeedSnapshotMeta;
  };
}

export interface BuildStaticApiOptions {
  outDir?: string;
  skipFeeds?: boolean;
  fetcher?: typeof fetch;
}

async function fetchPublicFeedXml(
  url: string,
  fetcher: typeof fetch
): Promise<{ xml: string; meta: StaticFeedSnapshotMeta }> {
  const res = await fetcher(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'User-Agent': 'SleepWithMeStaticBuilder/1.0 (+https://sleepwithmepodcast.com)',
      Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch public feed ${url}: HTTP ${res.status}`);
  }

  const xml = await res.text();
  if (!xml.includes('<item')) {
    throw new Error(`Public feed ${url} returned invalid RSS (missing <item> elements).`);
  }

  const sha256 = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');
  return {
    xml,
    meta: {
      etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified'),
      sha256,
      bytes: Buffer.byteLength(xml, 'utf8'),
    },
  };
}

/**
 * Generates static CDN-ready API artifacts inside `<outDir>/api/`:
 * - `mapping.json` & `mapping-meta.json` (assembled from `data/`)
 * - `public-feed/full.xml`, `public-feed/story.xml`, & `public-feed/meta.json`
 *
 * Allows the entire SPA + catalog to run on Cloudflare Pages, Workers Static Assets,
 * GitHub Pages, or Netlify with zero backend server and $0 egress.
 */
export async function buildStaticApiArtifacts(
  options: BuildStaticApiOptions = {}
): Promise<StaticPublicFeedsMeta> {
  const prevRemoteFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED;
  process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';

  try {
    const outDir = options.outDir ?? path.resolve(process.cwd(), 'dist');
    const apiDir = path.join(outDir, 'api');
    const feedsDir = path.join(apiDir, 'public-feed');
    const fetcher = options.fetcher ?? fetch;

    await fs.mkdir(feedsDir, { recursive: true });

    const mapping = await readMappingFile();
    const episodeCount = Object.keys(mapping.episodes).length;
    const mappingMeta = {
      updatedAt: mapping.updatedAt,
      episodeCount,
    };

    const writes: Promise<unknown>[] = [
      fs.writeFile(path.join(apiDir, 'mapping.json'), JSON.stringify(mapping), 'utf8'),
      fs.writeFile(path.join(apiDir, 'mapping-meta.json'), JSON.stringify(mappingMeta), 'utf8'),
    ];

    const feedsMeta: StaticPublicFeedsMeta['feeds'] = {};

    if (!options.skipFeeds) {
      const [fullRes, storyRes] = await Promise.all([
        fetchPublicFeedXml(FREE_PUBLIC_FULL_URL, fetcher),
        fetchPublicFeedXml(FREE_PUBLIC_STORY_URL, fetcher),
      ]);

      feedsMeta.full = fullRes.meta;
      feedsMeta.story = storyRes.meta;

      writes.push(
        fs.writeFile(path.join(feedsDir, 'full.xml'), fullRes.xml, 'utf8'),
        fs.writeFile(path.join(feedsDir, 'story.xml'), storyRes.xml, 'utf8')
      );
    }

    const publicFeedsMeta: StaticPublicFeedsMeta = {
      builtAt: new Date().toISOString(),
      mappingUpdatedAt: mapping.updatedAt,
      episodeCount,
      feeds: feedsMeta,
    };

    writes.push(
      fs.writeFile(
        path.join(feedsDir, 'meta.json'),
        JSON.stringify(publicFeedsMeta, null, 2),
        'utf8'
      )
    );

    await Promise.all(writes);
    return publicFeedsMeta;
  } finally {
    if (prevRemoteFlag === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
    else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevRemoteFlag;
  }
}

async function main(): Promise<void> {
  const skipFeeds = process.argv.includes('--skip-feeds');
  const meta = await buildStaticApiArtifacts({ skipFeeds });
  console.log(
    `[build-static-api] Wrote dist/api/mapping.json (${meta.episodeCount} episodes)` +
      (skipFeeds
        ? ' [skipped public RSS fetch]'
        : ` + public RSS snapshots (full=${meta.feeds.full?.bytes ?? 0}B, story=${meta.feeds.story?.bytes ?? 0}B)`)
  );
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isEntrypoint) {
  main().catch((err) => {
    console.error('[build-static-api] Failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
