import type {
  CatalogMappingFile,
  CatalogResponse,
  FeedKind,
} from '../../types/podcast';
import { readCachedCatalog, writeCachedCatalog } from '../catalogCache';
import {
  getFeedSignature,
  getPublicFeedProxyPath,
  isUsingFreeFeeds,
  type FeedConfig,
} from '../feedConfig';
import { buildCatalogFromParsedFeeds, mergeCuratedSeriesFeed } from './builder';
import { LOCAL_ARTWORK, parseRssFeed, type ParsedFeed } from './rssParser';

const CACHE_TTL_MS = 15 * 60 * 1000;
const FEED_FETCH_TIMEOUT_MS = 25_000;

export interface TimeoutSignalHandle {
  signal: AbortSignal;
  cleanup: () => void;
}

function createTimeoutError(): Error {
  if (typeof DOMException === 'function') {
    return new DOMException('Feed fetch timed out', 'TimeoutError');
  }
  const err = new Error('Feed fetch timed out');
  err.name = 'TimeoutError';
  return err;
}

export function createTimeoutSignal(
  parentSignal?: AbortSignal,
  timeoutMs = FEED_FETCH_TIMEOUT_MS
): TimeoutSignalHandle {
  const controller = new AbortController();

  if (parentSignal?.aborted) {
    if ('reason' in parentSignal && parentSignal.reason !== undefined) {
      controller.abort(parentSignal.reason);
    } else {
      controller.abort();
    }
    return { signal: controller.signal, cleanup: () => {} };
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    parentSignal?.removeEventListener('abort', onParentAbort);
  };

  const onParentAbort = () => {
    cleanup();
    if (parentSignal && 'reason' in parentSignal && parentSignal.reason !== undefined) {
      controller.abort(parentSignal.reason);
    } else {
      controller.abort();
    }
  };

  if (parentSignal) {
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  timer = setTimeout(() => {
    cleanup();
    controller.abort(createTimeoutError());
  }, Math.max(0, timeoutMs));

  return { signal: controller.signal, cleanup };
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
    const proxyTimeout = createTimeoutSignal(signal);
    try {
      const proxyRes = await fetch(proxyPath, { signal: proxyTimeout.signal });
      if (proxyRes.ok) {
        const xml = await proxyRes.text();
        if (xml.includes('<item')) {
          return parseRssFeed(xml, feed);
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fall through to direct fetch if running without backend
    } finally {
      proxyTimeout.cleanup();
    }
  }

  const directTimeout = createTimeoutSignal(signal);
  try {
    const res = await fetch(trimmed, { signal: directTimeout.signal });
    if (!res.ok) {
      throw new Error(`Failed to fetch ${feed} feed (HTTP ${res.status})`);
    }
    const xml = await res.text();
    if (!xml.includes('<item')) {
      throw new Error(`Invalid RSS response from ${feed} feed (no <item> elements found)`);
    }
    return parseRssFeed(xml, feed);
  } finally {
    directTimeout.cleanup();
  }
}

export async function fetchServerMapping(
  signal?: AbortSignal
): Promise<CatalogMappingFile | null> {
  try {
    const res = await fetch('/api/mapping.json', { cache: 'no-cache', signal });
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
    const res = await fetch('/api/mapping-meta.json', { cache: 'no-cache', signal });
    if (!res.ok) return null;
    return (await res.json()) as { updatedAt: string };
  } catch {
    return null;
  }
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
    if (cached && cached.catalog.episodes.length > 0) {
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

  let hasConfiguredFeeds = false;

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

    hasConfiguredFeeds = configuredResults.length > 0;
    const anySucceeded = configuredResults.some((r) => r.settled.ok);
    if (hasConfiguredFeeds && !anySucceeded) {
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
    if (fallback && fallback.catalog.episodes.length > 0) return fallback.catalog;
    throw err;
  }

  options?.onStatus?.('Linking Story-Only cuts and grouping series...');

  const catalog = buildCatalogFromParsedFeeds(
    fullParsed,
    bonusParsed,
    storyParsed,
    serverMapping,
    allNightParsed,
    { enableSyntheticStoryCuts: !isUsingFreeFeeds(config) }
  );

  if (hasConfiguredFeeds && catalog.episodes.length === 0) {
    const fallback = await readCachedCatalog(signature);
    if (fallback && fallback.catalog.episodes.length > 0) {
      return fallback.catalog;
    }
    throw new Error('Configured RSS feeds did not contain any playable episodes.');
  }

  if (catalog.episodes.length > 0) {
    await writeCachedCatalog(signature, catalog);
  }
  return catalog;
}
