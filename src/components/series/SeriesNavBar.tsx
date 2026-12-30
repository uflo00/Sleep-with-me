import { ArrowUpDown, Check, ChevronLeft } from 'lucide-react';
import {
  EMPTY_SERIES_PATH,
  type SeriesCategorySummary,
  type SeriesHierarchyPath,
  type SeriesSummary,
  type SubSeriesSummary,
} from '../../types/podcast';
import type { ScopeListenStats } from '../../lib/episodeProgress';

export type DirectoryLevel = 'categories' | 'series' | 'subSeries' | 'seasons' | 'episodes';

interface SeriesNavBarProps {
  path: SeriesHierarchyPath;
  currentLevel: DirectoryLevel;
  selectedCategory: SeriesCategorySummary;
  selectedSeriesObj: SeriesSummary | null;
  selectedSubSeriesObj: SubSeriesSummary | null;
  backLabel: string;
  scopeEpisodeCount: number;
  seasonCount: number;
  allSeasonsExpanded: boolean;
  activeScopeListenStats: ScopeListenStats | null;
  hideListened: boolean;
  sortMode: 'chronological' | 'newest';
  onBack: () => void;
  onNavigate: (next: SeriesHierarchyPath, defaultSort?: 'chronological' | 'newest') => void;
  onToggleExpandAllSeasons: () => void;
  onToggleHideListened: () => void;
  onToggleSortMode: () => void;
}

export function SeriesNavBar({
  path,
  currentLevel,
  selectedCategory,
  selectedSeriesObj,
  selectedSubSeriesObj,
  backLabel,
  scopeEpisodeCount,
  seasonCount,
  allSeasonsExpanded,
  activeScopeListenStats,
  hideListened,
  sortMode,
  onBack,
  onNavigate,
  onToggleExpandAllSeasons,
  onToggleHideListened,
  onToggleSortMode,
}: SeriesNavBarProps) {
  return (
    <div className="space-y-2 border-b border-border-tint/10 pb-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="-ml-2 inline-flex min-h-[44px] min-w-0 items-center gap-1 rounded-xl px-2 py-2 text-sm font-medium text-[#C4B3EB] transition-colors hover:bg-surface-elevated hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ChevronLeft className="h-5 w-5 shrink-0" />
          <span className="max-w-[180px] truncate sm:max-w-[260px]">{backLabel}</span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {(currentLevel === 'series' || currentLevel === 'subSeries') &&
            scopeEpisodeCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate({ ...path, showAllEpisodes: true }, 'chronological')}
                className="inline-flex min-h-[38px] items-center whitespace-nowrap rounded-xl border border-border-tint/15 bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft hover:border-accent/45 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                All {scopeEpisodeCount.toLocaleString()}
              </button>
            )}

          {currentLevel === 'seasons' && seasonCount > 0 && (
            <button
              type="button"
              onClick={onToggleExpandAllSeasons}
              className="inline-flex min-h-[38px] items-center whitespace-nowrap rounded-xl border border-border-tint/15 bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft hover:border-accent/45 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {allSeasonsExpanded ? 'Collapse all' : 'Expand all'}
            </button>
          )}

          {(currentLevel === 'episodes' || currentLevel === 'seasons') &&
            (hideListened ||
              (activeScopeListenStats &&
                activeScopeListenStats.listenedCount > 0 &&
                !activeScopeListenStats.isAllListened)) && (
              <button
                type="button"
                onClick={onToggleHideListened}
                aria-pressed={hideListened}
                className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  hideListened
                    ? 'border-[#7EC8B0]/45 bg-[#7EC8B0]/14 text-[#8ED6BE]'
                    : 'border-border-tint/15 bg-surface text-ink-soft hover:border-accent/45 hover:text-ink'
                }`}
              >
                <Check className="h-3.5 w-3.5" />
                <span>Unplayed</span>
              </button>
            )}

          {(currentLevel === 'episodes' || currentLevel === 'seasons') && (
            <button
              type="button"
              onClick={onToggleSortMode}
              aria-label={
                sortMode === 'chronological'
                  ? 'Sorted oldest first — switch to newest first'
                  : 'Sorted newest first — switch to oldest first'
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-border-tint/15 bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft hover:border-accent/45 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
          onClick={() => onNavigate(EMPTY_SERIES_PATH)}
          className="rounded px-1 text-[#B8A3E3] hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        >
          Catalog
        </button>
        <span aria-hidden="true">/</span>
        {selectedSeriesObj || path.showAllEpisodes ? (
          <button
            type="button"
            onClick={() =>
              onNavigate({
                categoryId: selectedCategory.id,
                seriesName: null,
                subSeriesName: null,
                seasonName: null,
                showAllEpisodes: false,
              })
            }
            className="rounded px-1 text-[#B8A3E3] hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
          >
            {selectedCategory.label}
          </button>
        ) : (
          <span aria-current="page" className="px-1 text-ink">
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
                  onNavigate({
                    categoryId: selectedCategory.id,
                    seriesName: selectedSeriesObj.name,
                    subSeriesName: null,
                    seasonName: null,
                    showAllEpisodes: false,
                  })
                }
                className="rounded px-1 text-[#B8A3E3] hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
              >
                {selectedSeriesObj.name}
              </button>
            ) : (
              <span aria-current="page" className="px-1 text-ink">
                {selectedSeriesObj.name}
              </span>
            )}
          </>
        )}
        {selectedSubSeriesObj && (
          <>
            <span aria-hidden="true">/</span>
            <span aria-current="page" className="px-1 text-ink">
              {selectedSubSeriesObj.name}
            </span>
          </>
        )}
      </nav>
    </div>
  );
}
