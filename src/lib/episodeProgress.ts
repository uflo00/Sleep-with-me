import {
  CUT_KINDS,
  type AudioCut,
  type CutKind,
  type ProgressEntry,
  type UnifiedEpisode,
} from '../types/podcast';

export const IN_PROGRESS_MIN_SEC = 5;
export const COMPLETION_MIN_DURATION_SEC = 60;
export const COMPLETION_TAIL_MARGIN_SEC = 25;

const SEASON_ORDER_FALLBACK = 999;
const EPISODE_ORDER_FALLBACK = 9999;
const NO_SEASON_KEY = '__none__';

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

export function getProgressKey(episodeId: string, cutKind: CutKind): string {
  return `${episodeId}::${cutKind}`;
}

export function hasCut(ep: UnifiedEpisode, cutKind: CutKind): boolean {
  if (cutKind === 'story') return Boolean(ep.storyCut);
  if (cutKind === 'original') return Boolean(ep.originalCut);
  return Boolean(ep.fullCut);
}

export function resolveCut(ep: UnifiedEpisode, kind: CutKind): AudioCut | null {
  if (kind === 'story') return ep.storyCut || ep.fullCut || ep.originalCut;
  if (kind === 'original') return ep.originalCut || ep.fullCut || ep.storyCut;
  return ep.fullCut || ep.storyCut || ep.originalCut;
}

export interface CutClipBounds {
  startSec: number;
  endSec: number;
  durationSec: number;
  hasClipEnd: boolean;
}

/**
 * Resolves playback bounds within the underlying MP3 for a cut.
 * For normal cuts, `startSec` is 0 and `durationSec` is the full media duration.
 * For synthetic SWM+ Story ✨ cuts, maps the trimmed `[clipStartSec, clipEndSec]` window.
 */
export function getCutClipBounds(
  cut: AudioCut | null | undefined,
  mediaDurationSec?: number
): CutClipBounds {
  const startSec =
    typeof cut?.clipStartSec === 'number' && Number.isFinite(cut.clipStartSec) && cut.clipStartSec > 0
      ? cut.clipStartSec
      : 0;
  const rawDur =
    typeof mediaDurationSec === 'number' && Number.isFinite(mediaDurationSec) && mediaDurationSec > 0
      ? mediaDurationSec
      : 0;
  const explicitEnd =
    typeof cut?.clipEndSec === 'number' && Number.isFinite(cut.clipEndSec) && cut.clipEndSec > startSec
      ? cut.clipEndSec
      : null;
  const endSec =
    explicitEnd != null
      ? rawDur > startSec
        ? Math.min(explicitEnd, rawDur)
        : explicitEnd
      : rawDur;
  const durationSec =
    endSec > startSec
      ? endSec - startSec
      : typeof cut?.durationSec === 'number' && Number.isFinite(cut.durationSec) && cut.durationSec > 0
        ? cut.durationSec
        : 0;

  return {
    startSec,
    endSec,
    durationSec,
    hasClipEnd: explicitEnd != null,
  };
}

export function toRelativeClipTime(
  rawAudioSec: number,
  cut: AudioCut | null | undefined,
  mediaDurationSec?: number
): number {
  if (!Number.isFinite(rawAudioSec)) return 0;
  const { startSec, durationSec } = getCutClipBounds(cut, mediaDurationSec);
  const rel = Math.max(0, rawAudioSec - startSec);
  return durationSec > 0 ? Math.min(rel, durationSec) : rel;
}

export function toRawAudioTime(
  relativeSec: number,
  cut: AudioCut | null | undefined,
  mediaDurationSec?: number
): number {
  const { startSec, durationSec } = getCutClipBounds(cut, mediaDurationSec);
  const safeRel = Number.isFinite(relativeSec) ? Math.max(0, relativeSec) : 0;
  const clampedRel = durationSec > 0 ? Math.min(safeRel, durationSec) : safeRel;
  return startSec + clampedRel;
}

export function getCutDurationSec(ep: UnifiedEpisode, cutKind: CutKind): number {
  if (cutKind === 'story') return ep.storyCut?.durationSec || 0;
  if (cutKind === 'original') return ep.originalCut?.durationSec || 0;
  return ep.fullCut?.durationSec || 0;
}

export function getPreferredCutForEpisode(ep: UnifiedEpisode, preferred: CutKind): CutKind {
  if (hasCut(ep, preferred)) return preferred;
  if (ep.fullCut) return 'full';
  if (ep.storyCut) return 'story';
  return 'original';
}

export function getEntryListenCount(entry: ProgressEntry | undefined): number {
  if (!entry) return 0;
  if (
    typeof entry.playCount === 'number' &&
    Number.isFinite(entry.playCount) &&
    entry.playCount >= 0
  ) {
    return Math.max(Math.floor(entry.playCount), entry.completed ? 1 : 0);
  }
  return entry.completed ? 1 : 0;
}

export function getEpisodeListenCount(
  episode: UnifiedEpisode,
  progressMap: Record<string, ProgressEntry>
): number {
  let total = 0;
  for (const cutKind of CUT_KINDS) {
    if (!hasCut(episode, cutKind)) continue;
    total += getEntryListenCount(progressMap[getProgressKey(episode.id, cutKind)]);
  }
  return total;
}

/**
 * Computes the next ProgressEntry for an episode cut, cleanly incrementing `playCount`
 * on first completion or explicit re-completion while preserving lap history.
 */
export function computeUpdatedProgressEntry(
  existing: ProgressEntry | undefined,
  pos: number,
  dur: number,
  options?: {
    completed?: boolean;
    forceIncrement?: boolean;
    preserveExistingCompleted?: boolean;
    now?: number;
  }
): ProgressEntry {
  const prevCount = getEntryListenCount(existing);
  const wasCompleted = Boolean(existing?.completed);
  const nearEnd =
    dur > COMPLETION_MIN_DURATION_SEC && pos >= dur - COMPLETION_TAIL_MARGIN_SEC;
  const nowCompleted =
    Boolean(options?.completed) ||
    nearEnd ||
    (Boolean(options?.preserveExistingCompleted) && wasCompleted && pos >= dur - 2);
  const shouldIncrement =
    (nowCompleted && !wasCompleted) || (nowCompleted && Boolean(options?.forceIncrement));
  const now = options?.now ?? Date.now();
  const nextPlayCount = shouldIncrement ? prevCount + 1 : prevCount;
  const nextLastCompletedAt = shouldIncrement
    ? now
    : (existing?.lastCompletedAt ?? (wasCompleted ? existing?.updatedAt : undefined));

  return {
    positionSec: Math.max(0, Math.floor(pos)),
    durationSec: Math.max(0, Math.floor(dur)),
    updatedAt: now,
    completed: nowCompleted,
    ...(nextPlayCount > 0 ? { playCount: nextPlayCount } : {}),
    ...(nextLastCompletedAt ? { lastCompletedAt: nextLastCompletedAt } : {}),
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

export function sortEpisodesNewestFirst(episodes: UnifiedEpisode[]): UnifiedEpisode[] {
  return [...episodes].sort(
    (a, b) =>
      getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a) ||
      b.timestamp - a.timestamp
  );
}

export function makeSeriesScopeKey(series: string, subSeries?: string | null): string {
  return `${series}::${subSeries ?? ''}`;
}

export function getSeriesScopeKey(ep: UnifiedEpisode): string {
  return makeSeriesScopeKey(ep.series, ep.subSeries);
}

export function isSequentialSeriesScope(scopeEpisodes: UnifiedEpisode[]): boolean {
  if (scopeEpisodes.length < 2) return false;
  const sequentialCount = scopeEpisodes.filter(
    (ep) => ep.episodeOrder != null || ep.seasonOrder != null
  ).length;
  const category = scopeEpisodes[0].category;
  const isNarrativeCategory =
    category === 'tv-film' || category === 'original-fiction' || category === 'read-along';
  return sequentialCount >= 2 || isNarrativeCategory;
}

export function sortSeriesEpisodesChronologically(episodes: UnifiedEpisode[]): UnifiedEpisode[] {
  const sorted = [...episodes];

  const seasonNumberedRatio = new Map<string, boolean>();
  const grouped = new Map<string, { total: number; numbered: number }>();
  for (const ep of sorted) {
    const sk = ep.season ?? NO_SEASON_KEY;
    const cur = grouped.get(sk) ?? { total: 0, numbered: 0 };
    cur.total++;
    if (ep.episodeOrder != null) cur.numbered++;
    grouped.set(sk, cur);
  }
  for (const [sk, stats] of grouped.entries()) {
    seasonNumberedRatio.set(sk, stats.numbered > stats.total * 0.5);
  }

  sorted.sort((a, b) => {
    const sA = a.seasonOrder ?? SEASON_ORDER_FALLBACK;
    const sB = b.seasonOrder ?? SEASON_ORDER_FALLBACK;
    if (sA !== sB) return sA - sB;

    const skA = a.season ?? NO_SEASON_KEY;
    const skB = b.season ?? NO_SEASON_KEY;
    if (skA !== skB) {
      return skA.localeCompare(skB);
    }

    if (seasonNumberedRatio.get(skA)) {
      const eA = a.episodeOrder ?? EPISODE_ORDER_FALLBACK;
      const eB = b.episodeOrder ?? EPISODE_ORDER_FALLBACK;
      if (eA !== eB) return eA - eB;
    }

    return a.timestamp - b.timestamp || a.id.localeCompare(b.id);
  });

  return sorted;
}

export function getLatestEntryForEpisode(
  ep: UnifiedEpisode,
  progressMap: Record<string, ProgressEntry>
): { cutKind: CutKind; entry: ProgressEntry } | null {
  let latest: { cutKind: CutKind; entry: ProgressEntry } | null = null;
  for (const cutKind of CUT_KINDS) {
    if (!hasCut(ep, cutKind)) continue;
    const entry = progressMap[getProgressKey(ep.id, cutKind)];
    if (!entry) continue;
    if (!entry.completed && entry.positionSec < IN_PROGRESS_MIN_SEC) continue;
    if (!latest || entry.updatedAt > latest.entry.updatedAt) {
      latest = { cutKind, entry };
    }
  }
  return latest;
}

export function getEpisodeProgressSummary(
  episode: UnifiedEpisode,
  progressMap: Record<string, ProgressEntry>,
  activeEpisodeId: string | null,
  activeCutKind: CutKind
): EpisodeProgressSummary | null {
  const isCurrentEp = activeEpisodeId === episode.id;
  const listenCount = getEpisodeListenCount(episode, progressMap);

  const build = (cutKind: CutKind, entry: ProgressEntry): EpisodeProgressSummary => {
    const totalDur = entry.durationSec || getCutDurationSec(episode, cutKind);
    const ratio = totalDur > 0 ? Math.min(1, entry.positionSec / totalDur) : 0;
    const remainingSec = totalDur > 0 ? Math.max(0, totalDur - entry.positionSec) : 0;
    const inProgress = entry.positionSec >= IN_PROGRESS_MIN_SEC && !entry.completed;
    return { cutKind, entry, ratio, remainingSec, inProgress, listenCount };
  };

  if (isCurrentEp && hasCut(episode, activeCutKind)) {
    const activeEntry = progressMap[getProgressKey(episode.id, activeCutKind)];
    if (
      activeEntry &&
      (activeEntry.positionSec >= IN_PROGRESS_MIN_SEC ||
        activeEntry.completed ||
        listenCount > 0)
    ) {
      return build(activeCutKind, activeEntry);
    }
  }

  const availableEntries: Array<{ cutKind: CutKind; entry: ProgressEntry }> = [];
  for (const cutKind of CUT_KINDS) {
    if (!hasCut(episode, cutKind)) continue;
    const entry = progressMap[getProgressKey(episode.id, cutKind)];
    if (entry) availableEntries.push({ cutKind, entry });
  }

  if (availableEntries.length === 0) return null;

  const unfinished = availableEntries
    .filter(({ entry }) => entry.positionSec >= IN_PROGRESS_MIN_SEC && !entry.completed)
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
    const advancingNextLap =
      completedLaps > 0 && (maxCount > completedLaps || inProgressCount > 0);
    currentLap = Math.max(parentTargetLap, advancingNextLap ? completedLaps + 1 : parentTargetLap);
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
