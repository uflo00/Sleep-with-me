import type { ReactNode } from 'react';
import { ArrowDownToLine, CheckCircle2, Heart, Loader2 } from 'lucide-react';
import type { SeriesSummary, SubSeriesSummary, UnifiedEpisode } from '../../types/podcast';
import type { OfflineScopeStats } from '../../lib/offlinePlanner';
import { makeSeriesMorphKey } from '../../lib/viewTransitions';
import { ArtworkImage } from '../ArtworkImage';

interface SeriesHeadingProps {
  title: string;
  subtitle: string;
  artwork: string | null;
  selectedSeriesObj: SeriesSummary | null;
  selectedSubSeriesObj: SubSeriesSummary | null;
  activeScopeEpisodes: UnifiedEpisode[];
  activeScopeOfflineStats: OfflineScopeStats;
  isLiked: boolean;
  rssAction?: ReactNode;
  onRequestBulkDownload?: (
    scopeKind: 'season' | 'series',
    scopeLabel: string,
    episodes: UnifiedEpisode[]
  ) => void;
  onToggleLikeSeries: (seriesName: string, subSeriesName?: string | null) => void;
}

export function SeriesHeading({
  title,
  subtitle,
  artwork,
  selectedSeriesObj,
  selectedSubSeriesObj,
  activeScopeEpisodes,
  activeScopeOfflineStats,
  isLiked,
  rssAction,
  onRequestBulkDownload,
  onToggleLikeSeries,
}: SeriesHeadingProps) {
  return (
    <div className="flex items-center justify-between gap-3.5 sm:gap-4">
      <div className="flex min-w-0 items-center gap-3.5 sm:gap-4">
        {artwork && (
          <div
            data-vt-key={
              selectedSeriesObj
                ? makeSeriesMorphKey(selectedSeriesObj.name, selectedSubSeriesObj?.name)
                : undefined
            }
            className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-border-tint/20 bg-[#181428] shadow-md shadow-black/40 sm:h-16 sm:w-16"
          >
            <ArtworkImage
              src={artwork}
              fallbackSrc="/artwork/default-cover.svg"
              alt={`${title} artwork`}
              loading="eager"
              className="h-full w-full object-cover"
            />
          </div>
        )}
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold text-ink">{title}</h1>
          <p className="mt-1 text-xs text-ink-muted sm:text-sm">{subtitle}</p>
        </div>
      </div>

      {selectedSeriesObj && (
        <div className="flex shrink-0 items-center gap-1.5">
          {rssAction}
          {onRequestBulkDownload && activeScopeEpisodes.length > 0 && (
            <button
              type="button"
              onClick={() => onRequestBulkDownload('series', title, activeScopeEpisodes)}
              aria-label={`Download ${title} for offline listening`}
              title={
                activeScopeOfflineStats.activeCount > 0
                  ? `Downloading ${activeScopeOfflineStats.activeCount} — tap to manage`
                  : activeScopeOfflineStats.allDownloaded
                    ? 'Series saved offline · tap to manage'
                    : activeScopeOfflineStats.downloadedEpisodes > 0
                      ? `${activeScopeOfflineStats.downloadedEpisodes}/${activeScopeOfflineStats.totalEpisodes} saved offline · tap to manage`
                      : `Download ${title} for offline listening`
              }
              className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offline ${
                activeScopeOfflineStats.activeCount > 0 ||
                activeScopeOfflineStats.downloadedEpisodes > 0
                  ? 'border-offline/45 bg-offline/14 text-offline-soft hover:border-offline/70'
                  : 'border-border-tint/15 bg-surface text-ink-soft hover:border-offline/45 hover:text-offline-soft'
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
                    {activeScopeOfflineStats.downloadedEpisodes}/
                    {activeScopeOfflineStats.totalEpisodes}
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
            aria-pressed={isLiked}
            aria-label={isLiked ? `Unlike ${title}` : `Like ${title}`}
            title={
              isLiked ? 'Liked · pinned on Continue tab' : 'Like series to pin on Continue tab'
            }
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              isLiked
                ? 'border-[#E087A8]/45 bg-[#E087A8]/15 text-[#F2A7C3]'
                : 'border-border-tint/15 bg-surface text-ink-soft hover:border-accent/45 hover:text-ink'
            }`}
          >
            <Heart className={`h-4 w-4 ${isLiked ? 'fill-current text-[#E087A8]' : ''}`} />
            <span className="hidden sm:inline">{isLiked ? 'Liked' : 'Like'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
