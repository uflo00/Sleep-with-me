import type {
  CatalogMappingFile,
  CatalogResponse,
  EpisodeMappingEntry,
  UnifiedEpisode,
  UnmappedFeedItem,
} from '../../types/podcast';
import { formatDurationLabel } from '../format';
import { LOCAL_ARTWORK, type ParsedFeed, type RawFeedItem } from './rssParser';
import { aggregateCatalogSummaries } from './stages/aggregateSummaries';
import { deduplicateEpisodes } from './stages/deduplicateEpisodes';
import { foldVaultRemasters } from './stages/foldVaultRemasters';
import { linkStoryCuts } from './stages/linkStoryCuts';
import { buildMappingIndex } from './stages/mappingIndex';
import {
  DESCRIPTION_SNIPPET_MAX_LEN,
  toAudioCut,
  type TargetItemRecord,
} from './stages/types';
import { CATEGORY_META } from './taxonomy';
import {
  classifyEpisode,
  isStoryOnlyTitle,
  normalizeExact,
  tokenize,
} from './titleNormalization';

export interface BuildCatalogOptions {
  /** When true (SWM+ ad-free paid feeds), synthesize clipped Story ✨ cuts for episodes with precomputed storyStartSec and no real Story-Only cut. */
  enableSyntheticStoryCuts?: boolean;
}

function disambiguateRawFeedItems(
  groups: ReadonlyArray<ReadonlyArray<RawFeedItem>>,
  mappedEpisodes: Record<string, EpisodeMappingEntry>
): RawFeedItem[][] {
  const idCounts = new Map<string, number>();
  for (const items of groups) {
    for (const item of items) {
      idCounts.set(item.id, (idCounts.get(item.id) ?? 0) + 1);
    }
  }

  let hasCollisions = false;
  for (const count of idCounts.values()) {
    if (count > 1) {
      hasCollisions = true;
      break;
    }
  }
  if (!hasCollisions) {
    return groups.map((items) => [...items]);
  }

  const reservedIds = new Set<string>([...idCounts.keys(), ...Object.keys(mappedEpisodes)]);
  const collisions = new Map<
    string,
    Array<{ groupIdx: number; itemIdx: number; item: RawFeedItem }>
  >();

  for (let g = 0; g < groups.length; g++) {
    const items = groups[g];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if ((idCounts.get(item.id) ?? 0) > 1) {
        const list = collisions.get(item.id) ?? [];
        list.push({ groupIdx: g, itemIdx: i, item });
        collisions.set(item.id, list);
      }
    }
  }

  const assignedId = new Map<string, string>();
  for (const [rawId, entries] of collisions.entries()) {
    const mappedEntry = mappedEpisodes[rawId];
    const mappedRawNorm = mappedEntry
      ? normalizeExact(mappedEntry.rawTitle || mappedEntry.displayTitle)
      : '';
    entries.sort((a, b) => {
      if (mappedRawNorm) {
        const aMatches = normalizeExact(a.item.title) === mappedRawNorm ? 0 : 1;
        const bMatches = normalizeExact(b.item.title) === mappedRawNorm ? 0 : 1;
        if (aMatches !== bMatches) return aMatches - bMatches;
      }
      return (
        a.item.timestamp - b.item.timestamp ||
        a.item.title.localeCompare(b.item.title) ||
        a.item.audioUrl.localeCompare(b.item.audioUrl) ||
        a.groupIdx - b.groupIdx ||
        a.itemIdx - b.itemIdx
      );
    });

    for (let k = 1; k < entries.length; k++) {
      let suffix = 2;
      while (reservedIds.has(`${rawId}-${suffix}`)) suffix++;
      const nextId = `${rawId}-${suffix}`;
      reservedIds.add(nextId);
      assignedId.set(`${entries[k].groupIdx}:${entries[k].itemIdx}`, nextId);
    }
  }

  return groups.map((items, g) =>
    items.map((item, i) => {
      const nextId = assignedId.get(`${g}:${i}`);
      return nextId ? { ...item, id: nextId } : item;
    })
  );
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
  const [fullItems, bonusItems, allNightItems, storyItems] = disambiguateRawFeedItems(
    [fullParsed.items, bonusParsed.items, allNightParsed.items, storyParsed.items],
    mappedEpisodes
  );
  const mappingLookup = buildMappingIndex(mappedEpisodes);
  const unmappedItems: UnmappedFeedItem[] = [];
  let mappedEpisodeCount = 0;

  const unifiedList: UnifiedEpisode[] = [];
  const episodeById = new Map<string, UnifiedEpisode>();
  const mappedByEpisodeId = new Map<string, EpisodeMappingEntry>();
  const exactMappedByEpisodeId = new Map<string, EpisodeMappingEntry>();
  const targetItems: TargetItemRecord[] = [];

  for (const raw of [...fullItems, ...bonusItems, ...allNightItems]) {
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

  const channelArtworks = [
    fullParsed.channelArtwork,
    bonusParsed.channelArtwork,
    storyParsed.channelArtwork,
    allNightParsed.channelArtwork,
  ].filter(Boolean);

  const storyResult = linkStoryCuts(
    storyItems,
    targetItems,
    episodeById,
    unifiedList,
    mappingLookup,
    unmappedItems,
    channelArtworks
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
