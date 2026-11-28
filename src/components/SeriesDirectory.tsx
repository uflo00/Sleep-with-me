import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Gift,
  Heart,
  Radio,
  Sparkles,
  Tv,
} from 'lucide-react';
import type {
  CutKind,
  ProgressEntry,
  SeriesCategoryId,
  SeriesCategorySummary,
  SeriesSummary,
  UnifiedEpisode,
} from '../types/podcast';
import {
  getEffectiveReleaseTimestamp,
  getEpisodeProgressSummary,
  makeSeriesScopeKey,
  sortSeriesEpisodesChronologically,
} from '../lib/continuing';
import { SeriesEpisodeItem } from './SeriesEpisodeItem';

export interface SeriesHierarchyPath {
  categoryId: SeriesCategoryId | null;
  seriesName: string | null;
  subSeriesName: string | null;
  seasonName: string | null;
  showAllEpisodes: boolean;
}

export const EMPTY_SERIES_PATH: SeriesHierarchyPath = {
  categoryId: null,
  seriesName: null,
  subSeriesName: null,
  seasonName: null,
  showAllEpisodes: false,
};

interface SeriesDirectoryProps {
  categories: SeriesCategorySummary[];
  series: SeriesSummary[];
  episodes: UnifiedEpisode[];
  path: SeriesHierarchyPath;
  onChangePath: (next: SeriesHierarchyPath) => void;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  likedSeries: Record<string, number>;
  progressMap: Record<string, ProgressEntry>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress?: (episodeId: string, cut: CutKind) => void;
  onToggleLikeSeries: (seriesName: string, subSeriesName?: string | null) => void;
  onSelectSeriesFromRow: (seriesName: string) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
}

const OTHER_SEASON_KEY = '__other__';
const PAGE_SIZE = 45;
const expandedSeasonsMemory = new Map<string, Set<string>>();

const CATEGORY_VISUALS: Record<
  SeriesCategoryId,
  { Icon: React.ComponentType<{ className?: string }>; accent: string }
> = {
  'tv-film': { Icon: Tv, accent: 'bg-[#A288D9]/15 text-[#C4B3EB]' },
  'original-fiction': { Icon: Sparkles, accent: 'bg-[#E3C578]/15 text-[#E3C578]' },
  'read-along': { Icon: BookOpen, accent: 'bg-[#7FB3D5]/15 text-[#9CC8E4]' },
  'non-fiction': { Icon: Compass, accent: 'bg-[#82C9A8]/15 text-[#9BD6BA]' },
  'bonus-editions': { Icon: Gift, accent: 'bg-[#D99B88]/15 text-[#E4B3A4]' },
  'feed-meta': { Icon: Radio, accent: 'bg-[#9D94B4]/15 text-[#C9C1DC]' },
};

function formatYearMonth(ts: number): string {
  if (!ts) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    year: 'numeric',
  }).format(new Date(ts));
}

export function SeriesDirectory({
  categories,
  series,
  episodes,
  path,
  onChangePath,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  likedSeries,
  progressMap,
  onPlayCut,
  onToggleLikeSeries,
  onOpenEpisode,
}: SeriesDirectoryProps) {
  const scopeMemoryKey = `${path.categoryId ?? ''}::${path.seriesName ?? ''}::${path.subSeriesName ?? ''}`;

  const [sortMode, setSortMode] = useState<'chronological' | 'newest'>('chronological');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [expandedSeasons, setExpandedSeasons] = useState<Set<string>>(() => {
    const remembered = expandedSeasonsMemory.get(scopeMemoryKey);
    const initial = new Set<string>(remembered ?? []);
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

  // Determine which hierarchy level we are currently at:
  // 1. 'categories' -> 2-up format category cards
  // 2. 'series'     -> 2-up series cards inside selectedCategory
  // 3. 'subSeries'  -> 2-up sub-series cards (e.g. Star Trek shows, Read With Me books)
  // 4. 'seasons'    -> Expandable Season zippies (accordions) revealing SeriesEpisodeItem rows
  // 5. 'episodes'   -> Flat SeriesEpisodeItem list (for unseasoned series or "View all")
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

  // Sync expanded season zippies when switching series or deep-linking to a season
  useEffect(() => {
    const remembered = expandedSeasonsMemory.get(scopeMemoryKey);
    const next = new Set<string>(remembered ?? []);
    if (path.seasonName) next.add(path.seasonName);
    setExpandedSeasons(next);
  }, [scopeMemoryKey, path.seasonName]);

  // Precompute per-series & per-subSeries listening counts so 2-up cards can show subtle progress
  const listeningCounts = useMemo(() => {
    const bySeries = new Map<string, { touched: number; completed: number }>();
    const bySubSeries = new Map<string, { touched: number; completed: number }>();
    for (const ep of episodes) {
      const summary = getEpisodeProgressSummary(ep, progressMap, activeEpisodeId, activeCutKind);
      if (!summary || (!summary.inProgress && !summary.entry.completed)) continue;
      const sEntry = bySeries.get(ep.series) ?? { touched: 0, completed: 0 };
      sEntry.touched++;
      if (summary.entry.completed) sEntry.completed++;
      bySeries.set(ep.series, sEntry);

      if (ep.subSeries) {
        const subKey = `${ep.series}::${ep.subSeries}`;
        const subEntry = bySubSeries.get(subKey) ?? { touched: 0, completed: 0 };
        subEntry.touched++;
        if (summary.entry.completed) subEntry.completed++;
        bySubSeries.set(subKey, subEntry);
      }
    }
    return { bySeries, bySubSeries };
  }, [episodes, progressMap, activeEpisodeId, activeCutKind]);

  // Group episodes by season for expandable season zippies
  const seasonGroups = useMemo(() => {
    if (currentLevel !== 'seasons' || !selectedCategory || !selectedSeriesObj) return [];

    const scopeEps = episodes.filter((ep) => {
      if (ep.category !== selectedCategory.id) return false;
      if (ep.series !== selectedSeriesObj.name) return false;
      if (selectedSubSeriesObj && ep.subSeries !== selectedSubSeriesObj.name) return false;
      return true;
    });

    const byKey = new Map<string, UnifiedEpisode[]>();
    for (const ep of scopeEps) {
      const key = ep.season ?? OTHER_SEASON_KEY;
      const list = byKey.get(key);
      if (list) list.push(ep);
      else byKey.set(key, [ep]);
    }

    const orderedSeasons =
      sortMode === 'newest' ? [...activeSeasons].reverse() : activeSeasons;

    const groups: Array<{
      key: string;
      label: string;
      episodes: UnifiedEpisode[];
      latestTimestamp: number;
      completedCount: number;
      inProgressCount: number;
    }> = [];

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

      let completedCount = 0;
      let inProgressCount = 0;
      for (const ep of sorted) {
        const sum = getEpisodeProgressSummary(ep, progressMap, activeEpisodeId, activeCutKind);
        if (sum?.inProgress) inProgressCount++;
        else if (sum?.entry.completed) completedCount++;
      }

      groups.push({
        key,
        label,
        episodes: sorted,
        latestTimestamp: latestTs,
        completedCount,
        inProgressCount,
      });
    };

    for (const season of orderedSeasons) {
      pushGroup(season.name, season.name, season.latestTimestamp);
    }
    pushGroup(OTHER_SEASON_KEY, 'Specials & Other', 0);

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
  ]);

  const levelEpisodes = useMemo(() => {
    if (currentLevel !== 'episodes' || !selectedCategory) return [];

    const filtered = episodes.filter((ep) => {
      if (ep.category !== selectedCategory.id) return false;
      if (selectedSeriesObj && ep.series !== selectedSeriesObj.name) return false;
      if (selectedSubSeriesObj && ep.subSeries !== selectedSubSeriesObj.name) return false;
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
      return selectedSubSeriesObj?.name ?? selectedSeriesObj?.name ?? selectedCategory?.label ?? 'Catalog';
    }
    if (path.subSeriesName && selectedSeriesObj) return selectedSeriesObj.name;
    if (path.seriesName && selectedCategory) return selectedCategory.label;
    return 'Catalog';
  }, [path.showAllEpisodes, path.subSeriesName, path.seriesName, selectedSubSeriesObj, selectedSeriesObj, selectedCategory]);

  const toggleSeasonZippy = (seasonKey: string) => {
    setExpandedSeasons((prev) => {
      const next = new Set(prev);
      if (next.has(seasonKey)) next.delete(seasonKey);
      else next.add(seasonKey);
      expandedSeasonsMemory.set(scopeMemoryKey, next);
      return next;
    });
  };

  const allSeasonsExpanded =
    seasonGroups.length > 0 && seasonGroups.every((g) => expandedSeasons.has(g.key));

  const toggleExpandAllSeasons = () => {
    const next = allSeasonsExpanded ? new Set<string>() : new Set(seasonGroups.map((g) => g.key));
    expandedSeasonsMemory.set(scopeMemoryKey, next);
    setExpandedSeasons(next);
  };

  const headingInfo = useMemo(() => {
    if (!selectedCategory) {
      return {
        title: 'Catalog',
        subtitle: `Browse ${series.length} shows, books, and formats.`,
      };
    }
    if (currentLevel === 'series') {
      return {
        title: selectedCategory.label,
        subtitle: `${selectedCategory.seriesCount} series · ${selectedCategory.episodeCount.toLocaleString()} episodes`,
      };
    }
    if (currentLevel === 'subSeries' && selectedSeriesObj) {
      return {
        title: selectedSeriesObj.name,
        subtitle: `${selectedSeriesObj.subSeries.length} shows & books · ${selectedSeriesObj.count} episodes`,
      };
    }
    if (currentLevel === 'seasons' && selectedSeriesObj) {
      const targetName = selectedSubSeriesObj
        ? `${selectedSeriesObj.name} — ${selectedSubSeriesObj.name}`
        : selectedSeriesObj.name;
      const total = selectedSubSeriesObj ? selectedSubSeriesObj.count : selectedSeriesObj.count;
      return {
        title: targetName,
        subtitle: `${seasonGroups.length} seasons · ${total} episodes`,
      };
    }
    const leafParts = [selectedSeriesObj?.name, selectedSubSeriesObj?.name].filter(Boolean);
    return {
      title: leafParts.length > 0 ? leafParts.join(' · ') : selectedCategory.label,
      subtitle: `${levelEpisodes.length.toLocaleString()} episode${levelEpisodes.length === 1 ? '' : 's'}`,
    };
  }, [
    selectedCategory,
    selectedSeriesObj,
    selectedSubSeriesObj,
    seasonGroups.length,
    currentLevel,
    levelEpisodes.length,
    series.length,
  ]);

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

  return (
    <section aria-label="Podcast series hierarchy" className="space-y-5">
      {/* Mobile-friendly top navigation bar (shown whenever deeper than root) */}
      {selectedCategory && (
        <div className="space-y-2 border-b border-[#B6A5E0]/10 pb-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleBack}
              className="-ml-2 inline-flex min-h-[44px] min-w-0 items-center gap-1 rounded-xl px-2 py-2 text-sm font-medium text-[#C4B3EB] transition-colors hover:bg-[#161226] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <ChevronLeft className="h-5 w-5 shrink-0" />
              <span className="truncate max-w-[180px] sm:max-w-[260px]">{backLabel}</span>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              {(currentLevel === 'series' || currentLevel === 'subSeries') &&
                scopeEpisodeCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate({ ...path, showAllEpisodes: true }, 'chronological')
                    }
                    className="inline-flex min-h-[38px] items-center rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    All {scopeEpisodeCount.toLocaleString()}
                  </button>
                )}

              {currentLevel === 'seasons' && seasonGroups.length > 0 && (
                <button
                  type="button"
                  onClick={toggleExpandAllSeasons}
                  className="inline-flex min-h-[38px] items-center rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  {allSeasonsExpanded ? 'Collapse all' : 'Expand all'}
                </button>
              )}

              {(currentLevel === 'episodes' || currentLevel === 'seasons') && (
                <button
                  type="button"
                  onClick={() =>
                    setSortMode((m) => (m === 'chronological' ? 'newest' : 'chronological'))
                  }
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
            className="hidden sm:flex flex-wrap items-center gap-1.5 text-xs text-[#8C82A6]"
          >
            <button
              type="button"
              onClick={() => navigate(EMPTY_SERIES_PATH)}
              className="rounded px-1 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline"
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
                className="rounded px-1 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline"
              >
                {selectedCategory.label}
              </button>
            ) : (
              <span className="px-1 text-[#E4DFF0]">{selectedCategory.label}</span>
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
                    className="rounded px-1 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline"
                  >
                    {selectedSeriesObj.name}
                  </button>
                ) : (
                  <span className="px-1 text-[#E4DFF0]">{selectedSeriesObj.name}</span>
                )}
              </>
            )}
            {selectedSubSeriesObj && (
              <>
                <span aria-hidden="true">/</span>
                <span className="px-1 text-[#E4DFF0]">{selectedSubSeriesObj.name}</span>
              </>
            )}
          </nav>
        </div>
      )}

      {/* Section Heading */}
      <div className="flex items-center justify-between gap-3.5 sm:gap-4">
        <div className="flex min-w-0 items-center gap-3.5 sm:gap-4">
          {headingArtwork && (
            <div className="h-14 w-14 sm:h-16 sm:w-16 shrink-0 overflow-hidden rounded-xl border border-[#B6A5E0]/20 bg-[#181428] shadow-md shadow-black/40">
              <img
                src={headingArtwork}
                alt={`${headingInfo.title} artwork`}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.src = '/artwork/art_full.jpg';
                }}
                className="h-full w-full object-cover"
              />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="font-display text-2xl font-semibold text-[#E4DFF0]">
              {headingInfo.title}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#9D94B4]">{headingInfo.subtitle}</p>
          </div>
        </div>

        {selectedSeriesObj && (
          (() => {
            const targetSeries = selectedSeriesObj.name;
            const targetSub = selectedSubSeriesObj?.name ?? null;
            const liked = Boolean(likedSeries[makeSeriesScopeKey(targetSeries, targetSub)]);
            return (
              <button
                type="button"
                onClick={() => onToggleLikeSeries(targetSeries, targetSub)}
                aria-pressed={liked}
                aria-label={liked ? `Unlike ${headingInfo.title}` : `Like ${headingInfo.title}`}
                title={liked ? 'Liked · pinned on Continue tab' : 'Like series to pin on Continue tab'}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  liked
                    ? 'border-[#E087A8]/45 bg-[#E087A8]/15 text-[#F2A7C3]'
                    : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0]'
                }`}
              >
                <Heart className={`h-4 w-4 ${liked ? 'fill-current text-[#E087A8]' : ''}`} />
                <span className="hidden sm:inline">{liked ? 'Liked' : 'Like'}</span>
              </button>
            );
          })()
        )}
      </div>

      {/* LEVEL 1: 2-Up Format Category Cards with Artwork Mosaic Preview */}
      {currentLevel === 'categories' && (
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
                className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B] p-3.5 sm:p-5 text-left transition-colors hover:border-[#A288D9]/45 hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`inline-flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl ${visual.accent}`}
                      >
                        <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
                      </span>
                      {previews.length > 0 && (
                        <div className="flex items-center -space-x-2" aria-hidden="true">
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
                              className="h-7 w-7 sm:h-8 sm:w-8 rounded-lg border-2 border-[#100E1B] bg-[#181428] object-cover shadow-sm transition-transform duration-200 group-hover:scale-105"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
                  </div>

                  <h3 className="mt-3 font-display text-sm sm:text-lg font-semibold leading-snug text-[#E4DFF0] group-hover:text-white">
                    {cat.label}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#9D94B4]">
                    {cat.description}
                  </p>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 border-t border-[#B6A5E0]/10 pt-2.5 font-mono-nums text-[11px] sm:text-xs text-[#9D94B4]">
                  <span>{cat.seriesCount} series</span>
                  <span aria-hidden="true">·</span>
                  <span>{cat.episodeCount.toLocaleString()} eps</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* LEVEL 2: 2-Up Illustrated Series Cards within Selected Category */}
      {currentLevel === 'series' && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {categorySeries.map((item, idx) => {
            const subCount = item.subSeries.length >= 2 ? item.subSeries.length : 0;
            const seasonCount = item.seasons.length >= 2 ? item.seasons.length : 0;
            const stats = listeningCounts.bySeries.get(item.name);
            const ratio = stats && item.count > 0 ? Math.min(1, stats.completed / item.count) : 0;
            const liked = Boolean(likedSeries[makeSeriesScopeKey(item.name, null)]);

            return (
              <div
                key={`${item.slug}-${idx}`}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-[#B6A5E0]/14 bg-[#100E1B] transition-all hover:border-[#A288D9]/50 hover:bg-[#161224]"
              >
                <button
                  type="button"
                  onClick={() =>
                    navigate(
                      {
                        categoryId: selectedCategory!.id,
                        seriesName: item.name,
                        subSeriesName: null,
                        seasonName: null,
                        showAllEpisodes: false,
                      },
                      'chronological'
                    )
                  }
                  className="flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A288D9]"
                >
                  {/* Illustrated Series Cover */}
                  <div className="relative aspect-[16/10] sm:aspect-[4/3] w-full overflow-hidden bg-[#181428]">
                    <img
                      src={item.sampleArtwork}
                      alt={`${item.name} series artwork`}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.src = '/artwork/art_full.jpg';
                      }}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#100E1B] via-[#100E1B]/20 to-transparent" />
                  </div>

                  {/* Card Body */}
                  <div className="flex flex-1 flex-col justify-between p-3 sm:p-3.5">
                    <div className="flex items-start justify-between gap-1.5">
                      <h3 className="line-clamp-2 font-display text-sm sm:text-[15px] font-semibold leading-snug text-[#E4DFF0] group-hover:text-white">
                        {item.name}
                      </h3>
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono-nums text-[11px] sm:text-xs text-[#9D94B4]">
                      <span>
                        {item.count} ep{item.count === 1 ? '' : 's'}
                      </span>
                      {subCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{subCount} shows</span>
                        </>
                      )}
                      {subCount === 0 && seasonCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{seasonCount} seasons</span>
                        </>
                      )}
                      {subCount === 0 && seasonCount === 0 && item.latestTimestamp > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans">{formatYearMonth(item.latestTimestamp)}</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleLikeSeries(item.name, null)}
                  aria-pressed={liked}
                  aria-label={liked ? `Unlike ${item.name}` : `Like ${item.name}`}
                  title={liked ? 'Liked · pinned on Continue' : 'Like series'}
                  className={`absolute right-2 top-2 z-10 flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    liked
                      ? 'border-[#E087A8]/55 bg-[#120D1E]/85 text-[#E087A8]'
                      : 'border-white/15 bg-[#090711]/65 text-[#E4DFF0]/80 hover:bg-[#120D1E]/85 hover:text-white'
                  }`}
                >
                  <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
                </button>

                {stats && stats.touched > 0 && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-[#1C1730]">
                    <div
                      className="h-full bg-[#A288D9]"
                      style={{ width: `${Math.max(8, Math.round(ratio * 100))}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* LEVEL 3: 2-Up Illustrated Sub-Series Cards (e.g. Star Trek shows, Read With Me books) */}
      {currentLevel === 'subSeries' && selectedSeriesObj && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {selectedSeriesObj.subSeries.map((sub, idx) => {
            const subStats = listeningCounts.bySubSeries.get(
              `${selectedSeriesObj.name}::${sub.name}`
            );
            const ratio =
              subStats && sub.count > 0 ? Math.min(1, subStats.completed / sub.count) : 0;
            const liked = Boolean(
              likedSeries[makeSeriesScopeKey(selectedSeriesObj.name, sub.name)]
            );

            return (
              <div
                key={`${sub.slug}-${idx}`}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-[#B6A5E0]/14 bg-[#100E1B] transition-all hover:border-[#A288D9]/50 hover:bg-[#161224]"
              >
                <button
                  type="button"
                  onClick={() =>
                    navigate(
                      {
                        categoryId: selectedCategory!.id,
                        seriesName: selectedSeriesObj.name,
                        subSeriesName: sub.name,
                        seasonName: null,
                        showAllEpisodes: false,
                      },
                      'chronological'
                    )
                  }
                  className="flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A288D9]"
                >
                  {/* Illustrated Sub-Series Cover */}
                  <div className="relative aspect-[16/10] sm:aspect-[4/3] w-full overflow-hidden bg-[#181428]">
                    <img
                      src={sub.sampleArtwork}
                      alt={`${sub.name} artwork`}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.src = selectedSeriesObj.sampleArtwork || '/artwork/art_full.jpg';
                      }}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#100E1B] via-[#100E1B]/20 to-transparent" />
                  </div>

                  {/* Card Body */}
                  <div className="flex flex-1 flex-col justify-between p-3 sm:p-3.5">
                    <div className="flex items-start justify-between gap-1.5">
                      <h3 className="line-clamp-2 font-display text-sm sm:text-[15px] font-semibold leading-snug text-[#E4DFF0] group-hover:text-white">
                        {sub.name}
                      </h3>
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono-nums text-[11px] sm:text-xs text-[#9D94B4]">
                      <span>
                        {sub.count} ep{sub.count === 1 ? '' : 's'}
                      </span>
                      {sub.seasons.length >= 2 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{sub.seasons.length} seasons</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleLikeSeries(selectedSeriesObj.name, sub.name)}
                  aria-pressed={liked}
                  aria-label={liked ? `Unlike ${sub.name}` : `Like ${sub.name}`}
                  title={liked ? 'Liked · pinned on Continue' : 'Like series'}
                  className={`absolute right-2 top-2 z-10 flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    liked
                      ? 'border-[#E087A8]/55 bg-[#120D1E]/85 text-[#E087A8]'
                      : 'border-white/15 bg-[#090711]/65 text-[#E4DFF0]/80 hover:bg-[#120D1E]/85 hover:text-white'
                  }`}
                >
                  <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
                </button>

                {subStats && subStats.touched > 0 && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-[#1C1730]">
                    <div
                      className="h-full bg-[#A288D9]"
                      style={{ width: `${Math.max(8, Math.round(ratio * 100))}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* SEASONS: Expandable Zippies (Accordions) Revealing Clean SeriesEpisodeItems */}
      {currentLevel === 'seasons' && selectedSeriesObj && (
        <div className="space-y-2.5">
          {seasonGroups.map((group) => {
            const isOpen = expandedSeasons.has(group.key);
            const total = group.episodes.length;
            const completionRatio = total > 0 ? Math.min(1, group.completedCount / total) : 0;
            const hasActivity = group.completedCount > 0 || group.inProgressCount > 0;

            return (
              <div
                key={group.key}
                className="overflow-hidden rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B]"
              >
                <button
                  type="button"
                  onClick={() => toggleSeasonZippy(group.key)}
                  aria-expanded={isOpen}
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A288D9]"
                >
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-display text-base font-semibold text-[#E4DFF0]">
                      {group.label}
                    </h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-nums text-xs text-[#9D94B4]">
                      <span>
                        {total} ep{total === 1 ? '' : 's'}
                      </span>
                      {hasActivity && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#B8A3E3]">
                            {group.completedCount}/{total} finished
                          </span>
                        </>
                      )}
                      {group.latestTimestamp > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans">{formatYearMonth(group.latestTimestamp)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <ChevronDown
                    className={`h-5 w-5 shrink-0 text-[#9D94B4] transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-[#E4DFF0]' : ''
                    }`}
                  />
                </button>

                {hasActivity && !isOpen && (
                  <div className="h-[2px] w-full bg-[#1C1730]">
                    <div
                      className="h-full bg-[#A288D9]/70"
                      style={{ width: `${Math.max(5, Math.round(completionRatio * 100))}%` }}
                    />
                  </div>
                )}

                {isOpen && (
                  <div className="space-y-2 border-t border-[#B6A5E0]/10 bg-[#0B0914]/60 p-2.5 sm:p-3">
                    {group.episodes.map((ep) => (
                      <SeriesEpisodeItem
                        key={ep.id}
                        episode={ep}
                        activeEpisodeId={activeEpisodeId}
                        activeCutKind={activeCutKind}
                        isPlaying={isPlaying}
                        progressMap={progressMap}
                        onPlayCut={onPlayCut}
                        onOpenEpisode={onOpenEpisode}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* FLAT EPISODE LIST (Unseasoned Series or "All episodes" view) */}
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
              onPlayCut={onPlayCut}
              onOpenEpisode={onOpenEpisode}
            />
          ))}

          {visibleCount < levelEpisodes.length && (
            <div className="pt-4 text-center">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-6 py-2.5 text-sm font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 hover:bg-[#181428]"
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
