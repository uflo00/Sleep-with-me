import { useCallback, useMemo, useState } from 'react';
import { RefreshCw, Rss, Sparkles, X } from 'lucide-react';
import {
  EMPTY_SERIES_PATH,
  type CutKind,
  type NavTab,
  type UnifiedEpisode,
} from './types/podcast';
import { useAppRouting } from './hooks/useAppRouting';
import { useBedtimePlayer } from './hooks/useBedtimePlayer';
import { useCatalog } from './hooks/useCatalog';
import { usePwaInstall } from './hooks/usePwaInstall';
import { computeContinueSeriesItems } from './lib/continueSeries';
import {
  getEffectiveReleaseTimestamp,
  makeSeriesScopeKey,
} from './lib/episodeProgress';
import type { FeedConfig } from './lib/feedConfig';
import { ContinueSeriesView } from './components/ContinueSeriesView';
import { EpisodeDetailView } from './components/EpisodeDetailView';
import { FeedSetupModal } from './components/FeedSetupModal';
import { InstallAppModal } from './components/InstallAppModal';
import { LatestEpisodesView } from './components/LatestEpisodesView';
import { PlayerDock } from './components/PlayerDock';
import { SeriesDirectory } from './components/SeriesDirectory';
import { TopNav } from './components/TopNav';

export default function App() {
  const {
    savedPaidFeeds,
    configured,
    usingFreeFeeds,
    catalog,
    loading,
    loadingStatus,
    refreshing,
    error,
    autoMapStatus,
    autoMapError,
    refreshCatalog,
    savePaidFeedsConfig,
    switchToFreeFeeds,
    switchToPaidFeeds,
    clearPaidFeedsConfig,
  } = useCatalog();

  const [feedsModalOpen, setFeedsModalOpen] = useState(false);
  const [dismissedAutoMapError, setDismissedAutoMapError] = useState<string | null>(null);
  const [bedsideDim, setBedsideDim] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);

  const pwaInstall = usePwaInstall();
  const { promptInstall } = pwaInstall;

  const handleInstallApp = useCallback(async () => {
    const result = await promptInstall();
    if (result === 'ios-guide') {
      setInstallModalOpen(true);
    }
  }, [promptInstall]);

  const routing = useAppRouting(catalog);
  const {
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
    setSeriesPath,
    openEpisodeDetail,
    closeEpisodeDetail,
    openSeriesInCatalog,
    selectTab,
  } = routing;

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

  // Only compute Continue-tab series aggregation when on the Continue tab to avoid
  // recomputing over the full catalog on every audio `timeupdate` tick while browsing elsewhere.
  const isContinueTabVisible = activeTab === 'continue' && !detailEpisode;
  const livePositionSec = isContinueTabVisible ? Math.floor(player.currentTime) : 0;

  const continueSeriesItems = useMemo(() => {
    if (!isContinueTabVisible) return [];
    return computeContinueSeriesItems(
      episodes,
      player.progressMap,
      player.dismissedUpNext,
      {
        activeEpisodeId: player.activeEpisode?.id ?? null,
        activeCutKind: player.activeCutKind,
        isPlaying: player.isPlaying,
        currentTime: livePositionSec,
        duration: player.duration,
      },
      player.likedSeries
    );
  }, [
    isContinueTabVisible,
    episodes,
    player.progressMap,
    player.dismissedUpNext,
    player.likedSeries,
    player.activeEpisode?.id,
    player.activeCutKind,
    player.isPlaying,
    livePositionSec,
    player.duration,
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

  const handleSelectSeries = useCallback(
    (seriesName: string, subSeries?: string | null, season?: string | null) => {
      const matched = catalog?.series.find((s) => s.name === seriesName);
      if (matched) {
        openSeriesInCatalog(matched.name, subSeries, season);
      } else {
        setSelectedSeries(seriesName);
        setSelectedCategory('all');
        selectTab('home');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [catalog, openSeriesInCatalog, selectTab, setSelectedCategory, setSelectedSeries]
  );

  const handleSelectNavTab = useCallback(
    (tab: NavTab) => {
      if (tab === 'series' && activeTab === 'series') {
        setSeriesPath(EMPTY_SERIES_PATH);
      }
      if (tab !== 'home') {
        setSelectedSeries(null);
      }
      selectTab(tab);
    },
    [activeTab, selectTab, setSelectedSeries, setSeriesPath]
  );

  const handleToggleBedsideDim = useCallback(() => {
    setBedsideDim((d) => !d);
  }, []);

  const handleOpenFeedsModal = useCallback(() => {
    setFeedsModalOpen(true);
  }, []);

  const handleCloseFeedsModal = useCallback(() => {
    setFeedsModalOpen(false);
  }, []);

  const handleSavePaidFeeds = useCallback(
    (next: FeedConfig) => {
      savePaidFeedsConfig(next);
      setFeedsModalOpen(false);
    },
    [savePaidFeedsConfig]
  );

  const handleSwitchToFree = useCallback(() => {
    switchToFreeFeeds();
    setFeedsModalOpen(false);
  }, [switchToFreeFeeds]);

  const handleSwitchToPaid = useCallback(() => {
    switchToPaidFeeds();
    setFeedsModalOpen(false);
  }, [switchToPaidFeeds]);

  const handleBrowseSeries = useCallback(() => {
    selectTab('series');
  }, [selectTab]);

  const handleBrowseHome = useCallback(() => {
    selectTab('home');
  }, [selectTab]);

  const visibleAutoMapError =
    autoMapError && autoMapError !== dismissedAutoMapError ? autoMapError : null;

  return (
    <div className="min-h-screen bg-[#07060D] text-[#E4DFF0]">
      <TopNav
        activeTab={activeTab}
        onSelectTab={handleSelectNavTab}
        bedsideDim={bedsideDim}
        onToggleBedsideDim={handleToggleBedsideDim}
        usingFreeFeeds={usingFreeFeeds}
        onOpenFeeds={handleOpenFeedsModal}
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
            onClose={handleCloseFeedsModal}
            onSavePaidFeeds={handleSavePaidFeeds}
            onSwitchToFree={handleSwitchToFree}
            onSwitchToPaid={handleSwitchToPaid}
            onClearPaidFeeds={clearPaidFeedsConfig}
          />
        ) : (
          <>
            {loading && (
              <div role="status" aria-live="polite" className="space-y-4">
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
              <div
                role="alert"
                className="rounded-2xl border border-[#E3C578]/25 bg-[#100E1B] p-6 text-center"
              >
                <p className="text-base font-medium text-[#E4DFF0]">
                  Could not load the Sleep With Me feeds
                </p>
                <p className="mt-1 text-sm text-[#9D94B4]">{error}</p>
                <div className="mt-4 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={refreshCatalog}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A288D9] px-5 py-2.5 text-sm font-medium text-[#090711] hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Try Again</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenFeedsModal}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-4 py-2.5 text-sm font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    <Rss className="h-4 w-4" />
                    <span>Edit Feed URLs</span>
                  </button>
                </div>
              </div>
            )}

            {!loading && autoMapStatus && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2.5 rounded-xl border border-[#A288D9]/25 bg-[#100E1B] px-4 py-3 text-xs text-[#C9C1DC]"
              >
                <Sparkles className="h-4 w-4 shrink-0 animate-pulse text-[#A288D9]" />
                <span>{autoMapStatus}</span>
              </div>
            )}

            {!loading && visibleAutoMapError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-xl border border-[#E3C578]/30 bg-[#100E1B] px-4 py-3 text-xs text-[#E3C578]"
              >
                <span>{visibleAutoMapError}</span>
                <button
                  type="button"
                  onClick={() => setDismissedAutoMapError(autoMapError)}
                  aria-label="Dismiss mapping notice"
                  className="rounded p-1 text-[#9D94B4] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
                onBack={closeEpisodeDetail}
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
                    onToggleLikeSeries={player.toggleLikeSeries}
                    onOpenEpisode={openEpisodeDetail}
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
                    onOpenEpisode={openEpisodeDetail}
                    onSelectSeries={handleSelectSeries}
                    onBrowseSeries={handleBrowseSeries}
                    onBrowseHome={handleBrowseHome}
                  />
                ) : (
                  <LatestEpisodesView
                    catalog={catalog}
                    recentEpisodes={homeRecentEpisodes}
                    usingFreeFeeds={usingFreeFeeds}
                    refreshing={refreshing}
                    searchQuery={searchQuery}
                    selectedCategory={selectedCategory}
                    selectedSeries={selectedSeries}
                    typeFilter={typeFilter}
                    cutFilter={cutFilter}
                    activeEpisodeId={player.activeEpisode?.id ?? null}
                    activeCutKind={player.activeCutKind}
                    isPlaying={player.isPlaying}
                    progressMap={player.progressMap}
                    onSearchChange={setSearchQuery}
                    onCategoryChange={setSelectedCategory}
                    onSeriesChange={setSelectedSeries}
                    onTypeFilterChange={setTypeFilter}
                    onCutFilterChange={setCutFilter}
                    onOpenFeeds={handleOpenFeedsModal}
                    onRefresh={refreshCatalog}
                    onPlayCut={handlePlayFromHome}
                    onRestartCut={handleRestartFromHome}
                    onMarkFinished={player.markEpisodeCutFinished}
                    onDismissProgress={player.dismissEpisodeProgress}
                    onSelectSeries={handleSelectSeries}
                    onOpenEpisode={openEpisodeDetail}
                  />
                )}
              </>
            )}
          </>
        )}
      </main>

      {configured && (
        <FeedSetupModal
          isOpen={feedsModalOpen}
          usingFreeFeeds={usingFreeFeeds}
          savedPaidFeeds={savedPaidFeeds}
          canClose={true}
          onClose={handleCloseFeedsModal}
          onSavePaidFeeds={handleSavePaidFeeds}
          onSwitchToFree={handleSwitchToFree}
          onSwitchToPaid={handleSwitchToPaid}
          onClearPaidFeeds={clearPaidFeedsConfig}
        />
      )}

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

      {/* Non-interactive Bedside Dim overlay (avoids CSS filter on ancestor breaking position: fixed) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-[60] bg-[#040308]/35 transition-opacity duration-300 ${
          bedsideDim ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}
