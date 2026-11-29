export type FeedOrigin = 'full' | 'bonus' | 'story_exclusive' | 'all_night';

export type EpisodeType = 'main' | 'bonus' | 'story_exclusive' | 'all_night' | 'announcement';

export type SeriesCategoryId =
  | 'tv-film'
  | 'original-fiction'
  | 'read-along'
  | 'non-fiction'
  | 'bonus-editions'
  | 'feed-meta';

export type CutKind = 'full' | 'story' | 'original';

export type MatchMethod =
  | 'exact_title'
  | 'episode_number'
  | 'primary_segment'
  | 'vault_number'
  | 'date_similarity'
  | 'standalone';

export interface AudioCut {
  kind: CutKind;
  feed: 'full' | 'bonus' | 'story' | 'all_night';
  title: string;
  audioUrl: string;
  durationSec: number;
  durationLabel: string;
  pubDate: string;
  guid: string;
  isRemaster?: boolean;
  matchMethod?: MatchMethod;
}

export interface RemasterInfo {
  vaultNumber: string;
  remasteredPubDate: string;
  vaultTitle: string;
}

export interface UnifiedEpisode {
  id: string;
  title: string;
  displayTitle: string;
  episodeNumber: string | null;
  vaultNumber: string | null;
  category: SeriesCategoryId;
  categoryLabel: string;
  series: string;
  subSeries: string | null;
  season: string | null;
  seasonOrder: number | null;
  episodeOrder: number | null;
  episodeOrderEnd?: number | null;
  tags: string[];
  feedOrigin: FeedOrigin;
  episodeType: EpisodeType;
  pubDate: string;
  timestamp: number;
  description: string;
  artworkUrl: string;
  fallbackArtwork: string;
  fullCut: AudioCut | null;
  storyCut: AudioCut | null;
  originalCut: AudioCut | null;
  remasterInfo?: RemasterInfo;
  secondaryStoryCuts?: AudioCut[];
  mappingSource?: 'mapped' | 'gemini' | 'heuristic';
}

export interface SeasonSummary {
  name: string;
  slug: string;
  order: number;
  count: number;
  withStoryCutCount: number;
  latestTimestamp: number;
  sampleArtwork: string;
}

export interface SubSeriesSummary {
  name: string;
  slug: string;
  order: number;
  count: number;
  withStoryCutCount: number;
  latestTimestamp: number;
  sampleArtwork: string;
  seasons: SeasonSummary[];
}

export interface SeriesSummary {
  name: string;
  slug: string;
  category: SeriesCategoryId;
  categoryLabel: string;
  count: number;
  withStoryCutCount: number;
  latestTimestamp: number;
  types: EpisodeType[];
  sampleArtwork: string;
  subSeries: SubSeriesSummary[];
  seasons: SeasonSummary[];
}

export interface SeriesCategorySummary {
  id: SeriesCategoryId;
  label: string;
  description: string;
  episodeCount: number;
  storyCutCount: number;
  seriesCount: number;
}

export interface CatalogStats {
  totalUnified: number;
  fullFeedCount: number;
  bonusFeedCount: number;
  storyFeedCount: number;
  allNightFeedCount: number;
  linkedStoryCount: number;
  storyExclusiveCount: number;
  mergedRemasterCount: number;
  mappedEpisodeCount: number;
  unmappedItemCount: number;
  matchRatePercent: number;
  fetchedAt: string;
  mappingUpdatedAt?: string;
}

export interface CatalogResponse {
  episodes: UnifiedEpisode[];
  series: SeriesSummary[];
  categories: SeriesCategorySummary[];
  stats: CatalogStats;
  artwork: {
    full: string;
    bonus: string;
    story: string;
    all_night?: string;
  };
  unmappedItems: UnmappedFeedItem[];
}

export interface UnmappedFeedItem {
  id: string;
  feed: 'full' | 'bonus' | 'story' | 'all_night';
  title: string;
  pubDate: string;
  durationSec: number;
  descriptionSnippet: string;
}

export interface EpisodeMappingEntry {
  id: string;
  feed: 'full' | 'bonus' | 'story' | 'all_night';
  rawTitle: string;
  displayTitle: string;
  category: SeriesCategoryId;
  series: string;
  subSeries: string | null;
  season: string | null;
  seasonOrder: number | null;
  episodeOrder: number | null;
  episodeOrderEnd?: number | null;
  episodeNumber: string | null;
  vaultNumber: string | null;
  episodeType: EpisodeType;
  linkedToFullId?: string | null;
  remasterOfId?: string | null;
  source?: 'seed' | 'gemini';
  updatedAt?: string;
}

export interface CatalogMappingFile {
  version: number;
  updatedAt: string;
  taxonomy: {
    categories: Array<{ id: SeriesCategoryId; label: string }>;
    series: Array<{ name: string; category: SeriesCategoryId; subSeries?: string[] }>;
  };
  episodes: Record<string, EpisodeMappingEntry>;
}

export interface ProgressEntry {
  positionSec: number;
  durationSec: number;
  updatedAt: number;
  completed: boolean;
  /** Number of completed listens for this episode cut (for tracking re-listens / laps). */
  playCount?: number;
  /** Timestamp (ms) of the most recent completed listen. */
  lastCompletedAt?: number;
}
