import type { CutKind, UnifiedEpisode } from '../types/podcast';
import {
  getPreferredCutForEpisode,
  getSeriesScopeKey,
  isSequentialSeriesScope,
  sortEpisodesNewestFirst,
  sortSeriesEpisodesChronologically,
} from './episodeProgress';

export type AutoPlaySource = 'series' | 'recent';

export interface AutoPlayCandidate {
  episode: UnifiedEpisode;
  cutKind: CutKind;
  source: AutoPlaySource;
  contextLabel: string;
}

/**
 * Resolves the next episode to play when Auto Play is enabled:
 * - source === 'recent': walks down the Latest episodes list (newest to oldest)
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
    const ordered =
      recentOrderedEpisodes &&
      recentOrderedEpisodes.some((ep) => ep.id === currentEpisode.id)
        ? recentOrderedEpisodes
        : sortEpisodesNewestFirst(allEpisodes);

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

  if (isSequentialSeriesScope(scopeEpisodes)) {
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

  // Non-sequential series (e.g. Trending Tuesday, On Location): prefer same cut mode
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

function matchSameCutKind(ep: UnifiedEpisode, currentCutKind: CutKind): CutKind | null {
  if (currentCutKind === 'story') {
    return ep.storyCut ? 'story' : null;
  }
  if (currentCutKind === 'original') {
    if (ep.originalCut) return 'original';
    if (ep.fullCut) return 'full';
    return null;
  }
  if (ep.fullCut) return 'full';
  if (ep.originalCut) return 'original';
  return null;
}

/**
 * Resolves the next episode strictly matching the same cut type (Story Only vs Full/Original)
 * in the current playback context (same series/sub-series or Latest list), without falling back
 * to a different cut type.
 */
export function resolveNextSameTypeTrack(
  currentEpisode: UnifiedEpisode | null,
  currentCutKind: CutKind,
  source: AutoPlaySource,
  allEpisodes: UnifiedEpisode[],
  recentOrderedEpisodes?: UnifiedEpisode[]
): AutoPlayCandidate | null {
  if (!currentEpisode || allEpisodes.length < 2) return null;

  const allowAnnouncements = currentEpisode.episodeType === 'announcement';

  if (source === 'recent') {
    const ordered =
      recentOrderedEpisodes &&
      recentOrderedEpisodes.some((ep) => ep.id === currentEpisode.id)
        ? recentOrderedEpisodes
        : sortEpisodesNewestFirst(allEpisodes);

    const idx = ordered.findIndex((ep) => ep.id === currentEpisode.id);
    if (idx < 0 || idx >= ordered.length - 1) return null;

    for (let i = idx + 1; i < ordered.length; i++) {
      const candidate = ordered[i];
      if (!allowAnnouncements && candidate.episodeType === 'announcement') continue;
      const matchedCut = matchSameCutKind(candidate, currentCutKind);
      if (matchedCut) {
        return {
          episode: candidate,
          cutKind: matchedCut,
          source: 'recent',
          contextLabel: 'Latest',
        };
      }
    }

    return null;
  }

  const scopeKey = getSeriesScopeKey(currentEpisode);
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

  for (let i = idx + 1; i < ordered.length; i++) {
    const candidate = ordered[i];
    const matchedCut = matchSameCutKind(candidate, currentCutKind);
    if (matchedCut) {
      return {
        episode: candidate,
        cutKind: matchedCut,
        source: 'series',
        contextLabel,
      };
    }
  }

  return null;
}

