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
  /** Total completed listens across all cuts of this episode. */
  listenCount: number;
}

export interface ScopeLapStats {
  total: number;
  /** Minimum listen count across all episodes in this scope (completed full laps). */
  completedLaps: number;
  /** Active lap number being tracked (1 for first pass, 2 for second lap, etc.). */
  currentLap: number;
  /** Number of episodes finished on `currentLap` (listenCount >= currentLap). */
  doneThisLap: number;
  /** Number of episodes listened to at least once (listenCount >= 1). */
  everListened: number;
  /** Number of episodes currently mid-playback (inProgress). */
  inProgressCount: number;
  /** True when every episode in scope has been completed on `currentLap` and none are mid-replay. */
  isAllCaughtUpOnLap: boolean;
  /** True when at least one episode has been started or completed. */
  hasActivity: boolean;
}

export function getEntryListenCount(entry: ProgressEntry | undefined): number {
  if (!entry) return 0;
  if (typeof entry.playCount === 'number' && Number.isFinite(entry.playCount) && entry.playCount >= 0) {
    return Math.max(Math.floor(entry.playCount), entry.completed ? 1 : 0);
  }
  return entry.completed ? 1 : 0;
}

export function getEpisodeListenCount(
  episode: UnifiedEpisode,
  progressMap: Record<string, ProgressEntry>
): number {
  let total = 0;
  for (const cutKind of ['full', 'story', 'original'] as const) {
    if (!hasCut(episode, cutKind)) continue;
    total += getEntryListenCount(progressMap[getProgressKey(episode.id, cutKind)]);
  }
  return total;
}

export function computeScopeLapStats(
  episodes: UnifiedEpisode[],
  progressMap: Record<string, ProgressEntry>,
  activeEpisodeId: string | null = null,
  activeCutKind: CutKind = 'full',
  parentTargetLap?: number
): ScopeLapStats {
  const total = episodes.length;
  if (total === 0) {
    return {
      total: 0,
      completedLaps: 0,
      currentLap: parentTargetLap ?? 1,
      doneThisLap: 0,
      everListened: 0,
      inProgressCount: 0,
      isAllCaughtUpOnLap: false,
      hasActivity: false,
    };
  }

  let minCount = Infinity;
  let maxCount = 0;
  let everListened = 0;
  let inProgressCount = 0;

  const counts: number[] = new Array(total);
  for (let i = 0; i < total; i++) {
    const ep = episodes[i];
    const c = getEpisodeListenCount(ep, progressMap);
    counts[i] = c;
    if (c < minCount) minCount = c;
    if (c > maxCount) maxCount = c;
    if (c >= 1) everListened++;
    const summary = getEpisodeProgressSummary(ep, progressMap, activeEpisodeId, activeCutKind);
    if (summary?.inProgress) inProgressCount++;
  }

  const completedLaps = Number.isFinite(minCount) ? minCount : 0;

  let currentLap: number;
  if (parentTargetLap && parentTargetLap >= 1) {
    currentLap = Math.max(parentTargetLap, completedLaps > 0 && maxCount > completedLaps ? completedLaps + 1 : parentTargetLap);
  } else if (completedLaps === 0) {
    currentLap = 1;
  } else if (maxCount > completedLaps || inProgressCount > 0) {
    currentLap = completedLaps + 1;
  } else {
    currentLap = completedLaps;
  }

  let doneThisLap = 0;
  for (let i = 0; i < total; i++) {
    if (counts[i] >= currentLap) doneThisLap++;
  }

  const isAllCaughtUpOnLap = doneThisLap === total && inProgressCount === 0;
  const hasActivity = everListened > 0 || inProgressCount > 0;

  return {
    total,
    completedLaps,
    currentLap,
    doneThisLap,
    everListened,
    inProgressCount,
    isAllCaughtUpOnLap,
    hasActivity,
  };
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

export function makeSeriesScopeKey(series: string, subSeries?: string | null): string {
  return `${series}::${subSeries ?? ''}`;
}

export function getSeriesScopeKey(ep: UnifiedEpisode): string {
  return makeSeriesScopeKey(ep.series, ep.subSeries);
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
  const listenCount = getEpisodeListenCount(episode, progressMap);

  const build = (cutKind: CutKind, entry: ProgressEntry): EpisodeProgressSummary => {
    const totalDur = entry.durationSec || getCutDurationSec(episode, cutKind);
    const ratio = totalDur > 0 ? Math.min(1, entry.positionSec / totalDur) : 0;
    const remainingSec = totalDur > 0 ? Math.max(0, totalDur - entry.positionSec) : 0;
    const inProgress = entry.positionSec >= 5 && !entry.completed;
    return { cutKind, entry, ratio, remainingSec, inProgress, listenCount };
  };

  if (isCurrentEp && hasCut(episode, activeCutKind)) {
    const activeEntry = progressMap[getProgressKey(episode.id, activeCutKind)];
    if (activeEntry && (activeEntry.positionSec >= 5 || activeEntry.completed || listenCount > 0)) {
      return build(activeCutKind, activeEntry);
    }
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
    .filter(({ entry }) => entry.completed || getEntryListenCount(entry) > 0)
    .sort(
      (a, b) =>
        (b.entry.lastCompletedAt ?? b.entry.updatedAt) -
        (a.entry.lastCompletedAt ?? a.entry.updatedAt)
    );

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
  likeTargetSeries: string;
  likeTargetSubSeries: string | null;
  series: string;
  subSeries: string | null;
  currentEpisode: UnifiedEpisode;
  currentCutKind: CutKind;
  currentProgress: ProgressEntry;
  currentListenCount: number;
  hasPlayHistory: boolean;
  isCurrentInProgress: boolean;
  isLiked: boolean;
  likedAt: number | null;
  nextEpisode: UnifiedEpisode | null;
  nextPreferredCut: CutKind | null;
  nextLabel: string | null;
  lapStats: ScopeLapStats;
  lastPlayedAt: number;
}

/**
 * Builds one entry per recently played or liked series for the Continue tab,
 * showing the next episode to play by default alongside the last-played episode
 * and its progress so listeners can advance, resume, restart, or open the series page.
 * Liked series always appear on Continue (even before the first listen or after finishing).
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
  },
  likedSeries: Record<string, number> = {}
): ContinueSeriesItem[] {
  const scopes = new Map<string, UnifiedEpisode[]>();
  const subScopesByParent = new Map<string, string[]>();

  for (const ep of episodes) {
    const key = getSeriesScopeKey(ep);
    const list = scopes.get(key);
    if (list) list.push(ep);
    else {
      scopes.set(key, [ep]);
      if (ep.subSeries) {
        const parentKey = makeSeriesScopeKey(ep.series, null);
        const subs = subScopesByParent.get(parentKey) ?? [];
        subs.push(key);
        subScopesByParent.set(parentKey, subs);
      }
    }
  }

  // If a parent series that has sub-series (e.g. "Star Trek::") is liked, map that
  // parent like to its most-populated sub-series unless one of its sub-series is
  // already liked or played.
  const inheritedParentLike = new Map<string, { parentKey: string; likedAt: number }>();
  for (const [parentKey, subKeys] of subScopesByParent.entries()) {
    const parentLikedAt = likedSeries[parentKey];
    if (!parentLikedAt) continue;
    const anySubDirectlyLiked = subKeys.some((k) => Boolean(likedSeries[k]));
    if (anySubDirectlyLiked) continue;

    // Pick the sub-series with the most recent play activity, or the largest one (e.g. TNG)
    let bestSubKey = subKeys[0];
    let bestPlayedAt = -1;
    let bestCount = -1;
    for (const sk of subKeys) {
      const subEps = scopes.get(sk) ?? [];
      let subPlayed = -1;
      for (const ep of subEps) {
        if (liveState?.isPlaying && liveState.activeEpisodeId === ep.id) {
          subPlayed = Number.MAX_SAFE_INTEGER;
          break;
        }
        const latest = getLatestEntryForEpisode(ep, progressMap);
        if (latest && latest.entry.updatedAt > subPlayed) {
          subPlayed = latest.entry.updatedAt;
        }
      }
      if (
        subPlayed > bestPlayedAt ||
        (subPlayed === bestPlayedAt && subEps.length > bestCount)
      ) {
        bestPlayedAt = subPlayed;
        bestCount = subEps.length;
        bestSubKey = sk;
      }
    }
    inheritedParentLike.set(bestSubKey, { parentKey, likedAt: parentLikedAt });
  }

  const results: ContinueSeriesItem[] = [];

  for (const [scopeKey, scopeEpisodes] of scopes.entries()) {
    const directLikedAt = likedSeries[scopeKey] ?? null;
    const parentLike = inheritedParentLike.get(scopeKey) ?? null;
    const isLiked = Boolean(directLikedAt || parentLike);
    const likedAt = directLikedAt ?? parentLike?.likedAt ?? null;
    const likeTargetSeries = scopeEpisodes[0].series;
    const likeTargetSubSeries = directLikedAt
      ? scopeEpisodes[0].subSeries
      : parentLike
      ? null
      : scopeEpisodes[0].subSeries;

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

    if (!mostRecent && !isLiked) continue;

    const nonAnnouncementScope = scopeEpisodes.filter(
      (ep) => ep.category !== 'feed-meta' && ep.episodeType !== 'announcement'
    );
    const effectiveScope = nonAnnouncementScope.length > 0 ? nonAnnouncementScope : scopeEpisodes;
    const lapStats = computeScopeLapStats(
      effectiveScope,
      progressMap,
      liveState?.activeEpisodeId ?? null,
      liveState?.activeCutKind ?? 'full'
    );
    const sequentialCount = effectiveScope.filter(
      (ep) => ep.episodeOrder != null || ep.seasonOrder != null
    ).length;
    const isNarrativeCategory =
      effectiveScope.length > 0 &&
      (effectiveScope[0].category === 'tv-film' ||
        effectiveScope[0].category === 'original-fiction' ||
        effectiveScope[0].category === 'read-along');
    const isSequentialSeries =
      effectiveScope.length >= 2 && (sequentialCount >= 2 || isNarrativeCategory);

    // Case 1: Liked series with zero listening history yet
    if (!mostRecent) {
      const ordered = sortSeriesEpisodesChronologically(effectiveScope);
      const starter = isSequentialSeries
        ? ordered[0]
        : [...effectiveScope].sort(
            (a, b) =>
              getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a) ||
              b.timestamp - a.timestamp
          )[0];
      if (!starter) continue;

      const starterCut = getPreferredCutForEpisode(starter, 'full');
      const starterLabel = isSequentialSeries
        ? starter.season
          ? `Start · ${starter.season}`
          : 'Start series'
        : 'Latest episode';

      results.push({
        scopeKey,
        likeTargetSeries,
        likeTargetSubSeries,
        series: starter.series,
        subSeries: starter.subSeries,
        currentEpisode: starter,
        currentCutKind: starterCut,
        currentProgress: {
          positionSec: 0,
          durationSec: getCutDurationSec(starter, starterCut),
          updatedAt: 0,
          completed: false,
        },
        currentListenCount: 0,
        hasPlayHistory: false,
        isCurrentInProgress: false,
        isLiked: true,
        likedAt,
        nextEpisode: starter,
        nextPreferredCut: starterCut,
        nextLabel: starterLabel,
        lapStats,
        lastPlayedAt: 0,
      });
      continue;
    }

    const isCurrentInProgress =
      mostRecent.isLivePlaying ||
      (mostRecent.entry.positionSec >= 5 && !mostRecent.entry.completed);

    // Determine target lap for this series so re-listening (Lap 2+) advances cleanly through every episode
    const mostRecentListenCount = getEpisodeListenCount(mostRecent.ep, progressMap);
    const activeLap = isCurrentInProgress
      ? Math.max(1, mostRecentListenCount + 1)
      : Math.max(1, mostRecentListenCount);

    // Find the best next episode to play by default
    let nextEpisode: UnifiedEpisode | null = null;
    let nextPreferredCut: CutKind | null = null;
    let nextLabel: string | null = null;

    if (effectiveScope.length >= 2) {
      const lapSuffix = activeLap >= 2 ? ` · Lap ${activeLap}` : '';

      if (isSequentialSeries) {
        const ordered = sortSeriesEpisodesChronologically(effectiveScope);
        const currentIdx = ordered.findIndex((e) => e.id === mostRecent!.ep.id);

        // 1. Prefer the next chronological episode after the last-played one on this lap
        if (currentIdx >= 0 && currentIdx < ordered.length - 1) {
          for (let i = currentIdx + 1; i < ordered.length; i++) {
            const candidate = ordered[i];
            if (getEpisodeListenCount(candidate, progressMap) >= activeLap) continue;
            nextEpisode = candidate;
            nextPreferredCut = getPreferredCutForEpisode(candidate, mostRecent.cutKind);
            if (mostRecent.ep.season && candidate.season === mostRecent.ep.season) {
              nextLabel = `Next in ${mostRecent.ep.season}${lapSuffix}`;
            } else if (candidate.season) {
              nextLabel = `Next · ${candidate.season}${lapSuffix}`;
            } else {
              nextLabel = `Up next${lapSuffix}`;
            }
            break;
          }
        }

        // 2. Wrap to any earlier unplayed episode on this lap (excluding the current one)
        if (!nextEpisode) {
          const earlierUnplayed = ordered.find(
            (e) => e.id !== mostRecent!.ep.id && getEpisodeListenCount(e, progressMap) < activeLap
          );
          if (earlierUnplayed) {
            nextEpisode = earlierUnplayed;
            nextPreferredCut = getPreferredCutForEpisode(earlierUnplayed, mostRecent.cutKind);
            nextLabel = earlierUnplayed.season
              ? `Next unplayed · ${earlierUnplayed.season}${lapSuffix}`
              : `Next unplayed${lapSuffix}`;
          }
        }

        // 3. If all other episodes on this lap are done, offer starting the next lap from Ep 1
        if (!nextEpisode) {
          const replayTarget = ordered.find((e) => e.id !== mostRecent!.ep.id) ?? ordered[0];
          if (replayTarget && replayTarget.id !== mostRecent.ep.id) {
            nextEpisode = replayTarget;
            nextPreferredCut = getPreferredCutForEpisode(replayTarget, mostRecent.cutKind);
            nextLabel = isCurrentInProgress
              ? `Start Lap ${activeLap + 1}`
              : `All caught up · Start Lap ${activeLap + 1}`;
          }
        }
      } else {
        // Non-sequential series (e.g. Trending Tuesday, Catalogs, On Location):
        // recommend the newest other episode not yet finished on this lap.
        const newestFirst = [...effectiveScope].sort(
          (a, b) =>
            getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a) ||
            b.timestamp - a.timestamp
        );
        const nextUnplayed = newestFirst.find(
          (e) => e.id !== mostRecent!.ep.id && getEpisodeListenCount(e, progressMap) < activeLap
        );
        if (nextUnplayed) {
          nextEpisode = nextUnplayed;
          nextPreferredCut = getPreferredCutForEpisode(nextUnplayed, mostRecent.cutKind);
          nextLabel = activeLap >= 2 ? `Latest unplayed · Lap ${activeLap}` : 'Latest unplayed';
        } else {
          const otherLatest = newestFirst.find((e) => e.id !== mostRecent!.ep.id) ?? null;
          if (otherLatest) {
            nextEpisode = otherLatest;
            nextPreferredCut = getPreferredCutForEpisode(otherLatest, mostRecent.cutKind);
            nextLabel = isCurrentInProgress ? 'Play another' : 'All caught up · Play again';
          }
        }
      }
    }

    if (!isCurrentInProgress && !isLiked) {
      // For unliked non-sequential finished series, keep Continue focused on sequential runs
      // unless they're actively in progress.
      if (!isSequentialSeries || !nextEpisode) continue;
      if (dismissedUpNext[scopeKey] === nextEpisode.id) continue;
    }

    results.push({
      scopeKey,
      likeTargetSeries,
      likeTargetSubSeries,
      series: mostRecent.ep.series,
      subSeries: mostRecent.ep.subSeries,
      currentEpisode: mostRecent.ep,
      currentCutKind: mostRecent.cutKind,
      currentProgress: mostRecent.entry,
      currentListenCount: mostRecentListenCount,
      hasPlayHistory: true,
      isCurrentInProgress,
      isLiked,
      likedAt,
      nextEpisode,
      nextPreferredCut,
      nextLabel,
      lapStats,
      lastPlayedAt: mostRecent.entry.updatedAt,
    });
  }

  results.sort((a, b) => {
    const scoreA = Math.max(a.lastPlayedAt, a.likedAt ?? 0);
    const scoreB = Math.max(b.lastPlayedAt, b.likedAt ?? 0);
    return scoreB - scoreA;
  });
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
          contextLabel: 'Latest',
        };
      }
      if (!fallback) fallback = candidate;
    }

    if (!fallback) return null;
    return {
      episode: fallback,
      cutKind: getPreferredCutForEpisode(fallback, desiredMode),
      source: 'recent',
      contextLabel: 'Latest',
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
