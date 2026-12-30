import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  EMPTY_SERIES_PATH,
  type CutKind,
  type DownloadJobState,
  type OfflineDownloadMeta,
  type ProgressEntry,
  type SeriesCategoryId,
  type SeriesCategorySummary,
  type SeriesHierarchyPath,
  type SeriesSummary,
  type UnifiedEpisode,
} from '../types/podcast';
import {
  computeScopeListenStats,
  getEffectiveReleaseTimestamp,
  getEpisodeListenCount,
  getEpisodeProgressSummary,
  makeSeriesScopeKey,
  sortSeriesEpisodesChronologically,
  type ScopeListenStats,
} from '../lib/episodeProgress';
import { computeOfflineScopeStats, makeOfflineKey } from '../lib/offlinePlanner';
import { OTHER_SEASON_SENTINEL } from '../lib/routing';
import { CatalogSeasonList, type SeasonGroup } from './CatalogSeasonList';
import { SeriesEpisodeItem } from './SeriesEpisodeItem';
import { CategoryBrowseView } from './series/CategoryBrowseView';
import { SeriesCardsGrid, SubSeriesCardsGrid } from './series/SeriesCardGrid';
import { SeriesHeading } from './series/SeriesHeading';
import { SeriesNavBar, type DirectoryLevel } from './series/SeriesNavBar';

interface SeriesDirectoryProps {
  categories: SeriesCategorySummary[];
  series: SeriesSummary[];
  episodes: UnifiedEpisode[];
  path: SeriesHierarchyPath;
  onChangePath: (next: SeriesHierarchyPath) => void;
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  likedSeries: Record<string, number>;
  progressMap: Record<string, ProgressEntry>;
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress?: (episodeId: string, cut: CutKind) => void;
  onSelectSeries?: (seriesName: string) => void;
  onToggleLikeSeries: (seriesName: string, subSeriesName?: string | null) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
  onRequestBulkDownload?: (
    scopeKind: 'season' | 'series',
    scopeLabel: string,
    episodes: UnifiedEpisode[]
  ) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
  onOpenFeedsDirectory?: () => void;
  renderSeriesRssAction?: (seriesName: string, subSeriesName: string | null) => ReactNode;
}

const PAGE_SIZE = 45;

function formatListenProgressSummary(stats: ScopeListenStats | null): string {
  if (!stats || !stats.hasActivity) return '';
  if (stats.isAllListened) {
    return `✓ All ${stats.total} listened`;
  }
  return `${stats.listenedCount}/${stats.total} listened`;
}

export function SeriesDirectory({
  categories,
  series,
  episodes,
  path,
  onChangePath,
  searchQuery = '',
  onSearchChange,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  likedSeries,
  progressMap,
  downloadedMap = {},
  jobs = {},
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onSelectSeries,
  onToggleLikeSeries,
  onOpenEpisode,
  onRequestBulkDownload,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
  onOpenFeedsDirectory,
  renderSeriesRssAction,
}: SeriesDirectoryProps) {
  const scopeMemoryKey = `${path.categoryId ?? ''}::${path.seriesName ?? ''}::${path.subSeriesName ?? ''}`;
  const expandedSeasonsMemoryRef = useRef(new Map<string, Set<string>>());

  const [sortMode, setSortMode] = useState<'chronological' | 'newest'>('chronological');
  const [hideListened, setHideListened] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [searchVisibleCount, setSearchVisibleCount] = useState(PAGE_SIZE);
  const [expandedSeasons, setExpandedSeasons] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (path.seasonName) initial.add(path.seasonName);
    return initial;
  });

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === path.categoryId) ?? null,
    [categories, path.categoryId]
  );

  const selectedSeriesObj = useMemo(
    () => series.find((s) => s.name === path.seriesName) ?? null,
    [series, path.seriesName]
  );

  const selectedSubSeriesObj = useMemo(() => {
    if (!selectedSeriesObj || !path.subSeriesName) return null;
    return selectedSeriesObj.subSeries.find((sub) => sub.name === path.subSeriesName) ?? null;
  }, [selectedSeriesObj, path.subSeriesName]);

  const activeSeasons = useMemo(() => {
    if (selectedSubSeriesObj) return selectedSubSeriesObj.seasons;
    if (selectedSeriesObj) return selectedSeriesObj.seasons;
    return [];
  }, [selectedSeriesObj, selectedSubSeriesObj]);

  const currentLevel: DirectoryLevel = useMemo(() => {
    if (!selectedCategory) return 'categories';
    if (path.showAllEpisodes) return 'episodes';
    if (!selectedSeriesObj) return 'series';
    if (selectedSeriesObj.subSeries.length >= 2 && !selectedSubSeriesObj) return 'subSeries';
    if (activeSeasons.length >= 2) return 'seasons';
    return 'episodes';
  }, [
    selectedCategory,
    selectedSeriesObj,
    selectedSubSeriesObj,
    activeSeasons.length,
    path.showAllEpisodes,
  ]);

  useEffect(() => {
    const remembered = expandedSeasonsMemoryRef.current.get(scopeMemoryKey);
    const next = new Set<string>(remembered ?? []);
    if (path.seasonName) next.add(path.seasonName);
    setExpandedSeasons(next);
    setHideListened(false);
  }, [scopeMemoryKey, path.seasonName]);

  const listenStatsByScope = useMemo(() => {
    const epsBySeries = new Map<string, UnifiedEpisode[]>();
    const epsBySubSeries = new Map<string, UnifiedEpisode[]>();

    for (const ep of episodes) {
      const sList = epsBySeries.get(ep.series);
      if (sList) sList.push(ep);
      else epsBySeries.set(ep.series, [ep]);

      if (ep.subSeries) {
        const subKey = `${ep.series}::${ep.subSeries}`;
        const subList = epsBySubSeries.get(subKey);
        if (subList) subList.push(ep);
        else epsBySubSeries.set(subKey, [ep]);
      }
    }

    const bySeries = new Map<string, ScopeListenStats>();
    for (const [seriesName, list] of epsBySeries.entries()) {
      bySeries.set(
        seriesName,
        computeScopeListenStats(list, progressMap, activeEpisodeId, activeCutKind)
      );
    }

    const bySubSeries = new Map<string, ScopeListenStats>();
    for (const [subKey, list] of epsBySubSeries.entries()) {
      bySubSeries.set(
        subKey,
        computeScopeListenStats(list, progressMap, activeEpisodeId, activeCutKind)
      );
    }

    return { bySeries, bySubSeries };
  }, [episodes, progressMap, activeEpisodeId, activeCutKind]);

  const activeScopeListenStats: ScopeListenStats | null = useMemo(() => {
    if (selectedSeriesObj && selectedSubSeriesObj) {
      return (
        listenStatsByScope.bySubSeries.get(
          `${selectedSeriesObj.name}::${selectedSubSeriesObj.name}`
        ) ?? null
      );
    }
    if (selectedSeriesObj) {
      return listenStatsByScope.bySeries.get(selectedSeriesObj.name) ?? null;
    }
    return null;
  }, [selectedSeriesObj, selectedSubSeriesObj, listenStatsByScope]);

  const offlineCountsByScope = useMemo(() => {
    const bySeries = new Map<string, number>();
    const bySubSeries = new Map<string, number>();

    for (const ep of episodes) {
      const hasDownload =
        Boolean(downloadedMap[makeOfflineKey(ep.id, 'full')]) ||
        Boolean(downloadedMap[makeOfflineKey(ep.id, 'story')]) ||
        Boolean(downloadedMap[makeOfflineKey(ep.id, 'original')]);
      if (!hasDownload) continue;

      bySeries.set(ep.series, (bySeries.get(ep.series) ?? 0) + 1);
      if (ep.subSeries) {
        const subKey = `${ep.series}::${ep.subSeries}`;
        bySubSeries.set(subKey, (bySubSeries.get(subKey) ?? 0) + 1);
      }
    }

    return { bySeries, bySubSeries };
  }, [episodes, downloadedMap]);

  const activeScopeEpisodes = useMemo(() => {
    if (!selectedCategory || !selectedSeriesObj) return [];
    const filtered = episodes.filter((ep) => {
      if (ep.category !== selectedCategory.id) return false;
      if (ep.series !== selectedSeriesObj.name) return false;
      if (selectedSubSeriesObj && ep.subSeries !== selectedSubSeriesObj.name) return false;
      return true;
    });
    return sortSeriesEpisodesChronologically(filtered);
  }, [episodes, selectedCategory, selectedSeriesObj, selectedSubSeriesObj]);

  const activeScopeOfflineStats = useMemo(
    () => computeOfflineScopeStats(activeScopeEpisodes, downloadedMap, jobs),
    [activeScopeEpisodes, downloadedMap, jobs]
  );

  const seasonGroups = useMemo<SeasonGroup[]>(() => {
    if (currentLevel !== 'seasons' || !selectedCategory || !selectedSeriesObj) return [];

    const scopeEps = episodes.filter((ep) => {
      if (ep.category !== selectedCategory.id) return false;
      if (ep.series !== selectedSeriesObj.name) return false;
      if (selectedSubSeriesObj && ep.subSeries !== selectedSubSeriesObj.name) return false;
      return true;
    });

    const byKey = new Map<string, UnifiedEpisode[]>();
    for (const ep of scopeEps) {
      const key = ep.season ?? OTHER_SEASON_SENTINEL;
      const list = byKey.get(key);
      if (list) list.push(ep);
      else byKey.set(key, [ep]);
    }

    const orderedSeasons =
      sortMode === 'newest' ? [...activeSeasons].reverse() : activeSeasons;
    const groups: SeasonGroup[] = [];

    const pushGroup = (key: string, label: string, latestTs: number) => {
      const raw = byKey.get(key);
      if (!raw || raw.length === 0) return;
      const sorted =
        sortMode === 'newest'
          ? [...raw].sort(
              (a, b) =>
                getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a) ||
                b.timestamp - a.timestamp
            )
          : sortSeriesEpisodesChronologically(raw);

      const listenStats = computeScopeListenStats(
        sorted,
        progressMap,
        activeEpisodeId,
        activeCutKind
      );

      const visibleEpisodes = hideListened
        ? sorted.filter((ep) => {
            const sum = getEpisodeProgressSummary(ep, progressMap, activeEpisodeId, activeCutKind);
            if (sum?.inProgress) return true;
            return getEpisodeListenCount(ep, progressMap) === 0;
          })
        : sorted;

      groups.push({
        key,
        label,
        episodes: sorted,
        visibleEpisodes,
        latestTimestamp: latestTs,
        listenStats,
      });
    };

    for (const season of orderedSeasons) {
      pushGroup(season.name, season.name, season.latestTimestamp);
    }
    pushGroup(OTHER_SEASON_SENTINEL, 'Specials & Other', 0);

    return groups;
  }, [
    currentLevel,
    selectedCategory,
    selectedSeriesObj,
    selectedSubSeriesObj,
    episodes,
    activeSeasons,
    sortMode,
    progressMap,
    activeEpisodeId,
    activeCutKind,
    hideListened,
  ]);

  const levelEpisodes = useMemo(() => {
    if (currentLevel !== 'episodes' || !selectedCategory) return [];

    const filtered = episodes.filter((ep) => {
      if (ep.category !== selectedCategory.id) return false;
      if (selectedSeriesObj && ep.series !== selectedSeriesObj.name) return false;
      if (selectedSubSeriesObj && ep.subSeries !== selectedSubSeriesObj.name) return false;
      if (hideListened) {
        const sum = getEpisodeProgressSummary(ep, progressMap, activeEpisodeId, activeCutKind);
        if (!sum?.inProgress && getEpisodeListenCount(ep, progressMap) > 0) {
          return false;
        }
      }
      return true;
    });

    if (sortMode === 'newest') {
      return [...filtered].sort(
        (a, b) => getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a)
      );
    }
    if (!selectedSeriesObj) {
      return [...filtered].sort((a, b) => a.timestamp - b.timestamp);
    }
    return sortSeriesEpisodesChronologically(filtered);
  }, [
    currentLevel,
    episodes,
    selectedCategory,
    selectedSeriesObj,
    selectedSubSeriesObj,
    sortMode,
    hideListened,
    progressMap,
    activeEpisodeId,
    activeCutKind,
  ]);

  const navigate = (next: SeriesHierarchyPath, defaultSort?: 'chronological' | 'newest') => {
    setVisibleCount(PAGE_SIZE);
    if (defaultSort) setSortMode(defaultSort);
    onChangePath(next);
  };

  const handleBack = () => {
    if (path.showAllEpisodes) {
      navigate({ ...path, showAllEpisodes: false });
      return;
    }
    if (path.subSeriesName) {
      navigate({ ...path, subSeriesName: null, seasonName: null });
      return;
    }
    if (path.seriesName) {
      navigate({ ...path, seriesName: null, seasonName: null });
      return;
    }
    if (path.categoryId) {
      navigate(EMPTY_SERIES_PATH);
    }
  };

  const backLabel = useMemo(() => {
    if (path.showAllEpisodes) {
      return (
        selectedSubSeriesObj?.name ??
        selectedSeriesObj?.name ??
        selectedCategory?.label ??
        'Catalog'
      );
    }
    if (path.subSeriesName && selectedSeriesObj) return selectedSeriesObj.name;
    if (path.seriesName && selectedCategory) return selectedCategory.label;
    return 'Catalog';
  }, [
    path.showAllEpisodes,
    path.subSeriesName,
    path.seriesName,
    selectedSubSeriesObj,
    selectedSeriesObj,
    selectedCategory,
  ]);

  const toggleSeasonZippy = (seasonKey: string) => {
    setExpandedSeasons((prev) => {
      const next = new Set(prev);
      if (next.has(seasonKey)) next.delete(seasonKey);
      else next.add(seasonKey);
      expandedSeasonsMemoryRef.current.set(scopeMemoryKey, next);
      return next;
    });
  };

  const allSeasonsExpanded =
    seasonGroups.length > 0 && seasonGroups.every((g) => expandedSeasons.has(g.key));

  const toggleExpandAllSeasons = () => {
    const next = allSeasonsExpanded ? new Set<string>() : new Set(seasonGroups.map((g) => g.key));
    expandedSeasonsMemoryRef.current.set(scopeMemoryKey, next);
    setExpandedSeasons(next);
  };

  const headingInfo = useMemo(() => {
    if (!selectedCategory) {
      return {
        title: 'Catalog',
        subtitle: `${episodes.length.toLocaleString()} episodes across ${series.length} series`,
      };
    }
    if (currentLevel === 'series') {
      return {
        title: selectedCategory.label,
        subtitle: `${selectedCategory.seriesCount} series · ${selectedCategory.episodeCount.toLocaleString()} episodes`,
      };
    }
    const listenSummary = formatListenProgressSummary(activeScopeListenStats);
    const listenSuffix = listenSummary ? ` · ${listenSummary}` : '';

    if (currentLevel === 'subSeries' && selectedSeriesObj) {
      return {
        title: selectedSeriesObj.name,
        subtitle: `${selectedSeriesObj.subSeries.length} shows & books · ${selectedSeriesObj.count} episodes${listenSuffix}`,
      };
    }
    if (currentLevel === 'seasons' && selectedSeriesObj) {
      const targetName = selectedSubSeriesObj
        ? `${selectedSeriesObj.name} — ${selectedSubSeriesObj.name}`
        : selectedSeriesObj.name;
      const total = selectedSubSeriesObj ? selectedSubSeriesObj.count : selectedSeriesObj.count;
      return {
        title: targetName,
        subtitle: `${seasonGroups.length} seasons · ${total} episodes${listenSuffix}`,
      };
    }
    const leafParts = [selectedSeriesObj?.name, selectedSubSeriesObj?.name].filter(Boolean);
    const episodeCountLabel = hideListened
      ? `${levelEpisodes.length.toLocaleString()} unplayed`
      : `${levelEpisodes.length.toLocaleString()} episode${levelEpisodes.length === 1 ? '' : 's'}`;
    return {
      title: leafParts.length > 0 ? leafParts.join(' · ') : selectedCategory.label,
      subtitle: `${episodeCountLabel}${listenSuffix}`,
    };
  }, [
    selectedCategory,
    selectedSeriesObj,
    selectedSubSeriesObj,
    seasonGroups.length,
    currentLevel,
    levelEpisodes.length,
    episodes.length,
    series.length,
    activeScopeListenStats,
    hideListened,
  ]);

  const normalizedSearch = searchQuery.trim().toLowerCase();

  useEffect(() => {
    setSearchVisibleCount(PAGE_SIZE);
  }, [normalizedSearch]);

  const matchingSeries = useMemo(() => {
    if (!normalizedSearch) return [];
    return series.filter((item) => {
      const subNames = item.subSeries.map((sub) => sub.name).join(' ');
      const hay = `${item.name} ${item.categoryLabel} ${subNames}`.toLowerCase();
      return hay.includes(normalizedSearch);
    });
  }, [series, normalizedSearch]);

  const matchingEpisodes = useMemo(() => {
    if (!normalizedSearch) return [];
    const list = episodes.filter((ep) => {
      const hay = `${ep.displayTitle} ${ep.title} ${ep.series} ${ep.subSeries ?? ''} ${
        ep.season ?? ''
      } ${ep.episodeNumber ?? ''} ${ep.categoryLabel} ${ep.tags.join(' ')} ${
        ep.description
      }`.toLowerCase();
      return hay.includes(normalizedSearch);
    });
    return [...list].sort(
      (a, b) =>
        getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a) ||
        b.timestamp - a.timestamp
    );
  }, [episodes, normalizedSearch]);

  const scopeEpisodeCount = useMemo(() => {
    if (selectedSubSeriesObj) return selectedSubSeriesObj.count;
    if (selectedSeriesObj) return selectedSeriesObj.count;
    if (selectedCategory) return selectedCategory.episodeCount;
    return 0;
  }, [selectedCategory, selectedSeriesObj, selectedSubSeriesObj]);

  const categorySeries = useMemo(() => {
    if (!selectedCategory) return [];
    return series.filter((s) => s.category === selectedCategory.id);
  }, [series, selectedCategory]);

  const categoryArtPreviews = useMemo(() => {
    const map = new Map<SeriesCategoryId, string[]>();
    for (const s of series) {
      if (!s.sampleArtwork) continue;
      const list = map.get(s.category) ?? [];
      if (list.length < 3 && !list.includes(s.sampleArtwork)) {
        list.push(s.sampleArtwork);
        map.set(s.category, list);
      }
    }
    return map;
  }, [series]);

  const headingArtwork =
    selectedSubSeriesObj?.sampleArtwork ?? selectedSeriesObj?.sampleArtwork ?? null;

  const isHeadingSeriesLiked = selectedSeriesObj
    ? Boolean(
        likedSeries[makeSeriesScopeKey(selectedSeriesObj.name, selectedSubSeriesObj?.name ?? null)]
      )
    : false;

  return (
    <section aria-label="Podcast series hierarchy" className="space-y-5">
      {selectedCategory && (
        <SeriesNavBar
          path={path}
          currentLevel={currentLevel}
          selectedCategory={selectedCategory}
          selectedSeriesObj={selectedSeriesObj}
          selectedSubSeriesObj={selectedSubSeriesObj}
          backLabel={backLabel}
          scopeEpisodeCount={scopeEpisodeCount}
          seasonCount={seasonGroups.length}
          allSeasonsExpanded={allSeasonsExpanded}
          activeScopeListenStats={activeScopeListenStats}
          hideListened={hideListened}
          sortMode={sortMode}
          onBack={handleBack}
          onNavigate={navigate}
          onToggleExpandAllSeasons={toggleExpandAllSeasons}
          onToggleHideListened={() => setHideListened((v) => !v)}
          onToggleSortMode={() =>
            setSortMode((m) => (m === 'chronological' ? 'newest' : 'chronological'))
          }
        />
      )}

      <SeriesHeading
        title={headingInfo.title}
        subtitle={headingInfo.subtitle}
        artwork={headingArtwork}
        selectedSeriesObj={selectedSeriesObj}
        selectedSubSeriesObj={selectedSubSeriesObj}
        activeScopeEpisodes={activeScopeEpisodes}
        activeScopeOfflineStats={activeScopeOfflineStats}
        isLiked={isHeadingSeriesLiked}
        rssAction={
          selectedSeriesObj && renderSeriesRssAction
            ? renderSeriesRssAction(selectedSeriesObj.name, selectedSubSeriesObj?.name ?? null)
            : undefined
        }
        onRequestBulkDownload={onRequestBulkDownload}
        onToggleLikeSeries={onToggleLikeSeries}
      />

      {currentLevel === 'categories' && (
        <CategoryBrowseView
          categories={categories}
          categoryArtPreviews={categoryArtPreviews}
          searchQuery={searchQuery}
          normalizedSearch={normalizedSearch}
          matchingSeries={matchingSeries}
          matchingEpisodes={matchingEpisodes}
          searchVisibleCount={searchVisibleCount}
          activeEpisodeId={activeEpisodeId}
          activeCutKind={activeCutKind}
          isPlaying={isPlaying}
          likedSeries={likedSeries}
          progressMap={progressMap}
          downloadedMap={downloadedMap}
          jobs={jobs}
          listenStatsBySeries={listenStatsByScope.bySeries}
          offlineCountsBySeries={offlineCountsByScope.bySeries}
          onSearchChange={onSearchChange}
          onLoadMoreSearch={() => setSearchVisibleCount((c) => c + PAGE_SIZE)}
          onNavigate={navigate}
          onOpenFeedsDirectory={onOpenFeedsDirectory}
          onPlayCut={onPlayCut}
          onRestartCut={onRestartCut}
          onMarkFinished={onMarkFinished}
          onDismissProgress={onDismissProgress}
          onSelectSeries={onSelectSeries}
          onToggleLikeSeries={onToggleLikeSeries}
          onOpenEpisode={onOpenEpisode}
          onRequestEpisodeDownload={onRequestEpisodeDownload}
          onManageEpisodeDownloads={onManageEpisodeDownloads}
          onCancelDownload={onCancelDownload}
        />
      )}

      {currentLevel === 'series' && selectedCategory && (
        <SeriesCardsGrid
          selectedCategory={selectedCategory}
          items={categorySeries}
          likedSeries={likedSeries}
          listenStatsBySeries={listenStatsByScope.bySeries}
          offlineCountsBySeries={offlineCountsByScope.bySeries}
          onNavigate={navigate}
          onToggleLikeSeries={onToggleLikeSeries}
        />
      )}

      {currentLevel === 'subSeries' && selectedCategory && selectedSeriesObj && (
        <SubSeriesCardsGrid
          selectedCategory={selectedCategory}
          selectedSeriesObj={selectedSeriesObj}
          likedSeries={likedSeries}
          listenStatsBySubSeries={listenStatsByScope.bySubSeries}
          offlineCountsBySubSeries={offlineCountsByScope.bySubSeries}
          onNavigate={navigate}
          onToggleLikeSeries={onToggleLikeSeries}
        />
      )}

      {currentLevel === 'seasons' && selectedSeriesObj && (
        <CatalogSeasonList
          seasonGroups={seasonGroups}
          expandedSeasons={expandedSeasons}
          hideListened={hideListened}
          activeEpisodeId={activeEpisodeId}
          activeCutKind={activeCutKind}
          isPlaying={isPlaying}
          progressMap={progressMap}
          downloadedMap={downloadedMap}
          jobs={jobs}
          onToggleSeason={toggleSeasonZippy}
          onPlayCut={onPlayCut}
          onOpenEpisode={onOpenEpisode}
          onRequestSeasonDownload={
            onRequestBulkDownload
              ? (seasonLabel, seasonEps) =>
                  onRequestBulkDownload(
                    'season',
                    `${headingInfo.title} · ${seasonLabel}`,
                    seasonEps
                  )
              : undefined
          }
          onRequestEpisodeDownload={onRequestEpisodeDownload}
          onManageEpisodeDownloads={onManageEpisodeDownloads}
          onCancelDownload={onCancelDownload}
          onShowAll={() => setHideListened(false)}
        />
      )}

      {currentLevel === 'episodes' && (
        hideListened && levelEpisodes.length === 0 ? (
          <div className="rounded-2xl border border-[#7EC8B0]/20 bg-[#100E1B] px-6 py-10 text-center">
            <p className="font-display text-lg font-medium text-[#E4DFF0]">
              All episodes listened
            </p>
            <p className="mt-1.5 text-sm text-[#9D94B4]">
              Every episode in this list has been listened to.
            </p>
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={() => setHideListened(false)}
                className="inline-flex min-h-[42px] items-center rounded-xl bg-[#A288D9] px-4 py-2 text-xs font-semibold text-[#090711] transition-colors hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
              >
                Show all episodes
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {levelEpisodes.slice(0, visibleCount).map((ep) => (
              <SeriesEpisodeItem
                key={ep.id}
                episode={ep}
                activeEpisodeId={activeEpisodeId}
                activeCutKind={activeCutKind}
                isPlaying={isPlaying}
                progressMap={progressMap}
                downloadedMap={downloadedMap}
                jobs={jobs}
                onPlayCut={onPlayCut}
                onOpenEpisode={onOpenEpisode}
                onRequestEpisodeDownload={onRequestEpisodeDownload}
                onManageEpisodeDownloads={onManageEpisodeDownloads}
                onCancelDownload={onCancelDownload}
              />
            ))}

            {visibleCount < levelEpisodes.length && (
              <div className="pt-4 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border-tint/15 bg-surface px-6 py-2.5 text-sm font-medium text-ink hover:border-accent/45 hover:bg-[#181428] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  Load More ({(levelEpisodes.length - visibleCount).toLocaleString()} remaining)
                </button>
              </div>
            )}
          </div>
        )
      )}
    </section>
  );
}
