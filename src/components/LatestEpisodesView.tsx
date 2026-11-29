import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Rss, Search, SlidersHorizontal, X } from 'lucide-react';
import type {
  CatalogResponse,
  CutFilter,
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  SeriesCategoryId,
  TypeFilter,
  UnifiedEpisode,
} from '../types/podcast';
import { getEpisodeListenCount, getEpisodeProgressSummary } from '../lib/episodeProgress';
import { makeOfflineKey } from '../lib/offlinePlanner';
import { EpisodeRow } from './EpisodeRow';

export type HomeListenFilter = 'all' | 'unplayed' | 'in_progress' | 'listened' | 'downloaded';

const TYPE_FILTERS: ReadonlyArray<{ id: TypeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'main', label: 'Main Feed' },
  { id: 'bonus', label: 'Bonus' },
  { id: 'story_exclusive', label: 'Story Exclusive' },
  { id: 'all_night', label: 'All-Night' },
  { id: 'announcement', label: 'Updates' },
];

const PAGE_SIZE = 45;

interface LatestEpisodesViewProps {
  catalog: CatalogResponse;
  recentEpisodes: UnifiedEpisode[];
  usingFreeFeeds: boolean;
  refreshing: boolean;
  searchQuery: string;
  selectedCategory: SeriesCategoryId | 'all';
  selectedSeries: string | null;
  typeFilter: TypeFilter;
  cutFilter: CutFilter;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  progressMap: Record<string, ProgressEntry>;
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
  onSearchChange: (q: string) => void;
  onCategoryChange: (cat: SeriesCategoryId | 'all') => void;
  onSeriesChange: (series: string | null) => void;
  onTypeFilterChange: (tf: TypeFilter) => void;
  onCutFilterChange: (cf: CutFilter) => void;
  onOpenFeeds: () => void;
  onRefresh: () => void;
  onPlayCut: (ep: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut: (ep: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished: (ep: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress: (episodeId: string, cut: CutKind) => void;
  onSelectSeries: (series: string) => void;
  onOpenEpisode: (ep: UnifiedEpisode) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
}

export function LatestEpisodesView({
  catalog,
  recentEpisodes,
  usingFreeFeeds,
  refreshing,
  searchQuery,
  selectedCategory,
  selectedSeries,
  typeFilter,
  cutFilter,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  progressMap,
  downloadedMap = {},
  jobs = {},
  onSearchChange,
  onCategoryChange,
  onSeriesChange,
  onTypeFilterChange,
  onCutFilterChange,
  onOpenFeeds,
  onRefresh,
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onSelectSeries,
  onOpenEpisode,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
}: LatestEpisodesViewProps) {
  const [listenFilter, setListenFilter] = useState<HomeListenFilter>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, typeFilter, cutFilter, listenFilter, selectedCategory, selectedSeries]);

  const filteredEpisodes = useMemo(() => {
    if (listenFilter === 'all') return recentEpisodes;
    return recentEpisodes.filter((ep) => {
      if (listenFilter === 'downloaded') {
        return (
          Boolean(downloadedMap[makeOfflineKey(ep.id, 'full')]) ||
          Boolean(downloadedMap[makeOfflineKey(ep.id, 'story')]) ||
          Boolean(downloadedMap[makeOfflineKey(ep.id, 'original')])
        );
      }
      const summary = getEpisodeProgressSummary(ep, progressMap, activeEpisodeId, activeCutKind);
      const isInProgress = Boolean(summary?.inProgress);
      const listenCount = summary?.listenCount ?? getEpisodeListenCount(ep, progressMap);
      if (listenFilter === 'in_progress') return isInProgress;
      if (listenFilter === 'listened') return listenCount > 0 && !isInProgress;
      return listenCount === 0 && !isInProgress;
    });
  }, [recentEpisodes, listenFilter, progressMap, downloadedMap, activeEpisodeId, activeCutKind]);

  const availableSeriesOptions = useMemo(() => {
    if (selectedCategory === 'all') return catalog.series;
    return catalog.series.filter((s) => s.category === selectedCategory);
  }, [catalog.series, selectedCategory]);

  const activeFilterCount =
    (selectedCategory !== 'all' ? 1 : 0) +
    (selectedSeries ? 1 : 0) +
    (typeFilter !== 'all' ? 1 : 0) +
    (cutFilter !== 'all' ? 1 : 0) +
    (listenFilter !== 'all' ? 1 : 0);

  const resetAllFilters = () => {
    onCategoryChange('all');
    onSeriesChange(null);
    onSearchChange('');
    onTypeFilterChange('all');
    onCutFilterChange('all');
    setListenFilter('all');
  };

  const statsSummary = usingFreeFeeds
    ? `Free public feeds · ${catalog.stats.totalUnified.toLocaleString()} episodes (${catalog.stats.linkedStoryCount.toLocaleString()} story cuts linked)`
    : `${catalog.stats.totalUnified.toLocaleString()} episodes unified across Full, Bonus${
        catalog.stats.allNightFeedCount > 0 ? ', All-Night' : ''
      } & Story-Only feeds (${catalog.stats.mergedRemasterCount} remasters paired under originals · ${catalog.stats.linkedStoryCount.toLocaleString()} story cuts linked)`;

  const visibleEpisodes = filteredEpisodes.slice(0, visibleCount);

  return (
    <section aria-label="Latest episodes" className="space-y-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <h1 className="font-display text-lg font-semibold text-[#E4DFF0]">Latest</h1>
            <span className="font-mono-nums text-xs text-[#7D7496]">
              {filteredEpisodes.length.toLocaleString()}
            </span>
          </div>
          <span className="text-xs text-[#9D94B4]">Newest to oldest</span>
        </div>
        <p className="text-xs text-[#7D7496]">{statsSummary}</p>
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
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search latest episodes, series, or vault numbers..."
              aria-label="Search episodes"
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

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setFiltersOpen((open) => !open)}
              aria-expanded={filtersOpen}
              aria-controls="home-filters-panel"
              className={`inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border px-3.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
              onClick={onOpenFeeds}
              aria-label={usingFreeFeeds ? 'Set up paid RSS feeds' : 'Manage RSS feeds'}
              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/40 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <Rss className="h-3.5 w-3.5" />
              <span>{usingFreeFeeds ? 'Paid Feeds' : 'Feeds'}</span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Refresh RSS feeds"
              title="Refresh RSS feeds"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] text-[#9D94B4] hover:border-[#A288D9]/40 hover:text-[#E4DFF0] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
                  onCategoryChange('all');
                  onSeriesChange(null);
                }}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#A288D9]/35 bg-[#181428] px-2.5 py-1 text-[#E4DFF0] hover:border-[#A288D9]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
                onClick={() => onSeriesChange(null)}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#E3C578]/35 bg-[#E3C578]/10 px-2.5 py-1 text-[#E3C578] hover:border-[#E3C578]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <span>Series: {selectedSeries}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {typeFilter !== 'all' && (
              <button
                type="button"
                onClick={() => onTypeFilterChange('all')}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#A288D9]/35 bg-[#181428] px-2.5 py-1 text-[#E4DFF0] hover:border-[#A288D9]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
                onClick={() => onCutFilterChange('all')}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[#A288D9]/35 bg-[#181428] px-2.5 py-1 text-[#E4DFF0] hover:border-[#A288D9]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
                className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border px-2.5 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  listenFilter === 'downloaded'
                    ? 'border-[#7FB3D5]/40 bg-[#7FB3D5]/12 text-[#9CC8E4] hover:border-[#7FB3D5]/65'
                    : 'border-[#7EC8B0]/35 bg-[#7EC8B0]/10 text-[#8ED6BE] hover:border-[#7EC8B0]/60'
                }`}
              >
                <span>
                  {listenFilter === 'unplayed'
                    ? 'Unplayed'
                    : listenFilter === 'in_progress'
                      ? 'In Progress'
                      : listenFilter === 'downloaded'
                        ? 'Downloaded'
                        : 'Listened'}
                </span>
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={resetAllFilters}
              className="rounded px-2 py-1 text-[#9D94B4] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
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
            {/* Show Format Categories */}
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#B6A5E0]/10 bg-[#07060D] p-1">
              <button
                type="button"
                aria-pressed={selectedCategory === 'all'}
                onClick={() => {
                  onCategoryChange('all');
                  onSeriesChange(null);
                }}
                className={`min-h-[34px] shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
                    aria-pressed={isActive}
                    onClick={() => {
                      onCategoryChange(cat.id);
                      onSeriesChange(null);
                    }}
                    className={`min-h-[34px] shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
                      aria-pressed={isActive}
                      onClick={() => onTypeFilterChange(tf.id)}
                      className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
                  onChange={(e) => setListenFilter(e.target.value as HomeListenFilter)}
                  className="min-h-[40px] rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-xs font-medium text-[#E4DFF0] focus:border-[#A288D9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]/45"
                >
                  <option value="all">All Statuses</option>
                  <option value="unplayed">Unplayed</option>
                  <option value="in_progress">In Progress</option>
                  <option value="listened">Listened</option>
                  <option value="downloaded">Downloaded Offline</option>
                </select>

                <select
                  aria-label="Filter by series"
                  value={selectedSeries ?? ''}
                  onChange={(e) => onSeriesChange(e.target.value || null)}
                  className="min-h-[40px] max-w-[230px] rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-xs font-medium text-[#E4DFF0] focus:border-[#A288D9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]/45"
                >
                  <option value="">All Series ({availableSeriesOptions.length})</option>
                  {availableSeriesOptions.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.count})
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by audio cut availability"
                  value={cutFilter}
                  onChange={(e) => onCutFilterChange(e.target.value as CutFilter)}
                  className="min-h-[40px] rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-xs font-medium text-[#E4DFF0] focus:border-[#A288D9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]/45"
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
                    className="inline-flex min-h-[40px] items-center rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-xs font-medium text-[#9D94B4] hover:border-[#A288D9]/40 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
              className="mt-4 inline-flex min-h-[44px] items-center rounded-xl border border-[#A288D9]/40 bg-[#181428] px-4 py-2 text-xs font-medium text-[#E4DFF0] hover:bg-[#231D3A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
              onSelectSeries={onSelectSeries}
              onOpenEpisode={onOpenEpisode}
              onRequestEpisodeDownload={onRequestEpisodeDownload}
              onManageEpisodeDownloads={onManageEpisodeDownloads}
              onCancelDownload={onCancelDownload}
            />
          ))}

          {visibleCount < filteredEpisodes.length && (
            <div className="pt-4 text-center">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-6 py-2.5 text-sm font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 hover:bg-[#181428] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                Load More ({(filteredEpisodes.length - visibleCount).toLocaleString()} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
