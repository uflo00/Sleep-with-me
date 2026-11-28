import type {
  CatalogResponse,
  CutKind,
  EpisodeType,
  SeriesCategoryId,
  UnifiedEpisode,
} from '../types/podcast';
import type { NavTab } from '../components/TopNav';
import type { SeriesHierarchyPath } from '../components/SeriesDirectory';
import { slugify } from './catalog';

export type TypeFilter = 'all' | EpisodeType;
export type CutFilter = 'all' | 'dual' | 'story_only' | 'remastered';

export interface AppRouteState {
  tab: NavTab;
  episodeLookupId: string | null;
  requestedCut: CutKind | null;
  seriesPath: SeriesHierarchyPath;
  // Raw slugs before catalog resolves (for initial load on deep link)
  rawSeriesSegments: string[];
  rawSeriesShowAll: boolean;
  // Home filter state
  searchQuery: string;
  selectedCategory: SeriesCategoryId | 'all';
  selectedSeries: string | null;
  typeFilter: TypeFilter;
  cutFilter: CutFilter;
}

const VALID_CATEGORIES = new Set<SeriesCategoryId>([
  'tv-film',
  'original-fiction',
  'read-along',
  'non-fiction',
  'bonus-editions',
  'feed-meta',
]);

export function parseRouteFromLocation(loc: Location = window.location): AppRouteState {
  const pathname = loc.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(loc.search);
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);

  const base: AppRouteState = {
    tab: 'home',
    episodeLookupId: null,
    requestedCut: null,
    seriesPath: {
      categoryId: null,
      seriesName: null,
      subSeriesName: null,
      seasonName: null,
      showAllEpisodes: false,
    },
    rawSeriesSegments: [],
    rawSeriesShowAll: params.get('all') === '1',
    searchQuery: params.get('q') ?? '',
    selectedCategory:
      VALID_CATEGORIES.has((params.get('format') ?? '') as SeriesCategoryId)
        ? (params.get('format') as SeriesCategoryId)
        : 'all',
    selectedSeries: params.get('series') || null,
    typeFilter:
      (['main', 'bonus', 'story_exclusive', 'announcement'].includes(params.get('type') ?? '')
        ? (params.get('type') as TypeFilter)
        : 'all'),
    cutFilter:
      (['dual', 'story_only', 'remastered'].includes(params.get('cut') ?? '')
        ? (params.get('cut') as CutFilter)
        : 'all'),
  };

  if (parts[0] === 'continue' || parts[0] === 'in-progress') {
    base.tab = 'continue';
    return base;
  }

  if (parts[0] === 'saved') {
    base.tab = 'saved';
    return base;
  }

  if (parts[0] === 'episode' && parts[1]) {
    base.tab = 'home';
    base.episodeLookupId = parts[1];
    const cut = params.get('cut');
    if (cut === 'full' || cut === 'story' || cut === 'original') {
      base.requestedCut = cut;
    }
    return base;
  }

  if (parts[0] === 'series') {
    base.tab = 'series';
    base.rawSeriesSegments = parts.slice(1);
    const maybeCat = parts[1];
    if (maybeCat && VALID_CATEGORIES.has(maybeCat as SeriesCategoryId)) {
      base.seriesPath.categoryId = maybeCat as SeriesCategoryId;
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
  if (!catSeg || !VALID_CATEGORIES.has(catSeg as SeriesCategoryId)) {
    return {
      categoryId: null,
      seriesName: null,
      subSeriesName: null,
      seasonName: null,
      showAllEpisodes: false,
    };
  }

  const categoryId = catSeg as SeriesCategoryId;
  const seriesObj = seriesSeg
    ? catalog.series.find(
        (s) => s.slug === seriesSeg || s.name.toLowerCase() === seriesSeg.toLowerCase()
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
    if (seriesObj.subSeries.length >= 2) {
      const subObj = seriesObj.subSeries.find((sub) => sub.slug === seg3);
      if (subObj) {
        subSeriesName = subObj.name;
        if (seg4) {
          if (seg4 === 'other') {
            seasonName = '__other__';
          } else {
            const seasonObj = subObj.seasons.find((se) => se.slug === seg4);
            if (seasonObj) seasonName = seasonObj.name;
          }
        }
      }
    } else if (seriesObj.seasons.length >= 2) {
      if (seg3 === 'other') {
        seasonName = '__other__';
      } else {
        const seasonObj = seriesObj.seasons.find((se) => se.slug === seg3);
        if (seasonObj) seasonName = seasonObj.name;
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

  const byEpNum = episodes.find((e) => e.episodeNumber === lookupId);
  if (byEpNum) return byEpNum;

  const bySlug = episodes.find((e) => slugify(e.displayTitle) === lookupId);
  return bySlug ?? null;
}

export function buildUrlForState(state: {
  tab: NavTab;
  episodeId?: string | null;
  seriesPath: SeriesHierarchyPath;
  searchQuery: string;
  selectedCategory: SeriesCategoryId | 'all';
  selectedSeries: string | null;
  typeFilter: TypeFilter;
  cutFilter: CutFilter;
}): string {
  if (state.episodeId) {
    return `/episode/${encodeURIComponent(state.episodeId)}`;
  }

  if (state.tab === 'continue') return '/continue';
  if (state.tab === 'saved') return '/saved';

  if (state.tab === 'series') {
    const p = state.seriesPath;
    const segs = ['series'];
    if (p.categoryId) segs.push(p.categoryId);
    if (p.seriesName) segs.push(slugify(p.seriesName));
    if (p.subSeriesName) segs.push(slugify(p.subSeriesName));
    if (p.seasonName) {
      segs.push(p.seasonName === '__other__' ? 'other' : slugify(p.seasonName));
    }
    const base = `/${segs.map(encodeURIComponent).join('/')}`;
    return p.showAllEpisodes ? `${base}?all=1` : base;
  }

  // Home tab (recent episodes)
  const params = new URLSearchParams();
  if (state.searchQuery.trim()) params.set('q', state.searchQuery.trim());
  if (state.selectedCategory !== 'all') params.set('format', state.selectedCategory);
  if (state.selectedSeries) params.set('series', state.selectedSeries);
  if (state.typeFilter !== 'all') params.set('type', state.typeFilter);
  if (state.cutFilter !== 'all') params.set('cut', state.cutFilter);
  const qs = params.toString();
  return qs ? `/?${qs}` : '/';
}
