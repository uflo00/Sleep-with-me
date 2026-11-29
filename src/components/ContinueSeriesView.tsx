import { useCallback, useState } from 'react';
import { Heart } from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  UnifiedEpisode,
} from '../types/podcast';
import type { ContinueSeriesItem } from '../lib/continueSeries';
import { ContinueSeriesCard, type PendingHeartTarget } from './ContinueSeriesCard';
import { ModalDialog } from './ModalDialog';

interface ContinueSeriesViewProps {
  items: ContinueSeriesItem[];
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress: (episodeId: string, cut: CutKind) => void;
  onDismissUpNext: (scopeKey: string, episodeId: string) => void;
  onToggleLikeSeries: (seriesName: string, subSeriesName?: string | null) => void;
  onOpenEpisode: (episode: UnifiedEpisode) => void;
  onSelectSeries: (seriesName: string, subSeries?: string | null, season?: string | null) => void;
  onBrowseSeries: () => void;
  onBrowseHome: () => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
}

export function ContinueSeriesView({
  items,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  downloadedMap = {},
  jobs = {},
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onDismissUpNext,
  onToggleLikeSeries,
  onOpenEpisode,
  onSelectSeries,
  onBrowseSeries,
  onBrowseHome,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
}: ContinueSeriesViewProps) {
  const [pendingHeartTarget, setPendingHeartTarget] = useState<PendingHeartTarget | null>(null);

  const handleCloseConfirm = useCallback(() => {
    setPendingHeartTarget(null);
  }, []);

  const handleConfirmHeartToggle = () => {
    if (!pendingHeartTarget) return;
    onToggleLikeSeries(
      pendingHeartTarget.likeTargetSeries,
      pendingHeartTarget.likeTargetSubSeries
    );
    setPendingHeartTarget(null);
  };

  return (
    <section aria-label="Continue listening by series" className="space-y-5">
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <h1 className="font-display text-2xl font-semibold text-[#E4DFF0]">Continue</h1>
            {items.length > 0 && (
              <span className="font-mono-nums text-xs text-[#7D7496]">
                {items.length} series
              </span>
            )}
          </div>
          <span className="text-xs text-[#9D94B4]">Last played → Up next</span>
        </div>
        {items.length > 0 && (
          <p className="text-xs text-[#7D7496]">
            Play the next episode in one tap, resume or restart your last one, or jump to the series.
          </p>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-[#B6A5E0]/10 bg-[#100E1B] px-6 py-12 text-center">
          <p className="font-display text-lg font-medium text-[#E4DFF0]">
            Nothing to continue yet
          </p>
          <p className="mt-1.5 text-sm text-[#9D94B4]">
            Series you like in the Catalog or episodes you start playing will appear here so you
            can play the next episode in one tap, resume where you left off, or jump back into the
            series.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onBrowseSeries}
              className="inline-flex min-h-[42px] items-center rounded-xl bg-[#A288D9] px-4 py-2 text-xs font-medium text-[#090711] hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
            >
              Browse Catalog
            </button>
            <button
              type="button"
              onClick={onBrowseHome}
              className="inline-flex min-h-[42px] items-center rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-4 py-2 text-xs font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              Latest Episodes
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <ContinueSeriesCard
              key={item.scopeKey}
              item={item}
              activeEpisodeId={activeEpisodeId}
              activeCutKind={activeCutKind}
              isPlaying={isPlaying}
              downloadedMap={downloadedMap}
              jobs={jobs}
              onPlayCut={onPlayCut}
              onRestartCut={onRestartCut}
              onMarkFinished={onMarkFinished}
              onDismissProgress={onDismissProgress}
              onDismissUpNext={onDismissUpNext}
              onRequestHeartToggle={setPendingHeartTarget}
              onOpenEpisode={onOpenEpisode}
              onSelectSeries={onSelectSeries}
              onRequestEpisodeDownload={onRequestEpisodeDownload}
              onManageEpisodeDownloads={onManageEpisodeDownloads}
              onCancelDownload={onCancelDownload}
            />
          ))}
        </div>
      )}

      <ModalDialog
        isOpen={Boolean(pendingHeartTarget)}
        onClose={handleCloseConfirm}
        ariaLabelledBy="continue-heart-confirm-title"
        backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        containerClassName="w-full max-w-sm rounded-2xl border border-[#B6A5E0]/20 bg-[#100E1B] p-5 shadow-2xl"
      >
        {pendingHeartTarget && (
          <>
            <div className="flex items-start gap-3">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                  pendingHeartTarget.isLiked
                    ? 'border-[#E087A8]/30 bg-[#E087A8]/12 text-[#E087A8]'
                    : 'border-[#A288D9]/30 bg-[#A288D9]/12 text-[#E087A8]'
                }`}
              >
                <Heart
                  className={`h-5 w-5 ${pendingHeartTarget.isLiked ? 'fill-current' : ''}`}
                />
              </div>
              <div className="min-w-0 flex-1">
                <h2
                  id="continue-heart-confirm-title"
                  className="font-display text-base font-semibold text-[#EAE6F3]"
                >
                  {pendingHeartTarget.isLiked
                    ? `Unlike ${pendingHeartTarget.seriesTitle}?`
                    : `Like ${pendingHeartTarget.seriesTitle}?`}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#9D94B4]">
                  {pendingHeartTarget.isLiked
                    ? 'This series will no longer stay pinned on your Continue tab automatically. Your listening progress will be kept.'
                    : 'Liked series stay pinned on your Continue tab so you can always jump right back in.'}
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleCloseConfirm}
                className="inline-flex min-h-[42px] items-center rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-4 text-xs font-medium text-[#D3CCE3] transition-colors hover:border-[#A288D9]/45 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmHeartToggle}
                className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  pendingHeartTarget.isLiked
                    ? 'bg-[#E087A8] text-[#0B0914] hover:bg-[#EA9BB8]'
                    : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                }`}
              >
                <Heart
                  className={`h-3.5 w-3.5 ${pendingHeartTarget.isLiked ? '' : 'fill-current'}`}
                />
                <span>{pendingHeartTarget.isLiked ? 'Unlike' : 'Like Series'}</span>
              </button>
            </div>
          </>
        )}
      </ModalDialog>
    </section>
  );
}
