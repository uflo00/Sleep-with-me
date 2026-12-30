import type { ComponentType } from 'react';
import {
  BookOpen,
  ChevronRight,
  Compass,
  Gift,
  Radio,
  Rss,
  Search,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  SeriesCategoryId,
  SeriesCategorySummary,
  SeriesHierarchyPath,
  SeriesSummary,
  UnifiedEpisode,
} from '../../types/podcast';
import { makeSeriesScopeKey, type ScopeListenStats } from '../../lib/episodeProgress';
import { makeSeriesMorphKey } from '../../lib/viewTransitions';
import { CatalogCard } from '../CatalogCard';
import { EpisodeRow } from '../EpisodeRow';

const CATEGORY_VISUALS: Readonly<
  Record<SeriesCategoryId, { Icon: ComponentType<{ className?: string }>; accent: string }>
> = {
  'tv-film': { Icon: Tv, accent: 'bg-accent/15 text-[#C4B3EB]' },
  'original-fiction': { Icon: Sparkles, accent: 'bg-gold/15 text-gold' },
  'read-along': { Icon: BookOpen, accent: 'bg-offline/15 text-offline-soft' },
  'non-fiction': { Icon: Compass, accent: 'bg-sage/15 text-[#9BD6BA]' },
  'bonus-editions': { Icon: Gift, accent: 'bg-rose/15 text-[#E4B3A4]' },
  'feed-meta': { Icon: Radio, accent: 'bg-ink-muted/15 text-ink-soft' },
};

interface CategoryBrowseViewProps {
  categories: SeriesCategorySummary[];
  categoryArtPreviews: Map<SeriesCategoryId, string[]>;
  searchQuery: string;
  normalizedSearch: string;
  matchingSeries: SeriesSummary[];
  matchingEpisodes: UnifiedEpisode[];
  searchVisibleCount: number;
  pageSize: number;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  likedSeries: Record<string, number>;
  progressMap: Record<string, ProgressEntry>;
  downloadedMap: Record<string, OfflineDownloadMeta>;
  jobs: Record<string, DownloadJobState>;
  listenStatsBySeries: Map<string, ScopeListenStats>;
  offlineCountsBySeries: Map<string, number>;
  onSearchChange?: (q: string) => void;
  onLoadMoreSearch: () => void;
  onNavigate: (next: SeriesHierarchyPath, defaultSort?: 'chronological' | 'newest') => void;
  onOpenFeedsDirectory?: () => void;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress?: (episodeId: string, cut: CutKind) => void;
  onSelectSeries?: (seriesName: string) => void;
  onToggleLikeSeries: (seriesName: string, subSeriesName?: string | null) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
}

export function CategoryBrowseView({
  categories,
  categoryArtPreviews,
  searchQuery,
  normalizedSearch,
  matchingSeries,
  matchingEpisodes,
  searchVisibleCount,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  likedSeries,
  progressMap,
  downloadedMap,
  jobs,
  listenStatsBySeries,
  offlineCountsBySeries,
  onSearchChange,
  onLoadMoreSearch,
  onNavigate,
  onOpenFeedsDirectory,
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onSelectSeries,
  onToggleLikeSeries,
  onOpenEpisode,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
}: CategoryBrowseViewProps) {
  return (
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
            className="min-h-[44px] w-full rounded-xl border border-border-tint/15 bg-surface pl-10 pr-10 text-sm text-ink placeholder:text-[#6C6384] focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/45"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#8C82A6] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {normalizedSearch ? (
        matchingSeries.length === 0 && matchingEpisodes.length === 0 ? (
          <div className="rounded-2xl border border-border-tint/10 bg-surface px-6 py-12 text-center">
            <p className="font-display text-lg font-medium text-ink">
              No matching series or episodes
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              Try a different title, series name, or vault number.
            </p>
            {onSearchChange && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="mt-4 inline-flex min-h-[42px] items-center rounded-xl border border-accent/40 bg-[#181428] px-4 py-2 text-xs font-medium text-ink hover:bg-[#231D3A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Series
                  </h2>
                  <span className="font-mono-nums text-xs text-ink-subtle">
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
                        fallbackArtworkSrc="/artwork/default-cover.svg"
                        metaItems={metaItems}
                        stats={listenStatsBySeries.get(item.name)}
                        offlineCount={offlineCountsBySeries.get(item.name) ?? 0}
                        liked={Boolean(likedSeries[makeSeriesScopeKey(item.name, null)])}
                        morphKey={makeSeriesMorphKey(item.name)}
                        onSelect={() => {
                          onSearchChange?.('');
                          onNavigate(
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
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Episodes
                  </h2>
                  <span className="font-mono-nums text-xs text-ink-subtle">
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
                        onClick={onLoadMoreSearch}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border-tint/15 bg-surface px-6 py-2.5 text-sm font-medium text-ink hover:border-accent/45 hover:bg-[#181428] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        Load More ({(matchingEpisodes.length - searchVisibleCount).toLocaleString()}{' '}
                        remaining)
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
                  onNavigate({
                    categoryId: cat.id,
                    seriesName: null,
                    subSeriesName: null,
                    seasonName: null,
                    showAllEpisodes: false,
                  })
                }
                className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-border-tint/12 bg-surface p-3.5 text-left transition-colors hover:border-accent/45 hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:p-5"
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
                              className="h-7 w-7 rounded-lg border-2 border-surface bg-[#181428] object-cover shadow-sm transition-transform duration-200 group-hover:scale-105 sm:h-8 sm:w-8"
                            />
                          ))}
                        </span>
                      )}
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                    />
                  </span>

                  <span className="mt-3 block font-display text-sm font-semibold leading-snug text-ink group-hover:text-white sm:text-lg">
                    {cat.label}
                  </span>
                  <span className="mt-1 line-clamp-2 block text-xs leading-relaxed text-ink-muted">
                    {cat.description}
                  </span>
                </span>

                <span className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 border-t border-border-tint/10 pt-2.5 font-mono-nums text-[11px] text-ink-muted sm:text-xs">
                  <span>{cat.seriesCount} series</span>
                  <span aria-hidden="true">·</span>
                  <span>{cat.episodeCount.toLocaleString()} eps</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {!normalizedSearch && onOpenFeedsDirectory && (
        <button
          type="button"
          onClick={onOpenFeedsDirectory}
          className="group flex w-full items-center justify-between gap-3 rounded-2xl border border-border-tint/12 bg-surface px-4 py-3.5 text-left transition-colors hover:border-accent/45 hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
              <Rss className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-ink group-hover:text-white">
                Listen in your own podcast app
              </span>
              <span className="mt-0.5 block text-xs text-ink-muted">
                Browse per-series RSS feeds (Full &amp; Story Only) or bulk export as OPML
              </span>
            </span>
          </span>
          <ChevronRight
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
          />
        </button>
      )}
    </div>
  );
}
