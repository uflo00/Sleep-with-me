import {
  EMPTY_SERIES_PATH,
  isSeriesCategoryId,
  type CatalogResponse,
  type CutFilter,
  type NavTab,
  type SeriesCategoryId,
  type SeriesHierarchyPath,
  type TypeFilter,
  type UnifiedEpisode,
} from '../types/podcast';
import { slugify } from './format';

export const OTHER_SEASON_SENTINEL = '__other__';

export interface SwmHistoryState {
  swmSessionId: string;
  swmDepth: number;
}

export function createHistorySessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `swm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function withHistoryState(
  existingState: unknown,
  sessionId: string,
  depth: number
): Record<string, unknown> & SwmHistoryState {
  const base =
    existingState && typeof existingState === 'object' && !Array.isArray(existingState)
      ? (existingState as Record<string, unknown>)
      : {};
  return {
    ...base,
    swmSessionId: sessionId,
    swmDepth: Number.isFinite(depth) ? Math.max(0, Math.floor(depth)) : 0,
  };
}

export function readHistoryDepth(state: unknown, sessionId: string): number {
  if (!state || typeof state !== 'object') return 0;
  const candidate = state as Partial<SwmHistoryState>;
  if (
    candidate.swmSessionId === sessionId &&
    typeof candidate.swmDepth === 'number' &&
    Number.isFinite(candidate.swmDepth) &&
    candidate.swmDepth >= 0
  ) {
    return Math.floor(candidate.swmDepth);
  }
  return 0;
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export interface AppRouteState {
  tab: NavTab;
  episodeLookupId: string | null;
  seriesPath: SeriesHierarchyPath;
  /** Raw slugs before catalog resolves (for initial load on deep link). */
  rawSeriesSegments: string[];
  rawSeriesShowAll: boolean;
  /** Search query state. */
  searchQuery: string;
}

export interface RouteLocationLike {
  pathname: string;
  search: string;
}

export function parseRouteFromLocation(loc?: RouteLocationLike): AppRouteState {
  const effectiveLoc: RouteLocationLike =
    loc ?? (typeof window !== 'undefined' ? window.location : { pathname: '/', search: '' });
  const pathname = effectiveLoc.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(effectiveLoc.search);
  const parts = pathname.split('/').filter(Boolean).map(safeDecodeSegment);

  const base: AppRouteState = {
    tab: 'home',
    episodeLookupId: null,
    seriesPath: { ...EMPTY_SERIES_PATH },
    rawSeriesSegments: [],
    rawSeriesShowAll: params.get('all') === '1',
    searchQuery: params.get('q') ?? '',
  };

  if (parts[0] === 'continue' || parts[0] === 'in-progress' || parts[0] === 'saved') {
    base.tab = 'continue';
    return base;
  }

  if (parts[0] === 'downloads' || parts[0] === 'offline') {
    base.tab = 'downloads';
    return base;
  }

  if (parts[0] === 'feeds' && parts.length === 1) {
    base.tab = 'feeds';
    return base;
  }

  if (parts[0] === 'episode' && parts[1]) {
    base.tab = 'home';
    base.episodeLookupId = parts[1];
    return base;
  }

  if (parts[0] === 'catalog' || parts[0] === 'series') {
    base.tab = 'series';
    base.rawSeriesSegments = parts.slice(1);
    const maybeCat = parts[1];
    if (maybeCat && isSeriesCategoryId(maybeCat)) {
      base.seriesPath.categoryId = maybeCat;
    }
    return base;
  }

  return base;
}

export function resolveSeriesPathFromSegments(
  segments: string[],
  showAll: boolean,
  catalog: CatalogResponse
): SeriesHierarchyPath {
  const [catSeg, seriesSeg, seg3, seg4] = segments;
  if (!catSeg || !isSeriesCategoryId(catSeg)) {
    return { ...EMPTY_SERIES_PATH };
  }

  const categoryId: SeriesCategoryId = catSeg;
  const seriesObj = seriesSeg
    ? catalog.series.find(
        (s) =>
          s.category === categoryId &&
          (s.slug === seriesSeg || s.name.toLowerCase() === seriesSeg.toLowerCase())
      )
    : undefined;

  if (!seriesObj) {
    return {
      categoryId,
      seriesName: null,
      subSeriesName: null,
      seasonName: null,
      showAllEpisodes: showAll,
    };
  }

  let subSeriesName: string | null = null;
  let seasonName: string | null = null;

  if (seg3) {
    const subObj =
      seriesObj.subSeries.length > 0
        ? seriesObj.subSeries.find((sub) => sub.slug === seg3)
        : undefined;
    if (subObj) {
      subSeriesName = subObj.name;
      if (seg4) {
        const seasonObj = subObj.seasons.find((se) => se.slug === seg4);
        if (seasonObj) {
          seasonName = seasonObj.name;
        } else if (seg4 === 'other') {
          seasonName = OTHER_SEASON_SENTINEL;
        }
      }
    } else if (seriesObj.seasons.length > 0) {
      const seasonObj = seriesObj.seasons.find((se) => se.slug === seg3);
      if (seasonObj) {
        seasonName = seasonObj.name;
      } else if (seg3 === 'other') {
        seasonName = OTHER_SEASON_SENTINEL;
      }
    }
  }

  return {
    categoryId,
    seriesName: seriesObj.name,
    subSeriesName,
    seasonName,
    showAllEpisodes: showAll,
  };
}

export function resolveEpisodeFromLookup(
  lookupId: string,
  episodes: UnifiedEpisode[]
): UnifiedEpisode | null {
  const byId = episodes.find((e) => e.id === lookupId);
  if (byId) return byId;

  const lowerLookup = lookupId.toLowerCase();
  const byEpNum = episodes.find((e) => e.episodeNumber?.toLowerCase() === lowerLookup);
  if (byEpNum) return byEpNum;

  const bySlug = episodes.find((e) => slugify(e.displayTitle) === lowerLookup);
  return bySlug ?? null;
}

export function buildUrlForState(state: {
  tab: NavTab;
  episodeId?: string | null;
  seriesPath: SeriesHierarchyPath;
  searchQuery: string;
  selectedCategory?: SeriesCategoryId | 'all';
  selectedSeries?: string | null;
  typeFilter?: TypeFilter;
  cutFilter?: CutFilter;
}): string {
  if (state.episodeId) {
    return `/episode/${encodeURIComponent(state.episodeId)}`;
  }

  if (state.tab === 'continue') return '/continue';
  if (state.tab === 'downloads') return '/downloads';
  if (state.tab === 'feeds') return '/feeds';

  if (state.tab === 'series') {
    const p = state.seriesPath;
    const segs = ['catalog'];
    if (p.categoryId) segs.push(p.categoryId);
    if (p.seriesName) segs.push(slugify(p.seriesName));
    if (p.subSeriesName) segs.push(slugify(p.subSeriesName));
    if (p.seasonName) {
      segs.push(p.seasonName === OTHER_SEASON_SENTINEL ? 'other' : slugify(p.seasonName));
    }
    const base = `/${segs.map(encodeURIComponent).join('/')}`;
    const catalogParams = new URLSearchParams();
    if (p.showAllEpisodes) catalogParams.set('all', '1');
    if (!p.categoryId && state.searchQuery.trim()) catalogParams.set('q', state.searchQuery.trim());
    const catalogQs = catalogParams.toString();
    return catalogQs ? `${base}?${catalogQs}` : base;
  }

  const params = new URLSearchParams();
  if (state.searchQuery.trim()) params.set('q', state.searchQuery.trim());
  if (state.selectedCategory && state.selectedCategory !== 'all') {
    params.set('format', state.selectedCategory);
  }
  if (state.selectedSeries) params.set('series', state.selectedSeries);
  if (state.typeFilter && state.typeFilter !== 'all') params.set('type', state.typeFilter);
  if (state.cutFilter && state.cutFilter !== 'all') params.set('cut', state.cutFilter);
  const qs = params.toString();
  return qs ? `/?${qs}` : '/';
}
