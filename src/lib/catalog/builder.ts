import type {
  AudioCut,
  CatalogMappingFile,
  CatalogResponse,
  EpisodeMappingEntry,
  MatchMethod,
  SeasonSummary,
  SeriesCategoryId,
  SeriesCategorySummary,
  SeriesSummary,
  SubSeriesSummary,
  UnifiedEpisode,
  UnmappedFeedItem,
} from '../../types/podcast';
import { formatDurationLabel, slugify } from '../format';
import { isGenericArtworkUrl, resolveSeriesArtwork } from '../seriesArtwork';
import { LOCAL_ARTWORK, type ParsedFeed, type RawFeedItem } from './rssParser';
import { CATEGORY_META, subSeriesOrderFor } from './taxonomy';
import {
  classifyEpisode,
  extractLeadingEpisodeNumber,
  extractVaultNumber,
  hasConflictingTitleTokens,
  isStoryOnlyTitle,
  jaccardSimilarity,
  normalizeExact,
  primaryTitleSegment,
  stripStoryPrefix,
  tokenize,
} from './titleNormalization';

const MS_PER_DAY = 86_400_000;
const DESCRIPTION_SNIPPET_MAX_LEN = 400;

function normalizeDisplayComparable(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function toAudioCut(
  item: RawFeedItem,
  kind: 'full' | 'story',
  matchMethod?: MatchMethod
): AudioCut {
  return {
    kind,
    feed: item.feed,
    title: item.title,
    audioUrl: item.audioUrl,
    durationSec: item.durationSec,
    durationLabel: item.durationLabel,
    pubDate: item.pubDate,
    guid: item.guid,
    ...(matchMethod ? { matchMethod } : {}),
  };
}

interface MappingLookup {
  findForRaw: (raw: RawFeedItem) => {
    entry: EpisodeMappingEntry | undefined;
    matchedById: boolean;
  };
  findForEpisode: (ep: UnifiedEpisode) => EpisodeMappingEntry | undefined;
}

/**
 * Builds secondary title/number indexes so public PRX feed items (which lack Supercast IDs)
 * inherit curated displayTitle, series, season, and episodeOrder metadata from the mapping file.
 */
function buildMappingIndex(mappedEpisodes: Record<string, EpisodeMappingEntry>): MappingLookup {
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

interface TargetItemRecord {
  episode: UnifiedEpisode;
  titleTokens: Set<string>;
}

function linkStoryCuts(
  storyItems: RawFeedItem[],
  targetItems: TargetItemRecord[],
  episodeById: Map<string, UnifiedEpisode>,
  unifiedList: UnifiedEpisode[],
  mappingLookup: MappingLookup,
  unmappedItems: UnmappedFeedItem[]
): { mappedDelta: number; linkedStoryCount: number; storyExclusiveCount: number } {
  const byExact = new Map<string, UnifiedEpisode>();
  const byEpNum = new Map<string, UnifiedEpisode[]>();
  const byPrimary = new Map<string, UnifiedEpisode[]>();
  const byVault = new Map<string, UnifiedEpisode[]>();

  for (const { episode } of targetItems) {
    const norm = normalizeExact(episode.title);
    if (!byExact.has(norm)) byExact.set(norm, episode);

    if (episode.episodeNumber) {
      const list = byEpNum.get(episode.episodeNumber) ?? [];
      list.push(episode);
      byEpNum.set(episode.episodeNumber, list);
    }

    const prim = primaryTitleSegment(episode.title);
    if (prim.length >= 4) {
      const list = byPrimary.get(prim) ?? [];
      list.push(episode);
      byPrimary.set(prim, list);
    }

    if (episode.vaultNumber) {
      const list = byVault.get(episode.vaultNumber) ?? [];
      list.push(episode);
      byVault.set(episode.vaultNumber, list);
    }
  }

  let mappedDelta = 0;
  let linkedStoryCount = 0;
  let storyExclusiveCount = 0;

  for (const storyRaw of storyItems) {
    const { entry: mapped, matchedById } = mappingLookup.findForRaw(storyRaw);
    let matchedTarget: UnifiedEpisode | null = null;
    let method: MatchMethod = 'standalone';

    if (mapped) {
      mappedDelta++;
      if (matchedById && mapped.linkedToFullId && episodeById.has(mapped.linkedToFullId)) {
        matchedTarget = episodeById.get(mapped.linkedToFullId) ?? null;
        method = 'exact_title';
      }
    }
    if (!mapped || (storyRaw.supercastId && !matchedById)) {
      unmappedItems.push({
        id: storyRaw.id,
        feed: 'story',
        title: storyRaw.title,
        pubDate: storyRaw.pubDate,
        durationSec: storyRaw.durationSec,
        descriptionSnippet: storyRaw.description.slice(0, DESCRIPTION_SNIPPET_MAX_LEN),
      });
    }

    // Only skip heuristic matching if explicitly unlinked by exact ID in mapping
    const explicitlyUnlinked = matchedById && mapped != null && mapped.linkedToFullId === null;

    if (!matchedTarget && !explicitlyUnlinked) {
      const norm = normalizeExact(storyRaw.title);
      const exactMatch = byExact.get(norm);
      if (exactMatch) {
        matchedTarget = exactMatch;
        method = 'exact_title';
      }

      if (!matchedTarget) {
        const epNum = extractLeadingEpisodeNumber(storyRaw.title);
        const candidates = epNum ? byEpNum.get(epNum) : undefined;
        if (candidates) {
          if (candidates.length === 1) {
            matchedTarget = candidates[0];
            method = 'episode_number';
          } else {
            const stPrim = tokenize(primaryTitleSegment(storyRaw.title));
            let best: UnifiedEpisode | null = null;
            let bestScore = 0;
            for (const cand of candidates) {
              const sc = jaccardSimilarity(stPrim, tokenize(primaryTitleSegment(cand.title)));
              if (sc > bestScore) {
                bestScore = sc;
                best = cand;
              }
            }
            if (best && bestScore >= 0.35) {
              matchedTarget = best;
              method = 'episode_number';
            }
          }
        }
      }

      if (!matchedTarget) {
        const prim = primaryTitleSegment(storyRaw.title);
        const rawCandidates = prim.length >= 5 ? byPrimary.get(prim) : undefined;
        if (rawCandidates) {
          const storyMeta = classifyEpisode(storyRaw, 'story_exclusive');
          const storySeries = mapped?.series ?? storyMeta.series;
          const candidates = rawCandidates.filter((c) => {
            if (c.series === storySeries) return true;
            if (prim.length >= 10 && rawCandidates.length === 1) return true;
            const days = Math.abs(c.timestamp - storyRaw.timestamp) / MS_PER_DAY;
            return days <= 7 || Boolean(c.vaultNumber);
          });
          if (candidates.length === 1) {
            matchedTarget = candidates[0];
            method = 'primary_segment';
          } else if (candidates.length > 1) {
            const sorted = [...candidates].sort(
              (a, b) =>
                Math.abs(a.timestamp - storyRaw.timestamp) -
                Math.abs(b.timestamp - storyRaw.timestamp)
            );
            matchedTarget = sorted[0];
            method = 'primary_segment';
          }
        }
      }

      if (!matchedTarget) {
        const vault = extractVaultNumber(storyRaw.title);
        const candidates = vault ? byVault.get(vault) : undefined;
        if (candidates) {
          const stTokens = tokenize(stripStoryPrefix(storyRaw.title));
          const match = candidates.find(
            (c) => jaccardSimilarity(stTokens, tokenize(c.title)) >= 0.4
          );
          if (match) {
            matchedTarget = match;
            method = 'vault_number';
          }
        }
      }

      if (!matchedTarget && storyRaw.timestamp > 0) {
        const stTokens = tokenize(stripStoryPrefix(storyRaw.title));
        let best: UnifiedEpisode | null = null;
        let bestScore = 0;
        for (const { episode, titleTokens } of targetItems) {
          const days = Math.abs(episode.timestamp - storyRaw.timestamp) / MS_PER_DAY;
          if (days <= 4) {
            const sc = jaccardSimilarity(stTokens, titleTokens);
            if (sc > bestScore) {
              bestScore = sc;
              best = episode;
            }
          }
        }
        if (best && bestScore >= 0.5) {
          matchedTarget = best;
          method = 'date_similarity';
        }
      }
    }

    if (matchedTarget) {
      const cut = toAudioCut(storyRaw, 'story', method);
      if (!matchedTarget.storyCut) {
        matchedTarget.storyCut = cut;
      } else {
        matchedTarget.secondaryStoryCuts = matchedTarget.secondaryStoryCuts ?? [];
        matchedTarget.secondaryStoryCuts.push(cut);
      }
      if (matchedTarget.episodeOrder === null) {
        const storyMeta = classifyEpisode(storyRaw, 'story_exclusive');
        const storyOrd = mapped?.episodeOrder ?? storyMeta.episodeOrder;
        if (storyOrd !== null) {
          matchedTarget.episodeOrder = storyOrd;
          if (matchedTarget.episodeOrderEnd == null) {
            matchedTarget.episodeOrderEnd =
              mapped?.episodeOrderEnd ?? storyMeta.episodeOrderEnd ?? null;
          }
        }
      }
      linkedStoryCount++;
    } else {
      const meta = classifyEpisode(storyRaw, 'story_exclusive');
      const cleanTitle = stripStoryPrefix(storyRaw.title);
      const category = mapped?.category ?? meta.category;
      const episode: UnifiedEpisode = {
        id: storyRaw.id,
        title: cleanTitle || storyRaw.title,
        displayTitle: mapped?.displayTitle || meta.displayTitle,
        episodeNumber: mapped?.episodeNumber ?? meta.episodeNumber,
        vaultNumber: mapped?.vaultNumber ?? meta.vaultNumber,
        category,
        categoryLabel: CATEGORY_META[category]?.label ?? meta.categoryLabel,
        series: mapped?.series ?? meta.series,
        subSeries: mapped ? mapped.subSeries : meta.subSeries,
        season: mapped ? mapped.season : meta.season,
        seasonOrder: mapped ? mapped.seasonOrder : meta.seasonOrder,
        episodeOrder: mapped ? mapped.episodeOrder : meta.episodeOrder,
        episodeOrderEnd: mapped ? (mapped.episodeOrderEnd ?? null) : meta.episodeOrderEnd,
        tags: meta.tags,
        feedOrigin: 'story_exclusive',
        episodeType: mapped?.episodeType ?? meta.episodeType,
        pubDate: storyRaw.pubDate,
        timestamp: storyRaw.timestamp,
        description: storyRaw.description,
        artworkUrl: storyRaw.imageUrl,
        fallbackArtwork: LOCAL_ARTWORK.story,
        fullCut: null,
        storyCut: toAudioCut(storyRaw, 'story', 'standalone'),
        originalCut: null,
        mappingSource: mapped ? (mapped.source === 'gemini' ? 'gemini' : 'mapped') : 'heuristic',
      };
      unifiedList.push(episode);
      episodeById.set(episode.id, episode);
      storyExclusiveCount++;
    }
  }

  return { mappedDelta, linkedStoryCount, storyExclusiveCount };
}

function foldVaultRemasters(
  unifiedList: UnifiedEpisode[],
  episodeById: Map<string, UnifiedEpisode>,
  mappingLookup: MappingLookup
): { mergedVaultIds: Set<string>; mergedRemasterCount: number } {
  const originalsByEpNum = new Map<string, UnifiedEpisode[]>();
  for (const ep of unifiedList) {
    if (ep.episodeNumber && ep.vaultNumber === null && ep.fullCut) {
      const list = originalsByEpNum.get(ep.episodeNumber) ?? [];
      list.push(ep);
      originalsByEpNum.set(ep.episodeNumber, list);
    }
  }

  const mergedVaultIds = new Set<string>();
  let mergedRemasterCount = 0;

  for (const vaultEp of unifiedList) {
    if (!vaultEp.fullCut) continue;

    let match: UnifiedEpisode | undefined;
    const mappedEntry = mappingLookup.findForEpisode(vaultEp);

    if (mappedEntry?.remasterOfId && episodeById.has(mappedEntry.remasterOfId)) {
      match = episodeById.get(mappedEntry.remasterOfId);
    } else if (vaultEp.vaultNumber && !(mappedEntry && mappedEntry.remasterOfId === null)) {
      const candidates = originalsByEpNum.get(vaultEp.vaultNumber);
      if (candidates && candidates.length > 0) {
        const vaultTokens = tokenize(stripStoryPrefix(vaultEp.title));
        match = candidates.find((orig) => {
          if (orig.series === vaultEp.series) return true;
          return jaccardSimilarity(vaultTokens, tokenize(stripStoryPrefix(orig.title))) >= 0.2;
        });
      }
    }

    if (!match || !match.fullCut || match.id === vaultEp.id) continue;

    if (!match.originalCut) {
      match.originalCut = {
        ...match.fullCut,
        kind: 'original',
        isRemaster: false,
      };
    }

    const existingRemasterTs = match.remasterInfo?.remasteredPubDate
      ? Date.parse(match.remasterInfo.remasteredPubDate) || 0
      : 0;
    const shouldPromoteFull = !match.remasterInfo || vaultEp.timestamp >= existingRemasterTs;

    if (shouldPromoteFull) {
      match.fullCut = {
        ...vaultEp.fullCut,
        kind: 'full',
        isRemaster: true,
      };
      match.remasterInfo = {
        vaultNumber: vaultEp.vaultNumber || match.episodeNumber || '',
        remasteredPubDate: vaultEp.pubDate,
        vaultTitle: vaultEp.title,
      };
      if (vaultEp.description && vaultEp.description.length > 20) {
        match.description = vaultEp.description;
      }
    } else if (
      (!match.description || match.description.length <= 20) &&
      vaultEp.description &&
      vaultEp.description.length > 20
    ) {
      match.description = vaultEp.description;
    }

    if (vaultEp.storyCut) {
      if (match.storyCut) {
        match.secondaryStoryCuts = match.secondaryStoryCuts ?? [];
        match.secondaryStoryCuts.push(shouldPromoteFull ? match.storyCut : vaultEp.storyCut);
      }
      if (shouldPromoteFull || !match.storyCut) {
        match.storyCut = {
          ...vaultEp.storyCut,
          isRemaster: true,
        };
      }
    }

    if (match.episodeOrder === null && vaultEp.episodeOrder !== null) {
      match.episodeOrder = vaultEp.episodeOrder;
      match.episodeOrderEnd = vaultEp.episodeOrderEnd;
    }
    if (match.season === null && vaultEp.season !== null) {
      match.season = vaultEp.season;
      match.seasonOrder = vaultEp.seasonOrder;
    }
    if (match.subSeries === null && vaultEp.subSeries !== null) {
      match.subSeries = vaultEp.subSeries;
    }

    const vaultTag = vaultEp.vaultNumber ? `Vault #${vaultEp.vaultNumber}` : 'Remaster';
    if (!match.tags.includes(vaultTag)) {
      match.tags = [vaultTag, ...match.tags].slice(0, 3);
    }

    mergedVaultIds.add(vaultEp.id);
    mergedRemasterCount++;
  }

  return { mergedVaultIds, mergedRemasterCount };
}

function deduplicateEpisodes(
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
      survivor.fullCut = dup.fullCut;
      survivor.feedOrigin = dup.feedOrigin;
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

function aggregateCatalogSummaries(
  finalEpisodes: UnifiedEpisode[],
  channelArtworks: string[],
  mapping?: CatalogMappingFile | null
): { series: SeriesSummary[]; categories: SeriesCategorySummary[] } {
  const liveArtworkBySeries = new Map<string, string>();
  const liveArtworkBySubSeries = new Map<string, string>();

  for (const ep of finalEpisodes) {
    const rawArt = ep.artworkUrl;
    if (rawArt && !isGenericArtworkUrl(rawArt, channelArtworks)) {
      const sSlug = slugify(ep.series);
      if (!liveArtworkBySeries.has(sSlug)) liveArtworkBySeries.set(sSlug, rawArt);
      if (ep.subSeries) {
        const subKey = `${sSlug}::${slugify(ep.subSeries)}`;
        if (!liveArtworkBySubSeries.has(subKey)) liveArtworkBySubSeries.set(subKey, rawArt);
      }
    }
  }

  for (const ep of finalEpisodes) {
    ep.artworkUrl = resolveSeriesArtwork(
      ep.series,
      ep.subSeries,
      ep.artworkUrl,
      ep.fallbackArtwork,
      channelArtworks
    );
  }

  const seriesMap = new Map<
    string,
    SeriesSummary & {
      _subMap: Map<string, SubSeriesSummary & { _seasonMap: Map<string, SeasonSummary> }>;
      _seasonMap: Map<string, SeasonSummary>;
    }
  >();

  const updateSeasonMap = (map: Map<string, SeasonSummary>, ep: UnifiedEpisode) => {
    if (!ep.season) return;
    const sSlug = slugify(ep.season);
    const existing = map.get(sSlug);
    if (!existing) {
      map.set(sSlug, {
        name: ep.season,
        slug: sSlug,
        order: ep.seasonOrder ?? 99,
        count: 1,
        withStoryCutCount: ep.storyCut ? 1 : 0,
        latestTimestamp: ep.timestamp,
        sampleArtwork: ep.artworkUrl,
      });
    } else {
      ep.season = existing.name;
      existing.count++;
      if (ep.storyCut) existing.withStoryCutCount++;
      if (ep.timestamp > existing.latestTimestamp) existing.latestTimestamp = ep.timestamp;
      if (ep.seasonOrder !== null && ep.seasonOrder < existing.order) {
        existing.order = ep.seasonOrder;
      }
    }
  };

  for (const ep of finalEpisodes) {
    const slug = slugify(ep.series);
    let entry = seriesMap.get(slug);
    if (!entry) {
      entry = {
        name: ep.series,
        slug,
        category: ep.category,
        categoryLabel: ep.categoryLabel,
        count: 1,
        withStoryCutCount: ep.storyCut ? 1 : 0,
        latestTimestamp: ep.timestamp,
        types: [ep.episodeType],
        sampleArtwork: resolveSeriesArtwork(
          ep.series,
          null,
          liveArtworkBySeries.get(slug),
          ep.fallbackArtwork,
          channelArtworks
        ),
        subSeries: [],
        seasons: [],
        _subMap: new Map(),
        _seasonMap: new Map(),
      };
      seriesMap.set(slug, entry);
    } else {
      ep.series = entry.name;
      entry.count++;
      if (ep.storyCut) entry.withStoryCutCount++;
      if (ep.timestamp > entry.latestTimestamp) entry.latestTimestamp = ep.timestamp;
      if (!entry.types.includes(ep.episodeType)) entry.types.push(ep.episodeType);
    }

    if (ep.subSeries) {
      const subSlug = slugify(ep.subSeries);
      let subEntry = entry._subMap.get(subSlug);
      if (!subEntry) {
        subEntry = {
          name: ep.subSeries,
          slug: subSlug,
          order: subSeriesOrderFor(ep.series, ep.subSeries, mapping?.taxonomy?.series),
          count: 1,
          withStoryCutCount: ep.storyCut ? 1 : 0,
          latestTimestamp: ep.timestamp,
          sampleArtwork: resolveSeriesArtwork(
            ep.series,
            ep.subSeries,
            liveArtworkBySubSeries.get(`${slug}::${subSlug}`) ?? liveArtworkBySeries.get(slug),
            ep.fallbackArtwork,
            channelArtworks
          ),
          seasons: [],
          _seasonMap: new Map(),
        };
        entry._subMap.set(subSlug, subEntry);
      } else {
        ep.subSeries = subEntry.name;
        subEntry.count++;
        if (ep.storyCut) subEntry.withStoryCutCount++;
        if (ep.timestamp > subEntry.latestTimestamp) subEntry.latestTimestamp = ep.timestamp;
      }
      updateSeasonMap(subEntry._seasonMap, ep);
    } else {
      updateSeasonMap(entry._seasonMap, ep);
    }
  }

  const series: SeriesSummary[] = Array.from(seriesMap.values())
    .map(({ _subMap, _seasonMap, ...base }) => {
      const subSeries: SubSeriesSummary[] = Array.from(_subMap.values())
        .map(({ _seasonMap: subSeasonMap, ...subBase }) => ({
          ...subBase,
          seasons: Array.from(subSeasonMap.values()).sort(
            (a, b) => a.order - b.order || a.name.localeCompare(b.name)
          ),
        }))
        .sort((a, b) => a.order - b.order || b.count - a.count);

      const seasons: SeasonSummary[] = Array.from(_seasonMap.values()).sort(
        (a, b) => a.order - b.order || a.name.localeCompare(b.name)
      );

      return { ...base, subSeries, seasons };
    })
    .sort((a, b) => b.count - a.count);

  const categories: SeriesCategorySummary[] = (Object.keys(CATEGORY_META) as SeriesCategoryId[])
    .sort((a, b) => CATEGORY_META[a].order - CATEGORY_META[b].order)
    .map((id) => {
      const catEpisodes = finalEpisodes.filter((e) => e.category === id);
      const catSeries = series.filter((s) => s.category === id);
      return {
        id,
        label: CATEGORY_META[id].label,
        description: CATEGORY_META[id].description,
        episodeCount: catEpisodes.length,
        storyCutCount: catEpisodes.filter((e) => Boolean(e.storyCut)).length,
        seriesCount: catSeries.length,
      };
    })
    .filter((c) => c.episodeCount > 0);

  return { series, categories };
}

export interface BuildCatalogOptions {
  /** When true (SWM+ ad-free paid feeds), synthesize clipped Story ✨ cuts for episodes with precomputed storyStartSec and no real Story-Only cut. */
  enableSyntheticStoryCuts?: boolean;
}

export function buildCatalogFromParsedFeeds(
  fullParsed: ParsedFeed,
  bonusParsed: ParsedFeed,
  storyParsed: ParsedFeed,
  mapping?: CatalogMappingFile | null,
  allNightParsed: ParsedFeed = {
    channelArtwork: LOCAL_ARTWORK.all_night,
    items: [],
  },
  options?: BuildCatalogOptions
): CatalogResponse {
  const mappedEpisodes = mapping?.episodes ?? {};
  const mappingLookup = buildMappingIndex(mappedEpisodes);
  const unmappedItems: UnmappedFeedItem[] = [];
  let mappedEpisodeCount = 0;

  const unifiedList: UnifiedEpisode[] = [];
  const episodeById = new Map<string, UnifiedEpisode>();
  const mappedByEpisodeId = new Map<string, EpisodeMappingEntry>();
  const exactMappedByEpisodeId = new Map<string, EpisodeMappingEntry>();
  const targetItems: TargetItemRecord[] = [];

  for (const raw of [...fullParsed.items, ...bonusParsed.items, ...allNightParsed.items]) {
    const origin =
      raw.feed === 'bonus' ? 'bonus' : raw.feed === 'all_night' ? 'all_night' : 'full';
    const { entry: mapped, matchedById } = mappingLookup.findForRaw(raw);
    const heuristicMeta = classifyEpisode(raw, origin);

    if (mapped) {
      mappedEpisodeCount++;
      mappedByEpisodeId.set(raw.id, mapped);
      if (matchedById) {
        exactMappedByEpisodeId.set(raw.id, mapped);
      }
    }
    if (!mapped || (raw.supercastId && !matchedById)) {
      unmappedItems.push({
        id: raw.id,
        feed: raw.feed,
        title: raw.title,
        pubDate: raw.pubDate,
        durationSec: raw.durationSec,
        descriptionSnippet: raw.description.slice(0, DESCRIPTION_SNIPPET_MAX_LEN),
      });
    }

    const category = mapped?.category ?? heuristicMeta.category;
    const categoryLabel = CATEGORY_META[category]?.label ?? heuristicMeta.categoryLabel;

    const episode: UnifiedEpisode = {
      id: raw.id,
      title: raw.title,
      displayTitle: mapped?.displayTitle || heuristicMeta.displayTitle,
      episodeNumber: mapped?.episodeNumber ?? heuristicMeta.episodeNumber,
      vaultNumber: mapped?.vaultNumber ?? heuristicMeta.vaultNumber,
      category,
      categoryLabel,
      series: mapped?.series ?? heuristicMeta.series,
      subSeries: mapped ? mapped.subSeries : heuristicMeta.subSeries,
      season: mapped ? mapped.season : heuristicMeta.season,
      seasonOrder: mapped ? mapped.seasonOrder : heuristicMeta.seasonOrder,
      episodeOrder: mapped ? mapped.episodeOrder : heuristicMeta.episodeOrder,
      episodeOrderEnd: mapped ? (mapped.episodeOrderEnd ?? null) : heuristicMeta.episodeOrderEnd,
      tags: heuristicMeta.tags,
      feedOrigin: origin,
      episodeType: mapped?.episodeType ?? heuristicMeta.episodeType,
      pubDate: raw.pubDate,
      timestamp: raw.timestamp,
      description: raw.description,
      artworkUrl: raw.imageUrl,
      fallbackArtwork: LOCAL_ARTWORK[raw.feed],
      fullCut: toAudioCut(raw, 'full'),
      storyCut: null,
      originalCut: null,
      mappingSource: mapped ? (mapped.source === 'gemini' ? 'gemini' : 'mapped') : 'heuristic',
    };

    unifiedList.push(episode);
    episodeById.set(episode.id, episode);
    targetItems.push({ episode, titleTokens: tokenize(episode.title) });
  }

  const storyResult = linkStoryCuts(
    storyParsed.items,
    targetItems,
    episodeById,
    unifiedList,
    mappingLookup,
    unmappedItems
  );
  mappedEpisodeCount += storyResult.mappedDelta;

  const { mergedVaultIds, mergedRemasterCount } = foldVaultRemasters(
    unifiedList,
    episodeById,
    mappingLookup
  );

  const { dedupedIds, storyExclusiveRemoved, storyLinkedAdded } = deduplicateEpisodes(
    unifiedList,
    mergedVaultIds,
    episodeById,
    exactMappedByEpisodeId
  );

  const linkedStoryCount = storyResult.linkedStoryCount + storyLinkedAdded;
  const storyExclusiveCount = Math.max(0, storyResult.storyExclusiveCount - storyExclusiveRemoved);

  const finalEpisodes = unifiedList.filter(
    (ep) => !mergedVaultIds.has(ep.id) && !dedupedIds.has(ep.id)
  );

  // Synthesize SWM+ Story ✨ cuts ONLY for episodes that still have no real Story-Only cut
  // from any feed (if a real story cut exists now or arrives later, it always wins automatically).
  if (options?.enableSyntheticStoryCuts) {
    for (const ep of finalEpisodes) {
      if (ep.storyCut) continue;
      const sourceCut = ep.fullCut?.isRemaster ? ep.originalCut : ep.fullCut;
      if (!sourceCut) continue;
      const mapped = mappedByEpisodeId.get(ep.id) ?? mappedEpisodes[ep.id];
      const startSec = mapped?.storyStartSec;
      if (typeof startSec !== 'number' || !Number.isFinite(startSec) || startSec <= 0) continue;

      const rawEnd = mapped?.storyEndSec;
      const validEnd =
        typeof rawEnd === 'number' && Number.isFinite(rawEnd) && rawEnd > startSec
          ? rawEnd
          : undefined;
      const fullDur = sourceCut.durationSec;
      const clipEndSec =
        validEnd != null
          ? fullDur > startSec
            ? Math.min(validEnd, fullDur)
            : validEnd
          : undefined;
      const clipDur =
        clipEndSec != null
          ? Math.max(0, Math.round(clipEndSec - startSec))
          : fullDur > startSec
            ? Math.max(0, Math.round(fullDur - startSec))
            : 0;

      ep.storyCut = {
        kind: 'story',
        feed: sourceCut.feed,
        title: sourceCut.title,
        audioUrl: sourceCut.audioUrl,
        durationSec: clipDur,
        durationLabel: formatDurationLabel(clipDur),
        pubDate: sourceCut.pubDate,
        guid: `${sourceCut.guid}#synthetic-story`,
        isSynthetic: true,
        clipStartSec: Math.round(startSec),
        ...(clipEndSec != null ? { clipEndSec: Math.round(clipEndSec) } : {}),
      };
    }
  }

  // Sort chronologically BEFORE disambiguating duplicate IDs so suffixes remain deterministic
  finalEpisodes.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));

  const seenEpisodeIds = new Set<string>();
  for (const ep of finalEpisodes) {
    if (seenEpisodeIds.has(ep.id)) {
      let suffix = 2;
      while (seenEpisodeIds.has(`${ep.id}-${suffix}`)) suffix++;
      ep.id = `${ep.id}-${suffix}`;
    }
    seenEpisodeIds.add(ep.id);
  }

  const channelArtworks = [
    fullParsed.channelArtwork,
    bonusParsed.channelArtwork,
    storyParsed.channelArtwork,
    allNightParsed.channelArtwork,
  ].filter(Boolean);

  const { series, categories } = aggregateCatalogSummaries(finalEpisodes, channelArtworks, mapping);

  const storyFeedCount = storyParsed.items.length;
  const matchRatePercent = storyFeedCount
    ? Math.round((linkedStoryCount / storyFeedCount) * 1000) / 10
    : 0;

  return {
    episodes: finalEpisodes,
    series,
    categories,
    stats: {
      totalUnified: finalEpisodes.length,
      fullFeedCount: fullParsed.items.length,
      bonusFeedCount: bonusParsed.items.length,
      storyFeedCount,
      allNightFeedCount: allNightParsed.items.length,
      linkedStoryCount,
      storyExclusiveCount,
      mergedRemasterCount,
      mappedEpisodeCount,
      unmappedItemCount: unmappedItems.length,
      matchRatePercent,
      fetchedAt: new Date().toISOString(),
      ...(mapping?.updatedAt ? { mappingUpdatedAt: mapping.updatedAt } : {}),
    },
    artwork: {
      full: fullParsed.channelArtwork,
      bonus: bonusParsed.channelArtwork,
      story: storyParsed.channelArtwork,
      all_night: allNightParsed.channelArtwork,
    },
    unmappedItems,
  };
}

export function mergeCuratedSeriesFeed(
  curatedItems: RawFeedItem[],
  defaultSeries: string,
  targets: {
    full: RawFeedItem[];
    bonus: RawFeedItem[];
    story: RawFeedItem[];
    allNight: RawFeedItem[];
  }
): void {
  if (curatedItems.length === 0) return;

  const seenSupercastIds = new Set<string>();
  const seenFullNorm = new Set<string>();
  const seenStoryNorm = new Set<string>();
  const seenAllNightNorm = new Set<string>();

  for (const it of [...targets.full, ...targets.bonus]) {
    if (it.supercastId) seenSupercastIds.add(it.supercastId);
    const n = normalizeExact(it.title);
    if (n) {
      seenFullNorm.add(n);
      seenAllNightNorm.add(n);
    }
  }
  for (const it of targets.story) {
    if (it.supercastId) seenSupercastIds.add(it.supercastId);
    const n = normalizeExact(it.title);
    if (n) seenStoryNorm.add(n);
  }
  for (const it of targets.allNight) {
    if (it.supercastId) seenSupercastIds.add(it.supercastId);
    const n = normalizeExact(it.title);
    if (n) seenAllNightNorm.add(n);
  }

  for (const item of curatedItems) {
    if (item.supercastId && seenSupercastIds.has(item.supercastId)) continue;

    const trimmedTitle = item.title.trim();
    const isStory = isStoryOnlyTitle(trimmedTitle);
    const isAllNightOrIntro =
      !isStory && /\ball[-\s]+(?:nights?|nighters?|intros?)\b/i.test(trimmedTitle);
    const norm = normalizeExact(trimmedTitle);

    if (isStory) {
      if (norm && seenStoryNorm.has(norm)) continue;
      if (norm) seenStoryNorm.add(norm);
      if (item.supercastId) seenSupercastIds.add(item.supercastId);
      targets.story.push({
        ...item,
        feed: 'story',
        id: item.id.replace(/^(?:full|bonus|all_night)-/, 'story-'),
        seriesHint: defaultSeries,
      });
    } else if (isAllNightOrIntro) {
      if (norm && seenAllNightNorm.has(norm)) continue;
      if (norm) seenAllNightNorm.add(norm);
      if (item.supercastId) seenSupercastIds.add(item.supercastId);
      targets.allNight.push({
        ...item,
        feed: 'all_night',
        id: item.id.replace(/^(?:full|bonus|story)-/, 'all_night-'),
        seriesHint: defaultSeries,
      });
    } else {
      if (norm && seenFullNorm.has(norm)) continue;
      if (norm) seenFullNorm.add(norm);
      if (item.supercastId) seenSupercastIds.add(item.supercastId);
      targets.full.push({
        ...item,
        feed: 'full',
        id: item.id.replace(/^(?:bonus|story|all_night)-/, 'full-'),
        seriesHint: defaultSeries,
      });
    }
  }
}
