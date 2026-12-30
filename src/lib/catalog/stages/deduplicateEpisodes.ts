import type {
  AudioCut,
  EpisodeMappingEntry,
  UnifiedEpisode,
} from '../../../types/podcast';
import {
  hasConflictingTitleTokens,
  isStoryOnlyTitle,
  jaccardSimilarity,
  primaryTitleSegment,
  stripStoryPrefix,
  tokenize,
} from '../titleNormalization';
import { normalizeDisplayComparable } from './types';

export function deduplicateEpisodes(
  unifiedList: UnifiedEpisode[],
  mergedVaultIds: Set<string>,
  episodeById: Map<string, UnifiedEpisode>,
  exactMappedByEpisodeId: Map<string, EpisodeMappingEntry>
): { dedupedIds: Set<string>; storyExclusiveRemoved: number; storyLinkedAdded: number } {
  const dedupedIds = new Set<string>();
  let storyExclusiveRemoved = 0;
  let storyLinkedAdded = 0;

  const isMisfiledStoryInFull = (ep: UnifiedEpisode): boolean =>
    Boolean(ep.fullCut) && isStoryOnlyTitle(ep.title);

  const scoreEpisodeForSurvival = (ep: UnifiedEpisode): number => {
    let score = 0;
    if (ep.episodeNumber !== null) score += 120;
    if (ep.fullCut && !isMisfiledStoryInFull(ep)) score += 100;
    if (ep.feedOrigin === 'full') score += 60;
    if (ep.remasterInfo || ep.originalCut) score += 50;
    if (ep.episodeOrder !== null) score += 20;
    if (ep.storyCut) score += 15;
    if (ep.season !== null) score += 10;
    return score;
  };

  const foldDuplicateIntoSurvivor = (survivor: UnifiedEpisode, dup: UnifiedEpisode) => {
    if (survivor.id === dup.id || dedupedIds.has(dup.id)) return;
    dedupedIds.add(dup.id);
    if (dup.feedOrigin === 'story_exclusive') {
      storyExclusiveRemoved++;
    }

    if (dup.fullCut && isMisfiledStoryInFull(dup)) {
      const asStoryCut: AudioCut = { ...dup.fullCut, kind: 'story' };
      if (!survivor.storyCut) {
        survivor.storyCut = asStoryCut;
        storyLinkedAdded++;
      } else {
        survivor.secondaryStoryCuts = survivor.secondaryStoryCuts ?? [];
        survivor.secondaryStoryCuts.push(asStoryCut);
      }
    } else if (dup.fullCut && !survivor.fullCut) {
      const wasStoryExclusive = survivor.feedOrigin === 'story_exclusive';
      survivor.fullCut = dup.fullCut;
      survivor.feedOrigin = dup.feedOrigin;
      if (wasStoryExclusive) {
        storyExclusiveRemoved++;
        if (survivor.storyCut) {
          storyLinkedAdded++;
        }
      }
    }

    if (dup.originalCut && !survivor.originalCut) {
      survivor.originalCut = dup.originalCut;
    }
    if (dup.remasterInfo && !survivor.remasterInfo) {
      survivor.remasterInfo = dup.remasterInfo;
    }

    if (dup.storyCut) {
      if (!survivor.storyCut) {
        survivor.storyCut = dup.storyCut;
        if (dup.feedOrigin === 'story_exclusive') storyLinkedAdded++;
      } else {
        survivor.secondaryStoryCuts = survivor.secondaryStoryCuts ?? [];
        survivor.secondaryStoryCuts.push(dup.storyCut);
      }
    }
    if (dup.secondaryStoryCuts?.length) {
      survivor.secondaryStoryCuts = survivor.secondaryStoryCuts ?? [];
      survivor.secondaryStoryCuts.push(...dup.secondaryStoryCuts);
    }

    if (survivor.episodeOrder === null && dup.episodeOrder !== null) {
      survivor.episodeOrder = dup.episodeOrder;
      survivor.episodeOrderEnd = dup.episodeOrderEnd;
    }
    if (survivor.season === null && dup.season !== null) {
      survivor.season = dup.season;
      survivor.seasonOrder = dup.seasonOrder;
    }
    if (survivor.subSeries === null && dup.subSeries !== null) {
      survivor.subSeries = dup.subSeries;
    }
  };

  const foldClusterIntoSurvivor = (cluster: UnifiedEpisode[]) => {
    if (cluster.length < 2) return;
    cluster.sort(
      (a, b) =>
        scoreEpisodeForSurvival(b) - scoreEpisodeForSurvival(a) ||
        b.title.length - a.title.length ||
        a.id.localeCompare(b.id)
    );

    const survivor = cluster[0];
    for (let i = 1; i < cluster.length; i++) {
      foldDuplicateIntoSurvivor(survivor, cluster[i]);
    }
  };

  // Pass 0: Explicit mapping directives (misfiled Story-Only linkedToFullId & duplicateOfId)
  const explicitDistinctIds = new Set<string>();
  for (const [id, mapped] of exactMappedByEpisodeId.entries()) {
    if (mapped.duplicateOfId === null) {
      explicitDistinctIds.add(id);
    }
  }

  // 0a. Misfiled Story-Only items in Full/Bonus feeds explicitly linked via linkedToFullId
  for (const ep of unifiedList) {
    if (mergedVaultIds.has(ep.id) || dedupedIds.has(ep.id)) continue;
    if (!isMisfiledStoryInFull(ep)) continue;
    const mapped = exactMappedByEpisodeId.get(ep.id);
    if (!mapped?.linkedToFullId || mapped.linkedToFullId === ep.id) continue;
    const target = episodeById.get(mapped.linkedToFullId);
    if (!target || mergedVaultIds.has(target.id) || dedupedIds.has(target.id)) continue;
    foldDuplicateIntoSurvivor(target, ep);
  }

  // 0b. Explicit duplicateOfId pointers from Gemini/manual mapping
  const resolveCanonicalTarget = (startId: string): UnifiedEpisode | null => {
    let curId = startId;
    const visited = new Set<string>();
    while (!visited.has(curId)) {
      visited.add(curId);
      const nextId = exactMappedByEpisodeId.get(curId)?.duplicateOfId;
      if (typeof nextId === 'string' && nextId && episodeById.has(nextId) && !visited.has(nextId)) {
        curId = nextId;
      } else {
        break;
      }
    }
    const target = episodeById.get(curId);
    if (!target || mergedVaultIds.has(target.id) || dedupedIds.has(target.id)) return null;
    return target;
  };

  for (const ep of unifiedList) {
    if (mergedVaultIds.has(ep.id) || dedupedIds.has(ep.id)) continue;
    const mapped = exactMappedByEpisodeId.get(ep.id);
    if (!mapped?.duplicateOfId || mapped.duplicateOfId === ep.id) continue;
    const target = resolveCanonicalTarget(mapped.duplicateOfId);
    if (!target || target.id === ep.id) continue;
    foldDuplicateIntoSurvivor(target, ep);
  }

  const canHeuristicallyMerge = (ep: UnifiedEpisode, rep: UnifiedEpisode): boolean => {
    if (hasConflictingTitleTokens(ep.title, rep.title)) return false;
    const eitherIsMisfiledStory = isMisfiledStoryInFull(ep) || isMisfiledStoryInFull(rep);
    if (!eitherIsMisfiledStory && (explicitDistinctIds.has(ep.id) || explicitDistinctIds.has(rep.id))) {
      return false;
    }
    return true;
  };

  // Pass 1: same series + same episodeNumber
  const dedupeBuckets = new Map<string, UnifiedEpisode[]>();
  for (const ep of unifiedList) {
    if (mergedVaultIds.has(ep.id) || dedupedIds.has(ep.id)) continue;
    if (!ep.episodeNumber || ep.vaultNumber !== null) continue;
    const key = `${ep.series}::${ep.episodeNumber}`;
    const list = dedupeBuckets.get(key) ?? [];
    list.push(ep);
    dedupeBuckets.set(key, list);
  }

  for (const group of dedupeBuckets.values()) {
    if (group.length < 2) continue;

    const clusters: UnifiedEpisode[][] = [];
    for (const ep of group) {
      const epPrim = primaryTitleSegment(stripStoryPrefix(ep.title));
      const epTokens = tokenize(epPrim);
      let placed = false;

      for (const cluster of clusters) {
        const rep = cluster[0];
        if (ep.subSeries && rep.subSeries && ep.subSeries !== rep.subSeries) continue;
        if (ep.season && rep.season && ep.season !== rep.season) continue;
        if (!canHeuristicallyMerge(ep, rep)) continue;

        const repPrim = primaryTitleSegment(stripStoryPrefix(rep.title));
        const sameTitle =
          (epPrim.length >= 4 && epPrim === repPrim) ||
          jaccardSimilarity(epTokens, tokenize(repPrim)) >= 0.7;

        if (sameTitle) {
          cluster.push(ep);
          placed = true;
          break;
        }
      }

      if (!placed) clusters.push([ep]);
    }

    for (const cluster of clusters) {
      foldClusterIntoSurvivor(cluster);
    }
  }

  // Pass 2: cross-feed full/bonus, SWM+ Sneak Peek, and duplicate Vault uploads within same scope
  const scopeBuckets = new Map<string, UnifiedEpisode[]>();
  for (const ep of unifiedList) {
    if (mergedVaultIds.has(ep.id) || dedupedIds.has(ep.id)) continue;
    const key = `${ep.series}::${ep.subSeries ?? ''}::${ep.season ?? ''}`;
    const list = scopeBuckets.get(key) ?? [];
    list.push(ep);
    scopeBuckets.set(key, list);
  }

  for (const group of scopeBuckets.values()) {
    if (group.length < 2) continue;

    const clusters: UnifiedEpisode[][] = [];
    for (const ep of group) {
      const epNorm = normalizeDisplayComparable(ep.displayTitle);
      const epTokens = tokenize(epNorm);
      const epRawPrim = primaryTitleSegment(stripStoryPrefix(ep.title));
      let placed = false;

      for (const cluster of clusters) {
        const rep = cluster[0];
        if (ep.episodeNumber && rep.episodeNumber && ep.episodeNumber !== rep.episodeNumber) {
          continue;
        }
        if (
          ep.episodeOrder !== null &&
          rep.episodeOrder !== null &&
          ep.episodeOrder !== rep.episodeOrder
        ) {
          continue;
        }
        if (!canHeuristicallyMerge(ep, rep)) continue;

        const repNorm = normalizeDisplayComparable(rep.displayTitle);
        const exactDisplayMatch = epNorm.length >= 5 && epNorm === repNorm;
        const sameVaultDup =
          Boolean(ep.vaultNumber) &&
          ep.vaultNumber === rep.vaultNumber &&
          jaccardSimilarity(epTokens, tokenize(repNorm)) >= 0.65;

        if (exactDisplayMatch || sameVaultDup) {
          const eitherIsMisfiledStory = isMisfiledStoryInFull(ep) || isMisfiledStoryInFull(rep);
          if (ep.feedOrigin === rep.feedOrigin && !eitherIsMisfiledStory && !sameVaultDup) {
            const repRawPrim = primaryTitleSegment(stripStoryPrefix(rep.title));
            const rawMatches =
              (epRawPrim.length >= 4 && epRawPrim === repRawPrim) ||
              jaccardSimilarity(tokenize(epRawPrim), tokenize(repRawPrim)) >= 0.8;
            if (!rawMatches) continue;
          }
          cluster.push(ep);
          placed = true;
          break;
        }
      }

      if (!placed) clusters.push([ep]);
    }

    for (const cluster of clusters) {
      foldClusterIntoSurvivor(cluster);
    }
  }

  return { dedupedIds, storyExclusiveRemoved, storyLinkedAdded };
}
