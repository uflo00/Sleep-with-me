import type { UnifiedEpisode } from '../../../types/podcast';
import { jaccardSimilarity, stripStoryPrefix, tokenize } from '../titleNormalization';
import type { MappingLookup } from './types';

export function foldVaultRemasters(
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
