import type { AudioCut, UnifiedEpisode } from '../../../types/podcast';
import { jaccardSimilarity, stripStoryPrefix, tokenize } from '../titleNormalization';
import type { MappingLookup } from './types';

function isSameStoryCut(a: AudioCut, b: AudioCut): boolean {
  return (
    a.audioUrl === b.audioUrl &&
    a.clipStartSec === b.clipStartSec &&
    a.clipEndSec === b.clipEndSec
  );
}

function appendSecondaryStoryCut(target: UnifiedEpisode, cut: AudioCut): void {
  if (target.storyCut && isSameStoryCut(target.storyCut, cut)) return;
  if (target.secondaryStoryCuts?.some((existing) => isSameStoryCut(existing, cut))) return;
  target.secondaryStoryCuts = target.secondaryStoryCuts ?? [];
  target.secondaryStoryCuts.push(cut);
}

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
  const remasterDepthByTargetId = new Map<string, number>();
  let mergedRemasterCount = 0;

  const resolveRemasterTarget = (
    startId: string,
    sourceId: string
  ): { target: UnifiedEpisode; depth: number } | undefined => {
    const visited = new Set<string>([sourceId]);
    let curId = startId;
    let depth = 0;

    while (true) {
      if (visited.has(curId)) return undefined;
      visited.add(curId);
      depth += 1;

      const curEp = episodeById.get(curId);
      if (!curEp) return undefined;

      const nextId = mappingLookup.findForEpisode(curEp)?.remasterOfId;
      if (typeof nextId === 'string' && nextId && episodeById.has(nextId)) {
        curId = nextId;
        continue;
      }

      if (mergedVaultIds.has(curEp.id) || !curEp.fullCut) return undefined;
      return { target: curEp, depth };
    }
  };

  for (const vaultEp of unifiedList) {
    if (!vaultEp.fullCut || mergedVaultIds.has(vaultEp.id)) continue;

    let resolved: { target: UnifiedEpisode; depth: number } | undefined;
    const mappedEntry = mappingLookup.findForEpisode(vaultEp);

    if (mappedEntry?.remasterOfId && episodeById.has(mappedEntry.remasterOfId)) {
      resolved = resolveRemasterTarget(mappedEntry.remasterOfId, vaultEp.id);
    } else if (vaultEp.vaultNumber && !(mappedEntry && mappedEntry.remasterOfId === null)) {
      const candidates = originalsByEpNum.get(vaultEp.vaultNumber);
      if (candidates && candidates.length > 0) {
        const vaultTokens = tokenize(stripStoryPrefix(vaultEp.title));
        const heuristicMatch = candidates.find((orig) => {
          if (mergedVaultIds.has(orig.id) || orig.id === vaultEp.id) return false;
          if (orig.series === vaultEp.series) return true;
          return jaccardSimilarity(vaultTokens, tokenize(stripStoryPrefix(orig.title))) >= 0.2;
        });
        if (heuristicMatch) {
          resolved = resolveRemasterTarget(heuristicMatch.id, vaultEp.id);
        }
      }
    }

    const match = resolved?.target;
    const chainDepth = resolved?.depth ?? 1;
    if (!match || !match.fullCut || match.id === vaultEp.id || mergedVaultIds.has(match.id)) {
      continue;
    }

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
    const existingDepth = remasterDepthByTargetId.get(match.id) ?? 0;
    const shouldPromoteFull =
      !match.remasterInfo ||
      (vaultEp.timestamp !== existingRemasterTs
        ? vaultEp.timestamp > existingRemasterTs
        : chainDepth >= existingDepth);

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
      remasterDepthByTargetId.set(match.id, chainDepth);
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
      const prevMatchStory = match.storyCut;
      const vaultStoryCut: AudioCut = {
        ...vaultEp.storyCut,
        isRemaster: true,
      };
      if (shouldPromoteFull || !prevMatchStory) {
        match.storyCut = vaultStoryCut;
        if (match.secondaryStoryCuts?.length) {
          const filtered = match.secondaryStoryCuts.filter((c) => !isSameStoryCut(c, vaultStoryCut));
          match.secondaryStoryCuts = filtered.length > 0 ? filtered : undefined;
        }
        if (prevMatchStory) {
          appendSecondaryStoryCut(match, prevMatchStory);
        }
      } else {
        appendSecondaryStoryCut(match, vaultStoryCut);
      }
    }

    if (vaultEp.secondaryStoryCuts?.length) {
      for (const secCut of vaultEp.secondaryStoryCuts) {
        if (!match.storyCut) {
          match.storyCut = { ...secCut, isRemaster: true };
        } else {
          appendSecondaryStoryCut(match, secCut);
        }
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
