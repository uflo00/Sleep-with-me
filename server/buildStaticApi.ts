import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalogFromParsedFeeds } from '../src/lib/catalog/builder.ts';
import { LOCAL_ARTWORK, parseRssFeed, type ParsedFeed } from '../src/lib/catalog/rssParser.ts';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedRegistry.ts';
import {
  extractSupercastToken,
  PLUS_FEED_SLOTS,
  type PlusFeedSlot,
} from '../src/lib/podcastFeeds.ts';
import type { FeedKind } from '../src/types/podcast.ts';
import { readMappingFile } from './mappingStore.ts';
import { buildSeriesFeeds } from './seriesFeedsBuilder.ts';

const FETCH_TIMEOUT_MS = 25_000;
const BUILDER_USER_AGENT =
  'SleepWithMeStaticBuilder/1.0 (+https://github.com/uflo00/Sleep-with-me)';

function isDirectEntrypoint(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === path.resolve(fileURLToPath(metaUrl));
}

function scrubSecretFromError(message: string, token: string | null, rawUrl: string): string {
  let safe = message;
  if (rawUrl) {
    safe = safe.replaceAll(rawUrl, '[REDACTED_URL]');
    try {
      const normalized = new URL(rawUrl).toString();
      if (normalized !== rawUrl) {
        safe = safe.replaceAll(normalized, '[REDACTED_URL]');
      }
    } catch {
      // Ignore unparseable URL
    }
  }
  if (token) safe = safe.replaceAll(token, '[REDACTED]');
  return safe;
}

const PLUS_SLOT_ENV_VAR: Readonly<Record<PlusFeedSlot, string>> = {
  full: 'SWM_FULL_FEED_URL',
  bonus: 'SWM_BONUS_FEED_URL',
  story: 'SWM_STORY_FEED_URL',
  all_night: 'SWM_ALLNIGHT_FEED_URL',
};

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
  seriesFeeds?: {
    freeCount: number;
    plusTemplateCount: number;
    seriesCount: number;
  };
}

export interface BuildStaticApiOptions {
  outDir?: string;
  skipFeeds?: boolean;
  skipPlusTemplates?: boolean;
  strictPlusTemplates?: boolean;
  siteOrigin?: string;
  plusFeedUrls?: Partial<Record<PlusFeedSlot, string>>;
  fetcher?: typeof fetch;
}

async function fetchRssXml(
  url: string,
  label: string,
  fetcher: typeof fetch
): Promise<{ xml: string; meta: StaticFeedSnapshotMeta }> {
  const res = await fetcher(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'User-Agent': BUILDER_USER_AGENT,
      Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch ${label} feed: HTTP ${res.status}`);
  }

  const xml = await res.text();
  if (!xml.includes('<item')) {
    throw new Error(`${label} feed returned invalid RSS (missing <item> elements).`);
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

function emptyParsedFeed(feed: FeedKind): ParsedFeed {
  return { channelArtwork: LOCAL_ARTWORK[feed], items: [] };
}

function readPlusFeedUrlsFromEnv(): Partial<Record<PlusFeedSlot, string>> {
  const urls: Partial<Record<PlusFeedSlot, string>> = {};
  for (const slot of PLUS_FEED_SLOTS) {
    const val = process.env[PLUS_SLOT_ENV_VAR[slot]]?.trim();
    if (val) urls[slot] = val;
  }
  return urls;
}

async function writeFileMap(dir: string, files: Map<string, string>): Promise<void> {
  if (files.size === 0) return;
  await fs.mkdir(dir, { recursive: true });
  await Promise.all(
    Array.from(files.entries()).map(([fileName, content]) =>
      fs.writeFile(path.join(dir, fileName), content, 'utf8')
    )
  );
}

/**
 * Generates static CDN-ready API & podcast feed artifacts inside `<outDir>/`:
 * - `api/mapping.json` & `api/mapping-meta.json` (assembled from `data/`)
 * - `api/public-feed/full.xml`, `api/public-feed/story.xml`, & `api/public-feed/meta.json`
 * - `feeds/<slug>.xml` & `feeds/<slug>-story.xml` (free per-series & sub-series RSS feeds)
 * - `feeds/plus/_templates/<slug>.xml` (token-scrubbed SWM+ templates when `SWM_*_FEED_URL` env vars exist)
 * - `feeds/manifest.json` (directory index for client UI & OPML export)
 *
 * Allows the entire SPA + catalog + free series feeds to run on Cloudflare Pages
 * with $0 egress, and SWM+ series feeds to run via a <1 ms stateless Pages Function.
 */
export async function buildStaticApiArtifacts(
  options: BuildStaticApiOptions = {}
): Promise<StaticPublicFeedsMeta> {
  const prevRemoteFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED;
  process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';

  try {
    const outDir = options.outDir ?? path.resolve(process.cwd(), 'dist');
    const apiDir = path.join(outDir, 'api');
    const publicFeedsDir = path.join(apiDir, 'public-feed');
    const seriesFeedsDir = path.join(outDir, 'feeds');
    const plusTemplatesDir = path.join(seriesFeedsDir, 'plus', '_templates');
    const fetcher = options.fetcher ?? fetch;
    const siteOrigin =
      options.siteOrigin ??
      process.env.STATIC_SITE_URL?.trim() ??
      'https://sleep-with-me-player.pages.dev';

    await Promise.all([
      fs.mkdir(publicFeedsDir, { recursive: true }),
      fs.mkdir(seriesFeedsDir, { recursive: true }),
    ]);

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
    let seriesFeedsStats: StaticPublicFeedsMeta['seriesFeeds'] = {
      freeCount: 0,
      plusTemplateCount: 0,
      seriesCount: 0,
    };

    if (!options.skipFeeds) {
      const [fullRes, storyRes] = await Promise.all([
        fetchRssXml(FREE_PUBLIC_FULL_URL, 'public full', fetcher),
        fetchRssXml(FREE_PUBLIC_STORY_URL, 'public story', fetcher),
      ]);

      feedsMeta.full = fullRes.meta;
      feedsMeta.story = storyRes.meta;

      writes.push(
        fs.writeFile(path.join(publicFeedsDir, 'full.xml'), fullRes.xml, 'utf8'),
        fs.writeFile(path.join(publicFeedsDir, 'story.xml'), storyRes.xml, 'utf8')
      );

      const freeCatalog = buildCatalogFromParsedFeeds(
        parseRssFeed(fullRes.xml, 'full'),
        emptyParsedFeed('bonus'),
        parseRssFeed(storyRes.xml, 'story'),
        mapping,
        emptyParsedFeed('all_night'),
        { enableSyntheticStoryCuts: false }
      );

      // Optional: build scrubbed SWM+ templates when SWM_*_FEED_URL secrets are present
      const strictPlusTemplates =
        options.strictPlusTemplates ??
        (process.env.CI?.trim().toLowerCase() === 'true' || process.env.CI === '1');
      let plusCatalog = null;
      const plusSlotTokens: Partial<Record<PlusFeedSlot, string>> = {};
      if (!options.skipPlusTemplates) {
        const plusUrls = options.plusFeedUrls ?? readPlusFeedUrlsFromEnv();
        const configuredSlots = PLUS_FEED_SLOTS.filter((slot) => Boolean(plusUrls[slot]));

        if (configuredSlots.length > 0) {
          const failures: string[] = [];
          const settled = await Promise.all(
            configuredSlots.map(async (slot) => {
              const url = plusUrls[slot]!;
              const token = extractSupercastToken(url);
              if (!token) {
                failures.push(`SWM+ ${slot}: invalid Supercast feed URL`);
                return { slot, parsed: emptyParsedFeed(slot), token: null as string | null };
              }
              try {
                const res = await fetchRssXml(url, `SWM+ ${slot}`, fetcher);
                const parsed = parseRssFeed(res.xml, slot);
                if (parsed.items.length === 0) {
                  throw new Error(`SWM+ ${slot} feed parsed 0 items.`);
                }
                return { slot, parsed, token };
              } catch (err) {
                const rawMsg = err instanceof Error ? err.message : 'fetch failed';
                const safeMsg = scrubSecretFromError(rawMsg, token, url);
                failures.push(`SWM+ ${slot}: ${safeMsg}`);
                return { slot, parsed: emptyParsedFeed(slot), token: null as string | null };
              }
            })
          );

          if (failures.length > 0) {
            if (strictPlusTemplates) {
              throw new Error(
                `Failed to build SWM+ templates in strict mode (${failures.join('; ')})`
              );
            }
            console.warn(
              `[build-static-api] Skipping failed SWM+ template source(s): ${failures.join('; ')}`
            );
          }

          const parsedBySlot: Record<PlusFeedSlot, ParsedFeed> = {
            full: emptyParsedFeed('full'),
            bonus: emptyParsedFeed('bonus'),
            story: emptyParsedFeed('story'),
            all_night: emptyParsedFeed('all_night'),
          };

          let totalPlusItems = 0;
          for (const entry of settled) {
            if (entry.token && entry.parsed.items.length > 0) {
              plusSlotTokens[entry.slot] = entry.token;
              parsedBySlot[entry.slot] = entry.parsed;
              totalPlusItems += entry.parsed.items.length;
            }
          }

          if (totalPlusItems > 0) {
            plusCatalog = buildCatalogFromParsedFeeds(
              parsedBySlot.full,
              parsedBySlot.bonus,
              parsedBySlot.story,
              mapping,
              parsedBySlot.all_night,
              { enableSyntheticStoryCuts: false }
            );
          }
        }
      }

      const builtSeriesFeeds = buildSeriesFeeds({
        freeCatalog,
        plusCatalog,
        plusSlotTokens,
        mappingUpdatedAt: mapping.updatedAt,
        siteOrigin,
      });

      seriesFeedsStats = {
        freeCount: builtSeriesFeeds.freeFiles.size,
        plusTemplateCount: builtSeriesFeeds.plusTemplates.size,
        seriesCount: builtSeriesFeeds.manifest.entries.length,
      };

      writes.push(
        writeFileMap(seriesFeedsDir, builtSeriesFeeds.freeFiles),
        builtSeriesFeeds.plusTemplates.size > 0
          ? writeFileMap(plusTemplatesDir, builtSeriesFeeds.plusTemplates)
          : fs.rm(plusTemplatesDir, { recursive: true, force: true }),
        fs.writeFile(
          path.join(seriesFeedsDir, 'manifest.json'),
          JSON.stringify(builtSeriesFeeds.manifest),
          'utf8'
        )
      );
    } else {
      const emptyManifest = buildSeriesFeeds({
        freeCatalog: null,
        plusCatalog: null,
        mappingUpdatedAt: mapping.updatedAt,
        siteOrigin,
      }).manifest;
      writes.push(
        fs.rm(plusTemplatesDir, { recursive: true, force: true }),
        fs.writeFile(
          path.join(seriesFeedsDir, 'manifest.json'),
          JSON.stringify(emptyManifest),
          'utf8'
        )
      );
    }

    const publicFeedsMeta: StaticPublicFeedsMeta = {
      builtAt: new Date().toISOString(),
      mappingUpdatedAt: mapping.updatedAt,
      episodeCount,
      feeds: feedsMeta,
      seriesFeeds: seriesFeedsStats,
    };

    writes.push(
      fs.writeFile(
        path.join(publicFeedsDir, 'meta.json'),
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
  const skipPlusTemplates = process.argv.includes('--skip-plus-templates');
  const strictPlusTemplates = process.argv.includes('--strict-plus-templates') ? true : undefined;
  const meta = await buildStaticApiArtifacts({
    skipFeeds,
    skipPlusTemplates,
    strictPlusTemplates,
  });
  console.log(
    `[build-static-api] Wrote dist/api/mapping.json (${meta.episodeCount} episodes)` +
      (skipFeeds
        ? ' [skipped RSS feeds]'
        : ` + public RSS snapshots (full=${meta.feeds.full?.bytes ?? 0}B, story=${meta.feeds.story?.bytes ?? 0}B) + ${meta.seriesFeeds?.freeCount ?? 0} free series feeds, ${meta.seriesFeeds?.plusTemplateCount ?? 0} SWM+ templates`)
  );
}

if (isDirectEntrypoint(import.meta.url)) {
  main().catch((err) => {
    console.error('[build-static-api] Failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
