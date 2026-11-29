export {
  LOCAL_ARTWORK,
  cleanDescriptionHtml,
  decodeHtmlEntities,
  parseDurationToSec,
  parseRssFeed,
  type ParsedFeed,
  type RawFeedItem,
} from './rssParser';

export {
  CATEGORY_META,
  SERIES_RULES,
  extractHierarchyMeta,
  subSeriesOrderFor,
  type HierarchyMeta,
  type SeriesRule,
} from './taxonomy';

export {
  classifyEpisode,
  cleanDisplayTitle,
  extractLeadingEpisodeNumber,
  extractVaultNumber,
  isStoryOnlyTitle,
  jaccardSimilarity,
  normalizeExact,
  primaryTitleSegment,
  stripStoryPrefix,
  tokenize,
  type EpisodeClassification,
} from './titleNormalization';

export { buildCatalogFromParsedFeeds, mergeCuratedSeriesFeed } from './builder';

export {
  fetchServerMapping,
  fetchServerMappingMeta,
  loadClientCatalog,
  updateMappingViaGemini,
} from './client';
