import type {
  CatalogMappingFile,
  CatalogResponse,
  EpisodeMappingEntry,
  FeedKind,
  UnmappedFeedItem,
} from '../../types/podcast';
import { readCachedCatalog, writeCachedCatalog } from '../catalogCache';
import { getFeedSignature, getPublicFeedProxyPath, type FeedConfig } from '../feedConfig';
import { buildCatalogFromParsedFeeds, mergeCuratedSeriesFeed } from './builder';
import { LOCAL_ARTWORK, parseRssFeed, type ParsedFeed } from './rssParser';

const CACHE_TTL_MS = 15 * 60 * 1000;
const FEED_FETCH_TIMEOUT_MS = 25_000;
const GEMINI_BATCH_LIMIT = 25;

function createTimeoutSignal(parentSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS);
  if (!parentSignal) return timeoutSignal;
  return AbortSignal.any([parentSignal, timeoutSignal]);
}

function emptyFeed(feed: FeedKind): ParsedFeed {
  return { channelArtwork: LOCAL_ARTWORK[feed], items: [] };
}

async function fetchFeedOrEmpty(
  url: string,
  feed: FeedKind,
  signal?: AbortSignal
): Promise<ParsedFeed> {
  const trimmed = url.trim();
  if (!trimmed) return emptyFeed(feed);

  const proxyPath = getPublicFeedProxyPath(trimmed);
  if (proxyPath) {
    try {
      const proxyRes = await fetch(proxyPath, { signal: createTimeoutSignal(signal) });
      if (proxyRes.ok) {
        const xml = await proxyRes.text();
        if (xml.includes('<item')) {
          return parseRssFeed(xml, feed);
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fall through to direct fetch if running without backend
    }
  }

  const res = await fetch(trimmed, { signal: createTimeoutSignal(signal) });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${feed} feed (HTTP ${res.status})`);
  }
  const xml = await res.text();
  return parseRssFeed(xml, feed);
}

export async function fetchServerMapping(
  signal?: AbortSignal
): Promise<CatalogMappingFile | null> {
  try {
    const res = await fetch('/api/mapping', { cache: 'no-store', signal });
    if (!res.ok) return null;
    return (await res.json()) as CatalogMappingFile;
  } catch {
    return null;
  }
}

export async function fetchServerMappingMeta(
  signal?: AbortSignal
): Promise<{ updatedAt: string } | null> {
  try {
    const res = await fetch('/api/mapping/meta', { cache: 'no-store', signal });
    if (!res.ok) return null;
    return (await res.json()) as { updatedAt: string };
  } catch {
    return null;
  }
}

export async function updateMappingViaGemini(
  items: UnmappedFeedItem[],
  signal?: AbortSignal
): Promise<{
  updatedCount: number;
  entries: Record<string, EpisodeMappingEntry>;
} | null> {
  if (items.length === 0) return null;
  const res = await fetch('/api/mapping/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: items.slice(0, GEMINI_BATCH_LIMIT) }),
    signal,
  });

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    // Handle non-JSON 502/504 proxy responses cleanly
  }

  if (!res.ok) {
    const errorMsg =
      payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `Auto-mapping failed (HTTP ${res.status})`;
    throw new Error(errorMsg);
  }

  return payload as {
    updatedCount: number;
    entries: Record<string, EpisodeMappingEntry>;
  };
}

export async function loadClientCatalog(
  config: FeedConfig,
  options?: {
    forceRefresh?: boolean;
    onStatus?: (msg: string) => void;
    onCachedCatalog?: (catalog: CatalogResponse) => void;
    mappingOverride?: CatalogMappingFile | null;
    signal?: AbortSignal;
  }
): Promise<CatalogResponse> {
  const signature = getFeedSignature(config);
  const signal = options?.signal;
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!options?.mappingOverride) {
    const cached = await readCachedCatalog(signature);
    if (cached) {
      if (isOffline) {
        return cached.catalog;
      }
      if (!options?.forceRefresh) {
        options?.onCachedCatalog?.(cached.catalog);
        const meta = await fetchServerMappingMeta(signal);
        if (signal?.aborted) {
          throw new DOMException('Catalog load aborted', 'AbortError');
        }
        if (
          Date.now() - cached.cachedAt < CACHE_TTL_MS &&
          (!meta?.updatedAt || cached.catalog.stats.mappingUpdatedAt === meta.updatedAt)
        ) {
          return cached.catalog;
        }
      }
    } else if (isOffline) {
      throw new Error('You are offline and no cached catalog is available yet.');
    }
  }

  options?.onStatus?.('Downloading RSS feeds and episode mapping...');

  let fullParsed: ParsedFeed;
  let bonusParsed: ParsedFeed;
  let storyParsed: ParsedFeed;
  let allNightParsed: ParsedFeed;
  let serverMapping: CatalogMappingFile | null = options?.mappingOverride ?? null;

  try {
    const [fullSettled, bonusSettled, storySettled, allNightSettled, snoreTrekSettled, gbboSettled, mapRes] =
      await Promise.all([
        fetchFeedOrEmpty(config.fullUrl, 'full', signal).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        ),
        fetchFeedOrEmpty(config.bonusUrl, 'bonus', signal).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        ),
        fetchFeedOrEmpty(config.storyUrl, 'story', signal).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        ),
        fetchFeedOrEmpty(config.allIntroAllNightUrl, 'all_night', signal).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        ),
        fetchFeedOrEmpty(config.snoreTrekUrl, 'full', signal).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        ),
        fetchFeedOrEmpty(config.gbboUrl, 'full', signal).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        ),
        serverMapping ? Promise.resolve(serverMapping) : fetchServerMapping(signal),
      ]);

    if (signal?.aborted) {
      throw new DOMException('Catalog load aborted', 'AbortError');
    }

    // Only fail the entire catalog load if every configured feed failed
    const configuredResults = [
      { configured: Boolean(config.fullUrl.trim()), settled: fullSettled },
      { configured: Boolean(config.bonusUrl.trim()), settled: bonusSettled },
      { configured: Boolean(config.storyUrl.trim()), settled: storySettled },
      { configured: Boolean(config.allIntroAllNightUrl.trim()), settled: allNightSettled },
      { configured: Boolean(config.snoreTrekUrl.trim()), settled: snoreTrekSettled },
      { configured: Boolean(config.gbboUrl.trim()), settled: gbboSettled },
    ].filter((r) => r.configured);

    const anySucceeded = configuredResults.some((r) => r.settled.ok);
    if (configuredResults.length > 0 && !anySucceeded) {
      const firstError = configuredResults.find((r) => !r.settled.ok)?.settled;
      throw firstError && !firstError.ok
        ? firstError.error
        : new Error('Unable to download RSS feeds.');
    }

    const fullRes = fullSettled.ok ? fullSettled.value : emptyFeed('full');
    const bonusRes = bonusSettled.ok ? bonusSettled.value : emptyFeed('bonus');
    const storyRes = storySettled.ok ? storySettled.value : emptyFeed('story');
    const allNightRes = allNightSettled.ok ? allNightSettled.value : emptyFeed('all_night');
    const snoreTrekRes = snoreTrekSettled.ok ? snoreTrekSettled.value : emptyFeed('full');
    const gbboRes = gbboSettled.ok ? gbboSettled.value : emptyFeed('full');

    fullParsed = { channelArtwork: fullRes.channelArtwork, items: [...fullRes.items] };
    bonusParsed = { channelArtwork: bonusRes.channelArtwork, items: [...bonusRes.items] };
    storyParsed = { channelArtwork: storyRes.channelArtwork, items: [...storyRes.items] };
    allNightParsed = {
      channelArtwork: allNightRes.channelArtwork,
      items: [...allNightRes.items],
    };

    const mergeTargets = {
      full: fullParsed.items,
      bonus: bonusParsed.items,
      story: storyParsed.items,
      allNight: allNightParsed.items,
    };
    mergeCuratedSeriesFeed(snoreTrekRes.items, 'Star Trek', mergeTargets);
    mergeCuratedSeriesFeed(gbboRes.items, 'Great British Bake Off to Sleep', mergeTargets);

    serverMapping = mapRes;
  } catch (err) {
    if (signal?.aborted) throw err;
    const fallback = await readCachedCatalog(signature);
    if (fallback) return fallback.catalog;
    throw err;
  }

  options?.onStatus?.('Linking Story-Only cuts and grouping series...');

  const catalog = buildCatalogFromParsedFeeds(
    fullParsed,
    bonusParsed,
    storyParsed,
    serverMapping,
    allNightParsed
  );

  await writeCachedCatalog(signature, catalog);
  return catalog;
}
