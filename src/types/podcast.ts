export type FeedKind = 'full' | 'bonus' | 'story' | 'all_night';

export type FeedOrigin = 'full' | 'bonus' | 'story_exclusive' | 'all_night';

export type EpisodeType = 'main' | 'bonus' | 'story_exclusive' | 'all_night' | 'announcement';

export const SERIES_CATEGORY_IDS = [
  'tv-film',
  'original-fiction',
  'read-along',
  'non-fiction',
  'bonus-editions',
  'feed-meta',
] as const;

export type SeriesCategoryId = (typeof SERIES_CATEGORY_IDS)[number];

const SERIES_CATEGORY_SET = new Set<string>(SERIES_CATEGORY_IDS);

export function isSeriesCategoryId(value: string): value is SeriesCategoryId {
  return SERIES_CATEGORY_SET.has(value);
}

export type CutKind = 'full' | 'story' | 'original';

export const CUT_KINDS: readonly CutKind[] = ['full', 'story', 'original'] as const;

export type NavTab = 'home' | 'series' | 'continue' | 'downloads' | 'feeds';

export type TypeFilter = 'all' | EpisodeType;

export type CutFilter = 'all' | 'dual' | 'story_only' | 'remastered';

export type ListenFilter = 'all' | 'unplayed';

export type SleepTimerOption = 'off' | 15 | 30 | 45 | 60 | 'end';

export interface SeriesHierarchyPath {
  categoryId: SeriesCategoryId | null;
  seriesName: string | null;
  subSeriesName: string | null;
  seasonName: string | null;
  showAllEpisodes: boolean;
}

export const EMPTY_SERIES_PATH: SeriesHierarchyPath = {
  categoryId: null,
  seriesName: null,
  subSeriesName: null,
  seasonName: null,
  showAllEpisodes: false,
};

export type MatchMethod =
  | 'exact_title'
  | 'episode_number'
  | 'primary_segment'
  | 'vault_number'
  | 'date_similarity'
  | 'standalone';

export interface AudioCut {
  kind: CutKind;
  feed: FeedKind;
  title: string;
  audioUrl: string;
  audioLength?: number;
  audioType?: string;
  durationSec: number;
  durationLabel: string;
  pubDate: string;
  guid: string;
  isRemaster?: boolean;
  matchMethod?: MatchMethod;
  /** True when synthesized from a Full episode using precomputed intro/outro timestamps (SWM+ only). */
  isSynthetic?: boolean;
  /** Start offset in seconds within `audioUrl` for clipped/synthetic cuts. */
  clipStartSec?: number;
  /** Optional end offset in seconds within `audioUrl` for clipped/synthetic cuts. */
  clipEndSec?: number;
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
  feed: FeedKind;
  title: string;
  pubDate: string;
  durationSec: number;
  descriptionSnippet: string;
}

export interface EpisodeMappingEntry {
  id: string;
  feed: FeedKind;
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
  /** Explicit canonical episode ID when this entry is a cross-feed or archive duplicate; `null` explicitly locks it as distinct. */
  duplicateOfId?: string | null;
  /** Precomputed story start offset (seconds) in the ad-free SWM+ Full/Bonus MP3 for synthetic Story ✨ cuts. */
  storyStartSec?: number;
  /** Optional precomputed story end offset (seconds) before credits/thank-yous in the ad-free SWM+ MP3. */
  storyEndSec?: number;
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

export type OfflineCutPreference = 'full' | 'story';

export type BulkDownloadScope = 'unplayed' | 'next_5' | 'all';

export interface OfflinePreferences {
  preferredCut: OfflineCutPreference;
  fallbackToOtherCut: boolean;
  hasChosenPreference: boolean;
}

export interface OfflineDownloadMeta {
  /** Composite key `${episodeId}::${cutKind}` */
  key: string;
  episodeId: string;
  cutKind: CutKind;
  audioUrl: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  downloadedAt: number;
  storageBackend: 'opfs' | 'idb';
  /** Snapshot kept alongside audio so downloads stay browsable & playable even offline or after feed switches */
  episodeSnapshot: UnifiedEpisode;
}

export interface DownloadJobState {
  key: string;
  episodeId: string;
  cutKind: CutKind;
  episodeTitle: string;
  series: string;
  status: 'queued' | 'downloading' | 'error';
  receivedBytes: number;
  totalBytes: number | null;
  /** Progress ratio 0..1 */
  progress: number;
  error?: string;
}

export interface StorageEstimateInfo {
  usageBytes: number;
  quotaBytes: number;
  persisted: boolean;
}
