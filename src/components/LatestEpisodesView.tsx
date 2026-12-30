import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  UnifiedEpisode,
} from '../types/podcast';
import { EpisodeRow } from './EpisodeRow';

const PAGE_SIZE = 45;

interface LatestEpisodesViewProps {
  recentEpisodes: UnifiedEpisode[];
  refreshing: boolean;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  progressMap: Record<string, ProgressEntry>;
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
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
  recentEpisodes,
  refreshing,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  progressMap,
  downloadedMap = {},
  jobs = {},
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
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [recentEpisodes]);

  const visibleEpisodes = recentEpisodes.slice(0, visibleCount);

  return (
    <section aria-label="Current episodes" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-semibold text-[#E4DFF0]">Current</h1>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh RSS feeds"
          title="Refresh RSS feeds"
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] text-[#9D94B4] transition-colors hover:border-[#A288D9]/40 hover:text-[#E4DFF0] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Episode Rows */}
      {visibleEpisodes.length === 0 ? (
        <div className="rounded-2xl border border-[#B6A5E0]/10 bg-[#100E1B] px-6 py-12 text-center">
          <p className="font-display text-lg font-medium text-[#E4DFF0]">No episodes available</p>
          <p className="mt-1 text-sm text-[#9D94B4]">
            Try refreshing your feeds to load the latest episodes.
          </p>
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

          {visibleCount < recentEpisodes.length && (
            <div className="pt-4 text-center">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-6 py-2.5 text-sm font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 hover:bg-[#181428] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                Load More
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
