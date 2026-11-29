import 'dotenv/config';
import type { FeedKind, UnmappedFeedItem } from '../src/types/podcast.ts';
import { buildCatalogFromParsedFeeds, mergeCuratedSeriesFeed } from '../src/lib/catalog/builder.ts';
import { LOCAL_ARTWORK, parseRssFeed, type ParsedFeed } from '../src/lib/catalog/rssParser.ts';
import { classifyNewEpisodesWithGemini } from './geminiClassifier.ts';
import { mergeMappingEntriesAtomic, readMappingFile } from './mappingStore.ts';

const GEMINI_BATCH_SIZE = 25;
const FEED_FETCH_TIMEOUT_MS = 30_000;

interface ConfiguredFeedSource {
  envVar: string;
  label: string;
  url: string;
}

function readConfiguredFeeds(): {
  full: ConfiguredFeedSource;
  bonus: ConfiguredFeedSource;
  story: ConfiguredFeedSource;
  allNight: ConfiguredFeedSource;
  snoreTrek: ConfiguredFeedSource;
  gbbo: ConfiguredFeedSource;
} {
  return {
    full: {
      envVar: 'SWM_FULL_FEED_URL',
      label: 'Full Episodes',
      url: process.env.SWM_FULL_FEED_URL?.trim() || '',
    },
    bonus: {
      envVar: 'SWM_BONUS_FEED_URL',
      label: 'Bonus Episodes',
      url: process.env.SWM_BONUS_FEED_URL?.trim() || '',
    },
    story: {
      envVar: 'SWM_STORY_FEED_URL',
      label: 'Story Only',
      url: process.env.SWM_STORY_FEED_URL?.trim() || '',
    },
    allNight: {
      envVar: 'SWM_ALLNIGHT_FEED_URL',
      label: 'All Intro / All Nights',
      url: process.env.SWM_ALLNIGHT_FEED_URL?.trim() || '',
    },
    snoreTrek: {
      envVar: 'SWM_SNORETREK_FEED_URL',
      label: 'Snore Trek TNG',
      url: process.env.SWM_SNORETREK_FEED_URL?.trim() || '',
    },
    gbbo: {
      envVar: 'SWM_GBBO_FEED_URL',
      label: 'Great British Bake You Off to Sleep',
      url: process.env.SWM_GBBO_FEED_URL?.trim() || '',
    },
  };
}

function emptyFeed(feed: FeedKind): ParsedFeed {
  return { channelArtwork: LOCAL_ARTWORK[feed], items: [] };
}

async function fetchFeedSafely(source: ConfiguredFeedSource, feed: FeedKind): Promise<ParsedFeed> {
  if (!source.url) return emptyFeed(feed);

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(source.url);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error('non-HTTP protocol');
    }
  } catch {
    console.warn(`[sync-mapping] Skipping ${source.label} (${source.envVar}): invalid URL.`);
    return emptyFeed(feed);
  }

  const res = await fetch(parsedUrl.toString(), {
    headers: {
      Accept: 'application/rss+xml, application/xml, text/xml, */*',
      'User-Agent': 'SleepWithMeCatalogSync/1.0',
    },
    signal: AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch ${source.label} (${source.envVar}): HTTP ${res.status}`);
  }

  const xml = await res.text();
  if (!xml.includes('<item')) {
    console.warn(`[sync-mapping] ${source.label} (${source.envVar}) returned no <item> entries.`);
    return emptyFeed(feed);
  }

  const parsed = parseRssFeed(xml, feed);
  console.log(`[sync-mapping] Fetched ${source.label}: ${parsed.items.length} items`);
  return parsed;
}

async function runSync(): Promise<void> {
  // Always read directly from the local checkout during sync runs
  process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';

  const feeds = readConfiguredFeeds();
  const configuredList = Object.values(feeds).filter((f) => f.url.length > 0);
  if (configuredList.length === 0) {
    console.log(
      '[sync-mapping] No SWM_*_FEED_URL secrets configured yet. Set SWM_FULL_FEED_URL (and optional SWM_BONUS_FEED_URL, SWM_STORY_FEED_URL, SWM_ALLNIGHT_FEED_URL, SWM_SNORETREK_FEED_URL, SWM_GBBO_FEED_URL) to enable automated catalog sync.'
    );
    return;
  }

  const [fullParsed, bonusParsed, storyParsed, allNightParsed, snoreTrekParsed, gbboParsed, mapping] =
    await Promise.all([
      fetchFeedSafely(feeds.full, 'full'),
      fetchFeedSafely(feeds.bonus, 'bonus'),
      fetchFeedSafely(feeds.story, 'story'),
      fetchFeedSafely(feeds.allNight, 'all_night'),
      fetchFeedSafely(feeds.snoreTrek, 'full'),
      fetchFeedSafely(feeds.gbbo, 'full'),
      readMappingFile(),
    ]);

  const mergeTargets = {
    full: fullParsed.items,
    bonus: bonusParsed.items,
    story: storyParsed.items,
    allNight: allNightParsed.items,
  };
  mergeCuratedSeriesFeed(snoreTrekParsed.items, 'Star Trek', mergeTargets);
  mergeCuratedSeriesFeed(gbboParsed.items, 'Great British Bake Off to Sleep', mergeTargets);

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

  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error(
      `Found ${unmapped.length} unmapped episode(s), but GEMINI_API_KEY is not configured.`
    );
  }

  console.log(`[sync-mapping] Classifying ${unmapped.length} new episode(s) with Gemini...`);

  let totalAppended = 0;
  for (let i = 0; i < unmapped.length; i += GEMINI_BATCH_SIZE) {
    const batch = unmapped.slice(i, i + GEMINI_BATCH_SIZE);
    const currentMapping = await readMappingFile();
    const stillMissing = batch.filter((item) => !currentMapping.episodes[item.id]);
    if (stillMissing.length === 0) continue;

    const newEntries = await classifyNewEpisodesWithGemini(stillMissing, currentMapping);
    const { updatedCount } = await mergeMappingEntriesAtomic(newEntries);
    totalAppended += updatedCount;
    console.log(
      `[sync-mapping] Batch ${Math.floor(i / GEMINI_BATCH_SIZE) + 1}: appended ${updatedCount} episode(s) to data/catalog-updates.jsonl`
    );
  }

  console.log(`[sync-mapping] Done. Total appended: ${totalAppended}.`);
}

runSync().catch((err) => {
  console.error('[sync-mapping] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
