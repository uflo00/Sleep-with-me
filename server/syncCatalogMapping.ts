import 'dotenv/config';
import type { FeedKind, UnmappedFeedItem } from '../src/types/podcast.ts';
import { buildCatalogFromParsedFeeds, mergeCuratedSeriesFeed } from '../src/lib/catalog/builder.ts';
import { LOCAL_ARTWORK, parseRssFeed, type ParsedFeed } from '../src/lib/catalog/rssParser.ts';
import { FEED_DEFINITIONS, type FeedDefinition } from '../src/lib/feedRegistry.ts';
import { createDefaultClassifier, type EpisodeClassifier } from './classifier.ts';
import { mergeMappingEntriesAtomic, readMappingFile } from './mappingStore.ts';

const CLASSIFIER_BATCH_SIZE = 25;
const FEED_FETCH_TIMEOUT_MS = 30_000;

interface ConfiguredFeedSource {
  definition: FeedDefinition;
  url: string;
}

function readConfiguredFeeds(): ConfiguredFeedSource[] {
  return FEED_DEFINITIONS.map((definition) => ({
    definition,
    url: process.env[definition.envVar]?.trim() || '',
  }));
}

function emptyFeed(feed: FeedKind): ParsedFeed {
  return { channelArtwork: LOCAL_ARTWORK[feed], items: [] };
}

async function fetchFeedSafely(source: ConfiguredFeedSource): Promise<ParsedFeed> {
  const { feedKind, label, envVar } = source.definition;
  if (!source.url) return emptyFeed(feedKind);

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(source.url);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error('non-HTTP protocol');
    }
  } catch {
    console.warn(`[sync-mapping] Skipping ${label} (${envVar}): invalid URL.`);
    return emptyFeed(feedKind);
  }

  const res = await fetch(parsedUrl.toString(), {
    headers: {
      Accept: 'application/rss+xml, application/xml, text/xml, */*',
      'User-Agent': 'SleepWithMeCatalogSync/1.0',
    },
    signal: AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch ${label} (${envVar}): HTTP ${res.status}`);
  }

  const xml = await res.text();
  if (!xml.includes('<item')) {
    console.warn(`[sync-mapping] ${label} (${envVar}) returned no <item> entries.`);
    return emptyFeed(feedKind);
  }

  const parsed = parseRssFeed(xml, feedKind);
  console.log(`[sync-mapping] Fetched ${label}: ${parsed.items.length} items`);
  return parsed;
}

export async function runSync(
  classifier: EpisodeClassifier = createDefaultClassifier()
): Promise<void> {
  // Always read directly from the local checkout during sync runs
  process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';

  const sources = readConfiguredFeeds();
  const configuredList = sources.filter((s) => s.url.length > 0);
  if (configuredList.length === 0) {
    const envNames = FEED_DEFINITIONS.map((d) => d.envVar).join(', ');
    console.log(
      `[sync-mapping] No feed secrets configured yet. Set ${envNames} to enable automated catalog sync.`
    );
    return;
  }

  const [fetchedFeeds, mapping] = await Promise.all([
    Promise.all(sources.map((src) => fetchFeedSafely(src))),
    readMappingFile(),
  ]);

  const parsedByKey = new Map<string, ParsedFeed>();
  sources.forEach((src, idx) => {
    parsedByKey.set(src.definition.key, fetchedFeeds[idx]);
  });

  const fullParsed = parsedByKey.get('fullUrl') ?? emptyFeed('full');
  const bonusParsed = parsedByKey.get('bonusUrl') ?? emptyFeed('bonus');
  const storyParsed = parsedByKey.get('storyUrl') ?? emptyFeed('story');
  const allNightParsed = parsedByKey.get('allIntroAllNightUrl') ?? emptyFeed('all_night');

  const mergeTargets = {
    full: fullParsed.items,
    bonus: bonusParsed.items,
    story: storyParsed.items,
    allNight: allNightParsed.items,
  };

  for (const src of sources) {
    if (!src.definition.curatedSeriesHint) continue;
    const curated = parsedByKey.get(src.definition.key);
    if (curated) {
      mergeCuratedSeriesFeed(curated.items, src.definition.curatedSeriesHint, mergeTargets);
    }
  }

  const catalog = buildCatalogFromParsedFeeds(
    fullParsed,
    bonusParsed,
    storyParsed,
    mapping,
    allNightParsed
  );

  // Deduplicate unmapped items by id and process Full/Bonus/All-Night before Story-Only
  const uniqueMap = new Map<string, UnmappedFeedItem>();
  for (const item of catalog.unmappedItems) {
    if (!mapping.episodes[item.id] && !uniqueMap.has(item.id)) {
      uniqueMap.set(item.id, item);
    }
  }
  const unmapped = Array.from(uniqueMap.values()).sort(
    (a, b) => (a.feed === 'story' ? 1 : 0) - (b.feed === 'story' ? 1 : 0)
  );

  if (unmapped.length === 0) {
    console.log(
      `[sync-mapping] Catalog mapping is already up to date (0 new episodes across ${Object.keys(mapping.episodes).length} mapped entries).`
    );
    return;
  }

  if (!classifier.isConfigured()) {
    throw new Error(
      `Found ${unmapped.length} unmapped episode(s), but classifier "${classifier.name}" is not configured (missing API key).`
    );
  }

  console.log(
    `[sync-mapping] Classifying ${unmapped.length} new episode(s) with ${classifier.name}...`
  );

  let totalAppended = 0;
  for (let i = 0; i < unmapped.length; i += CLASSIFIER_BATCH_SIZE) {
    const batch = unmapped.slice(i, i + CLASSIFIER_BATCH_SIZE);
    const currentMapping = await readMappingFile();
    const stillMissing = batch.filter((item) => !currentMapping.episodes[item.id]);
    if (stillMissing.length === 0) continue;

    const newEntries = await classifier.classifyBatch(stillMissing, currentMapping);
    const { updatedCount } = await mergeMappingEntriesAtomic(newEntries);
    totalAppended += updatedCount;
    console.log(
      `[sync-mapping] Batch ${Math.floor(i / CLASSIFIER_BATCH_SIZE) + 1}: appended ${updatedCount} episode(s) to data/catalog-updates.jsonl`
    );
  }

  console.log(`[sync-mapping] Done. Total appended: ${totalAppended}.`);
}

runSync().catch((err) => {
  console.error('[sync-mapping] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
