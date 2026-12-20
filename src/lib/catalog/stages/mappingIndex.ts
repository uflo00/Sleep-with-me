import type { EpisodeMappingEntry, UnifiedEpisode } from '../../../types/podcast';
import type { RawFeedItem } from '../rssParser';
import {
  extractLeadingEpisodeNumber,
  hasConflictingTitleTokens,
  normalizeExact,
  primaryTitleSegment,
  stripStoryPrefix,
} from '../titleNormalization';
import { normalizeDisplayComparable, type MappingLookup } from './types';

/**
 * Builds secondary title/number indexes so public PRX feed items (which lack Supercast IDs)
 * inherit curated displayTitle, series, season, and episodeOrder metadata from the mapping file.
 */
export function buildMappingIndex(
  mappedEpisodes: Record<string, EpisodeMappingEntry>
): MappingLookup {
  const byExactNorm = new Map<string, EpisodeMappingEntry>();
  const byEpNumPrim = new Map<string, EpisodeMappingEntry>();
  const byUniquePrim = new Map<string, EpisodeMappingEntry | null>();

  for (const entry of Object.values(mappedEpisodes)) {
    if (entry.feed === 'story' && entry.linkedToFullId) continue;
    const rawT = entry.rawTitle || entry.displayTitle;
    const exact = normalizeExact(rawT);
    if (exact && !byExactNorm.has(exact)) {
      byExactNorm.set(exact, entry);
    }
    const prim = primaryTitleSegment(rawT);
    if (entry.episodeNumber && prim.length >= 4) {
      const key = `${entry.episodeNumber}::${prim}`;
      if (!byEpNumPrim.has(key)) byEpNumPrim.set(key, entry);
    }
    if (prim.length >= 8) {
      if (!byUniquePrim.has(prim)) {
        byUniquePrim.set(prim, entry);
      } else {
        const existing = byUniquePrim.get(prim);
        if (
          existing &&
          (existing.series !== entry.series ||
            existing.subSeries !== entry.subSeries ||
            existing.season !== entry.season ||
            existing.episodeOrder !== entry.episodeOrder ||
            normalizeDisplayComparable(existing.displayTitle) !==
              normalizeDisplayComparable(entry.displayTitle) ||
            hasConflictingTitleTokens(existing.rawTitle, entry.rawTitle))
        ) {
          byUniquePrim.set(prim, null); // ambiguous across distinct episodes
        }
      }
    }
  }

  const findByTitle = (title: string): EpisodeMappingEntry | undefined => {
    const exact = normalizeExact(title);
    const byExactEntry = exact ? byExactNorm.get(exact) : undefined;
    if (byExactEntry) return byExactEntry;

    const epNum = extractLeadingEpisodeNumber(stripStoryPrefix(title));
    const prim = primaryTitleSegment(title);
    if (epNum && prim.length >= 4) {
      const byEpPrim = byEpNumPrim.get(`${epNum}::${prim}`);
      if (byEpPrim && !hasConflictingTitleTokens(title, byEpPrim.rawTitle)) return byEpPrim;
    }
    if (prim.length >= 8) {
      const byUnique = byUniquePrim.get(prim);
      if (
        byUnique &&
        (!epNum || !byUnique.episodeNumber || epNum === byUnique.episodeNumber) &&
        !hasConflictingTitleTokens(title, byUnique.rawTitle)
      ) {
        return byUnique;
      }
    }
    return undefined;
  };

  return {
    findForRaw(raw: RawFeedItem) {
      const byId = mappedEpisodes[raw.id];
      if (byId) return { entry: byId, matchedById: true };
      // For Supercast items (which carry a stable Supercast episode ID), never fall back
      // to loose primary-segment matching — otherwise a brand-new episode sharing a prefix
      // with an older episode gets silently hijacked and hidden from Gemini sync.
      if (raw.supercastId) {
        const exact = normalizeExact(raw.title);
        const exactEntry = exact ? byExactNorm.get(exact) : undefined;
        return { entry: exactEntry, matchedById: false };
      }
      return { entry: findByTitle(raw.title), matchedById: false };
    },
    findForEpisode(ep: UnifiedEpisode) {
      return mappedEpisodes[ep.id] ?? findByTitle(ep.title);
    },
  };
}
