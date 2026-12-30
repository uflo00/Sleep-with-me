import { useCallback, useMemo, useState } from 'react';
import { CloudOff, RefreshCw, Settings } from 'lucide-react';
import {
  EMPTY_SERIES_PATH,
  type CutKind,
  type NavTab,
  type UnifiedEpisode,
} from './types/podcast';
import { useCatalogContext } from './context/CatalogContext';
import { useOfflineLibraryContext } from './context/OfflineLibraryContext';
import { usePlayerClock, usePlayerState } from './context/PlayerContext';
import { useAppRouting } from './hooks/useAppRouting';
import { usePodcastFeeds } from './hooks/usePodcastFeeds';
import { usePwaInstall } from './hooks/usePwaInstall';
import { computeContinueSeriesItems } from './lib/continueSeries';
import { makeSeriesScopeKey } from './lib/episodeProgress';
import type { FeedConfig } from './lib/feedConfig';
import { episodeHasBothFullAndStory, resolveDownloadCut } from './lib/offlinePlanner';
import { ContinueSeriesView } from './components/ContinueSeriesView';
import { DownloadsView } from './components/DownloadsView';
import { EpisodeDetailView } from './components/EpisodeDetailView';
import { FeedsDirectoryView } from './components/FeedsDirectoryView';
import { InstallAppModal } from './components/InstallAppModal';
import { LatestEpisodesView } from './components/LatestEpisodesView';
import {
  OfflineDownloadSheet,
  type OfflineSheetTarget,
} from './components/OfflineDownloadSheet';
import { PlayerDock } from './components/PlayerDock';
import { SeriesDirectory } from './components/SeriesDirectory';
import { SeriesRssSplitButton } from './components/SeriesRssSplitButton';
import { SettingsModal } from './components/SettingsModal';
import { TopNav } from './components/TopNav';

/**
 * Isolated subscriber to PlayerClockContext so high-frequency `timeupdate` ticks
 * only re-render the floating PlayerDock and never the surrounding views.
 */
function ConnectedPlayerDock() {
  const player = usePlayerState();
  const clock = usePlayerClock();

  return (
    <PlayerDock
      episode={player.activeEpisode}
      cut={player.activeCut}
      cutKind={player.activeCutKind}
      isPlaying={player.isPlaying}
      isBuffering={clock.isBuffering}
      isPlayingOffline={player.isPlayingOffline}
      audioError={player.audioError}
      currentTime={clock.currentTime}
      duration={clock.duration}
      playbackRate={player.playbackRate}
      sleepTimerMode={player.sleepTimerMode}
      sleepRemainingSec={clock.sleepRemainingSec}
      autoPlay={player.autoPlay}
      nextAutoPlay={player.nextAutoPlay}
      isEpisodeDone={player.isEpisodeDone}
      nextSameType={player.nextSameType}
      onTogglePlayPause={player.togglePlayPause}
      onSeek={player.seekTo}
      onSkip={player.skipBy}
      onSwitchCut={player.playEpisodeCut}
      onChangeRate={player.setPlaybackRate}
      onChangeSleepTimer={player.setSleepTimerMode}
      onToggleAutoPlay={player.toggleAutoPlay}
      onPlayNext={player.playNextAutoPlay}
      onPlayNextSameType={player.playNextSameType}
    />
  );
}

interface ContinueTabSectionProps {
  onPlayCut: (ep: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut: (ep: UnifiedEpisode, cut: CutKind) => void;
  onOpenEpisode: (ep: UnifiedEpisode) => void;
  onSelectSeries: (seriesName: string, subSeries?: string | null, season?: string | null) => void;
  onBrowseSeries: () => void;
  onBrowseHome: () => void;
  onRequestEpisodeDownload: (ep: UnifiedEpisode) => void;
  onManageEpisodeDownloads: (ep: UnifiedEpisode) => void;
}

/**
 * Isolated Continue-tab connector: subscribes to PlayerClockContext ONLY while
 * the Continue tab is mounted so catalog aggregation never runs on audio ticks elsewhere.
 */
function ContinueTabSection({
  onPlayCut,
  onRestartCut,
  onOpenEpisode,
  onSelectSeries,
  onBrowseSeries,
  onBrowseHome,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
}: ContinueTabSectionProps) {
  const { episodes } = useCatalogContext();
  const offline = useOfflineLibraryContext();
  const player = usePlayerState();
  const clock = usePlayerClock();
  const livePositionSec = Math.floor(clock.currentTime);

  const items = useMemo(
    () =>
      computeContinueSeriesItems(
        episodes,
        player.progressMap,
        player.dismissedUpNext,
        {
          activeEpisodeId: player.activeEpisode?.id ?? null,
          activeCutKind: player.activeCutKind,
          isPlaying: player.isPlaying,
          currentTime: livePositionSec,
          duration: clock.duration,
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
      livePositionSec,
      clock.duration,
    ]
  );

  return (
    <ContinueSeriesView
      items={items}
      activeEpisodeId={player.activeEpisode?.id ?? null}
      activeCutKind={player.activeCutKind}
      isPlaying={player.isPlaying}
      downloadedMap={offline.downloadedMap}
      jobs={offline.jobs}
      onPlayCut={onPlayCut}
      onRestartCut={onRestartCut}
      onMarkFinished={player.markEpisodeCutFinished}
      onDismissProgress={player.dismissEpisodeProgress}
      onRemoveSeries={player.removeSeriesFromContinue}
      onToggleLikeSeries={player.toggleLikeSeries}
      onOpenEpisode={onOpenEpisode}
      onSelectSeries={onSelectSeries}
      onBrowseSeries={onBrowseSeries}
      onBrowseHome={onBrowseHome}
      onRequestEpisodeDownload={onRequestEpisodeDownload}
      onManageEpisodeDownloads={onManageEpisodeDownloads}
      onCancelDownload={offline.cancelDownload}
    />
  );
}

export default function App() {
  const {
    savedPaidFeeds,
    configured,
    usingFreeFeeds,
    catalog,
    episodes,
    catalogEpisodesById,
    homeRecentEpisodes,
    loading,
    loadingStatus,
    refreshing,
    error,
    refreshCatalog,
    savePaidFeedsConfig,
    switchToFreeFeeds,
    switchToPaidFeeds,
    clearPaidFeedsConfig,
  } = useCatalogContext();

  const offline = useOfflineLibraryContext();
  const player = usePlayerState();

  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [offlineSheetTarget, setOfflineSheetTarget] = useState<OfflineSheetTarget | null>(null);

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
    setSelectedSeries,
    seriesPath,
    setSeriesPath,
    openEpisodeDetail,
    closeEpisodeDetail,
    openSeriesInCatalog,
    selectTab,
  } = routing;

  const detailEpisode = useMemo(() => {
    if (!detailEpisodeId) return null;
    return player.allPlayableEpisodes.find((e) => e.id === detailEpisodeId) ?? null;
  }, [detailEpisodeId, player.allPlayableEpisodes]);

  const homePlaySource = activeTab === 'home' ? 'recent' : 'series';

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

  const handleRequestEpisodeDownload = useCallback(
    (ep: UnifiedEpisode) => {
      if (!offline.preferences.hasChosenPreference && episodeHasBothFullAndStory(ep)) {
        setOfflineSheetTarget({ kind: 'episode', episode: ep, isFirstTimePrompt: true });
        return;
      }
      const resolved = resolveDownloadCut(
        ep,
        offline.preferences.preferredCut,
        offline.preferences.hasChosenPreference ? offline.preferences.fallbackToOtherCut : true
      );
      if (resolved) {
        offline.downloadCut(ep, resolved.cut);
      } else {
        setOfflineSheetTarget({ kind: 'episode', episode: ep });
      }
    },
    [offline.preferences, offline.downloadCut]
  );

  const handleManageEpisodeDownloads = useCallback((ep: UnifiedEpisode) => {
    setOfflineSheetTarget({ kind: 'episode', episode: ep });
  }, []);

  const handleRequestBulkDownload = useCallback(
    (
      scopeKind: 'season' | 'series',
      scopeLabel: string,
      scopeEpisodes: UnifiedEpisode[]
    ) => {
      setOfflineSheetTarget({
        kind: 'bulk',
        scopeKind,
        scopeLabel,
        episodes: scopeEpisodes,
      });
    },
    []
  );

  const handleCloseOfflineSheet = useCallback(() => {
    setOfflineSheetTarget(null);
  }, []);

  const handleSelectSeries = useCallback(
    (seriesName: string, subSeries?: string | null, season?: string | null) => {
      const matched = catalog?.series.find((s) => s.name === seriesName);
      if (matched) {
        setSearchQuery('');
        openSeriesInCatalog(matched.name, subSeries, season);
      } else {
        setSeriesPath(EMPTY_SERIES_PATH);
        setSearchQuery(seriesName);
        selectTab('series');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [catalog, openSeriesInCatalog, selectTab, setSearchQuery, setSeriesPath]
  );

  const handleSelectNavTab = useCallback(
    (tab: NavTab) => {
      if (tab === 'series' && activeTab === 'series') {
        setSeriesPath(EMPTY_SERIES_PATH);
        setSearchQuery('');
      }
      if (tab !== 'home') {
        setSelectedSeries(null);
      }
      selectTab(tab);
    },
    [activeTab, selectTab, setSearchQuery, setSelectedSeries, setSeriesPath]
  );

  const handleOpenSettingsModal = useCallback(() => setSettingsModalOpen(true), []);
  const handleCloseSettingsModal = useCallback(() => setSettingsModalOpen(false), []);

  const handleSavePaidFeeds = useCallback(
    (next: FeedConfig) => {
      savePaidFeedsConfig(next);
      setSettingsModalOpen(false);
    },
    [savePaidFeedsConfig]
  );

  const handleSwitchToFree = useCallback(() => {
    switchToFreeFeeds();
    setSettingsModalOpen(false);
  }, [switchToFreeFeeds]);

  const handleSwitchToPaid = useCallback(() => {
    switchToPaidFeeds();
    setSettingsModalOpen(false);
  }, [switchToPaidFeeds]);

  const handleBrowseSeries = useCallback(() => selectTab('series'), [selectTab]);
  const handleBrowseHome = useCallback(() => selectTab('home'), [selectTab]);
  const handleOpenDownloads = useCallback(() => selectTab('downloads'), [selectTab]);
  const handleOpenFeeds = useCallback(() => selectTab('feeds'), [selectTab]);

  const podcastFeeds = usePodcastFeeds(episodes);

  const renderSeriesRssAction = useCallback(
    (seriesName: string, subSeriesName: string | null) => (
      <SeriesRssSplitButton
        seriesName={seriesName}
        subSeriesName={subSeriesName}
        manifest={podcastFeeds.manifest}
        usingFreeFeeds={usingFreeFeeds}
        savedPaidFeeds={savedPaidFeeds}
        detectedPrefixes={podcastFeeds.detectedPrefixes}
        preferredApp={podcastFeeds.preferredApp}
        orderedApps={podcastFeeds.orderedApps}
        onSelectApp={podcastFeeds.setPreferredApp}
        onOpenFeedsDirectory={handleOpenFeeds}
      />
    ),
    [
      podcastFeeds.manifest,
      usingFreeFeeds,
      savedPaidFeeds,
      podcastFeeds.detectedPrefixes,
      podcastFeeds.preferredApp,
      podcastFeeds.orderedApps,
      podcastFeeds.setPreferredApp,
      handleOpenFeeds,
    ]
  );

  const showDownloadsDirectly = activeTab === 'downloads' && !detailEpisode;
  const showFeedsDirectly = activeTab === 'feeds' && !detailEpisode;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <TopNav
        activeTab={activeTab}
        onSelectTab={handleSelectNavTab}
        onOpenSettings={handleOpenSettingsModal}
        canInstallApp={pwaInstall.showInstallAction}
        onInstallApp={handleInstallApp}
        downloadedEpisodeCount={offline.downloadedEpisodeCount}
        activeDownloadCount={offline.activeJobsList.length}
      />

      <main className="vt-main mx-auto max-w-6xl space-y-8 px-4 pb-32 pt-6 sm:px-6">
        {/* Global calm offline notice (hidden on Downloads tab which has its own status banner) */}
        {!offline.isOnline && activeTab !== 'downloads' && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-offline/30 bg-surface px-4 py-2.5 text-xs text-[#CBE3F4]"
          >
            <div className="flex items-center gap-2">
              <CloudOff className="h-4 w-4 shrink-0 text-offline" aria-hidden="true" />
              <span>
                Offline mode
                {offline.downloadedEpisodeCount > 0
                  ? ` · ${offline.downloadedEpisodeCount} downloaded episode${offline.downloadedEpisodeCount === 1 ? '' : 's'} ready`
                  : ' · No episodes downloaded yet'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleOpenDownloads}
              className="inline-flex min-h-[32px] items-center rounded-lg border border-offline/35 bg-offline/14 px-3 py-1 text-xs font-medium text-offline-soft hover:border-offline/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offline"
            >
              View Downloads
            </button>
          </div>
        )}

        {showDownloadsDirectly ? (
          <DownloadsView
            isOnline={offline.isOnline}
            downloadedMap={offline.downloadedMap}
            downloadedMetaList={offline.downloadedMetaList}
            downloadedEpisodeCount={offline.downloadedEpisodeCount}
            totalDownloadedBytes={offline.totalDownloadedBytes}
            activeJobsList={offline.activeJobsList}
            failedJobsList={offline.failedJobsList}
            preferences={offline.preferences}
            storageEstimate={offline.storageEstimate}
            catalogEpisodesById={catalogEpisodesById}
            progressMap={player.progressMap}
            activeEpisodeId={player.activeEpisode?.id ?? null}
            activeCutKind={player.activeCutKind}
            isPlaying={player.isPlaying}
            canInstallApp={pwaInstall.showInstallAction}
            isIos={pwaInstall.isIos}
            onInstallApp={handleInstallApp}
            onUpdatePreferences={offline.updatePreferences}
            onPlayCut={handlePlayFromSeries}
            onCancelDownload={offline.cancelDownload}
            onCancelAllDownloads={offline.cancelAllDownloads}
            onDismissJobError={offline.dismissJobError}
            onClearFailedJobs={offline.clearFailedJobs}
            onRemoveDownload={offline.removeDownload}
            onRemoveDownloadKeys={offline.removeDownloadKeys}
            onClearAllDownloads={offline.clearAllDownloads}
            onOpenEpisode={openEpisodeDetail}
            onSelectSeries={handleSelectSeries}
            onBrowseSeries={handleBrowseSeries}
            onBrowseHome={handleBrowseHome}
          />
        ) : showFeedsDirectly ? (
          <FeedsDirectoryView
            manifest={podcastFeeds.manifest}
            manifestLoading={podcastFeeds.manifestLoading}
            usingFreeFeeds={usingFreeFeeds}
            savedPaidFeeds={savedPaidFeeds}
            detectedPrefixes={podcastFeeds.detectedPrefixes}
            likedSeries={player.likedSeries}
            preferredApp={podcastFeeds.preferredApp}
            orderedApps={podcastFeeds.orderedApps}
            onSelectApp={podcastFeeds.setPreferredApp}
            onSavePaidFeeds={savePaidFeedsConfig}
            onBackToCatalog={handleBrowseSeries}
            onOpenSettings={handleOpenSettingsModal}
          />
        ) : detailEpisode ? (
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
            downloadedMap={offline.downloadedMap}
            jobs={offline.jobs}
            onPlayCut={handlePlayFromHome}
            onRestartCut={handleRestartFromHome}
            onMarkFinished={player.markEpisodeCutFinished}
            onDismissProgress={player.dismissEpisodeProgress}
            onToggleLikeSeries={player.toggleLikeSeries}
            onDownloadCut={offline.downloadCut}
            onCancelDownload={offline.cancelDownload}
            onRemoveDownload={offline.removeDownload}
            onBack={closeEpisodeDetail}
            onNavigateSeries={handleSelectSeries}
          />
        ) : !configured ? (
          <SettingsModal
            isOpen={true}
            usingFreeFeeds={usingFreeFeeds}
            savedPaidFeeds={savedPaidFeeds}
            canClose={false}
            onClose={handleCloseSettingsModal}
            onSavePaidFeeds={handleSavePaidFeeds}
            onSwitchToFree={handleSwitchToFree}
            onSwitchToPaid={handleSwitchToPaid}
            onClearPaidFeeds={clearPaidFeedsConfig}
            onOpenFeedsDirectory={handleOpenFeeds}
          />
        ) : (
          <>
            {loading && (
              <div role="status" aria-live="polite" className="space-y-4">
                <p className="text-xs text-ink-muted">{loadingStatus}</p>
                <div className="h-56 animate-pulse rounded-2xl border border-border-tint/10 bg-surface" />
                <div className="h-14 animate-pulse rounded-xl border border-border-tint/10 bg-surface" />
                <div className="space-y-3">
                  {[0, 1, 2, 3, 4].map((idx) => (
                    <div
                      key={idx}
                      className="h-24 animate-pulse rounded-xl border border-border-tint/10 bg-surface"
                    />
                  ))}
                </div>
              </div>
            )}

            {!loading && error && (
              <div
                role="alert"
                className="rounded-2xl border border-gold/25 bg-surface p-6 text-center"
              >
                <p className="text-base font-medium text-ink">
                  Could not load the Sleep With Me feeds
                </p>
                <p className="mt-1 text-sm text-ink-muted">{error}</p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                  {offline.downloadedEpisodeCount > 0 && (
                    <button
                      type="button"
                      onClick={handleOpenDownloads}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-offline px-5 py-2.5 text-sm font-semibold text-[#07101A] hover:bg-offline-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                    >
                      <CloudOff className="h-4 w-4" />
                      <span>Open Downloads ({offline.downloadedEpisodeCount})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={refreshCatalog}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-medium text-[#090711] hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Try Again</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenSettingsModal}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border-tint/15 bg-canvas px-4 py-2.5 text-sm font-medium text-ink hover:border-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Settings className="h-4 w-4" />
                    <span>Settings</span>
                  </button>
                </div>
              </div>
            )}

            {!loading && catalog && (
              <>
                {activeTab === 'series' ? (
                  <SeriesDirectory
                    categories={catalog.categories}
                    series={catalog.series}
                    episodes={episodes}
                    path={seriesPath}
                    onChangePath={setSeriesPath}
                    searchQuery={searchQuery}
                    onSearchChange={setSearchQuery}
                    activeEpisodeId={player.activeEpisode?.id ?? null}
                    activeCutKind={player.activeCutKind}
                    isPlaying={player.isPlaying}
                    likedSeries={player.likedSeries}
                    progressMap={player.progressMap}
                    downloadedMap={offline.downloadedMap}
                    jobs={offline.jobs}
                    onPlayCut={handlePlayFromSeries}
                    onRestartCut={handleRestartFromSeries}
                    onMarkFinished={player.markEpisodeCutFinished}
                    onDismissProgress={player.dismissEpisodeProgress}
                    onSelectSeries={handleSelectSeries}
                    onToggleLikeSeries={player.toggleLikeSeries}
                    onOpenEpisode={openEpisodeDetail}
                    onRequestBulkDownload={handleRequestBulkDownload}
                    onRequestEpisodeDownload={handleRequestEpisodeDownload}
                    onManageEpisodeDownloads={handleManageEpisodeDownloads}
                    onCancelDownload={offline.cancelDownload}
                    onOpenFeedsDirectory={handleOpenFeeds}
                    renderSeriesRssAction={renderSeriesRssAction}
                  />
                ) : activeTab === 'continue' ? (
                  <ContinueTabSection
                    onPlayCut={handlePlayFromSeries}
                    onRestartCut={handleRestartFromSeries}
                    onOpenEpisode={openEpisodeDetail}
                    onSelectSeries={handleSelectSeries}
                    onBrowseSeries={handleBrowseSeries}
                    onBrowseHome={handleBrowseHome}
                    onRequestEpisodeDownload={handleRequestEpisodeDownload}
                    onManageEpisodeDownloads={handleManageEpisodeDownloads}
                  />
                ) : (
                  <LatestEpisodesView
                    recentEpisodes={homeRecentEpisodes}
                    refreshing={refreshing}
                    activeEpisodeId={player.activeEpisode?.id ?? null}
                    activeCutKind={player.activeCutKind}
                    isPlaying={player.isPlaying}
                    progressMap={player.progressMap}
                    downloadedMap={offline.downloadedMap}
                    jobs={offline.jobs}
                    onRefresh={refreshCatalog}
                    onPlayCut={handlePlayFromHome}
                    onRestartCut={handleRestartFromHome}
                    onMarkFinished={player.markEpisodeCutFinished}
                    onDismissProgress={player.dismissEpisodeProgress}
                    onSelectSeries={handleSelectSeries}
                    onOpenEpisode={openEpisodeDetail}
                    onRequestEpisodeDownload={handleRequestEpisodeDownload}
                    onManageEpisodeDownloads={handleManageEpisodeDownloads}
                    onCancelDownload={offline.cancelDownload}
                  />
                )}
              </>
            )}
          </>
        )}
      </main>

      {configured && (
        <SettingsModal
          isOpen={settingsModalOpen}
          usingFreeFeeds={usingFreeFeeds}
          savedPaidFeeds={savedPaidFeeds}
          canClose={true}
          onClose={handleCloseSettingsModal}
          onSavePaidFeeds={handleSavePaidFeeds}
          onSwitchToFree={handleSwitchToFree}
          onSwitchToPaid={handleSwitchToPaid}
          onClearPaidFeeds={clearPaidFeedsConfig}
          onOpenFeedsDirectory={handleOpenFeeds}
        />
      )}

      <OfflineDownloadSheet
        target={offlineSheetTarget}
        onClose={handleCloseOfflineSheet}
        downloadedMap={offline.downloadedMap}
        jobs={offline.jobs}
        progressMap={player.progressMap}
        preferences={offline.preferences}
        storageEstimate={offline.storageEstimate}
        onUpdatePreferences={offline.updatePreferences}
        onDownloadCut={offline.downloadCut}
        onEnqueueBatch={offline.enqueueBatch}
        onCancelDownload={offline.cancelDownload}
        onCancelDownloadKeys={offline.cancelDownloadKeys}
        onRemoveDownload={offline.removeDownload}
        onRemoveDownloadKeys={offline.removeDownloadKeys}
      />

      <InstallAppModal
        isOpen={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
        isIosNonSafari={pwaInstall.isIosNonSafari}
        savedPaidFeeds={savedPaidFeeds}
      />

      <ConnectedPlayerDock />
    </div>
  );
}
