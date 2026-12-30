import type { CutKind, ProgressEntry, UnifiedEpisode } from '../types/podcast';
import {
  IN_PROGRESS_MIN_SEC,
  computeScopeListenStats,
  getCutDurationSec,
  getEpisodeListenCount,
  getLatestEntryForEpisode,
  getPreferredCutForEpisode,
  getSeriesScopeKey,
  isSequentialSeriesScope,
  makeSeriesScopeKey,
  sortEpisodesNewestFirst,
  sortSeriesEpisodesChronologically,
  type ScopeListenStats,
} from './episodeProgress';

const CONTINUE_DISMISS_TS_PREFIX = 'ts:';

export function makeContinueDismissToken(timestampMs: number): string {
  return `${CONTINUE_DISMISS_TS_PREFIX}${Math.max(0, Math.floor(timestampMs))}`;
}

export function parseContinueDismissTimestamp(value?: string): number | null {
  if (!value || !value.startsWith(CONTINUE_DISMISS_TS_PREFIX)) return null;
  const parsed = Number(value.slice(CONTINUE_DISMISS_TS_PREFIX.length));
  return Number.isFinite(parsed) ? parsed : null;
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
  isLivePlaying: boolean;
  isLiked: boolean;
  likedAt: number | null;
  nextEpisode: UnifiedEpisode | null;
  nextPreferredCut: CutKind | null;
  nextLabel: string | null;
  /** When `nextEpisode` has no Story-Only cut, the next episode in this series that does. */
  nextStoryEpisode: UnifiedEpisode | null;
  /** When `nextEpisode` has no Full/Original cut, the next episode in this series that does. */
  nextFullEpisode: UnifiedEpisode | null;
  listenStats: ScopeListenStats;
  lastPlayedAt: number;
}

export interface ContinueLivePlaybackState {
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
}

interface RecentScopeActivity {
  ep: UnifiedEpisode;
  cutKind: CutKind;
  entry: ProgressEntry;
  isLivePlaying: boolean;
}

function resolveInheritedParentLikes(
  scopes: Map<string, UnifiedEpisode[]>,
  subScopesByParent: Map<string, string[]>,
  likedSeries: Record<string, number>,
  progressMap: Record<string, ProgressEntry>,
  liveState?: ContinueLivePlaybackState
): Map<string, { parentKey: string; likedAt: number }> {
  const inherited = new Map<string, { parentKey: string; likedAt: number }>();

  for (const [parentKey, subKeys] of subScopesByParent.entries()) {
    const parentLikedAt = likedSeries[parentKey];
    if (!parentLikedAt) continue;
    if (subKeys.some((k) => Boolean(likedSeries[k]))) continue;

    // Pick the sub-series with live playback, most recent play activity, or the largest one (e.g. TNG)
    let bestSubKey = subKeys[0];
    let bestIsLive = false;
    let bestPlayedAt = -1;
    let bestCount = -1;

    for (const sk of subKeys) {
      const subEps = scopes.get(sk) ?? [];
      let subIsLive = false;
      let subPlayed = -1;

      for (const ep of subEps) {
        if (liveState?.isPlaying && liveState.activeEpisodeId === ep.id) {
          subIsLive = true;
          break;
        }
        const latest = getLatestEntryForEpisode(ep, progressMap);
        if (latest && latest.entry.updatedAt > subPlayed) {
          subPlayed = latest.entry.updatedAt;
        }
      }

      const isBetter =
        (subIsLive && !bestIsLive) ||
        (subIsLive === bestIsLive &&
          (subPlayed > bestPlayedAt ||
            (subPlayed === bestPlayedAt && subEps.length > bestCount)));

      if (isBetter) {
        bestIsLive = subIsLive;
        bestPlayedAt = subPlayed;
        bestCount = subEps.length;
        bestSubKey = sk;
      }
    }

    inherited.set(bestSubKey, { parentKey, likedAt: parentLikedAt });
  }

  return inherited;
}

function findMostRecentScopeActivity(
  scopeEpisodes: UnifiedEpisode[],
  progressMap: Record<string, ProgressEntry>,
  liveState?: ContinueLivePlaybackState
): RecentScopeActivity | null {
  let mostRecent: RecentScopeActivity | null = null;

  for (const ep of scopeEpisodes) {
    if (liveState?.isPlaying && liveState.activeEpisodeId === ep.id) {
      const cutKind = getPreferredCutForEpisode(ep, liveState.activeCutKind);
      const dur = liveState.duration || getCutDurationSec(ep, cutKind);
      return {
        ep,
        cutKind,
        entry: {
          positionSec: Math.max(0, Math.floor(liveState.currentTime)),
          durationSec: Math.max(0, Math.floor(dur)),
          updatedAt: Date.now(),
          completed: false,
        },
        isLivePlaying: true,
      };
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

  return mostRecent;
}

function resolveNextEpisodeForScope(
  effectiveScope: UnifiedEpisode[],
  isSequential: boolean,
  recent: RecentScopeActivity,
  isCurrentInProgress: boolean,
  progressMap: Record<string, ProgressEntry>
): {
  nextEpisode: UnifiedEpisode | null;
  nextPreferredCut: CutKind | null;
  nextLabel: string | null;
} {
  if (effectiveScope.length < 2) {
    return { nextEpisode: null, nextPreferredCut: null, nextLabel: null };
  }

  if (isSequential) {
    const ordered = sortSeriesEpisodesChronologically(effectiveScope);
    const currentIdx = ordered.findIndex((e) => e.id === recent.ep.id);

    // 1. Always advance to the immediate next episode in chronological order across seasons
    if (currentIdx >= 0 && currentIdx < ordered.length - 1) {
      const candidate = ordered[currentIdx + 1];
      const label =
        recent.ep.season && candidate.season === recent.ep.season
          ? `Next in ${recent.ep.season}`
          : candidate.season
            ? `Next · ${candidate.season}`
            : 'Up next';
      return {
        nextEpisode: candidate,
        nextPreferredCut: getPreferredCutForEpisode(candidate, recent.cutKind),
        nextLabel: label,
      };
    }

    // 2. End of the entire series: wrap cleanly back to Episode 1 of Season 1
    const firstEpisode = ordered[0];
    if (firstEpisode && firstEpisode.id !== recent.ep.id) {
      return {
        nextEpisode: firstEpisode,
        nextPreferredCut: getPreferredCutForEpisode(firstEpisode, recent.cutKind),
        nextLabel: firstEpisode.season
          ? `Start over · ${firstEpisode.season}`
          : isCurrentInProgress
            ? 'Start over'
            : 'Start from beginning',
      };
    }

    return { nextEpisode: null, nextPreferredCut: null, nextLabel: null };
  }

  // Non-sequential series (e.g. Trending Tuesday, Catalogs, On Location)
  const newestFirst = sortEpisodesNewestFirst(effectiveScope);
  const nextUnplayed = newestFirst.find(
    (e) => e.id !== recent.ep.id && getEpisodeListenCount(e, progressMap) === 0
  );
  if (nextUnplayed) {
    return {
      nextEpisode: nextUnplayed,
      nextPreferredCut: getPreferredCutForEpisode(nextUnplayed, recent.cutKind),
      nextLabel: 'Latest unplayed',
    };
  }

  const otherLatest = newestFirst.find((e) => e.id !== recent.ep.id) ?? null;
  if (otherLatest) {
    return {
      nextEpisode: otherLatest,
      nextPreferredCut: getPreferredCutForEpisode(otherLatest, recent.cutKind),
      nextLabel: isCurrentInProgress ? 'Play another' : 'All caught up · Play again',
    };
  }

  return { nextEpisode: null, nextPreferredCut: null, nextLabel: null };
}

function hasTargetCut(ep: UnifiedEpisode, targetCut: 'story' | 'full'): boolean {
  return targetCut === 'story' ? Boolean(ep.storyCut) : Boolean(ep.fullCut || ep.originalCut);
}

function resolveNextCutEpisodeForScope(
  effectiveScope: UnifiedEpisode[],
  isSequential: boolean,
  recent: RecentScopeActivity | null,
  nextEpisode: UnifiedEpisode | null,
  progressMap: Record<string, ProgressEntry>,
  targetCut: 'story' | 'full'
): UnifiedEpisode | null {
  // If the primary Up Next episode already has this cut, no separate companion suggestion is needed
  if (!nextEpisode || hasTargetCut(nextEpisode, targetCut)) return null;

  const currentId = recent?.ep.id ?? null;

  if (isSequential) {
    const ordered = sortSeriesEpisodesChronologically(effectiveScope);
    const currentIdx = currentId ? ordered.findIndex((e) => e.id === currentId) : -1;

    // 1. Prefer the next chronological episode with this cut after the last played one
    if (currentIdx >= 0 && currentIdx < ordered.length - 1) {
      for (let i = currentIdx + 1; i < ordered.length; i++) {
        const candidate = ordered[i];
        if (hasTargetCut(candidate, targetCut)) return candidate;
      }
    }

    // 2. Wrap to the earliest episode in the series with this cut (excluding current)
    return ordered.find((e) => e.id !== currentId && hasTargetCut(e, targetCut)) ?? null;
  }

  // Non-sequential series: newest-first unplayed episode with this cut
  const newestFirst = sortEpisodesNewestFirst(effectiveScope);
  const nextUnplayedMatch = newestFirst.find(
    (e) =>
      e.id !== currentId &&
      hasTargetCut(e, targetCut) &&
      getEpisodeListenCount(e, progressMap) === 0
  );
  if (nextUnplayedMatch) return nextUnplayedMatch;

  return newestFirst.find((e) => e.id !== currentId && hasTargetCut(e, targetCut)) ?? null;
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
  liveState?: ContinueLivePlaybackState,
  likedSeries: Record<string, number> = {}
): ContinueSeriesItem[] {
  const scopes = new Map<string, UnifiedEpisode[]>();
  const subScopesByParent = new Map<string, string[]>();

  for (const ep of episodes) {
    const key = getSeriesScopeKey(ep);
    const list = scopes.get(key);
    if (list) {
      list.push(ep);
    } else {
      scopes.set(key, [ep]);
      if (ep.subSeries) {
        const parentKey = makeSeriesScopeKey(ep.series, null);
        const subs = subScopesByParent.get(parentKey) ?? [];
        subs.push(key);
        subScopesByParent.set(parentKey, subs);
      }
    }
  }

  const inheritedParentLike = resolveInheritedParentLikes(
    scopes,
    subScopesByParent,
    likedSeries,
    progressMap,
    liveState
  );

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

    const mostRecent = findMostRecentScopeActivity(scopeEpisodes, progressMap, liveState);
    if (!mostRecent && !isLiked) continue;

    const nonAnnouncementScope = scopeEpisodes.filter(
      (ep) => ep.category !== 'feed-meta' && ep.episodeType !== 'announcement'
    );
    const effectiveScope = nonAnnouncementScope.length > 0 ? nonAnnouncementScope : scopeEpisodes;
    const listenStats = computeScopeListenStats(
      effectiveScope,
      progressMap,
      liveState?.activeEpisodeId ?? null,
      liveState?.activeCutKind ?? 'full'
    );
    const isSequential = isSequentialSeriesScope(effectiveScope);

    // Case 1: Liked series with zero listening history yet
    if (!mostRecent) {
      const starter = isSequential
        ? sortSeriesEpisodesChronologically(effectiveScope)[0]
        : sortEpisodesNewestFirst(effectiveScope)[0];
      if (!starter) continue;

      const starterCut = getPreferredCutForEpisode(starter, 'full');
      const starterLabel = isSequential
        ? starter.season
          ? `Start · ${starter.season}`
          : 'Start series'
        : 'Latest episode';

      const nextStoryEpisode = resolveNextCutEpisodeForScope(
        effectiveScope,
        isSequential,
        null,
        starter,
        progressMap,
        'story'
      );
      const nextFullEpisode = resolveNextCutEpisodeForScope(
        effectiveScope,
        isSequential,
        null,
        starter,
        progressMap,
        'full'
      );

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
        isLivePlaying: false,
        isLiked: true,
        likedAt,
        nextEpisode: starter,
        nextPreferredCut: starterCut,
        nextLabel: starterLabel,
        nextStoryEpisode,
        nextFullEpisode,
        listenStats,
        lastPlayedAt: 0,
      });
      continue;
    }

    const isCurrentInProgress =
      mostRecent.isLivePlaying ||
      (mostRecent.entry.positionSec >= IN_PROGRESS_MIN_SEC && !mostRecent.entry.completed);

    const mostRecentListenCount = getEpisodeListenCount(mostRecent.ep, progressMap);

    const { nextEpisode, nextPreferredCut, nextLabel } = resolveNextEpisodeForScope(
      effectiveScope,
      isSequential,
      mostRecent,
      isCurrentInProgress,
      progressMap
    );

    const nextStoryEpisode = resolveNextCutEpisodeForScope(
      effectiveScope,
      isSequential,
      mostRecent,
      nextEpisode,
      progressMap,
      'story'
    );
    const nextFullEpisode = resolveNextCutEpisodeForScope(
      effectiveScope,
      isSequential,
      mostRecent,
      nextEpisode,
      progressMap,
      'full'
    );

    const dismissedValue = dismissedUpNext[scopeKey];
    const dismissedAt = parseContinueDismissTimestamp(dismissedValue);
    if (!isLiked && dismissedAt !== null) {
      if (!mostRecent.isLivePlaying && mostRecent.entry.updatedAt <= dismissedAt) {
        continue;
      }
    }

    if (!isCurrentInProgress && !isLiked) {
      if (!isSequential || !nextEpisode) continue;
      if (dismissedValue === nextEpisode.id) continue;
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
      isLivePlaying: mostRecent.isLivePlaying,
      isLiked,
      likedAt,
      nextEpisode,
      nextPreferredCut,
      nextLabel,
      nextStoryEpisode,
      nextFullEpisode,
      listenStats,
      lastPlayedAt: mostRecent.entry.updatedAt,
    });
  }

  results.sort((a, b) => {
    if (a.isLivePlaying !== b.isLivePlaying) return a.isLivePlaying ? -1 : 1;
    const scoreA = Math.max(a.lastPlayedAt, a.likedAt ?? 0);
    const scoreB = Math.max(b.lastPlayedAt, b.likedAt ?? 0);
    return scoreB - scoreA;
  });

  return results;
}
