import type {
  AudioCut,
  EpisodeMappingEntry,
  MatchMethod,
  UnifiedEpisode,
} from '../../../types/podcast';
import type { RawFeedItem } from '../rssParser';

export const MS_PER_DAY = 86_400_000;
export const DESCRIPTION_SNIPPET_MAX_LEN = 400;

export interface MappingLookup {
  findForRaw: (raw: RawFeedItem) => {
    entry: EpisodeMappingEntry | undefined;
    matchedById: boolean;
  };
  findForEpisode: (ep: UnifiedEpisode) => EpisodeMappingEntry | undefined;
}

export interface TargetItemRecord {
  episode: UnifiedEpisode;
  titleTokens: Set<string>;
}

export function normalizeDisplayComparable(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function toAudioCut(
  item: RawFeedItem,
  kind: 'full' | 'story',
  matchMethod?: MatchMethod
): AudioCut {
  return {
    kind,
    feed: item.feed,
    title: item.title,
    audioUrl: item.audioUrl,
    ...(item.audioLength ? { audioLength: item.audioLength } : {}),
    ...(item.audioType ? { audioType: item.audioType } : {}),
    durationSec: item.durationSec,
    durationLabel: item.durationLabel,
    pubDate: item.pubDate,
    guid: item.guid,
    ...(matchMethod ? { matchMethod } : {}),
  };
}
