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
