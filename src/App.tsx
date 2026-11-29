import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Rss, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import type {
  CatalogResponse,
  CutKind,
  SeriesCategoryId,
  UnifiedEpisode,
} from './types/podcast';
import { useBedtimePlayer } from './hooks/useBedtimePlayer';
import { usePwaInstall } from './hooks/usePwaInstall';
import { loadClientCatalog, updateMappingViaGemini } from './lib/catalog';
import {
  computeContinueSeriesItems,
  getEffectiveReleaseTimestamp,
  getEpisodeListenCount,
  getEpisodeProgressSummary,
  makeSeriesScopeKey,
} from './lib/continuing';
import {
  clearSavedPaidFeeds,
  EMPTY_FEED_CONFIG,
  FREE_PUBLIC_FEEDS,
  hasAnyFeedConfigured,
  isUsingFreeFeeds,
  loadFeedState,
  savePaidFeeds,
  setFeedMode,
  type FeedConfig,
} from './lib/feedConfig';
import {
  buildUrlForState,
  parseRouteFromLocation,
  resolveEpisodeFromLookup,
  resolveSeriesPathFromSegments,
  type CutFilter,
  type TypeFilter,
} from './lib/routing';
import { TopNav, type NavTab } from './components/TopNav';
import { ContinueSeriesView } from './components/ContinueSeriesView';
import {
  EMPTY_SERIES_PATH,
  SeriesDirectory,
  type SeriesHierarchyPath,
} from './components/SeriesDirectory';
import { EpisodeRow } from './components/EpisodeRow';
import { EpisodeDetailView } from './components/EpisodeDetailView';
import { PlayerDock } from './components/PlayerDock';
import { FeedSetupModal } from './components/FeedSetupModal';
import { InstallAppModal } from './components/InstallAppModal';

const TYPE_FILTERS: Array<{ id: TypeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'main', label: 'Main Feed' },
  { id: 'bonus', label: 'Bonus' },
  { id: 'story_exclusive', label: 'Story Exclusive' },
  { id: 'all_night', label: 'All-Night' },
  { id: 'announcement', label: 'Updates' },
];

const PAGE_SIZE = 45;

export default function App() {
  const initialRoute = useMemo(() => parseRouteFromLocation(), []);
  const initialFeedState = useMemo(() => loadFeedState(), []);

  const [savedPaidFeeds, setSavedPaidFeeds] = useState<FeedConfig>(
    () => initialFeedState.paidFeeds
  );
  const [feedConfig, setFeedConfig] = useState<FeedConfig>(() => initialFeedState.activeConfig);
  const [feedsModalOpen, setFeedsModalOpen] = useState(false);

  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [loading, setLoading] = useState(() =>
    hasAnyFeedConfigured(initialFeedState.activeConfig)
  );
  const [loadingStatus, setLoadingStatus] = useState('Loading episodes...');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [autoMapStatus, setAutoMapStatus] = useState<string | null>(null);
  const [autoMapError, setAutoMapError] = useState<string | null>(null);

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
  const [listenFilter, setListenFilter] = useState<'all' | 'unplayed' | 'in_progress' | 'listened'>(
    'all'
  );
  const [selectedCategory, setSelectedCategory] = useState<SeriesCategoryId | 'all'>(
    initialRoute.selectedCategory
  );
  const [selectedSeries, setSelectedSeries] = useState<string | null>(initialRoute.selectedSeries);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [seriesPath, setSeriesPath] = useState<SeriesHierarchyPath>(initialRoute.seriesPath);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [bedsideDim, setBedsideDim] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const pwaInstall = usePwaInstall();

  const handleInstallApp = useCallback(async () => {
    const result = await pwaInstall.promptInstall();
    if (result === 'ios-guide') {
      setInstallModalOpen(true);
    }
  }, [pwaInstall]);

  const routeHydratedRef = useRef(
    !initialRoute.episodeLookupId && initialRoute.rawSeriesSegments.length === 0
  );
  const skipTargetUrlRef = useRef<string | null>(null);
  const prevSearchRef = useRef(initialRoute.searchQuery);
  const hadInternalNavRef = useRef(false);
  const attemptedAutoMapIdsRef = useRef(new Set<string>());
  const autoMapInFlightRef = useRef(false);

  const configured = hasAnyFeedConfigured(feedConfig);
  const usingFreeFeeds = isUsingFreeFeeds(feedConfig);

  const fetchCatalog = useCallback(
    async (config: FeedConfig, forceRefresh = false) => {
      if (!hasAnyFeedConfigured(config)) {
        setCatalog(null);
        setLoading(false);
        return;
      }
      try {
        if (forceRefresh) setRefreshing(true);
        else setLoading(true);
        setError(null);
        const data = await loadClientCatalog(config, {
          forceRefresh,
          onStatus: (msg) => setLoadingStatus(msg),
        });
        setCatalog(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Sleep With Me feeds.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    fetchCatalog(feedConfig, false);
  }, [feedConfig, fetchCatalog]);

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

  // Automatically classify any newly published unmapped episodes via server Gemini call
  useEffect(() => {
    if (!catalog || !configured || usingFreeFeeds || autoMapInFlightRef.current) return;
    const unmapped = catalog.unmappedItems.filter(
      (item) => !attemptedAutoMapIdsRef.current.has(item.id)
    );
    if (unmapped.length === 0) return;

    let cancelled = false;
    autoMapInFlightRef.current = true;
    setAutoMapError(null);

    // Full/Bonus episodes first so Story-Only items can link to them in the next/same pass
    const ordered = [...unmapped].sort(
      (a, b) => (a.feed === 'story' ? 1 : 0) - (b.feed === 'story' ? 1 : 0)
    );
    ordered.forEach((it) => attemptedAutoMapIdsRef.current.add(it.id));

    const run = async () => {
      try {
        let totalUpdated = 0;
        for (let i = 0; i < ordered.length; i += 25) {
          if (cancelled) return;
          const batch = ordered.slice(i, i + 25);
          setAutoMapStatus(
            `Updating catalog mapping for ${ordered.length} new episode${
              ordered.length === 1 ? '' : 's'
            }...`
          );
          const res = await updateMappingViaGemini(batch);
          if (res) totalUpdated += res.updatedCount;
        }
        if (!cancelled) {
          setAutoMapStatus(null);
          if (totalUpdated > 0) {
            await fetchCatalog(feedConfig, true);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setAutoMapStatus(null);
          setAutoMapError(
            err instanceof Error ? err.message : 'Unable to auto-update catalog mapping.'
          );
        }
      } finally {
        autoMapInFlightRef.current = false;
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [catalog, configured, usingFreeFeeds, feedConfig, fetchCatalog]);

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

    if (skipTargetUrlRef.current === nextUrl) {
      skipTargetUrlRef.current = null;
      prevSearchRef.current = searchQuery;
      return;
    }

    const currentUrl = window.location.pathname + window.location.search;
    if (currentUrl !== nextUrl) {
      const onlySearchChanged = prevSearchRef.current !== searchQuery;
      if (onlySearchChanged) {
        window.history.replaceState(null, '', nextUrl);
      } else {
        window.history.pushState(null, '', nextUrl);
        hadInternalNavRef.current = true;
      }
    }
    prevSearchRef.current = searchQuery;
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

  // Listen to browser Back / Forward (popstate)
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseRouteFromLocation();
      const targetUrl = window.location.pathname + window.location.search;
      skipTargetUrlRef.current = targetUrl;

      setActiveTab(parsed.tab);
      setSearchQuery(parsed.searchQuery);
      setSelectedCategory(parsed.selectedCategory);
      setSelectedSeries(parsed.selectedSeries);
      setTypeFilter(parsed.typeFilter);
      setCutFilter(parsed.cutFilter);

      if (catalog) {
        if (parsed.episodeLookupId) {
          const ep = resolveEpisodeFromLookup(parsed.episodeLookupId, catalog.episodes);
          setDetailEpisodeId(ep?.id ?? null);
        } else {
          setDetailEpisodeId(null);
        }

        if (parsed.tab === 'series') {
          setSeriesPath(
            resolveSeriesPathFromSegments(
              parsed.rawSeriesSegments,
              parsed.rawSeriesShowAll,
              catalog
            )
          );
        } else {
          setSeriesPath(EMPTY_SERIES_PATH);
        }
      } else {
        setPendingEpisodeLookup(parsed.episodeLookupId);
        setPendingSeriesSegments(parsed.rawSeriesSegments);
        setPendingSeriesShowAll(parsed.rawSeriesShowAll);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [catalog]);

  const handleSavePaidFeeds = (next: FeedConfig) => {
    savePaidFeeds(next, true);
    setSavedPaidFeeds(next);
    setFeedConfig(next);
    setFeedsModalOpen(false);
  };

  const handleSwitchToFree = () => {
    setFeedMode('free');
    setFeedConfig({ ...FREE_PUBLIC_FEEDS });
    setFeedsModalOpen(false);
  };

  const handleSwitchToPaid = () => {
    if (!hasAnyFeedConfigured(savedPaidFeeds)) return;
    setFeedMode('paid');
    setFeedConfig(savedPaidFeeds);
    setFeedsModalOpen(false);
  };

  const handleClearPaidFeeds = () => {
    clearSavedPaidFeeds();
    setSavedPaidFeeds({ ...EMPTY_FEED_CONFIG });
    setFeedConfig({ ...FREE_PUBLIC_FEEDS });
  };

  const episodes = catalog?.episodes ?? [];

  const homeRecentEpisodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = episodes.filter((ep) => {
      if (selectedCategory !== 'all' && ep.category !== selectedCategory) return false;
      if (selectedSeries && ep.series !== selectedSeries) return false;
      if (typeFilter !== 'all' && ep.episodeType !== typeFilter) return false;
      if (cutFilter === 'dual' && !(ep.fullCut && ep.storyCut)) return false;
      if (cutFilter === 'story_only' && !ep.storyCut) return false;
      if (cutFilter === 'remastered' && !ep.originalCut) return false;

      if (q) {
        const hay = `${ep.displayTitle} ${ep.title} ${ep.series} ${ep.subSeries ?? ''} ${
          ep.season ?? ''
        } ${ep.episodeNumber ?? ''} ${ep.categoryLabel} ${ep.tags.join(' ')} ${
          ep.description
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    // Home feed: recent episodes, newest to oldest (including newly released Vault remasters)
    return [...list].sort(
      (a, b) =>
        getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a) ||
        b.timestamp - a.timestamp
    );
  }, [episodes, selectedCategory, selectedSeries, typeFilter, cutFilter, searchQuery]);

  const player = useBedtimePlayer(episodes, homeRecentEpisodes);

  const detailEpisode = useMemo(() => {
    if (!detailEpisodeId) return null;
    return episodes.find((e) => e.id === detailEpisodeId) ?? null;
  }, [detailEpisodeId, episodes]);

  const continueSeriesItems = useMemo(
    () =>
      computeContinueSeriesItems(
        episodes,
        player.progressMap,
        player.dismissedUpNext,
        {
          activeEpisodeId: player.activeEpisode?.id ?? null,
          activeCutKind: player.activeCutKind,
          isPlaying: player.isPlaying,
          currentTime: player.currentTime,
          duration: player.duration,
        },
        player.likedSeries
      ),
    [
      episodes,
      player.progressMap,
      player.dismissedUpNext,
      player.likedSeries,
      player.activeEpisode?.id,
      player.activeCutKind,
      player.isPlaying,
      player.currentTime,
      player.duration,
    ]
  );

  const activeFilterCount =
    (selectedCategory !== 'all' ? 1 : 0) +
    (selectedSeries ? 1 : 0) +
    (typeFilter !== 'all' ? 1 : 0) +
    (cutFilter !== 'all' ? 1 : 0) +
    (listenFilter !== 'all' ? 1 : 0);

  const resetAllFilters = useCallback(() => {
    setSelectedCategory('all');
    setSelectedSeries(null);
    setSearchQuery('');
    setTypeFilter('all');
    setCutFilter('all');
    setListenFilter('all');
  }, []);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [activeTab, searchQuery, typeFilter, cutFilter, listenFilter, selectedCategory, selectedSeries]);

  const filteredEpisodes = useMemo(() => {
    if (listenFilter === 'all') return homeRecentEpisodes;
    return homeRecentEpisodes.filter((ep) => {
      const summary = getEpisodeProgressSummary(
        ep,
        player.progressMap,
        player.activeEpisode?.id ?? null,
        player.activeCutKind
      );
      const isInProgress = Boolean(summary?.inProgress);
      const listenCount = summary?.listenCount ?? getEpisodeListenCount(ep, player.progressMap);
      if (listenFilter === 'in_progress') return isInProgress;
      if (listenFilter === 'listened') return listenCount > 0 && !isInProgress;
      // 'unplayed'
      return listenCount === 0 && !isInProgress;
    });
  }, [
    homeRecentEpisodes,
    listenFilter,
    player.progressMap,
    player.activeEpisode?.id,
    player.activeCutKind,
  ]);

  const homePlaySource = activeTab === 'home' && !selectedSeries ? 'recent' : 'series';

  const handlePlayFromHome = useCallback(
    (ep: UnifiedEpisode, cut: CutKind) => player.playEpisodeCut(ep, cut, homePlaySource),
    [player.playEpisodeCut, homePlaySource]
  );
  const handleRestartFromHome = useCallback(
    (ep: UnifiedEpisode, cut: CutKind) => player.restartEpisodeCut(ep, cut, homePlaySource),
    [player.restartEpisodeCut, homePlaySource]
  );
  const handlePlayFromSeries = useCallback(
    (ep: UnifiedEpisode, cut: CutKind) => player.playEpisodeCut(ep, cut, 'series'),
    [player.playEpisodeCut]
  );
  const handleRestartFromSeries = useCallback(
    (ep: UnifiedEpisode, cut: CutKind) => player.restartEpisodeCut(ep, cut, 'series'),
    [player.restartEpisodeCut]
  );

  const availableSeriesOptions = useMemo(() => {
    if (!catalog) return [];
    if (selectedCategory === 'all') return catalog.series;
    return catalog.series.filter((s) => s.category === selectedCategory);
  }, [catalog, selectedCategory]);

  const visibleEpisodes = filteredEpisodes.slice(0, visibleCount);

  const handleOpenEpisode = useCallback((ep: UnifiedEpisode) => {
    setDetailEpisodeId(ep.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleSelectSeries = useCallback(
    (seriesName: string, subSeries?: string | null, season?: string | null) => {
      setDetailEpisodeId(null);
      const matched = catalog?.series.find((s) => s.name === seriesName);
      if (matched) {
        setSeriesPath({
          categoryId: matched.category,
          seriesName: matched.name,
          subSeriesName: subSeries ?? null,
          seasonName: season ?? null,
          showAllEpisodes: false,
        });
        setActiveTab('series');
      } else {
        setSelectedSeries(seriesName);
        setSelectedCategory('all');
        setActiveTab('home');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [catalog]
  );

  const handleBackFromEpisode = useCallback(() => {
    if (hadInternalNavRef.current && window.history.length > 1) {
      window.history.back();
    } else {
      setDetailEpisodeId(null);
    }
  }, []);

  const statsSummary = catalog
    ? usingFreeFeeds
      ? `Free public feeds · ${catalog.stats.totalUnified.toLocaleString()} episodes (${catalog.stats.linkedStoryCount.toLocaleString()} story cuts linked)`
      : `${catalog.stats.totalUnified.toLocaleString()} episodes unified across Full, Bonus${
          catalog.stats.allNightFeedCount > 0 ? ', All-Night' : ''
        } & Story-Only feeds (${catalog.stats.mergedRemasterCount} remasters paired under originals · ${catalog.stats.linkedStoryCount.toLocaleString()} story cuts linked)`
    : '';

  return (
    <div
      className={`min-h-screen bg-[#07060D] text-[#E4DFF0] transition-opacity duration-300 ${
        bedsideDim ? 'brightness-[0.68] contrast-[0.92]' : ''
      }`}
    >
      <TopNav
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setDetailEpisodeId(null);
          if (tab === 'series' && activeTab === 'series') {
            setSeriesPath(EMPTY_SERIES_PATH);
          }
          setActiveTab(tab);
          if (tab !== 'home') setSelectedSeries(null);
        }}
        bedsideDim={bedsideDim}
        onToggleBedsideDim={() => setBedsideDim((d) => !d)}
        usingFreeFeeds={usingFreeFeeds}
        onOpenFeeds={() => setFeedsModalOpen(true)}
        canInstallApp={pwaInstall.showInstallAction}
        onInstallApp={handleInstallApp}
      />

      <main className="mx-auto max-w-6xl space-y-8 px-4 pb-32 pt-6 sm:px-6">
        {!configured ? (
          <FeedSetupModal
            isOpen={true}
            usingFreeFeeds={usingFreeFeeds}
            savedPaidFeeds={savedPaidFeeds}
            canClose={false}
            onClose={() => {}}
            onSavePaidFeeds={handleSavePaidFeeds}
            onSwitchToFree={handleSwitchToFree}
            onSwitchToPaid={handleSwitchToPaid}
            onClearPaidFeeds={handleClearPaidFeeds}
          />
        ) : (
          <>
            {loading && (
              <div className="space-y-4">
                <p className="text-xs text-[#9D94B4]">{loadingStatus}</p>
                <div className="h-56 animate-pulse rounded-2xl border border-[#B6A5E0]/10 bg-[#100E1B]" />
                <div className="h-14 animate-pulse rounded-xl border border-[#B6A5E0]/10 bg-[#100E1B]" />
                <div className="space-y-3">
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <div
                      key={idx}
                      className="h-24 animate-pulse rounded-xl border border-[#B6A5E0]/10 bg-[#100E1B]"
                    />
                  ))}
                </div>
              </div>
            )}

            {!loading && error && (
              <div className="rounded-2xl border border-[#E3C578]/25 bg-[#100E1B] p-6 text-center">
                <p className="text-base font-medium text-[#E4DFF0]">
                  Could not load the Sleep With Me feeds
                </p>
                <p className="mt-1 text-sm text-[#9D94B4]">{error}</p>
                <div className="mt-4 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => fetchCatalog(feedConfig, true)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A288D9] px-5 py-2.5 text-sm font-medium text-[#090711] hover:bg-[#B49EE0]"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Try Again</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedsModalOpen(true)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-4 py-2.5 text-sm font-medium text-[#E4DFF0] hover:border-[#A288D9]/45"
                  >
                    <Rss className="h-4 w-4" />
                    <span>Edit Feed URLs</span>
                  </button>
                </div>
              </div>
            )}

            {!loading && autoMapStatus && (
              <div className="flex items-center gap-2.5 rounded-xl border border-[#A288D9]/25 bg-[#100E1B] px-4 py-3 text-xs text-[#C9C1DC]">
                <Sparkles className="h-4 w-4 shrink-0 animate-pulse text-[#A288D9]" />
                <span>{autoMapStatus}</span>
              </div>
            )}

            {!loading && autoMapError && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E3C578]/30 bg-[#100E1B] px-4 py-3 text-xs text-[#E3C578]">
                <span>{autoMapError}</span>
                <button
                  type="button"
                  onClick={() => setAutoMapError(null)}
                  aria-label="Dismiss mapping notice"
                  className="rounded p-1 text-[#9D94B4] hover:text-[#E4DFF0]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {!loading && catalog && detailEpisode && (
              <EpisodeDetailView
                episode={detailEpisode}
                activeEpisodeId={player.activeEpisode?.id ?? null}
                activeCutKind={player.activeCutKind}
                isPlaying={player.isPlaying}
                isSeriesLiked={Boolean(
                  player.likedSeries[
                    makeSeriesScopeKey(detailEpisode.series, detailEpisode.subSeries)
                  ]
                )}
                progressMap={player.progressMap}
                onPlayCut={handlePlayFromHome}
                onRestartCut={handleRestartFromHome}
                onMarkFinished={player.markEpisodeCutFinished}
                onDismissProgress={player.dismissEpisodeProgress}
                onToggleLikeSeries={player.toggleLikeSeries}
                onBack={handleBackFromEpisode}
                onNavigateSeries={handleSelectSeries}
              />
            )}

            {!loading && catalog && !detailEpisode && (
              <>
                {activeTab === 'series' ? (
                  <SeriesDirectory
                    categories={catalog.categories}
                    series={catalog.series}
                    episodes={episodes}
                    path={seriesPath}
                    onChangePath={setSeriesPath}
                    activeEpisodeId={player.activeEpisode?.id ?? null}
                    activeCutKind={player.activeCutKind}
                    isPlaying={player.isPlaying}
                    likedSeries={player.likedSeries}
                    progressMap={player.progressMap}
                    onPlayCut={handlePlayFromSeries}
                    onRestartCut={handleRestartFromSeries}
                    onMarkFinished={player.markEpisodeCutFinished}
                    onDismissProgress={player.dismissEpisodeProgress}
                    onToggleLikeSeries={player.toggleLikeSeries}
                    onSelectSeriesFromRow={handleSelectSeries}
                    onOpenEpisode={handleOpenEpisode}
                  />
                ) : activeTab === 'continue' ? (
                  <ContinueSeriesView
                    items={continueSeriesItems}
                    activeEpisodeId={player.activeEpisode?.id ?? null}
                    activeCutKind={player.activeCutKind}
                    isPlaying={player.isPlaying}
                    onPlayCut={handlePlayFromSeries}
                    onRestartCut={handleRestartFromSeries}
                    onMarkFinished={player.markEpisodeCutFinished}
                    onDismissProgress={player.dismissEpisodeProgress}
                    onDismissUpNext={player.dismissUpNext}
                    onToggleLikeSeries={player.toggleLikeSeries}
                    onOpenEpisode={handleOpenEpisode}
                    onSelectSeries={handleSelectSeries}
                    onBrowseSeries={() => {
                      setSeriesPath(EMPTY_SERIES_PATH);
                      setActiveTab('series');
                    }}
                    onBrowseHome={() => setActiveTab('home')}
                  />
                ) : (
                  <section aria-label="Latest episodes" className="space-y-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex items-baseline gap-2.5">
                          <h2 className="font-display text-lg font-semibold text-[#E4DFF0]">
                            Latest
                          </h2>
                          <span className="font-mono-nums text-xs text-[#7D7496]">
                            {filteredEpisodes.length.toLocaleString()}
                          </span>
                        </div>
                        <span className="text-xs text-[#9D94B4]">Newest to oldest</span>
                      </div>
                      {statsSummary && (
                        <p className="text-xs text-[#7D7496]">{statsSummary}</p>
                      )}
                    </div>

                    {/* Compact Search + Collapsible Filters Bar */}
                    <div className="space-y-3">
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                        <div className="relative flex-1">
                          <Search
                            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C82A6]"
                            aria-hidden="true"
                          />
                          <input
                            type="search"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search latest episodes, series, or vault numbers..."
                            aria-label="Search episodes"
                            className="min-h-[44px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] pl-10 pr-10 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none"
                          />
                          {searchQuery && (
                            <button
                              type="button"
                              onClick={() => setSearchQuery('')}
                              aria-label="Clear search"
                              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#8C82A6] hover:text-[#E4DFF0]"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setFiltersOpen((open) => !open)}
                            aria-expanded={filtersOpen}
                            aria-controls="home-filters-panel"
                            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                              filtersOpen || activeFilterCount > 0
                                ? 'border-[#A288D9]/50 bg-[#181428] text-[#E4DFF0]'
                                : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/40 hover:text-[#E4DFF0]'
                            }`}
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                            <span>Filters</span>
                            {activeFilterCount > 0 && (
                              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#A288D9] px-1.5 font-mono-nums text-[11px] font-semibold text-[#090711]">
                                {activeFilterCount}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setFeedsModalOpen(true)}
                            aria-label={usingFreeFeeds ? 'Set up paid RSS feeds' : 'Manage RSS feeds'}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/40 hover:text-[#E4DFF0] whitespace-nowrap"
                          >
                            <Rss className="h-3.5 w-3.5" />
                            <span>{usingFreeFeeds ? 'Paid Feeds' : 'Feeds'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => fetchCatalog(feedConfig, true)}
                            disabled={refreshing}
                            aria-label="Refresh RSS feeds"
                            title="Refresh RSS feeds"
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] text-[#9D94B4] hover:border-[#A288D9]/40 hover:text-[#E4DFF0] disabled:opacity-50"
                          >
                            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                      </div>

                      {/* Active filter summary chips when collapsed */}
                      {!filtersOpen && activeFilterCount > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {selectedCategory !== 'all' && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedCategory('all');
                                setSelectedSeries(null);
                              }}
                              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#A288D9]/35 bg-[#181428] px-2.5 py-1 text-[#E4DFF0] hover:border-[#A288D9]/60"
                            >
                              <span>
                                {catalog.categories.find((c) => c.id === selectedCategory)?.label ??
                                  selectedCategory}
                              </span>
                              <X className="h-3 w-3 text-[#9D94B4]" />
                            </button>
                          )}
                          {selectedSeries && (
                            <button
                              type="button"
                              onClick={() => setSelectedSeries(null)}
                              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#E3C578]/35 bg-[#E3C578]/10 px-2.5 py-1 text-[#E3C578] hover:border-[#E3C578]/60"
                            >
                              <span>Series: {selectedSeries}</span>
                              <X className="h-3 w-3" />
                            </button>
                          )}
                          {typeFilter !== 'all' && (
                            <button
                              type="button"
                              onClick={() => setTypeFilter('all')}
                              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#A288D9]/35 bg-[#181428] px-2.5 py-1 text-[#E4DFF0] hover:border-[#A288D9]/60"
                            >
                              <span>
                                {TYPE_FILTERS.find((t) => t.id === typeFilter)?.label ?? typeFilter}
                              </span>
                              <X className="h-3 w-3 text-[#9D94B4]" />
                            </button>
                          )}
                          {cutFilter !== 'all' && (
                            <button
                              type="button"
                              onClick={() => setCutFilter('all')}
                              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#A288D9]/35 bg-[#181428] px-2.5 py-1 text-[#E4DFF0] hover:border-[#A288D9]/60"
                            >
                              <span>
                                {cutFilter === 'dual'
                                  ? 'Full & Story Cut'
                                  : cutFilter === 'story_only'
                                  ? 'Has Story Cut'
                                  : 'Remaster + Original'}
                              </span>
                              <X className="h-3 w-3 text-[#9D94B4]" />
                            </button>
                          )}
                          {listenFilter !== 'all' && (
                            <button
                              type="button"
                              onClick={() => setListenFilter('all')}
                              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#7EC8B0]/35 bg-[#7EC8B0]/10 px-2.5 py-1 text-[#8ED6BE] hover:border-[#7EC8B0]/60"
                            >
                              <span>
                                {listenFilter === 'unplayed'
                                  ? 'Unplayed'
                                  : listenFilter === 'in_progress'
                                  ? 'In Progress'
                                  : 'Listened'}
                              </span>
                              <X className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={resetAllFilters}
                            className="px-2 py-1 text-[#9D94B4] hover:text-[#E4DFF0] hover:underline"
                          >
                            Reset all
                          </button>
                        </div>
                      )}

                      {/* Collapsible Filters Drawer */}
                      {filtersOpen && (
                        <div
                          id="home-filters-panel"
                          className="space-y-3 rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B] p-4"
                        >
                          {/* Higher-Level Show Format Categories */}
                          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#B6A5E0]/10 bg-[#07060D] p-1">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedCategory('all');
                                setSelectedSeries(null);
                              }}
                              className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                selectedCategory === 'all'
                                  ? 'bg-[#A288D9] text-[#090711]'
                                  : 'text-[#8C82A6] hover:text-[#E4DFF0]'
                              }`}
                            >
                              All Formats
                            </button>
                            {catalog.categories.map((cat) => {
                              const isActive = selectedCategory === cat.id;
                              return (
                                <button
                                  key={cat.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedCategory(cat.id);
                                    setSelectedSeries(null);
                                  }}
                                  className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    isActive
                                      ? 'bg-[#1D1731] text-[#E4DFF0]'
                                      : 'text-[#8C82A6] hover:text-[#E4DFF0]'
                                  }`}
                                >
                                  {cat.label}
                                </button>
                              );
                            })}
                          </div>

                          {/* Series + Cut dropdowns and Episode Type tabs */}
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#B6A5E0]/10 bg-[#07060D] p-1">
                              {TYPE_FILTERS.map((tf) => {
                                const isActive = typeFilter === tf.id;
                                return (
                                  <button
                                    key={tf.id}
                                    type="button"
                                    onClick={() => setTypeFilter(tf.id)}
                                    className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                      isActive
                                        ? 'bg-[#1D1731] text-[#E4DFF0]'
                                        : 'text-[#8C82A6] hover:text-[#E4DFF0]'
                                    }`}
                                  >
                                    {tf.label}
                                  </button>
                                );
                              })}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                aria-label="Filter by listening status"
                                value={listenFilter}
                                onChange={(e) =>
                                  setListenFilter(
                                    e.target.value as 'all' | 'unplayed' | 'in_progress' | 'listened'
                                  )
                                }
                                className="min-h-[40px] rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-xs font-medium text-[#E4DFF0] focus:border-[#A288D9] focus:outline-none"
                              >
                                <option value="all">All Statuses</option>
                                <option value="unplayed">Unplayed</option>
                                <option value="in_progress">In Progress</option>
                                <option value="listened">Listened</option>
                              </select>

                              <select
                                aria-label="Filter by series"
                                value={selectedSeries ?? ''}
                                onChange={(e) => setSelectedSeries(e.target.value || null)}
                                className="min-h-[40px] max-w-[230px] rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-xs font-medium text-[#E4DFF0] focus:border-[#A288D9] focus:outline-none"
                              >
                                <option value="">
                                  All Series ({availableSeriesOptions.length})
                                </option>
                                {availableSeriesOptions.map((s, idx) => (
                                  <option key={`${s.slug}-${idx}`} value={s.name}>
                                    {s.name} ({s.count})
                                  </option>
                                ))}
                              </select>

                              <select
                                aria-label="Filter by audio cut availability"
                                value={cutFilter}
                                onChange={(e) => setCutFilter(e.target.value as CutFilter)}
                                className="min-h-[40px] rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-xs font-medium text-[#E4DFF0] focus:border-[#A288D9] focus:outline-none"
                              >
                                <option value="all">All Cuts</option>
                                <option value="dual">Both Full &amp; Story Cut</option>
                                <option value="story_only">Has Story Cut</option>
                                <option value="remastered">Remaster + Original</option>
                              </select>

                              {activeFilterCount > 0 && (
                                <button
                                  type="button"
                                  onClick={resetAllFilters}
                                  className="inline-flex min-h-[40px] items-center rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-xs font-medium text-[#9D94B4] hover:border-[#A288D9]/40 hover:text-[#E4DFF0]"
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Episode Rows */}
                    {visibleEpisodes.length === 0 ? (
                      <div className="rounded-2xl border border-[#B6A5E0]/10 bg-[#100E1B] px-6 py-12 text-center">
                        <p className="font-display text-lg font-medium text-[#E4DFF0]">
                          No episodes match your current view
                        </p>
                        <p className="mt-1 text-sm text-[#9D94B4]">
                          Try clearing your search or switching filters.
                        </p>
                        {(activeFilterCount > 0 || searchQuery) && (
                          <button
                            type="button"
                            onClick={resetAllFilters}
                            className="mt-4 inline-flex min-h-[44px] items-center rounded-xl border border-[#A288D9]/40 bg-[#181428] px-4 py-2 text-xs font-medium text-[#E4DFF0] hover:bg-[#231D3A]"
                          >
                            Reset Filters
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {visibleEpisodes.map((ep) => (
                          <EpisodeRow
                            key={ep.id}
                            episode={ep}
                            activeEpisodeId={player.activeEpisode?.id ?? null}
                            activeCutKind={player.activeCutKind}
                            isPlaying={player.isPlaying}
                            progressMap={player.progressMap}
                            onPlayCut={handlePlayFromHome}
                            onRestartCut={handleRestartFromHome}
                            onMarkFinished={player.markEpisodeCutFinished}
                            onDismissProgress={player.dismissEpisodeProgress}
                            onSelectSeries={handleSelectSeries}
                            onOpenEpisode={handleOpenEpisode}
                          />
                        ))}

                        {visibleCount < filteredEpisodes.length && (
                          <div className="pt-4 text-center">
                            <button
                              type="button"
                              onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-6 py-2.5 text-sm font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 hover:bg-[#181428]"
                            >
                              Load More ({(filteredEpisodes.length - visibleCount).toLocaleString()}{' '}
                              remaining)
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>

      <FeedSetupModal
        isOpen={feedsModalOpen}
        usingFreeFeeds={usingFreeFeeds}
        savedPaidFeeds={savedPaidFeeds}
        canClose={true}
        onClose={() => setFeedsModalOpen(false)}
        onSavePaidFeeds={handleSavePaidFeeds}
        onSwitchToFree={handleSwitchToFree}
        onSwitchToPaid={handleSwitchToPaid}
        onClearPaidFeeds={handleClearPaidFeeds}
      />

      <InstallAppModal
        isOpen={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
      />

      <PlayerDock
        episode={player.activeEpisode}
        cut={player.activeCut}
        cutKind={player.activeCutKind}
        isPlaying={player.isPlaying}
        isBuffering={player.isBuffering}
        audioError={player.audioError}
        currentTime={player.currentTime}
        duration={player.duration}
        playbackRate={player.playbackRate}
        sleepTimerMode={player.sleepTimerMode}
        sleepRemainingSec={player.sleepRemainingSec}
        autoPlay={player.autoPlay}
        nextAutoPlay={player.nextAutoPlay}
        onTogglePlayPause={player.togglePlayPause}
        onSeek={player.seekTo}
        onSkip={player.skipBy}
        onSwitchCut={player.playEpisodeCut}
        onChangeRate={player.setPlaybackRate}
        onChangeSleepTimer={player.setSleepTimerMode}
        onToggleAutoPlay={player.toggleAutoPlay}
        onPlayNext={player.playNextAutoPlay}
      />
    </div>
  );
}
