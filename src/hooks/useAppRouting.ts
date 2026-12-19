import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EMPTY_SERIES_PATH,
  type CatalogResponse,
  type CutFilter,
  type NavTab,
  type SeriesCategoryId,
  type SeriesHierarchyPath,
  type TypeFilter,
  type UnifiedEpisode,
} from '../types/podcast';
import {
  buildUrlForState,
  parseRouteFromLocation,
  resolveEpisodeFromLookup,
  resolveSeriesPathFromSegments,
} from '../lib/routing';
import {
  getSeriesPathDepth,
  getTabTransitionDirection,
  makeEpisodeMorphKey,
  makeSeriesMorphKey,
  startAppViewTransition,
  type ViewTransitionDirection,
} from '../lib/viewTransitions';

function nonSearchStateKey(state: {
  tab: NavTab;
  episodeId: string | null;
  seriesPath: SeriesHierarchyPath;
  selectedCategory: SeriesCategoryId | 'all';
  selectedSeries: string | null;
  typeFilter: TypeFilter;
  cutFilter: CutFilter;
}): string {
  return JSON.stringify(state);
}

export function useAppRouting(catalog: CatalogResponse | null) {
  const initialRoute = useMemo(() => parseRouteFromLocation(), []);

  const [activeTab, setActiveTab] = useState<NavTab>(initialRoute.tab);
  const [detailEpisodeId, setDetailEpisodeId] = useState<string | null>(null);
  const [pendingEpisodeLookup, setPendingEpisodeLookup] = useState<string | null>(
    initialRoute.episodeLookupId
  );
  const [pendingSeriesSegments, setPendingSeriesSegments] = useState<string[]>(
    initialRoute.rawSeriesSegments
  );
  const [pendingSeriesShowAll, setPendingSeriesShowAll] = useState<boolean>(
    initialRoute.rawSeriesShowAll
  );

  const [searchQuery, setSearchQuery] = useState(initialRoute.searchQuery);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(initialRoute.typeFilter);
  const [cutFilter, setCutFilter] = useState<CutFilter>(initialRoute.cutFilter);
  const [selectedCategory, setSelectedCategory] = useState<SeriesCategoryId | 'all'>(
    initialRoute.selectedCategory
  );
  const [selectedSeries, setSelectedSeries] = useState<string | null>(
    initialRoute.selectedSeries
  );
  const [seriesPath, setSeriesPath] = useState<SeriesHierarchyPath>(initialRoute.seriesPath);

  const routeHydratedRef = useRef(
    !initialRoute.episodeLookupId && initialRoute.rawSeriesSegments.length === 0
  );
  const initialSyncDoneRef = useRef(false);
  const skipNextPushRef = useRef(false);
  const hadInternalNavRef = useRef(false);
  const activeTabRef = useRef<NavTab>(activeTab);
  const detailEpisodeIdRef = useRef<string | null>(detailEpisodeId);
  const seriesPathRef = useRef<SeriesHierarchyPath>(seriesPath);

  activeTabRef.current = activeTab;
  detailEpisodeIdRef.current = detailEpisodeId;
  seriesPathRef.current = seriesPath;

  const prevSearchRef = useRef(initialRoute.searchQuery);
  const prevNonSearchKeyRef = useRef(
    nonSearchStateKey({
      tab: initialRoute.tab,
      episodeId: null,
      seriesPath: initialRoute.seriesPath,
      selectedCategory: initialRoute.selectedCategory,
      selectedSeries: initialRoute.selectedSeries,
      typeFilter: initialRoute.typeFilter,
      cutFilter: initialRoute.cutFilter,
    })
  );

  // Resolve deep-linked episode / series segments once catalog finishes loading
  useEffect(() => {
    if (!catalog) return;

    let changed = false;
    if (pendingEpisodeLookup) {
      const matched = resolveEpisodeFromLookup(pendingEpisodeLookup, catalog.episodes);
      if (matched) {
        setDetailEpisodeId(matched.id);
      }
      setPendingEpisodeLookup(null);
      changed = true;
    }

    if (pendingSeriesSegments.length > 0) {
      const resolvedPath = resolveSeriesPathFromSegments(
        pendingSeriesSegments,
        pendingSeriesShowAll,
        catalog
      );
      setSeriesPath(resolvedPath);
      setActiveTab('series');
      setPendingSeriesSegments([]);
      changed = true;
    }

    if (changed || !routeHydratedRef.current) {
      routeHydratedRef.current = true;
    }
  }, [catalog, pendingEpisodeLookup, pendingSeriesSegments, pendingSeriesShowAll]);

  // Synchronize app navigation state -> browser URL (pushState / replaceState)
  useEffect(() => {
    if (!routeHydratedRef.current) return;

    const nextUrl = buildUrlForState({
      tab: activeTab,
      episodeId: detailEpisodeId,
      seriesPath,
      searchQuery,
      selectedCategory,
      selectedSeries,
      typeFilter,
      cutFilter,
    });

    const curNonSearchKey = nonSearchStateKey({
      tab: activeTab,
      episodeId: detailEpisodeId,
      seriesPath,
      selectedCategory,
      selectedSeries,
      typeFilter,
      cutFilter,
    });

    const currentUrl = window.location.pathname + window.location.search;

    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      // If a legacy alias URL (e.g. /series) was popped, keep history clean without pushing
      if (currentUrl !== nextUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
      prevSearchRef.current = searchQuery;
      prevNonSearchKeyRef.current = curNonSearchKey;
      initialSyncDoneRef.current = true;
      return;
    }

    if (currentUrl !== nextUrl) {
      const isInitialCanonicalize = !initialSyncDoneRef.current;
      const onlySearchChanged =
        prevSearchRef.current !== searchQuery &&
        prevNonSearchKeyRef.current === curNonSearchKey;

      if (isInitialCanonicalize || onlySearchChanged) {
        window.history.replaceState(null, '', nextUrl);
      } else {
        window.history.pushState(null, '', nextUrl);
        hadInternalNavRef.current = true;
      }
    }

    prevSearchRef.current = searchQuery;
    prevNonSearchKeyRef.current = curNonSearchKey;
    initialSyncDoneRef.current = true;
  }, [
    activeTab,
    detailEpisodeId,
    seriesPath,
    searchQuery,
    selectedCategory,
    selectedSeries,
    typeFilter,
    cutFilter,
  ]);

  // Listen to browser Back / Forward (popstate) with smooth View Transitions
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseRouteFromLocation();
      skipNextPushRef.current = true;

      const prevDetailId = detailEpisodeIdRef.current;
      const prevTab = activeTabRef.current;
      const prevPath = seriesPathRef.current;

      const nextDetailId =
        catalog && parsed.episodeLookupId
          ? (resolveEpisodeFromLookup(parsed.episodeLookupId, catalog.episodes)?.id ?? null)
          : null;
      const nextPath =
        catalog && parsed.tab === 'series'
          ? resolveSeriesPathFromSegments(
              parsed.rawSeriesSegments,
              parsed.rawSeriesShowAll,
              catalog
            )
          : EMPTY_SERIES_PATH;

      let direction: ViewTransitionDirection = 'nav-back';
      let morphKey: string | null = null;

      if (prevDetailId && !nextDetailId) {
        direction = 'nav-back';
        morphKey = makeEpisodeMorphKey(prevDetailId);
      } else if (!prevDetailId && nextDetailId) {
        direction = 'nav-forward';
        morphKey = makeEpisodeMorphKey(nextDetailId);
      } else if (prevTab !== parsed.tab) {
        direction = getTabTransitionDirection(prevTab, parsed.tab);
      } else if (parsed.tab === 'series') {
        const prevDepth = getSeriesPathDepth(prevPath);
        const nextDepth = getSeriesPathDepth(nextPath);
        direction = nextDepth < prevDepth ? 'nav-back' : nextDepth > prevDepth ? 'nav-forward' : 'crossfade';
        if (prevPath.seriesName && !nextPath.seriesName) {
          morphKey = makeSeriesMorphKey(prevPath.seriesName);
        } else if (prevPath.subSeriesName && !nextPath.subSeriesName && prevPath.seriesName) {
          morphKey = makeSeriesMorphKey(prevPath.seriesName, prevPath.subSeriesName);
        }
      }

      startAppViewTransition(
        () => {
          setActiveTab(parsed.tab);
          setSearchQuery(parsed.searchQuery);
          setSelectedCategory(parsed.selectedCategory);
          setSelectedSeries(parsed.selectedSeries);
          setTypeFilter(parsed.typeFilter);
          setCutFilter(parsed.cutFilter);

          if (catalog) {
            setDetailEpisodeId(nextDetailId);
            setSeriesPath(nextPath);
          } else {
            setPendingEpisodeLookup(parsed.episodeLookupId);
            setPendingSeriesSegments(parsed.rawSeriesSegments);
            setPendingSeriesShowAll(parsed.rawSeriesShowAll);
          }
        },
        { direction, morphKey }
      );
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [catalog]);

  const navigateSeriesPath = useCallback((next: SeriesHierarchyPath) => {
    const prev = seriesPathRef.current;
    const prevDepth = getSeriesPathDepth(prev);
    const nextDepth = getSeriesPathDepth(next);
    const direction: ViewTransitionDirection =
      nextDepth > prevDepth
        ? 'nav-forward'
        : nextDepth < prevDepth
          ? 'nav-back'
          : 'crossfade';

    let morphKey: string | null = null;
    if (next.subSeriesName && next.seriesName && next.subSeriesName !== prev.subSeriesName) {
      morphKey = makeSeriesMorphKey(next.seriesName, next.subSeriesName);
    } else if (prev.subSeriesName && !next.subSeriesName && prev.seriesName) {
      morphKey = makeSeriesMorphKey(prev.seriesName, prev.subSeriesName);
    } else if (next.seriesName && !prev.seriesName) {
      morphKey = makeSeriesMorphKey(next.seriesName);
    } else if (prev.seriesName && !next.seriesName) {
      morphKey = makeSeriesMorphKey(prev.seriesName);
    }

    startAppViewTransition(
      () => {
        setSeriesPath(next);
        window.scrollTo({ top: 0, behavior: 'instant' });
      },
      { direction, morphKey }
    );
  }, []);

  const openEpisodeDetail = useCallback((episode: UnifiedEpisode) => {
    startAppViewTransition(
      () => {
        setDetailEpisodeId(episode.id);
        window.scrollTo({ top: 0, behavior: 'instant' });
      },
      { direction: 'nav-forward', morphKey: makeEpisodeMorphKey(episode.id) }
    );
  }, []);

  const closeEpisodeDetail = useCallback(() => {
    if (hadInternalNavRef.current) {
      window.history.back();
    } else {
      const closingId = detailEpisodeIdRef.current;
      startAppViewTransition(
        () => {
          setDetailEpisodeId(null);
        },
        {
          direction: 'nav-back',
          morphKey: closingId ? makeEpisodeMorphKey(closingId) : null,
        }
      );
    }
  }, []);

  const openSeriesInCatalog = useCallback(
    (seriesName: string, subSeriesName?: string | null, seasonName?: string | null) => {
      const found = catalog?.series.find((s) => s.name === seriesName);
      const canonicalName = found?.name ?? seriesName;
      const morphKey = makeSeriesMorphKey(canonicalName, subSeriesName);
      startAppViewTransition(
        () => {
          setDetailEpisodeId(null);
          setActiveTab('series');
          setSeriesPath({
            categoryId: found?.category ?? null,
            seriesName: canonicalName,
            subSeriesName: subSeriesName ?? null,
            seasonName: seasonName ?? null,
            showAllEpisodes: false,
          });
          window.scrollTo({ top: 0, behavior: 'instant' });
        },
        { direction: 'nav-forward', morphKey }
      );
    },
    [catalog]
  );

  const openCategoryInCatalog = useCallback((categoryId: SeriesCategoryId) => {
    startAppViewTransition(
      () => {
        setDetailEpisodeId(null);
        setActiveTab('series');
        setSeriesPath({
          categoryId,
          seriesName: null,
          subSeriesName: null,
          seasonName: null,
          showAllEpisodes: false,
        });
        window.scrollTo({ top: 0, behavior: 'instant' });
      },
      { direction: 'nav-forward' }
    );
  }, []);

  const selectTab = useCallback((tab: NavTab) => {
    const prevTab = activeTabRef.current;
    const prevDetail = detailEpisodeIdRef.current;
    const direction: ViewTransitionDirection = prevDetail
      ? 'nav-back'
      : getTabTransitionDirection(prevTab, tab);

    startAppViewTransition(
      () => {
        setDetailEpisodeId(null);
        setActiveTab(tab);
        if (tab === 'series') {
          setSeriesPath(EMPTY_SERIES_PATH);
        }
      },
      { direction }
    );
  }, []);

  return {
    activeTab,
    detailEpisodeId,
    searchQuery,
    setSearchQuery,
    typeFilter,
    setTypeFilter,
    cutFilter,
    setCutFilter,
    selectedCategory,
    setSelectedCategory,
    selectedSeries,
    setSelectedSeries,
    seriesPath,
    setSeriesPath: navigateSeriesPath,
    openEpisodeDetail,
    closeEpisodeDetail,
    openSeriesInCatalog,
    openCategoryInCatalog,
    selectTab,
  };
}
