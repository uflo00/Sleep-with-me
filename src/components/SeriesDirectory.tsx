import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpDown, ChevronRight } from 'lucide-react';
import type {
  CutKind,
  ProgressEntry,
  SeriesCategoryId,
  SeriesCategorySummary,
  SeriesSummary,
  UnifiedEpisode,
} from '../types/podcast';
import { EpisodeRow } from './EpisodeRow';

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
  favorites: string[];
  progressMap: Record<string, ProgressEntry>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onToggleFavorite: (episodeId: string) => void;
  onSelectSeriesFromRow: (seriesName: string) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
}

const OTHER_SEASON_KEY = '__other__';
const PAGE_SIZE = 45;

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
  favorites,
  progressMap,
  onPlayCut,
  onToggleFavorite,
  onSelectSeriesFromRow,
  onOpenEpisode,
}: SeriesDirectoryProps) {
  const [sortMode, setSortMode] = useState<'chronological' | 'newest'>('chronological');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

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

  const categoryArtworkMap = useMemo(() => {
    const map = new Map<SeriesCategoryId, string>();
    for (const s of series) {
      if (!map.has(s.category) && s.sampleArtwork) {
        map.set(s.category, s.sampleArtwork);
      }
    }
    return map;
  }, [series]);

  // Determine which hierarchy level we are currently at:
  // 1. 'categories' -> Top-level cards (6 format categories)
  // 2. 'series' -> Series cards inside selectedCategory
  // 3. 'subSeries' -> Sub-series cards inside selectedSeriesObj (e.g. Star Trek shows, Read With Me books)
  // 4. 'seasons' -> Season cards inside selectedSubSeriesObj OR selectedSeriesObj
  // 5. 'episodes' -> Leaf episode list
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
    if (activeSeasons.length >= 2 && !path.seasonName) {
      return 'seasons' as const;
    }
    return 'episodes' as const;
  }, [
    selectedCategory,
    selectedSeriesObj,
    selectedSubSeriesObj,
    activeSeasons.length,
    path.seasonName,
    path.showAllEpisodes,
  ]);

  // Compute untagged/extra count if viewing seasons so nothing is hidden
  const untaggedInScopeCount = useMemo(() => {
    if (currentLevel !== 'seasons' || !selectedSeriesObj) return 0;
    return episodes.filter(
      (ep) =>
        ep.series === selectedSeriesObj.name &&
        (!selectedSubSeriesObj || ep.subSeries === selectedSubSeriesObj.name) &&
        !ep.season
    ).length;
  }, [currentLevel, episodes, selectedSeriesObj, selectedSubSeriesObj]);

  const levelEpisodes = useMemo(() => {
    if (currentLevel !== 'episodes' || !selectedCategory) return [];

    const filtered = episodes.filter((ep) => {
      if (ep.category !== selectedCategory.id) return false;
      if (selectedSeriesObj && ep.series !== selectedSeriesObj.name) return false;
      if (selectedSubSeriesObj && ep.subSeries !== selectedSubSeriesObj.name) return false;
      if (path.seasonName) {
        if (path.seasonName === OTHER_SEASON_KEY) {
          if (ep.season !== null) return false;
        } else if (ep.season !== path.seasonName) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...filtered];
    if (sortMode === 'newest') {
      sorted.sort((a, b) => b.timestamp - a.timestamp);
    } else if (!selectedSeriesObj) {
      // Category-wide View All: strict chronological release order
      sorted.sort((a, b) => a.timestamp - b.timestamp);
    } else {
      // Check per-season whether episodes are predominantly numbered (>50%)
      const seasonNumberedRatio = new Map<string, boolean>();
      const grouped = new Map<string, { total: number; numbered: number }>();
      for (const ep of sorted) {
        const sk = ep.season ?? '__none__';
        const cur = grouped.get(sk) ?? { total: 0, numbered: 0 };
        cur.total++;
        if (ep.episodeOrder !== null) cur.numbered++;
        grouped.set(sk, cur);
      }
      for (const [sk, stats] of grouped.entries()) {
        seasonNumberedRatio.set(sk, stats.numbered > stats.total * 0.5);
      }

      sorted.sort((a, b) => {
        const sA = a.seasonOrder ?? 999;
        const sB = b.seasonOrder ?? 999;
        if (sA !== sB) return sA - sB;

        const skA = a.season ?? '__none__';
        if (seasonNumberedRatio.get(skA)) {
          const eA = a.episodeOrder ?? 9999;
          const eB = b.episodeOrder ?? 9999;
          if (eA !== eB) return eA - eB;
        }

        return a.timestamp - b.timestamp;
      });
    }
    return sorted;
  }, [
    currentLevel,
    episodes,
    selectedCategory,
    selectedSeriesObj,
    selectedSubSeriesObj,
    path.seasonName,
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
    if (path.seasonName) {
      navigate({ ...path, seasonName: null });
      return;
    }
    if (path.subSeriesName) {
      navigate({ ...path, subSeriesName: null });
      return;
    }
    if (path.seriesName) {
      navigate({ ...path, seriesName: null });
      return;
    }
    if (path.categoryId) {
      navigate(EMPTY_SERIES_PATH);
    }
  };

  const headingInfo = useMemo(() => {
    if (!selectedCategory) {
      return {
        title: 'Series & Show Formats',
        subtitle: `Pick a format below to browse ${series.length} series, sub-shows, and seasons one level at a time.`,
      };
    }
    if (currentLevel === 'series') {
      return {
        title: selectedCategory.label,
        subtitle: selectedCategory.description,
      };
    }
    if (currentLevel === 'subSeries' && selectedSeriesObj) {
      return {
        title: selectedSeriesObj.name,
        subtitle: `${selectedSeriesObj.subSeries.length} shows & books · ${selectedSeriesObj.count} episodes total.`,
      };
    }
    if (currentLevel === 'seasons' && selectedSeriesObj) {
      const targetName = selectedSubSeriesObj
        ? `${selectedSeriesObj.name} — ${selectedSubSeriesObj.name}`
        : selectedSeriesObj.name;
      const total = selectedSubSeriesObj
        ? selectedSubSeriesObj.count
        : selectedSeriesObj.count;
      return {
        title: targetName,
        subtitle: `${activeSeasons.length} seasons & collections · ${total} episodes total.`,
      };
    }
    const leafParts = [
      selectedSeriesObj?.name,
      selectedSubSeriesObj?.name,
      path.seasonName === OTHER_SEASON_KEY ? 'Specials & Other' : path.seasonName,
    ].filter(Boolean);
    return {
      title: leafParts.length > 0 ? leafParts.join(' · ') : selectedCategory.label,
      subtitle: `${levelEpisodes.length.toLocaleString()} episode${levelEpisodes.length === 1 ? '' : 's'}`,
    };
  }, [
    selectedCategory,
    selectedSeriesObj,
    selectedSubSeriesObj,
    activeSeasons.length,
    currentLevel,
    levelEpisodes.length,
    path.seasonName,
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

  return (
    <section aria-label="Podcast series hierarchy" className="space-y-6">
      {/* Breadcrumb + Top Controls (shown whenever deeper than root) */}
      {selectedCategory && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#B6A5E0]/10 pb-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#9D94B4]">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-1.5 font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back</span>
            </button>

            <nav aria-label="Series breadcrumb" className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => navigate(EMPTY_SERIES_PATH)}
                className="min-h-[36px] rounded px-1.5 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline whitespace-nowrap shrink-0"
              >
                All Formats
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
                  className="min-h-[36px] rounded px-1.5 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline whitespace-nowrap shrink-0"
                >
                  {selectedCategory.label}
                </button>
              ) : (
                <span className="px-1.5 font-medium text-[#E4DFF0]">
                  {selectedCategory.label}
                </span>
              )}

              {selectedSeriesObj && (
                <>
                  <span aria-hidden="true">/</span>
                  {selectedSubSeriesObj || path.seasonName || path.showAllEpisodes ? (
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
                      className="min-h-[36px] rounded px-1.5 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline whitespace-nowrap shrink-0"
                    >
                      {selectedSeriesObj.name}
                    </button>
                  ) : (
                    <span className="px-1.5 font-medium text-[#E4DFF0]">
                      {selectedSeriesObj.name}
                    </span>
                  )}
                </>
              )}

              {selectedSubSeriesObj && (
                <>
                  <span aria-hidden="true">/</span>
                  {path.seasonName || path.showAllEpisodes ? (
                    <button
                      type="button"
                      onClick={() =>
                        navigate({
                          categoryId: selectedCategory.id,
                          seriesName: selectedSeriesObj?.name ?? null,
                          subSeriesName: selectedSubSeriesObj.name,
                          seasonName: null,
                          showAllEpisodes: false,
                        })
                      }
                      className="min-h-[36px] rounded px-1.5 text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline whitespace-nowrap shrink-0"
                    >
                      {selectedSubSeriesObj.name}
                    </button>
                  ) : (
                    <span className="px-1.5 font-medium text-[#E4DFF0]">
                      {selectedSubSeriesObj.name}
                    </span>
                  )}
                </>
              )}

              {path.seasonName && (
                <>
                  <span aria-hidden="true">/</span>
                  <span className="px-1.5 font-medium text-[#E4DFF0]">
                    {path.seasonName === OTHER_SEASON_KEY ? 'Specials & Other' : path.seasonName}
                  </span>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {currentLevel !== 'episodes' && scopeEpisodeCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  navigate({ ...path, showAllEpisodes: true }, 'chronological')
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#B6A5E0]/15 bg-[#100E1B] px-3.5 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <span>View all {scopeEpisodeCount.toLocaleString()} episodes</span>
              </button>
            )}

            {currentLevel === 'episodes' && (
              <button
                type="button"
                onClick={() =>
                  setSortMode((m) => (m === 'chronological' ? 'newest' : 'chronological'))
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#B6A5E0]/15 bg-[#100E1B] px-3.5 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
                <span>
                  {sortMode === 'chronological' ? 'Order: Chronological' : 'Order: Newest'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Section Title */}
      <div>
        <h2 className="font-display text-2xl font-semibold text-[#E4DFF0]">
          {headingInfo.title}
        </h2>
        <p className="mt-1 text-sm text-[#9D94B4]">{headingInfo.subtitle}</p>
      </div>

      {/* LEVEL 1: Format Category Cards (Top Level of Series) */}
      {currentLevel === 'categories' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {categories.map((cat) => {
            const art = categoryArtworkMap.get(cat.id) || '/artwork/art_full.jpg';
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
                className="group flex flex-col justify-between rounded-2xl border border-[#B6A5E0]/10 bg-[#100E1B] p-5 text-left transition-colors hover:border-[#A288D9]/40 hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <img
                      src={art}
                      alt={`${cat.label} artwork`}
                      className="h-12 w-12 shrink-0 rounded-xl object-cover opacity-90"
                    />
                    <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-semibold leading-snug text-[#E4DFF0] group-hover:text-white">
                    {cat.label}
                  </h3>
                  <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-[#9D94B4]">
                    {cat.description}
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[#B6A5E0]/10 pt-3 text-xs text-[#9D94B4] font-mono-nums">
                  <span>{cat.seriesCount} series</span>
                  <span aria-hidden="true">·</span>
                  <span>{cat.episodeCount.toLocaleString()} eps</span>
                  <span aria-hidden="true">·</span>
                  <span>{cat.storyCutCount.toLocaleString()} story</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* LEVEL 2: Series Cards within Selected Category */}
      {currentLevel === 'series' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {categorySeries.map((item, idx) => {
            const subCount = item.subSeries.length >= 2 ? item.subSeries.length : 0;
            const seasonCount = item.seasons.length >= 2 ? item.seasons.length : 0;
            return (
              <button
                key={`${item.slug}-${idx}`}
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
                className="group flex min-h-[92px] items-center gap-3.5 rounded-xl border border-[#B6A5E0]/10 bg-[#100E1B] p-4 text-left transition-colors hover:border-[#A288D9]/40 hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <img
                  src={item.sampleArtwork}
                  alt={`${item.name} artwork`}
                  className="h-12 w-12 shrink-0 rounded-lg object-cover opacity-90"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-[#E4DFF0] group-hover:text-white">
                    {item.name}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#9D94B4] font-mono-nums">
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
                        <span className="font-sans">
                          {formatYearMonth(item.latestTimestamp)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
              </button>
            );
          })}
        </div>
      )}

      {/* LEVEL 3: Sub-Series Cards (e.g. Star Trek TNG/DS9/Discovery, Read With Me Books) */}
      {currentLevel === 'subSeries' && selectedSeriesObj && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {selectedSeriesObj.subSeries.map((sub, idx) => (
            <button
              key={`${sub.slug}-${idx}`}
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
              className="group flex min-h-[92px] items-center gap-3.5 rounded-xl border border-[#B6A5E0]/10 bg-[#100E1B] p-4 text-left transition-colors hover:border-[#A288D9]/40 hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <img
                src={sub.sampleArtwork || selectedSeriesObj.sampleArtwork}
                alt={`${sub.name} artwork`}
                className="h-12 w-12 shrink-0 rounded-lg object-cover opacity-90"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[#E4DFF0] group-hover:text-white">
                  {sub.name}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#9D94B4] font-mono-nums">
                  <span>
                    {sub.count} ep{sub.count === 1 ? '' : 's'}
                  </span>
                  {sub.seasons.length >= 2 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{sub.seasons.length} seasons</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{sub.withStoryCutCount} story</span>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
            </button>
          ))}
        </div>
      )}

      {/* LEVEL 3/4: Season Cards */}
      {currentLevel === 'seasons' && selectedSeriesObj && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {activeSeasons.map((season, idx) => (
            <button
              key={`${season.slug}-${idx}`}
              type="button"
              onClick={() =>
                navigate(
                  {
                    categoryId: selectedCategory!.id,
                    seriesName: selectedSeriesObj.name,
                    subSeriesName: selectedSubSeriesObj?.name ?? null,
                    seasonName: season.name,
                    showAllEpisodes: false,
                  },
                  'chronological'
                )
              }
              className="group flex min-h-[84px] items-center justify-between gap-3.5 rounded-xl border border-[#B6A5E0]/10 bg-[#100E1B] p-4 text-left transition-colors hover:border-[#A288D9]/40 hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[#E4DFF0] group-hover:text-white">
                  {season.name}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#9D94B4] font-mono-nums">
                  <span>
                    {season.count} ep{season.count === 1 ? '' : 's'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{season.withStoryCutCount} story</span>
                  {season.latestTimestamp > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans">
                        {formatYearMonth(season.latestTimestamp)}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
            </button>
          ))}

          {untaggedInScopeCount > 0 && (
            <button
              type="button"
              onClick={() =>
                navigate(
                  {
                    categoryId: selectedCategory!.id,
                    seriesName: selectedSeriesObj.name,
                    subSeriesName: selectedSubSeriesObj?.name ?? null,
                    seasonName: OTHER_SEASON_KEY,
                    showAllEpisodes: false,
                  },
                  'chronological'
                )
              }
              className="group flex min-h-[84px] items-center justify-between gap-3.5 rounded-xl border border-[#B6A5E0]/10 bg-[#100E1B] p-4 text-left transition-colors hover:border-[#A288D9]/40 hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[#E4DFF0] group-hover:text-white">
                  Specials &amp; Other
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#9D94B4] font-mono-nums">
                  <span>
                    {untaggedInScopeCount} ep{untaggedInScopeCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
            </button>
          )}
        </div>
      )}

      {/* LEAF LEVEL: Episode Rows */}
      {currentLevel === 'episodes' && (
        <div className="space-y-2.5">
          {levelEpisodes.slice(0, visibleCount).map((ep) => (
            <EpisodeRow
              key={ep.id}
              episode={ep}
              activeEpisodeId={activeEpisodeId}
              activeCutKind={activeCutKind}
              isPlaying={isPlaying}
              isFavorite={favorites.includes(ep.id)}
              progressMap={progressMap}
              onPlayCut={onPlayCut}
              onToggleFavorite={onToggleFavorite}
              onSelectSeries={onSelectSeriesFromRow}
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
