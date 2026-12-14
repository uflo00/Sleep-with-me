import type {
  AudioCut,
  BulkDownloadScope,
  CutKind,
  DownloadJobState,
  OfflineCutPreference,
  OfflineDownloadMeta,
  OfflinePreferences,
  ProgressEntry,
  UnifiedEpisode,
} from '../types/podcast';
import {
  getEpisodeListenCount,
  getEpisodeProgressSummary,
  sortSeriesEpisodesChronologically,
} from './episodeProgress';

export const DEFAULT_OFFLINE_PREFERENCES: OfflinePreferences = {
  preferredCut: 'full',
  fallbackToOtherCut: true,
  hasChosenPreference: false,
};

/** ~128 kbps MP3 = 16 KB/sec (~57.6 MB/hour), typical for Sleep With Me audio cuts. */
const ESTIMATED_BYTES_PER_SEC = 16_000;
const FALLBACK_FULL_SIZE_BYTES = 58 * 1024 * 1024;
const FALLBACK_STORY_SIZE_BYTES = 38 * 1024 * 1024;

export function makeOfflineKey(episodeId: string, cutKind: CutKind): string {
  return `${episodeId}::${cutKind}`;
}

export function getEpisodeAvailableCuts(episode: UnifiedEpisode): AudioCut[] {
  const cuts: AudioCut[] = [];
  if (episode.fullCut) cuts.push(episode.fullCut);
  if (episode.storyCut && !(episode.storyCut.isSynthetic && episode.fullCut)) {
    cuts.push(episode.storyCut);
  }
  if (episode.originalCut) cuts.push(episode.originalCut);
  return cuts;
}

export function episodeHasBothFullAndStory(episode: UnifiedEpisode): boolean {
  return Boolean(episode.fullCut && episode.storyCut && !episode.storyCut.isSynthetic);
}

/**
 * Resolves which audio cut to download for an episode given the user's preferred cut
 * (`full` or `story`) and whether falling back to the alternate cut is allowed.
 */
export function resolveDownloadCut(
  episode: UnifiedEpisode,
  preferredCut: OfflineCutPreference,
  fallbackToOtherCut: boolean
): { cut: AudioCut; isFallback: boolean } | null {
  if (preferredCut === 'story') {
    if (episode.storyCut) {
      if (episode.storyCut.isSynthetic && episode.fullCut) {
        // Synthetic Story ✨ plays from the Full MP3 at clipStartSec, so download Full once to cover both.
        return { cut: episode.fullCut, isFallback: false };
      }
      return { cut: episode.storyCut, isFallback: false };
    }
    if (fallbackToOtherCut) {
      const alt = episode.fullCut ?? episode.originalCut;
      if (alt) return { cut: alt, isFallback: true };
    }
    return null;
  }

  const primary = episode.fullCut ?? episode.originalCut;
  if (primary) return { cut: primary, isFallback: false };
  if (fallbackToOtherCut && episode.storyCut) {
    return { cut: episode.storyCut, isFallback: true };
  }
  return null;
}

export function estimateCutSizeBytes(cut: AudioCut): number {
  if (Number.isFinite(cut.durationSec) && cut.durationSec > 0) {
    return Math.round(cut.durationSec * ESTIMATED_BYTES_PER_SEC);
  }
  return cut.kind === 'story' ? FALLBACK_STORY_SIZE_BYTES : FALLBACK_FULL_SIZE_BYTES;
}

export interface BulkDownloadTarget {
  episode: UnifiedEpisode;
  cut: AudioCut;
  key: string;
  isFallback: boolean;
  estimatedBytes: number;
}

export interface BulkDownloadPlan {
  scopeEpisodesCount: number;
  unplayedCount: number;
  targets: BulkDownloadTarget[];
  alreadyDownloadedCount: number;
  alreadyDownloadedKeys: string[];
  fallbackCount: number;
  skippedUnavailableCount: number;
  estimatedBytes: number;
}

export function planBulkDownload(params: {
  episodes: UnifiedEpisode[];
  preferredCut: OfflineCutPreference;
  fallbackToOtherCut: boolean;
  scope: BulkDownloadScope;
  progressMap: Record<string, ProgressEntry>;
  targetLap?: number;
  downloadedMap: Record<string, OfflineDownloadMeta>;
  activeJobs?: Record<string, DownloadJobState>;
}): BulkDownloadPlan {
  const {
    episodes,
    preferredCut,
    fallbackToOtherCut,
    scope,
    progressMap,
    targetLap = 1,
    downloadedMap,
    activeJobs = {},
  } = params;

  const isUnplayedOnLap = (ep: UnifiedEpisode): boolean => {
    const summary = getEpisodeProgressSummary(ep, progressMap, null, 'full');
    if (summary?.inProgress) return true;
    return getEpisodeListenCount(ep, progressMap) < targetLap;
  };

  const unplayedList = episodes.filter(isUnplayedOnLap);

  const candidates =
    scope === 'unplayed'
      ? unplayedList
      : scope === 'next_5'
        ? unplayedList.length > 0
          ? unplayedList
          : episodes
        : episodes;

  const targetLimit = scope === 'next_5' ? 5 : Number.POSITIVE_INFINITY;

  const targets: BulkDownloadTarget[] = [];
  const alreadyDownloadedKeys: string[] = [];
  let alreadyDownloadedCount = 0;
  let fallbackCount = 0;
  let skippedUnavailableCount = 0;
  let estimatedBytes = 0;
  let eligibleSeen = 0;

  for (const episode of candidates) {
    if (targets.length >= targetLimit) break;

    const resolved = resolveDownloadCut(episode, preferredCut, fallbackToOtherCut);
    if (!resolved) {
      skippedUnavailableCount += 1;
      continue;
    }

    eligibleSeen += 1;
    const key = makeOfflineKey(episode.id, resolved.cut.kind);
    if (downloadedMap[key]) {
      alreadyDownloadedCount += 1;
      alreadyDownloadedKeys.push(key);
      continue;
    }

    const existingJob = activeJobs[key];
    if (existingJob && (existingJob.status === 'queued' || existingJob.status === 'downloading')) {
      continue;
    }

    if (resolved.isFallback) fallbackCount += 1;
    const est = estimateCutSizeBytes(resolved.cut);
    estimatedBytes += est;
    targets.push({
      episode,
      cut: resolved.cut,
      key,
      isFallback: resolved.isFallback,
      estimatedBytes: est,
    });
  }

  return {
    scopeEpisodesCount: scope === 'next_5' ? Math.min(5, eligibleSeen) : candidates.length,
    unplayedCount: unplayedList.length,
    targets,
    alreadyDownloadedCount,
    alreadyDownloadedKeys,
    fallbackCount,
    skippedUnavailableCount,
    estimatedBytes,
  };
}

export interface OfflineScopeStats {
  totalEpisodes: number;
  downloadedEpisodes: number;
  downloadedKeys: string[];
  activeKeys: string[];
  activeCount: number;
  totalBytes: number;
  allDownloaded: boolean;
}

export function computeOfflineScopeStats(
  episodes: UnifiedEpisode[],
  downloadedMap: Record<string, OfflineDownloadMeta>,
  activeJobs: Record<string, DownloadJobState>
): OfflineScopeStats {
  let downloadedEpisodes = 0;
  const downloadedKeys: string[] = [];
  const activeKeys: string[] = [];
  let totalBytes = 0;

  for (const ep of episodes) {
    let epDownloaded = false;
    for (const cutKind of ['full', 'story', 'original'] as const) {
      const key = makeOfflineKey(ep.id, cutKind);
      const meta = downloadedMap[key];
      if (meta) {
        epDownloaded = true;
        downloadedKeys.push(key);
        totalBytes += meta.sizeBytes;
      }
      const job = activeJobs[key];
      if (job && (job.status === 'queued' || job.status === 'downloading')) {
        activeKeys.push(key);
      }
    }
    if (epDownloaded) downloadedEpisodes += 1;
  }

  return {
    totalEpisodes: episodes.length,
    downloadedEpisodes,
    downloadedKeys,
    activeKeys,
    activeCount: activeKeys.length,
    totalBytes,
    allDownloaded: episodes.length > 0 && downloadedEpisodes >= episodes.length,
  };
}

export interface OfflineSeasonGroup {
  seasonLabel: string;
  items: OfflineDownloadMeta[];
  totalBytes: number;
}

export interface OfflineSeriesGroup {
  groupKey: string;
  series: string;
  subSeries: string | null;
  title: string;
  artworkUrl: string;
  fallbackArtwork: string;
  seasons: OfflineSeasonGroup[];
  allKeys: string[];
  episodeCount: number;
  totalBytes: number;
  latestDownloadedAt: number;
}

/**
 * Groups downloaded cuts cleanly by Series (+ optional Sub-Series) -> Season -> Episodes
 * for the Downloads manager tab.
 */
export function groupOfflineDownloads(
  metaList: OfflineDownloadMeta[],
  catalogEpisodesById?: ReadonlyMap<string, UnifiedEpisode>
): OfflineSeriesGroup[] {
  const bySeries = new Map<
    string,
    {
      series: string;
      subSeries: string | null;
      items: OfflineDownloadMeta[];
      latestDownloadedAt: number;
    }
  >();

  for (const rawMeta of metaList) {
    const ep = catalogEpisodesById?.get(rawMeta.episodeId) ?? rawMeta.episodeSnapshot;
    const meta: OfflineDownloadMeta =
      ep !== rawMeta.episodeSnapshot ? { ...rawMeta, episodeSnapshot: ep } : rawMeta;
    const groupKey = ep.subSeries ? `${ep.series}::${ep.subSeries}` : ep.series;
    const existing = bySeries.get(groupKey);
    if (existing) {
      existing.items.push(meta);
      if (meta.downloadedAt > existing.latestDownloadedAt) {
        existing.latestDownloadedAt = meta.downloadedAt;
      }
    } else {
      bySeries.set(groupKey, {
        series: ep.series,
        subSeries: ep.subSeries,
        items: [meta],
        latestDownloadedAt: meta.downloadedAt,
      });
    }
  }

  const groups: OfflineSeriesGroup[] = [];
  for (const [groupKey, entry] of bySeries.entries()) {
    const bySeason = new Map<string, OfflineDownloadMeta[]>();
    const uniqueEpisodeIds = new Set<string>();
    let totalBytes = 0;

    for (const item of entry.items) {
      const seasonLabel = item.episodeSnapshot.season || 'Episodes';
      const list = bySeason.get(seasonLabel);
      if (list) list.push(item);
      else bySeason.set(seasonLabel, [item]);
      uniqueEpisodeIds.add(item.episodeId);
      totalBytes += item.sizeBytes;
    }

    const seasons: OfflineSeasonGroup[] = [];
    for (const [seasonLabel, items] of bySeason.entries()) {
      // Sort items chronologically within each season
      const sortedEps = sortSeriesEpisodesChronologically(items.map((i) => i.episodeSnapshot));
      const orderIndex = new Map<string, number>();
      sortedEps.forEach((ep, idx) => {
        if (!orderIndex.has(ep.id)) orderIndex.set(ep.id, idx);
      });
      const sortedItems = [...items].sort((a, b) => {
        const idxDiff = (orderIndex.get(a.episodeId) ?? 0) - (orderIndex.get(b.episodeId) ?? 0);
        if (idxDiff !== 0) return idxDiff;
        const cutRank = (k: CutKind) => (k === 'full' ? 0 : k === 'story' ? 1 : 2);
        return cutRank(a.cutKind) - cutRank(b.cutKind);
      });
      seasons.push({
        seasonLabel,
        items: sortedItems,
        totalBytes: sortedItems.reduce((sum, i) => sum + i.sizeBytes, 0),
      });
    }

    // Order seasons by their first episode's seasonOrder (or alphabetically)
    seasons.sort((a, b) => {
      const aOrder = a.items[0]?.episodeSnapshot.seasonOrder;
      const bOrder = b.items[0]?.episodeSnapshot.seasonOrder;
      if (aOrder != null && bOrder != null && aOrder !== bOrder) return aOrder - bOrder;
      if (aOrder != null && bOrder == null) return -1;
      if (aOrder == null && bOrder != null) return 1;
      return a.seasonLabel.localeCompare(b.seasonLabel);
    });

    const sampleEp = seasons[0]?.items[0]?.episodeSnapshot ?? entry.items[0].episodeSnapshot;
    groups.push({
      groupKey,
      series: entry.series,
      subSeries: entry.subSeries,
      title: entry.subSeries ? `${entry.series} · ${entry.subSeries}` : entry.series,
      artworkUrl: sampleEp.artworkUrl,
      fallbackArtwork: sampleEp.fallbackArtwork || '/artwork/art_full.jpg',
      seasons,
      allKeys: entry.items.map((i) => i.key),
      episodeCount: uniqueEpisodeIds.size,
      totalBytes,
      latestDownloadedAt: entry.latestDownloadedAt,
    });
  }

  // Most recently downloaded series first
  groups.sort((a, b) => b.latestDownloadedAt - a.latestDownloadedAt || a.title.localeCompare(b.title));
  return groups;
}

/**
 * Returns download keys whose episodes have been completed (not currently in progress).
 * Used for the 1-tap "Clear finished downloads" action.
 */
export function getFinishedDownloadKeys(
  downloadedMap: Record<string, OfflineDownloadMeta>,
  progressMap: Record<string, ProgressEntry>
): string[] {
  const keys: string[] = [];
  for (const meta of Object.values(downloadedMap)) {
    const ep = meta.episodeSnapshot;
    const summary = getEpisodeProgressSummary(ep, progressMap, null, meta.cutKind);
    const listenCount = summary?.listenCount ?? getEpisodeListenCount(ep, progressMap);
    if (listenCount > 0 && !summary?.inProgress) {
      keys.push(meta.key);
    }
  }
  return keys;
}
