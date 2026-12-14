import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  ArrowDownToLine,
  ArrowUpDown,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Gift,
  Heart,
  Loader2,
  Radio,
  Search,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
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
  computeScopeLapStats,
  getEffectiveReleaseTimestamp,
  getEpisodeListenCount,
  getEpisodeProgressSummary,
  makeSeriesScopeKey,
  sortSeriesEpisodesChronologically,
  type ScopeLapStats,
} from '../lib/episodeProgress';
import { formatYearMonth } from '../lib/format';
import { computeOfflineScopeStats, makeOfflineKey } from '../lib/offlinePlanner';
import { OTHER_SEASON_SENTINEL } from '../lib/routing';
import { ArtworkImage } from './ArtworkImage';
import { CatalogCard } from './CatalogCard';
import { CatalogSeasonList, type SeasonGroup } from './CatalogSeasonList';
import { EpisodeRow } from './EpisodeRow';
import { SeriesEpisodeItem } from './SeriesEpisodeItem';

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
    episodes: UnifiedEpisode[],
    targetLap: number
  ) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
}

const PAGE_SIZE = 45;

const CATEGORY_VISUALS: Readonly<
  Record<SeriesCategoryId, { Icon: ComponentType<{ className?: string }>; accent: string }>
> = {
  'tv-film': { Icon: Tv, accent: 'bg-[#A288D9]/15 text-[#C4B3EB]' },
  'original-fiction': { Icon: Sparkles, accent: 'bg-[#E3C578]/15 text-[#E3C578]' },
  'read-along': { Icon: BookOpen, accent: 'bg-[#7FB3D5]/15 text-[#9CC8E4]' },
  'non-fiction': { Icon: Compass, accent: 'bg-[#82C9A8]/15 text-[#9BD6BA]' },
  'bonus-editions': { Icon: Gift, accent: 'bg-[#D99B88]/15 text-[#E4B3A4]' },
  'feed-meta': { Icon: Radio, accent: 'bg-[#9D94B4]/15 text-[#C9C1DC]' },
};

function formatLapProgressSummary(stats: ScopeLapStats | null): string {
  if (!stats || !stats.hasActivity) return '';
  if (stats.isAllCaughtUpOnLap) {
    return stats.completedLaps >= 2
      ? `✓ ${stats.completedLaps} laps completed`
      : `✓ All ${stats.total} listened`;
  }
  if (stats.currentLap >= 2) {
    return `Lap ${stats.currentLap} · ${stats.doneThisLap}/${stats.total}`;
  }
  return `${stats.doneThisLap}/${stats.total} listened`;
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
}: SeriesDirectoryProps) {
  const scopeMemoryKey = `${path.categoryId ?? ''}::${path.seriesName ?? ''}::${path.subSeriesName ?? ''}`;
  const expandedSeasonsMemoryRef = useRef(new Map<string, Set<string>>());

  const [sortMode, setSortMode] = useState<'chronological' | 'newest'>('chronological');
  const [hideDoneThisLap, setHideDoneThisLap] = useState(false);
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

  const currentLevel = useMemo(() => {
    if (!selectedCategory) return 'categories' as const;
    if (path.showAllEpisodes) return 'episodes' as const;
    if (!selectedSeriesObj) return 'series' as const;
    if (selectedSeriesObj.subSeries.length >= 2 && !selectedSubSeriesObj) {
      return 'subSeries' as const;
    }
    if (activeSeasons.length >= 2) {
      return 'seasons' as const;
    }
    return 'episodes' as const;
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
    setHideDoneThisLap(false);
  }, [scopeMemoryKey, path.seasonName]);

  // Precompute lap-aware listening stats per series and sub-series
  const lapStatsByScope = useMemo(() => {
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

    const bySeries = new Map<string, ScopeLapStats>();
    for (const [seriesName, list] of epsBySeries.entries()) {
      bySeries.set(
        seriesName,
        computeScopeLapStats(list, progressMap, activeEpisodeId, activeCutKind)
      );
    }

    const bySubSeries = new Map<string, ScopeLapStats>();
    for (const [subKey, list] of epsBySubSeries.entries()) {
      bySubSeries.set(
        subKey,
        computeScopeLapStats(list, progressMap, activeEpisodeId, activeCutKind)
      );
    }

    return { bySeries, bySubSeries };
  }, [episodes, progressMap, activeEpisodeId, activeCutKind]);

  const activeScopeLapStats: ScopeLapStats | null = useMemo(() => {
    if (selectedSeriesObj && selectedSubSeriesObj) {
      return (
        lapStatsByScope.bySubSeries.get(
          `${selectedSeriesObj.name}::${selectedSubSeriesObj.name}`
        ) ?? null
      );
    }
    if (selectedSeriesObj) {
      return lapStatsByScope.bySeries.get(selectedSeriesObj.name) ?? null;
    }
    return null;
  }, [selectedSeriesObj, selectedSubSeriesObj, lapStatsByScope]);

  const activeTargetLap = activeScopeLapStats?.currentLap ?? 1;

  // Count downloaded episodes per series and sub-series for catalog card badges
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

      const lapStats = computeScopeLapStats(
        sorted,
        progressMap,
        activeEpisodeId,
        activeCutKind,
        activeTargetLap
      );

      const visibleEpisodes = hideDoneThisLap
        ? sorted.filter((ep) => {
            const sum = getEpisodeProgressSummary(ep, progressMap, activeEpisodeId, activeCutKind);
            if (sum?.inProgress) return true;
            return getEpisodeListenCount(ep, progressMap) < activeTargetLap;
          })
        : sorted;

      groups.push({
        key,
        label,
        episodes: sorted,
        visibleEpisodes,
        latestTimestamp: latestTs,
        lapStats,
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
    activeTargetLap,
    hideDoneThisLap,
  ]);

  const levelEpisodes = useMemo(() => {
    if (currentLevel !== 'episodes' || !selectedCategory) return [];

    const filtered = episodes.filter((ep) => {
      if (ep.category !== selectedCategory.id) return false;
      if (selectedSeriesObj && ep.series !== selectedSeriesObj.name) return false;
      if (selectedSubSeriesObj && ep.subSeries !== selectedSubSeriesObj.name) return false;
      if (hideDoneThisLap) {
        const sum = getEpisodeProgressSummary(ep, progressMap, activeEpisodeId, activeCutKind);
        if (!sum?.inProgress && getEpisodeListenCount(ep, progressMap) >= activeTargetLap) {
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
    hideDoneThisLap,
    progressMap,
    activeEpisodeId,
    activeCutKind,
    activeTargetLap,
  ]);

  const navigate = (next: SeriesHierarchyPath, defaultSort?: 'chronological' | 'newest') => {
    setVisibleCount(PAGE_SIZE);
    if (defaultSort) setSortMode(defaultSort);
    onChangePath(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
    const lapSummary = formatLapProgressSummary(activeScopeLapStats);
    const lapSuffix = lapSummary ? ` · ${lapSummary}` : '';

    if (currentLevel === 'subSeries' && selectedSeriesObj) {
      return {
        title: selectedSeriesObj.name,
        subtitle: `${selectedSeriesObj.subSeries.length} shows & books · ${selectedSeriesObj.count} episodes${lapSuffix}`,
      };
    }
    if (currentLevel === 'seasons' && selectedSeriesObj) {
      const targetName = selectedSubSeriesObj
        ? `${selectedSeriesObj.name} — ${selectedSubSeriesObj.name}`
        : selectedSeriesObj.name;
      const total = selectedSubSeriesObj ? selectedSubSeriesObj.count : selectedSeriesObj.count;
      return {
        title: targetName,
        subtitle: `${seasonGroups.length} seasons · ${total} episodes${lapSuffix}`,
      };
    }
    const leafParts = [selectedSeriesObj?.name, selectedSubSeriesObj?.name].filter(Boolean);
    return {
      title: leafParts.length > 0 ? leafParts.join(' · ') : selectedCategory.label,
      subtitle: `${levelEpisodes.length.toLocaleString()} episode${levelEpisodes.length === 1 ? '' : 's'}${lapSuffix}`,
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
    activeScopeLapStats,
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
    ? Boolean(likedSeries[makeSeriesScopeKey(selectedSeriesObj.name, selectedSubSeriesObj?.name ?? null)])
    : false;

  return (
    <section aria-label="Podcast series hierarchy" className="space-y-5">
      {/* Mobile-friendly top navigation bar */}
      {selectedCategory && (
        <div className="space-y-2 border-b border-[#B6A5E0]/10 pb-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleBack}
              className="-ml-2 inline-flex min-h-[44px] min-w-0 items-center gap-1 rounded-xl px-2 py-2 text-sm font-medium text-[#C4B3EB] transition-colors hover:bg-[#161226] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <ChevronLeft className="h-5 w-5 shrink-0" />
              <span className="max-w-[180px] truncate sm:max-w-[260px]">{backLabel}</span>
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              {(currentLevel === 'series' || currentLevel === 'subSeries') &&
                scopeEpisodeCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate({ ...path, showAllEpisodes: true }, 'chronological')
                    }
                    className="inline-flex min-h-[38px] items-center whitespace-nowrap rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    All {scopeEpisodeCount.toLocaleString()}
                  </button>
                )}

              {currentLevel === 'seasons' && seasonGroups.length > 0 && (
                <button
                  type="button"
                  onClick={toggleExpandAllSeasons}
                  className="inline-flex min-h-[38px] items-center whitespace-nowrap rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  {allSeasonsExpanded ? 'Collapse all' : 'Expand all'}
                </button>
              )}

              {(currentLevel === 'episodes' || currentLevel === 'seasons') &&
                activeScopeLapStats &&
                activeScopeLapStats.doneThisLap > 0 &&
                !activeScopeLapStats.isAllCaughtUpOnLap && (
                  <button
                    type="button"
                    onClick={() => setHideDoneThisLap((v) => !v)}
                    aria-pressed={hideDoneThisLap}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      hideDoneThisLap
                        ? 'border-[#7EC8B0]/45 bg-[#7EC8B0]/14 text-[#8ED6BE]'
                        : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0]'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>
                      {activeTargetLap >= 2 ? `Left on Lap ${activeTargetLap}` : 'Unplayed'}
                    </span>
                  </button>
                )}

              {(currentLevel === 'episodes' || currentLevel === 'seasons') && (
                <button
                  type="button"
                  onClick={() =>
                    setSortMode((m) => (m === 'chronological' ? 'newest' : 'chronological'))
                  }
                  aria-label={
                    sortMode === 'chronological'
                      ? 'Sorted oldest first — switch to newest first'
                      : 'Sorted newest first — switch to oldest first'
                  }
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <ArrowUpDown className="h-3.5 w-3.5" />
                  <span>{sortMode === 'chronological' ? 'Oldest' : 'Newest'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Desktop subtle breadcrumb trail */}
          <nav
            aria-label="Catalog breadcrumb"
            className="hidden flex-wrap items-center gap-1.5 text-xs text-[#8C82A6] sm:flex"
          >
            <button
              type="button"
              onClick={() => navigate(EMPTY_SERIES_PATH)}
              className="rounded px-1 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
            >
              Catalog
            </button>
            <span aria-hidden="true">/</span>
            {selectedSeriesObj || path.showAllEpisodes ? (
              <button
                type="button"
                onClick={() =>
                  navigate({
                    categoryId: selectedCategory.id,
                    seriesName: null,
                    subSeriesName: null,
                    seasonName: null,
                    showAllEpisodes: false,
                  })
                }
                className="rounded px-1 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
              >
                {selectedCategory.label}
              </button>
            ) : (
              <span aria-current="page" className="px-1 text-[#E4DFF0]">
                {selectedCategory.label}
              </span>
            )}
            {selectedSeriesObj && (
              <>
                <span aria-hidden="true">/</span>
                {selectedSubSeriesObj || path.showAllEpisodes ? (
                  <button
                    type="button"
                    onClick={() =>
                      navigate({
                        categoryId: selectedCategory.id,
                        seriesName: selectedSeriesObj.name,
                        subSeriesName: null,
                        seasonName: null,
                        showAllEpisodes: false,
                      })
                    }
                    className="rounded px-1 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {selectedSeriesObj.name}
                  </button>
                ) : (
                  <span aria-current="page" className="px-1 text-[#E4DFF0]">
                    {selectedSeriesObj.name}
                  </span>
                )}
              </>
            )}
            {selectedSubSeriesObj && (
              <>
                <span aria-hidden="true">/</span>
                <span aria-current="page" className="px-1 text-[#E4DFF0]">
                  {selectedSubSeriesObj.name}
                </span>
              </>
            )}
          </nav>
        </div>
      )}

      {/* Section Heading */}
      <div className="flex items-center justify-between gap-3.5 sm:gap-4">
        <div className="flex min-w-0 items-center gap-3.5 sm:gap-4">
          {headingArtwork && (
            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[#B6A5E0]/20 bg-[#181428] shadow-md shadow-black/40 sm:h-16 sm:w-16">
              <ArtworkImage
                src={headingArtwork}
                fallbackSrc="/artwork/art_full.jpg"
                alt={`${headingInfo.title} artwork`}
                loading="eager"
                className="h-full w-full object-cover"
              />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-semibold text-[#E4DFF0]">
              {headingInfo.title}
            </h1>
            <p className="mt-1 text-xs text-[#9D94B4] sm:text-sm">{headingInfo.subtitle}</p>
          </div>
        </div>

        {selectedSeriesObj && (
          <div className="flex shrink-0 items-center gap-1.5">
            {onRequestBulkDownload && activeScopeEpisodes.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onRequestBulkDownload(
                    'series',
                    headingInfo.title,
                    activeScopeEpisodes,
                    activeTargetLap
                  )
                }
                aria-label={`Download ${headingInfo.title} for offline listening`}
                title={
                  activeScopeOfflineStats.activeCount > 0
                    ? `Downloading ${activeScopeOfflineStats.activeCount} — tap to manage`
                    : activeScopeOfflineStats.allDownloaded
                      ? 'Series saved offline · tap to manage'
                      : activeScopeOfflineStats.downloadedEpisodes > 0
                        ? `${activeScopeOfflineStats.downloadedEpisodes}/${activeScopeOfflineStats.totalEpisodes} saved offline · tap to manage`
                        : `Download ${headingInfo.title} for offline listening`
                }
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${
                  activeScopeOfflineStats.activeCount > 0 ||
                  activeScopeOfflineStats.downloadedEpisodes > 0
                    ? 'border-[#7FB3D5]/45 bg-[#7FB3D5]/14 text-[#9CC8E4] hover:border-[#7FB3D5]/70'
                    : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#7FB3D5]/45 hover:text-[#9CC8E4]'
                }`}
              >
                {activeScopeOfflineStats.activeCount > 0 ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span className="font-mono-nums">{activeScopeOfflineStats.activeCount}</span>
                  </>
                ) : activeScopeOfflineStats.allDownloaded ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Offline</span>
                  </>
                ) : activeScopeOfflineStats.downloadedEpisodes > 0 ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span className="font-mono-nums">
                      {activeScopeOfflineStats.downloadedEpisodes}/{activeScopeOfflineStats.totalEpisodes}
                    </span>
                  </>
                ) : (
                  <>
                    <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Download</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onToggleLikeSeries(selectedSeriesObj.name, selectedSubSeriesObj?.name ?? null)
              }
              aria-pressed={isHeadingSeriesLiked}
              aria-label={
                isHeadingSeriesLiked ? `Unlike ${headingInfo.title}` : `Like ${headingInfo.title}`
              }
              title={
                isHeadingSeriesLiked
                  ? 'Liked · pinned on Continue tab'
                  : 'Like series to pin on Continue tab'
              }
              className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                isHeadingSeriesLiked
                  ? 'border-[#E087A8]/45 bg-[#E087A8]/15 text-[#F2A7C3]'
                  : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0]'
              }`}
            >
              <Heart
                className={`h-4 w-4 ${isHeadingSeriesLiked ? 'fill-current text-[#E087A8]' : ''}`}
              />
              <span className="hidden sm:inline">{isHeadingSeriesLiked ? 'Liked' : 'Like'}</span>
            </button>
          </div>
        )}
      </div>

      {/* LEVEL 1: Search Bar + 2-Up Format Category Cards (or Search Results) */}
      {currentLevel === 'categories' && (
        <div className="space-y-5">
          {onSearchChange && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C82A6]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search episodes, series, or vault numbers..."
                aria-label="Search catalog"
                className="min-h-[44px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] pl-10 pr-10 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]/45"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#8C82A6] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}

          {normalizedSearch ? (
            matchingSeries.length === 0 && matchingEpisodes.length === 0 ? (
              <div className="rounded-2xl border border-[#B6A5E0]/10 bg-[#100E1B] px-6 py-12 text-center">
                <p className="font-display text-lg font-medium text-[#E4DFF0]">
                  No matching series or episodes
                </p>
                <p className="mt-1 text-sm text-[#9D94B4]">
                  Try a different title, series name, or vault number.
                </p>
                {onSearchChange && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    className="mt-4 inline-flex min-h-[42px] items-center rounded-xl border border-[#A288D9]/40 bg-[#181428] px-4 py-2 text-xs font-medium text-[#E4DFF0] hover:bg-[#231D3A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    Clear Search
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-6">
                {matchingSeries.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9D94B4]">
                        Series
                      </h2>
                      <span className="font-mono-nums text-xs text-[#7D7496]">
                        {matchingSeries.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
                      {matchingSeries.map((item) => {
                        const subCount = item.subSeries.length >= 2 ? item.subSeries.length : 0;
                        const seasonCount = item.seasons.length >= 2 ? item.seasons.length : 0;
                        const metaItems = [`${item.count} ep${item.count === 1 ? '' : 's'}`];
                        if (subCount > 0) metaItems.push(`${subCount} shows`);
                        else if (seasonCount > 0) metaItems.push(`${seasonCount} seasons`);
                        else metaItems.push(item.categoryLabel);

                        return (
                          <CatalogCard
                            key={item.name}
                            title={item.name}
                            artworkSrc={item.sampleArtwork}
                            fallbackArtworkSrc="/artwork/art_full.jpg"
                            metaItems={metaItems}
                            stats={lapStatsByScope.bySeries.get(item.name)}
                            offlineCount={offlineCountsByScope.bySeries.get(item.name) ?? 0}
                            liked={Boolean(likedSeries[makeSeriesScopeKey(item.name, null)])}
                            onSelect={() => {
                              onSearchChange?.('');
                              navigate(
                                {
                                  categoryId: item.category,
                                  seriesName: item.name,
                                  subSeriesName: null,
                                  seasonName: null,
                                  showAllEpisodes: false,
                                },
                                'chronological'
                              );
                            }}
                            onToggleLike={() => onToggleLikeSeries(item.name, null)}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}

                {matchingEpisodes.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9D94B4]">
                        Episodes
                      </h2>
                      <span className="font-mono-nums text-xs text-[#7D7496]">
                        {matchingEpisodes.length.toLocaleString()}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {matchingEpisodes.slice(0, searchVisibleCount).map((ep) => (
                        <EpisodeRow
                          key={ep.id}
                          episode={ep}
                          activeEpisodeId={activeEpisodeId}
                          activeCutKind={activeCutKind}
                          isPlaying={isPlaying}
                          progressMap={progressMap}
                          downloadedMap={downloadedMap}
                          jobs={jobs}
                          onPlayCut={onPlayCut}
                          onRestartCut={onRestartCut}
                          onMarkFinished={onMarkFinished}
                          onDismissProgress={onDismissProgress}
                          onSelectSeries={(seriesName) => {
                            onSearchChange?.('');
                            onSelectSeries?.(seriesName);
                          }}
                          onOpenEpisode={onOpenEpisode}
                          onRequestEpisodeDownload={onRequestEpisodeDownload}
                          onManageEpisodeDownloads={onManageEpisodeDownloads}
                          onCancelDownload={onCancelDownload}
                        />
                      ))}

                      {searchVisibleCount < matchingEpisodes.length && (
                        <div className="pt-3 text-center">
                          <button
                            type="button"
                            onClick={() => setSearchVisibleCount((c) => c + PAGE_SIZE)}
                            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-6 py-2.5 text-sm font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 hover:bg-[#181428] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                          >
                            Load More ({(matchingEpisodes.length - searchVisibleCount).toLocaleString()} remaining)
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-3">
              {categories.map((cat) => {
                const visual = CATEGORY_VISUALS[cat.id] ?? CATEGORY_VISUALS['non-fiction'];
                const Icon = visual.Icon;
                const previews = categoryArtPreviews.get(cat.id) ?? [];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() =>
                      navigate({
                        categoryId: cat.id,
                        seriesName: null,
                        subSeriesName: null,
                        seasonName: null,
                        showAllEpisodes: false,
                      })
                    }
                    className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B] p-3.5 text-left transition-colors hover:border-[#A288D9]/45 hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:p-5"
                  >
                    <span className="block">
                      <span className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2.5">
                          <span
                            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl sm:h-10 sm:w-10 ${visual.accent}`}
                          >
                            <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
                          </span>
                          {previews.length > 0 && (
                            <span className="flex items-center -space-x-2" aria-hidden="true">
                              {previews.map((src, i) => (
                                <img
                                  key={src}
                                  src={src}
                                  alt=""
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                  }}
                                  style={{ zIndex: previews.length - i }}
                                  className="h-7 w-7 rounded-lg border-2 border-[#100E1B] bg-[#181428] object-cover shadow-sm transition-transform duration-200 group-hover:scale-105 sm:h-8 sm:w-8"
                                />
                              ))}
                            </span>
                          )}
                        </span>
                        <ChevronRight
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]"
                        />
                      </span>

                      <span className="mt-3 block font-display text-sm font-semibold leading-snug text-[#E4DFF0] group-hover:text-white sm:text-lg">
                        {cat.label}
                      </span>
                      <span className="mt-1 line-clamp-2 block text-xs leading-relaxed text-[#9D94B4]">
                        {cat.description}
                      </span>
                    </span>

                    <span className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 border-t border-[#B6A5E0]/10 pt-2.5 font-mono-nums text-[11px] text-[#9D94B4] sm:text-xs">
                      <span>{cat.seriesCount} series</span>
                      <span aria-hidden="true">·</span>
                      <span>{cat.episodeCount.toLocaleString()} eps</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* LEVEL 2: 2-Up Illustrated Series Cards */}
      {currentLevel === 'series' && selectedCategory && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {categorySeries.map((item) => {
            const subCount = item.subSeries.length >= 2 ? item.subSeries.length : 0;
            const seasonCount = item.seasons.length >= 2 ? item.seasons.length : 0;
            const metaItems = [`${item.count} ep${item.count === 1 ? '' : 's'}`];
            if (subCount > 0) metaItems.push(`${subCount} shows`);
            else if (seasonCount > 0) metaItems.push(`${seasonCount} seasons`);
            else if (item.latestTimestamp > 0) metaItems.push(formatYearMonth(item.latestTimestamp));

            return (
              <CatalogCard
                key={item.name}
                title={item.name}
                artworkSrc={item.sampleArtwork}
                fallbackArtworkSrc="/artwork/art_full.jpg"
                metaItems={metaItems}
                stats={lapStatsByScope.bySeries.get(item.name)}
                offlineCount={offlineCountsByScope.bySeries.get(item.name) ?? 0}
                liked={Boolean(likedSeries[makeSeriesScopeKey(item.name, null)])}
                onSelect={() =>
                  navigate(
                    {
                      categoryId: selectedCategory.id,
                      seriesName: item.name,
                      subSeriesName: null,
                      seasonName: null,
                      showAllEpisodes: false,
                    },
                    'chronological'
                  )
                }
                onToggleLike={() => onToggleLikeSeries(item.name, null)}
              />
            );
          })}
        </div>
      )}

      {/* LEVEL 3: 2-Up Illustrated Sub-Series Cards */}
      {currentLevel === 'subSeries' && selectedCategory && selectedSeriesObj && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {selectedSeriesObj.subSeries.map((sub) => {
            const metaItems = [`${sub.count} ep${sub.count === 1 ? '' : 's'}`];
            if (sub.seasons.length >= 2) metaItems.push(`${sub.seasons.length} seasons`);

            return (
              <CatalogCard
                key={sub.name}
                title={sub.name}
                artworkSrc={sub.sampleArtwork}
                fallbackArtworkSrc={selectedSeriesObj.sampleArtwork || '/artwork/art_full.jpg'}
                metaItems={metaItems}
                stats={lapStatsByScope.bySubSeries.get(
                  `${selectedSeriesObj.name}::${sub.name}`
                )}
                offlineCount={
                  offlineCountsByScope.bySubSeries.get(
                    `${selectedSeriesObj.name}::${sub.name}`
                  ) ?? 0
                }
                liked={Boolean(
                  likedSeries[makeSeriesScopeKey(selectedSeriesObj.name, sub.name)]
                )}
                onSelect={() =>
                  navigate(
                    {
                      categoryId: selectedCategory.id,
                      seriesName: selectedSeriesObj.name,
                      subSeriesName: sub.name,
                      seasonName: null,
                      showAllEpisodes: false,
                    },
                    'chronological'
                  )
                }
                onToggleLike={() => onToggleLikeSeries(selectedSeriesObj.name, sub.name)}
              />
            );
          })}
        </div>
      )}

      {/* LEVEL 4: Expandable Season Accordions */}
      {currentLevel === 'seasons' && selectedSeriesObj && (
        <CatalogSeasonList
          seasonGroups={seasonGroups}
          expandedSeasons={expandedSeasons}
          hideDoneThisLap={hideDoneThisLap}
          activeEpisodeId={activeEpisodeId}
          activeCutKind={activeCutKind}
          isPlaying={isPlaying}
          progressMap={progressMap}
          targetLap={activeTargetLap}
          downloadedMap={downloadedMap}
          jobs={jobs}
          onToggleSeason={toggleSeasonZippy}
          onPlayCut={onPlayCut}
          onOpenEpisode={onOpenEpisode}
          onRequestSeasonDownload={
            onRequestBulkDownload
              ? (seasonLabel, seasonEps, lap) =>
                  onRequestBulkDownload(
                    'season',
                    `${headingInfo.title} · ${seasonLabel}`,
                    seasonEps,
                    lap
                  )
              : undefined
          }
          onRequestEpisodeDownload={onRequestEpisodeDownload}
          onManageEpisodeDownloads={onManageEpisodeDownloads}
          onCancelDownload={onCancelDownload}
        />
      )}

      {/* LEVEL 5: Flat Episode List */}
      {currentLevel === 'episodes' && (
        <div className="space-y-2">
          {levelEpisodes.slice(0, visibleCount).map((ep) => (
            <SeriesEpisodeItem
              key={ep.id}
              episode={ep}
              activeEpisodeId={activeEpisodeId}
              activeCutKind={activeCutKind}
              isPlaying={isPlaying}
              progressMap={progressMap}
              targetLap={activeTargetLap}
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
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-6 py-2.5 text-sm font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 hover:bg-[#181428] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                Load More ({(levelEpisodes.length - visibleCount).toLocaleString()} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
