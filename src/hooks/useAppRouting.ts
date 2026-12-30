import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EMPTY_SERIES_PATH,
  type CatalogResponse,
  type NavTab,
  type SeriesHierarchyPath,
  type UnifiedEpisode,
} from '../types/podcast';
import {
  buildUrlForState,
  createHistorySessionId,
  parseRouteFromLocation,
  readHistoryDepth,
  resolveEpisodeFromLookup,
  resolveSeriesPathFromSegments,
  withHistoryState,
} from '../lib/routing';
import {
  getSeriesPathDepth,
  getTabTransitionDirection,
  makeEpisodeMorphKey,
  makeSeriesMorphKey,
  startAppViewTransition,
  type ViewTransitionDirection,
} from '../lib/viewTransitions';

const EMPTY_EPISODES: UnifiedEpisode[] = [];

function nonSearchStateKey(state: {
  tab: NavTab;
  episodeId: string | null;
  seriesPath: SeriesHierarchyPath;
}): string {
  return JSON.stringify(state);
}

export function useAppRouting(
  catalog: CatalogResponse | null,
  allPlayableEpisodes?: UnifiedEpisode[]
) {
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
  const [seriesPath, setSeriesPath] = useState<SeriesHierarchyPath>(initialRoute.seriesPath);

  const lookupEpisodes = allPlayableEpisodes ?? catalog?.episodes ?? EMPTY_EPISODES;
  const catalogRef = useRef<CatalogResponse | null>(catalog);
  catalogRef.current = catalog;
  const lookupEpisodesRef = useRef<UnifiedEpisode[]>(lookupEpisodes);
  lookupEpisodesRef.current = lookupEpisodes;

  const routeHydratedRef = useRef(
    !initialRoute.episodeLookupId && initialRoute.rawSeriesSegments.length === 0
  );
  const initialSyncDoneRef = useRef(false);
  const skipNextPushRef = useRef(false);
  const historySessionIdRef = useRef<string>(createHistorySessionId());
  const historyDepthRef = useRef<number>(0);
  const closingViaBackRef = useRef(false);
  const activeTabRef = useRef<NavTab>(activeTab);
  const detailEpisodeIdRef = useRef<string | null>(detailEpisodeId);
  const seriesPathRef = useRef<SeriesHierarchyPath>(seriesPath);

  activeTabRef.current = activeTab;
  detailEpisodeIdRef.current = detailEpisodeId;
  seriesPathRef.current = seriesPath;
  if (detailEpisodeId === null) {
    closingViaBackRef.current = false;
  }

  const prevSearchRef = useRef(initialRoute.searchQuery);
  const prevNonSearchKeyRef = useRef(
    nonSearchStateKey({
      tab: initialRoute.tab,
      episodeId: null,
      seriesPath: initialRoute.seriesPath,
    })
  );

  // Stamp the initial landing history entry with session-scoped depth 0
  useEffect(() => {
    try {
      const stamped = withHistoryState(
        window.history.state,
        historySessionIdRef.current,
        historyDepthRef.current
      );
      window.history.replaceState(
        stamped,
        '',
        window.location.pathname + window.location.search + window.location.hash
      );
    } catch {
      // Ignore History API errors in restricted environments
    }
  }, []);

  // Resolve deep-linked episode / series segments once playable episodes or catalog load
  useEffect(() => {
    let resolvedEpisode = false;
    if (pendingEpisodeLookup) {
      if (lookupEpisodes.length > 0) {
        const matched = resolveEpisodeFromLookup(pendingEpisodeLookup, lookupEpisodes);
        if (matched) {
          setDetailEpisodeId(matched.id);
          setPendingEpisodeLookup(null);
          resolvedEpisode = true;
        } else if (catalog) {
          setPendingEpisodeLookup(null);
          resolvedEpisode = true;
        }
      } else if (catalog) {
        setPendingEpisodeLookup(null);
        resolvedEpisode = true;
      }
    }

    let resolvedSeries = false;
    if (catalog && pendingSeriesSegments.length > 0) {
      const resolvedPath = resolveSeriesPathFromSegments(
        pendingSeriesSegments,
        pendingSeriesShowAll,
        catalog
      );
      setSeriesPath(resolvedPath);
      setActiveTab('series');
      setPendingSeriesSegments([]);
      resolvedSeries = true;
    }

    if (
      (resolvedEpisode && pendingSeriesSegments.length === 0) ||
      resolvedSeries ||
      (catalog && !routeHydratedRef.current)
    ) {
      routeHydratedRef.current = true;
    }
  }, [catalog, lookupEpisodes, pendingEpisodeLookup, pendingSeriesSegments, pendingSeriesShowAll]);

  // Synchronize app navigation state -> browser URL (pushState / replaceState)
  useEffect(() => {
    if (
      !routeHydratedRef.current ||
      pendingEpisodeLookup !== null ||
      pendingSeriesSegments.length > 0
    ) {
      return;
    }

    const nextUrl = buildUrlForState({
      tab: activeTab,
      episodeId: detailEpisodeId,
      seriesPath,
      searchQuery,
    });

    const curNonSearchKey = nonSearchStateKey({
      tab: activeTab,
      episodeId: detailEpisodeId,
      seriesPath,
    });

    const currentUrl = window.location.pathname + window.location.search;

    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      // If a legacy alias URL (e.g. /series) was popped, keep history clean without pushing
      if (currentUrl !== nextUrl) {
        window.history.replaceState(
          withHistoryState(
            window.history.state,
            historySessionIdRef.current,
            historyDepthRef.current
          ),
          '',
          nextUrl
        );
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
        window.history.replaceState(
          withHistoryState(
            window.history.state,
            historySessionIdRef.current,
            historyDepthRef.current
          ),
          '',
          nextUrl
        );
      } else {
        const nextDepth = historyDepthRef.current + 1;
        historyDepthRef.current = nextDepth;
        window.history.pushState(
          withHistoryState(null, historySessionIdRef.current, nextDepth),
          '',
          nextUrl
        );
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
    pendingEpisodeLookup,
    pendingSeriesSegments.length,
  ]);

  // Listen to browser Back / Forward (popstate) with smooth View Transitions
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      closingViaBackRef.current = false;
      historyDepthRef.current = readHistoryDepth(
        event.state ?? window.history.state,
        historySessionIdRef.current
      );

      const parsed = parseRouteFromLocation();
      skipNextPushRef.current = true;

      const prevDetailId = detailEpisodeIdRef.current;
      const prevTab = activeTabRef.current;
      const prevPath = seriesPathRef.current;
      const currentCatalog = catalogRef.current;
      const currentEpisodes = lookupEpisodesRef.current;

      const nextDetailId = parsed.episodeLookupId
        ? (resolveEpisodeFromLookup(parsed.episodeLookupId, currentEpisodes)?.id ?? null)
        : null;
      const nextPath =
        currentCatalog && parsed.tab === 'series'
          ? resolveSeriesPathFromSegments(
              parsed.rawSeriesSegments,
              parsed.rawSeriesShowAll,
              currentCatalog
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
        direction =
          nextDepth < prevDepth ? 'nav-back' : nextDepth > prevDepth ? 'nav-forward' : 'crossfade';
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

          if (parsed.episodeLookupId) {
            if (nextDetailId) {
              setDetailEpisodeId(nextDetailId);
              setPendingEpisodeLookup(null);
            } else if (currentCatalog) {
              setDetailEpisodeId(null);
              setPendingEpisodeLookup(null);
            } else {
              setDetailEpisodeId(null);
              setPendingEpisodeLookup(parsed.episodeLookupId);
            }
          } else {
            setDetailEpisodeId(null);
            setPendingEpisodeLookup(null);
          }

          if (currentCatalog) {
            setSeriesPath(nextPath);
            setPendingSeriesSegments([]);
          } else {
            setPendingSeriesSegments(parsed.rawSeriesSegments);
            setPendingSeriesShowAll(parsed.rawSeriesShowAll);
          }
        },
        { direction, morphKey }
      );
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateSeriesPath = useCallback((next: SeriesHierarchyPath) => {
    closingViaBackRef.current = false;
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
    closingViaBackRef.current = false;
    startAppViewTransition(
      () => {
        setDetailEpisodeId(episode.id);
        window.scrollTo({ top: 0, behavior: 'instant' });
      },
      { direction: 'nav-forward', morphKey: makeEpisodeMorphKey(episode.id) }
    );
  }, []);

  const closeEpisodeDetail = useCallback(() => {
    const closingId = detailEpisodeIdRef.current;
    if (!closingId || closingViaBackRef.current) return;

    if (historyDepthRef.current > 0) {
      closingViaBackRef.current = true;
      window.history.back();
    } else {
      startAppViewTransition(
        () => {
          setDetailEpisodeId(null);
        },
        {
          direction: 'nav-back',
          morphKey: makeEpisodeMorphKey(closingId),
        }
      );
    }
  }, []);

  const openSeriesInCatalog = useCallback(
    (seriesName: string, subSeriesName?: string | null, seasonName?: string | null) => {
      closingViaBackRef.current = false;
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

  const selectTab = useCallback((tab: NavTab) => {
    closingViaBackRef.current = false;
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
    seriesPath,
    setSeriesPath: navigateSeriesPath,
    openEpisodeDetail,
    closeEpisodeDetail,
    openSeriesInCatalog,
    selectTab,
  };
}
