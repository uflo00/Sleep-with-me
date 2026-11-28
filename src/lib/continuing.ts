import type { CutKind, ProgressEntry, UnifiedEpisode } from '../types/podcast';
import { getProgressKey } from '../hooks/useBedtimePlayer';

export interface ContinueListeningItem {
  episode: UnifiedEpisode;
  cutKind: CutKind;
  progress: ProgressEntry;
}

export interface UpNextItem {
  scopeKey: string;
  episode: UnifiedEpisode;
  previousEpisode: UnifiedEpisode;
  preferredCut: CutKind;
  lastListenedAt: number;
}

export interface EpisodeProgressSummary {
  cutKind: CutKind;
  entry: ProgressEntry;
  ratio: number;
  remainingSec: number;
  inProgress: boolean;
}

export function getEffectiveReleaseTimestamp(ep: UnifiedEpisode): number {
  const remasteredTs = ep.remasterInfo?.remasteredPubDate
    ? Date.parse(ep.remasterInfo.remasteredPubDate)
    : NaN;
  if (Number.isFinite(remasteredTs) && remasteredTs > ep.timestamp) {
    return remasteredTs;
  }
  return ep.timestamp;
}

export function getCutDurationSec(ep: UnifiedEpisode, cutKind: CutKind): number {
  if (cutKind === 'story') return ep.storyCut?.durationSec || 0;
  if (cutKind === 'original') return ep.originalCut?.durationSec || 0;
  return ep.fullCut?.durationSec || 0;
}

export function hasCut(ep: UnifiedEpisode, cutKind: CutKind): boolean {
  if (cutKind === 'story') return Boolean(ep.storyCut);
  if (cutKind === 'original') return Boolean(ep.originalCut);
  return Boolean(ep.fullCut);
}

export function getPreferredCutForEpisode(ep: UnifiedEpisode, preferred: CutKind): CutKind {
  if (hasCut(ep, preferred)) return preferred;
  if (ep.fullCut) return 'full';
  if (ep.storyCut) return 'story';
  return 'original';
}

export function getSeriesScopeKey(ep: UnifiedEpisode): string {
  return `${ep.series}::${ep.subSeries ?? ''}`;
}

export function sortSeriesEpisodesChronologically(episodes: UnifiedEpisode[]): UnifiedEpisode[] {
  const sorted = [...episodes];

  const seasonNumberedRatio = new Map<string, boolean>();
  const grouped = new Map<string, { total: number; numbered: number }>();
  for (const ep of sorted) {
    const sk = ep.season ?? '__none__';
    const cur = grouped.get(sk) ?? { total: 0, numbered: 0 };
    cur.total++;
    if (ep.episodeOrder !== null) cur.numbered++;
    grouped.set(sk, cur);
  }
  for (const [sk, stats] of grouped.entries()) {
    seasonNumberedRatio.set(sk, stats.numbered > stats.total * 0.5);
  }

  sorted.sort((a, b) => {
    const sA = a.seasonOrder ?? 999;
    const sB = b.seasonOrder ?? 999;
    if (sA !== sB) return sA - sB;

    const skA = a.season ?? '__none__';
    if (seasonNumberedRatio.get(skA)) {
      const eA = a.episodeOrder ?? 9999;
      const eB = b.episodeOrder ?? 9999;
      if (eA !== eB) return eA - eB;
    }

    return a.timestamp - b.timestamp;
  });

  return sorted;
}

export function getEpisodeProgressSummary(
  episode: UnifiedEpisode,
  progressMap: Record<string, ProgressEntry>,
  activeEpisodeId: string | null,
  activeCutKind: CutKind
): EpisodeProgressSummary | null {
  const isCurrentEp = activeEpisodeId === episode.id;
  const cuts: CutKind[] = ['full', 'story', 'original'];

  const build = (cutKind: CutKind, entry: ProgressEntry): EpisodeProgressSummary => {
    const totalDur = entry.durationSec || getCutDurationSec(episode, cutKind);
    const ratio = totalDur > 0 ? Math.min(1, entry.positionSec / totalDur) : 0;
    const remainingSec = totalDur > 0 ? Math.max(0, totalDur - entry.positionSec) : 0;
    const inProgress = entry.positionSec >= 5 && !entry.completed;
    return { cutKind, entry, ratio, remainingSec, inProgress };
  };

  if (isCurrentEp && hasCut(episode, activeCutKind)) {
    const activeEntry = progressMap[getProgressKey(episode.id, activeCutKind)];
    if (activeEntry) return build(activeCutKind, activeEntry);
  }

  const availableEntries: Array<{ cutKind: CutKind; entry: ProgressEntry }> = [];
  for (const cutKind of cuts) {
    if (!hasCut(episode, cutKind)) continue;
    const entry = progressMap[getProgressKey(episode.id, cutKind)];
    if (entry) availableEntries.push({ cutKind, entry });
  }

  if (availableEntries.length === 0) return null;

  const unfinished = availableEntries
    .filter(({ entry }) => entry.positionSec >= 5 && !entry.completed)
    .sort((a, b) => b.entry.updatedAt - a.entry.updatedAt);

  if (unfinished.length > 0) {
    return build(unfinished[0].cutKind, unfinished[0].entry);
  }

  const completed = availableEntries
    .filter(({ entry }) => entry.completed)
    .sort((a, b) => b.entry.updatedAt - a.entry.updatedAt);

  if (completed.length > 0) {
    return build(completed[0].cutKind, completed[0].entry);
  }

  return null;
}

export function getInProgressItems(
  episodes: UnifiedEpisode[],
  progressMap: Record<string, ProgressEntry>
): ContinueListeningItem[] {
  const items: ContinueListeningItem[] = [];
  for (const ep of episodes) {
    const candidates: Array<{ cutKind: CutKind; entry: ProgressEntry }> = [];
    for (const cutKind of ['full', 'story', 'original'] as const) {
      if (!hasCut(ep, cutKind)) continue;
      const entry = progressMap[getProgressKey(ep.id, cutKind)];
      if (entry && entry.positionSec >= 5 && !entry.completed) {
        candidates.push({ cutKind, entry });
      }
    }
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.entry.updatedAt - a.entry.updatedAt);
      items.push({
        episode: ep,
        cutKind: candidates[0].cutKind,
        progress: candidates[0].entry,
      });
    }
  }
  items.sort((a, b) => b.progress.updatedAt - a.progress.updatedAt);
  return items;
}

function getLatestEntryForEpisode(
  ep: UnifiedEpisode,
  progressMap: Record<string, ProgressEntry>
): { cutKind: CutKind; entry: ProgressEntry } | null {
  let latest: { cutKind: CutKind; entry: ProgressEntry } | null = null;
  for (const cutKind of ['full', 'story', 'original'] as const) {
    if (!hasCut(ep, cutKind)) continue;
    const entry = progressMap[getProgressKey(ep.id, cutKind)];
    if (!entry) continue;
    if (!entry.completed && entry.positionSec < 5) continue;
    if (!latest || entry.updatedAt > latest.entry.updatedAt) {
      latest = { cutKind, entry };
    }
  }
  return latest;
}

function isEpisodeCompleted(
  ep: UnifiedEpisode,
  progressMap: Record<string, ProgressEntry>
): boolean {
  for (const cutKind of ['full', 'story', 'original'] as const) {
    const entry = progressMap[getProgressKey(ep.id, cutKind)];
    if (entry?.completed) return true;
  }
  return false;
}

/**
 * Suggests the next chronological episode ("Up Next") for sequential series
 * where the user's most recently played episode in that series has been finished.
 */
export function computeUpNextItems(
  episodes: UnifiedEpisode[],
  progressMap: Record<string, ProgressEntry>,
  excludedEpisodeIds: Set<string>,
  dismissedUpNext: Record<string, string>
): UpNextItem[] {
  const scopes = new Map<string, UnifiedEpisode[]>();
  for (const ep of episodes) {
    if (ep.category === 'feed-meta' || ep.episodeType === 'announcement') continue;
    const key = getSeriesScopeKey(ep);
    const list = scopes.get(key);
    if (list) list.push(ep);
    else scopes.set(key, [ep]);
  }

  const results: UpNextItem[] = [];

  for (const [scopeKey, scopeEpisodes] of scopes.entries()) {
    if (scopeEpisodes.length < 2) continue;

    // Only suggest Up Next for sequential series (numbered/seasoned, or fiction/read-along runs)
    const sequentialCount = scopeEpisodes.filter(
      (ep) => ep.episodeOrder !== null || ep.seasonOrder !== null
    ).length;
    const isNarrativeCategory =
      scopeEpisodes[0].category === 'original-fiction' ||
      scopeEpisodes[0].category === 'read-along';
    if (sequentialCount < 2 && !isNarrativeCategory) continue;

    // Find the most recently interacted episode in this series scope
    let mostRecent: {
      ep: UnifiedEpisode;
      cutKind: CutKind;
      entry: ProgressEntry;
    } | null = null;

    for (const ep of scopeEpisodes) {
      const latest = getLatestEntryForEpisode(ep, progressMap);
      if (!latest) continue;
      if (!mostRecent || latest.entry.updatedAt > mostRecent.entry.updatedAt) {
        mostRecent = { ep, cutKind: latest.cutKind, entry: latest.entry };
      }
    }

    // Only suggest Up Next once the most recent episode in this series is completed
    if (!mostRecent || !mostRecent.entry.completed) continue;

    const ordered = sortSeriesEpisodesChronologically(scopeEpisodes);
    const lastIdx = ordered.findIndex((e) => e.id === mostRecent!.ep.id);
    if (lastIdx < 0 || lastIdx >= ordered.length - 1) continue;

    // Pick the next uncompleted, non-excluded episode after the finished one
    let candidate: UnifiedEpisode | null = null;
    for (let i = lastIdx + 1; i < ordered.length; i++) {
      const nextEp = ordered[i];
      if (isEpisodeCompleted(nextEp, progressMap)) continue;
      if (excludedEpisodeIds.has(nextEp.id)) {
        // User already has this next episode in progress / featured
        candidate = null;
        break;
      }
      candidate = nextEp;
      break;
    }

    if (!candidate) continue;
    if (dismissedUpNext[scopeKey] === candidate.id) continue;

    results.push({
      scopeKey,
      episode: candidate,
      previousEpisode: mostRecent.ep,
      preferredCut: getPreferredCutForEpisode(candidate, mostRecent.cutKind),
      lastListenedAt: mostRecent.entry.updatedAt,
    });
  }

  results.sort((a, b) => b.lastListenedAt - a.lastListenedAt);
  return results;
}

export interface ContinueSeriesItem {
  scopeKey: string;
  series: string;
  subSeries: string | null;
  currentEpisode: UnifiedEpisode;
  currentCutKind: CutKind;
  currentProgress: ProgressEntry;
  isCurrentInProgress: boolean;
  nextEpisode: UnifiedEpisode | null;
  nextPreferredCut: CutKind | null;
  nextLabel: string | null;
  lastPlayedAt: number;
}

/**
 * Builds one entry per recently played series for the Continue tab,
 * showing the episode being played (if in progress) and/or the next chronological
 * episode in that season/series so listeners can resume or advance in one tap.
 */
export function computeContinueSeriesItems(
  episodes: UnifiedEpisode[],
  progressMap: Record<string, ProgressEntry>,
  dismissedUpNext: Record<string, string>,
  liveState?: {
    activeEpisodeId: string | null;
    activeCutKind: CutKind;
    isPlaying: boolean;
    currentTime: number;
    duration: number;
  }
): ContinueSeriesItem[] {
  const scopes = new Map<string, UnifiedEpisode[]>();
  for (const ep of episodes) {
    const key = getSeriesScopeKey(ep);
    const list = scopes.get(key);
    if (list) list.push(ep);
    else scopes.set(key, [ep]);
  }

  const results: ContinueSeriesItem[] = [];

  for (const [scopeKey, scopeEpisodes] of scopes.entries()) {
    let mostRecent: {
      ep: UnifiedEpisode;
      cutKind: CutKind;
      entry: ProgressEntry;
      isLivePlaying: boolean;
    } | null = null;

    for (const ep of scopeEpisodes) {
      const isLive = Boolean(liveState?.isPlaying && liveState.activeEpisodeId === ep.id);
      if (isLive && liveState) {
        const cutKind = getPreferredCutForEpisode(ep, liveState.activeCutKind);
        const dur = liveState.duration || getCutDurationSec(ep, cutKind);
        mostRecent = {
          ep,
          cutKind,
          entry: {
            positionSec: Math.max(0, Math.floor(liveState.currentTime)),
            durationSec: Math.max(0, Math.floor(dur)),
            updatedAt: Number.MAX_SAFE_INTEGER,
            completed: false,
          },
          isLivePlaying: true,
        };
        break;
      }

      const latest = getLatestEntryForEpisode(ep, progressMap);
      if (!latest) continue;
      if (!mostRecent || latest.entry.updatedAt > mostRecent.entry.updatedAt) {
        mostRecent = {
          ep,
          cutKind: latest.cutKind,
          entry: latest.entry,
          isLivePlaying: false,
        };
      }
    }

    if (!mostRecent) continue;

    const isCurrentInProgress =
      mostRecent.isLivePlaying ||
      (mostRecent.entry.positionSec >= 5 && !mostRecent.entry.completed);

    // Find the next chronological episode in this season/series when sequential
    let nextEpisode: UnifiedEpisode | null = null;
    let nextPreferredCut: CutKind | null = null;
    let nextLabel: string | null = null;

    const nonAnnouncementScope = scopeEpisodes.filter(
      (ep) => ep.category !== 'feed-meta' && ep.episodeType !== 'announcement'
    );
    const sequentialCount = nonAnnouncementScope.filter(
      (ep) => ep.episodeOrder !== null || ep.seasonOrder !== null
    ).length;
    const isNarrativeCategory =
      nonAnnouncementScope.length > 0 &&
      (nonAnnouncementScope[0].category === 'original-fiction' ||
        nonAnnouncementScope[0].category === 'read-along');

    if (
      nonAnnouncementScope.length >= 2 &&
      (sequentialCount >= 2 || isNarrativeCategory)
    ) {
      const ordered = sortSeriesEpisodesChronologically(nonAnnouncementScope);
      const currentIdx = ordered.findIndex((e) => e.id === mostRecent!.ep.id);
      if (currentIdx >= 0 && currentIdx < ordered.length - 1) {
        for (let i = currentIdx + 1; i < ordered.length; i++) {
          const candidate = ordered[i];
          if (isEpisodeCompleted(candidate, progressMap)) continue;
          nextEpisode = candidate;
          nextPreferredCut = getPreferredCutForEpisode(candidate, mostRecent.cutKind);
          if (mostRecent.ep.season && candidate.season === mostRecent.ep.season) {
            nextLabel = `Next in ${mostRecent.ep.season}`;
          } else if (candidate.season) {
            nextLabel = `Next · ${candidate.season}`;
          } else {
            nextLabel = 'Up next';
          }
          break;
        }
      }
    }

    if (!isCurrentInProgress) {
      if (!nextEpisode) continue;
      if (dismissedUpNext[scopeKey] === nextEpisode.id) continue;
    }

    results.push({
      scopeKey,
      series: mostRecent.ep.series,
      subSeries: mostRecent.ep.subSeries,
      currentEpisode: mostRecent.ep,
      currentCutKind: mostRecent.cutKind,
      currentProgress: mostRecent.entry,
      isCurrentInProgress,
      nextEpisode,
      nextPreferredCut,
      nextLabel,
      lastPlayedAt: mostRecent.entry.updatedAt,
    });
  }

  results.sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
  return results;
}

export type AutoPlaySource = 'series' | 'recent';

export interface AutoPlayCandidate {
  episode: UnifiedEpisode;
  cutKind: CutKind;
  source: AutoPlaySource;
  contextLabel: string;
}

/**
 * Resolves the next episode to play when Auto Play is enabled:
 * - source === 'recent': walks down the Home recent-episodes list (newest to oldest)
 *   in the same cut mode (Story Only vs Full).
 * - source === 'series': walks chronologically forward in the same series/sub-series
 *   in the same cut mode (falling back only on sequential episodes missing that cut so
 *   storyline order is never broken).
 */
export function resolveNextAutoPlayTrack(
  currentEpisode: UnifiedEpisode | null,
  currentCutKind: CutKind,
  source: AutoPlaySource,
  allEpisodes: UnifiedEpisode[],
  recentOrderedEpisodes?: UnifiedEpisode[]
): AutoPlayCandidate | null {
  if (!currentEpisode || allEpisodes.length < 2) return null;

  const desiredMode: CutKind = currentCutKind === 'story' ? 'story' : 'full';
  const hasDesiredMode = (ep: UnifiedEpisode): boolean =>
    desiredMode === 'story' ? Boolean(ep.storyCut) : Boolean(ep.fullCut);

  if (source === 'recent') {
    let ordered: UnifiedEpisode[];
    if (
      recentOrderedEpisodes &&
      recentOrderedEpisodes.some((ep) => ep.id === currentEpisode.id)
    ) {
      ordered = recentOrderedEpisodes;
    } else {
      ordered = [...allEpisodes].sort(
        (a, b) =>
          getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a) ||
          b.timestamp - a.timestamp
      );
    }

    const idx = ordered.findIndex((ep) => ep.id === currentEpisode.id);
    if (idx < 0 || idx >= ordered.length - 1) return null;

    const allowAnnouncements = currentEpisode.episodeType === 'announcement';
    let fallback: UnifiedEpisode | null = null;

    for (let i = idx + 1; i < ordered.length; i++) {
      const candidate = ordered[i];
      if (!allowAnnouncements && candidate.episodeType === 'announcement') continue;
      if (hasDesiredMode(candidate)) {
        return {
          episode: candidate,
          cutKind: desiredMode,
          source: 'recent',
          contextLabel: 'Recent Episodes',
        };
      }
      if (!fallback) fallback = candidate;
    }

    if (!fallback) return null;
    return {
      episode: fallback,
      cutKind: getPreferredCutForEpisode(fallback, desiredMode),
      source: 'recent',
      contextLabel: 'Recent Episodes',
    };
  }

  // Series mode: continue chronologically through the same series/sub-series
  const scopeKey = getSeriesScopeKey(currentEpisode);
  const allowAnnouncements = currentEpisode.episodeType === 'announcement';
  const scopeEpisodes = allEpisodes.filter(
    (ep) =>
      getSeriesScopeKey(ep) === scopeKey &&
      (allowAnnouncements || ep.episodeType !== 'announcement')
  );

  if (scopeEpisodes.length < 2) return null;

  const ordered = sortSeriesEpisodesChronologically(scopeEpisodes);
  const idx = ordered.findIndex((ep) => ep.id === currentEpisode.id);
  if (idx < 0 || idx >= ordered.length - 1) return null;

  const contextLabel = currentEpisode.subSeries
    ? `${currentEpisode.series} · ${currentEpisode.subSeries}`
    : currentEpisode.series;

  const sequentialCount = scopeEpisodes.filter(
    (ep) => ep.episodeOrder !== null || ep.seasonOrder !== null
  ).length;
  const isSequentialSeries =
    sequentialCount >= 2 ||
    currentEpisode.category === 'tv-film' ||
    currentEpisode.category === 'original-fiction' ||
    currentEpisode.category === 'read-along';

  if (isSequentialSeries) {
    const nextEp = ordered[idx + 1];
    return {
      episode: nextEp,
      cutKind: hasDesiredMode(nextEp)
        ? desiredMode
        : getPreferredCutForEpisode(nextEp, desiredMode),
      source: 'series',
      contextLabel,
    };
  }

  // Non-sequential series (e.g., Trending Tuesday, On Location): prefer same cut mode
  let fallback: UnifiedEpisode | null = null;
  for (let i = idx + 1; i < ordered.length; i++) {
    const candidate = ordered[i];
    if (hasDesiredMode(candidate)) {
      return {
        episode: candidate,
        cutKind: desiredMode,
        source: 'series',
        contextLabel,
      };
    }
    if (!fallback) fallback = candidate;
  }

  if (!fallback) return null;
  return {
    episode: fallback,
    cutKind: getPreferredCutForEpisode(fallback, desiredMode),
    source: 'series',
    contextLabel,
  };
}
