import type {
  MatchMethod,
  UnifiedEpisode,
  UnmappedFeedItem,
} from '../../../types/podcast';
import { isGenericArtworkUrl } from '../../seriesArtwork';
import { LOCAL_ARTWORK, type RawFeedItem } from '../rssParser';
import { CATEGORY_META } from '../taxonomy';
import {
  classifyEpisode,
  extractLeadingEpisodeNumber,
  extractVaultNumber,
  jaccardSimilarity,
  normalizeExact,
  primaryTitleSegment,
  stripStoryPrefix,
  tokenize,
} from '../titleNormalization';
import {
  DESCRIPTION_SNIPPET_MAX_LEN,
  MS_PER_DAY,
  toAudioCut,
  type MappingLookup,
  type TargetItemRecord,
} from './types';

export function linkStoryCuts(
  storyItems: RawFeedItem[],
  targetItems: TargetItemRecord[],
  episodeById: Map<string, UnifiedEpisode>,
  unifiedList: UnifiedEpisode[],
  mappingLookup: MappingLookup,
  unmappedItems: UnmappedFeedItem[],
  channelArtworks: ReadonlyArray<string> = []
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
      if (
        storyRaw.imageUrl &&
        !isGenericArtworkUrl(storyRaw.imageUrl, channelArtworks) &&
        isGenericArtworkUrl(matchedTarget.artworkUrl, channelArtworks)
      ) {
        matchedTarget.artworkUrl = storyRaw.imageUrl;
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
