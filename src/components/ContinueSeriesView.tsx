import { useCallback, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ChevronRight,
  Heart,
  Loader2,
  Play,
  RotateCcw,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  UnifiedEpisode,
} from '../types/podcast';
import type { ContinueSeriesItem } from '../lib/continueSeries';
import {
  formatEpisodeOrderLabel,
  getCutDurationLabel,
  getCutLabel,
} from '../lib/format';
import { makeOfflineKey } from '../lib/offlinePlanner';
import { ArtworkImage } from './ArtworkImage';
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
  onRemoveSeries: (item: ContinueSeriesItem) => void;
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
  onRemoveSeries,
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
  const [activeActionScopeKey, setActiveActionScopeKey] = useState<string | null>(null);

  const activeActionItem = useMemo(
    () => (activeActionScopeKey ? items.find((i) => i.scopeKey === activeActionScopeKey) ?? null : null),
    [activeActionScopeKey, items]
  );

  const handleCloseConfirm = useCallback(() => {
    setPendingHeartTarget(null);
  }, []);

  const handleCloseActions = useCallback(() => {
    setActiveActionScopeKey(null);
  }, []);

  const handleOpenActions = useCallback((item: ContinueSeriesItem) => {
    setActiveActionScopeKey(item.scopeKey);
  }, []);

  const handleConfirmHeartToggle = () => {
    if (!pendingHeartTarget) return;
    onToggleLikeSeries(
      pendingHeartTarget.likeTargetSeries,
      pendingHeartTarget.likeTargetSubSeries
    );
    setPendingHeartTarget(null);
  };

  // Compute action sheet details for the currently selected series card
  const sheetDetails = useMemo(() => {
    if (!activeActionItem) return null;
    const item = activeActionItem;
    const seriesTitle = item.subSeries ? `${item.series} · ${item.subSeries}` : item.series;
    const showUpNextHero = Boolean(item.nextEpisode && item.nextPreferredCut);
    const primaryNextCut: CutKind = item.nextPreferredCut ?? 'full';
    const hasDualNextCuts = Boolean(item.nextEpisode?.fullCut && item.nextEpisode?.storyCut);
    const alternateNextCut: CutKind | null =
      showUpNextHero && hasDualNextCuts
        ? primaryNextCut === 'story'
          ? 'full'
          : 'story'
        : null;
    const altNextDuration =
      item.nextEpisode && alternateNextCut
        ? getCutDurationLabel(item.nextEpisode, alternateNextCut)
        : '';

    const companionNext = item.nextStoryEpisode
      ? {
          episode: item.nextStoryEpisode,
          cutKind: 'story' as CutKind,
          isStory: true,
          label: `Play Next ${getCutLabel(item.nextStoryEpisode, 'story')}`,
          duration: getCutDurationLabel(item.nextStoryEpisode, 'story'),
          epTag: formatEpisodeOrderLabel(
            item.nextStoryEpisode.episodeOrder,
            item.nextStoryEpisode.episodeOrderEnd
          ),
        }
      : item.nextFullEpisode
        ? {
            episode: item.nextFullEpisode,
            cutKind: (item.nextFullEpisode.fullCut ? 'full' : 'original') as CutKind,
            isStory: false,
            label: `Play Next ${getCutLabel(
              item.nextFullEpisode,
              item.nextFullEpisode.fullCut ? 'full' : 'original'
            )}`,
            duration: getCutDurationLabel(
              item.nextFullEpisode,
              item.nextFullEpisode.fullCut ? 'full' : 'original'
            ),
            epTag: formatEpisodeOrderLabel(
              item.nextFullEpisode.episodeOrder,
              item.nextFullEpisode.episodeOrderEnd
            ),
          }
        : null;

    const downloadTarget = item.nextEpisode ?? item.currentEpisode;
    const downloadKeys = [
      makeOfflineKey(downloadTarget.id, 'full'),
      makeOfflineKey(downloadTarget.id, 'story'),
      makeOfflineKey(downloadTarget.id, 'original'),
    ];
    const savedMetas = downloadKeys.map((k) => downloadedMap[k]).filter(Boolean);
    const activeJob = downloadKeys
      .map((k) => jobs[k])
      .find((j) => j && (j.status === 'downloading' || j.status === 'queued'));
    const downloadEpTag = formatEpisodeOrderLabel(
      downloadTarget.episodeOrder,
      downloadTarget.episodeOrderEnd
    );

    const prevEpTag = formatEpisodeOrderLabel(
      item.currentEpisode.episodeOrder,
      item.currentEpisode.episodeOrderEnd
    );

    return {
      item,
      seriesTitle,
      alternateNextCut,
      altNextDuration,
      companionNext,
      downloadTarget,
      downloadEpTag,
      savedMetas,
      activeJob,
      prevEpTag,
    };
  }, [activeActionItem, downloadedMap, jobs]);

  return (
    <section aria-label="Continue listening by series" className="space-y-4">
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h1 className="font-display text-2xl font-semibold text-[#E4DFF0]">Continue</h1>
          {items.length > 0 && (
            <span className="font-mono-nums text-xs text-[#7D7496]">
              {items.length} {items.length === 1 ? 'series' : 'series'}
            </span>
          )}
        </div>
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
              Current Episodes
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3.5">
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
              onOpenActions={handleOpenActions}
              onOpenEpisode={onOpenEpisode}
              onSelectSeries={onSelectSeries}
            />
          ))}
        </div>
      )}

      {/* SERIES OVERFLOW ACTION SHEET */}
      <ModalDialog
        isOpen={Boolean(sheetDetails)}
        onClose={handleCloseActions}
        ariaLabelledBy="continue-actions-sheet-title"
        backdropClassName="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
        containerClassName="w-full max-w-md rounded-t-2xl border border-[#B6A5E0]/20 bg-[#120F1F] p-4 pb-6 shadow-2xl sm:rounded-2xl sm:p-5"
      >
        {sheetDetails && (
          <div className="space-y-3">
            {/* Sheet Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#B6A5E0]/12 pb-3">
              <div className="flex min-w-0 items-center gap-3">
                <ArtworkImage
                  src={
                    sheetDetails.item.nextEpisode?.artworkUrl ||
                    sheetDetails.item.currentEpisode.artworkUrl
                  }
                  fallbackSrc={
                    sheetDetails.item.currentEpisode.fallbackArtwork || '/artwork/default-cover.svg'
                  }
                  alt={`${sheetDetails.seriesTitle} artwork`}
                  className="h-10 w-10 shrink-0 rounded-xl border border-[#B6A5E0]/15 bg-[#181428] object-cover"
                />
                <div className="min-w-0">
                  <h2
                    id="continue-actions-sheet-title"
                    className="truncate font-display text-base font-semibold text-[#F0ECF8]"
                  >
                    {sheetDetails.seriesTitle}
                  </h2>
                  <p className="truncate text-xs text-[#9D94B4]">
                    {sheetDetails.item.nextEpisode
                      ? `Up next: ${sheetDetails.item.nextEpisode.displayTitle}`
                      : sheetDetails.item.currentEpisode.displayTitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseActions}
                aria-label="Close options"
                className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-xl text-[#9D94B4] transition-colors hover:bg-[#1C1730] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Action Rows */}
            <div className="space-y-1">
              {sheetDetails.item.nextEpisode && sheetDetails.alternateNextCut && (
                <button
                  type="button"
                  onClick={() => {
                    onRestartCut(sheetDetails.item.nextEpisode!, sheetDetails.alternateNextCut!);
                    handleCloseActions();
                  }}
                  className="flex w-full min-h-[44px] items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#EAE6F3] transition-colors hover:bg-[#1C1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    {sheetDetails.alternateNextCut === 'story' ? (
                      <Sparkles className="h-4 w-4 shrink-0 text-[#E3C578]" aria-hidden="true" />
                    ) : (
                      <Play className="h-4 w-4 shrink-0 text-[#A288D9]" aria-hidden="true" />
                    )}
                    <span className="truncate">
                      Play {getCutLabel(sheetDetails.item.nextEpisode, sheetDetails.alternateNextCut)} instead
                    </span>
                  </span>
                  {sheetDetails.altNextDuration && (
                    <span className="shrink-0 font-mono-nums text-xs text-[#8C82A6]">
                      {sheetDetails.altNextDuration}
                    </span>
                  )}
                </button>
              )}

              {sheetDetails.companionNext && (
                <button
                  type="button"
                  onClick={() => {
                    onRestartCut(
                      sheetDetails.companionNext!.episode,
                      sheetDetails.companionNext!.cutKind
                    );
                    handleCloseActions();
                  }}
                  className="flex w-full min-h-[44px] items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#EAE6F3] transition-colors hover:bg-[#1C1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    {sheetDetails.companionNext.isStory ? (
                      <Sparkles className="h-4 w-4 shrink-0 text-[#E3C578]" aria-hidden="true" />
                    ) : (
                      <SkipForward className="h-4 w-4 shrink-0 text-[#A288D9]" aria-hidden="true" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate">{sheetDetails.companionNext.label}</span>
                      <span className="block truncate text-xs font-normal text-[#8C82A6]">
                        {sheetDetails.companionNext.epTag
                          ? `${sheetDetails.companionNext.epTag} · `
                          : ''}
                        {sheetDetails.companionNext.episode.displayTitle}
                      </span>
                    </span>
                  </span>
                  {sheetDetails.companionNext.duration && (
                    <span className="shrink-0 font-mono-nums text-xs text-[#8C82A6]">
                      {sheetDetails.companionNext.duration}
                    </span>
                  )}
                </button>
              )}

              {sheetDetails.item.hasPlayHistory && (
                <button
                  type="button"
                  onClick={() => {
                    onRestartCut(
                      sheetDetails.item.currentEpisode,
                      sheetDetails.item.currentCutKind
                    );
                    handleCloseActions();
                  }}
                  className="flex w-full min-h-[44px] items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#EAE6F3] transition-colors hover:bg-[#1C1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <RotateCcw className="h-4 w-4 shrink-0 text-[#9D94B4]" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block truncate">Restart previous episode</span>
                      <span className="block truncate text-xs font-normal text-[#8C82A6]">
                        {sheetDetails.prevEpTag ? `${sheetDetails.prevEpTag} · ` : ''}
                        {sheetDetails.item.currentEpisode.displayTitle}
                      </span>
                    </span>
                  </span>
                </button>
              )}

              {sheetDetails.item.hasPlayHistory && sheetDetails.item.isCurrentInProgress && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onMarkFinished(
                        sheetDetails.item.currentEpisode,
                        sheetDetails.item.currentCutKind
                      );
                      handleCloseActions();
                    }}
                    className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#EAE6F3] transition-colors hover:bg-[#1C1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    <Check className="h-4 w-4 shrink-0 text-[#8ED6BE]" aria-hidden="true" />
                    <span>Mark previous episode finished</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onDismissProgress(
                        sheetDetails.item.currentEpisode.id,
                        sheetDetails.item.currentCutKind
                      );
                      handleCloseActions();
                    }}
                    className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#EAE6F3] transition-colors hover:bg-[#1C1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    <X className="h-4 w-4 shrink-0 text-[#9D94B4]" aria-hidden="true" />
                    <span>Clear previous episode progress</span>
                  </button>
                </>
              )}

              {onRequestEpisodeDownload && onManageEpisodeDownloads && onCancelDownload && (
                <button
                  type="button"
                  onClick={() => {
                    if (sheetDetails.activeJob) {
                      onCancelDownload(sheetDetails.activeJob.key);
                    } else if (sheetDetails.savedMetas.length > 0) {
                      onManageEpisodeDownloads(sheetDetails.downloadTarget);
                    } else {
                      onRequestEpisodeDownload(sheetDetails.downloadTarget);
                    }
                    handleCloseActions();
                  }}
                  className="flex w-full min-h-[44px] items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#EAE6F3] transition-colors hover:bg-[#1C1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    {sheetDetails.activeJob ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#9CC8E4]" aria-hidden="true" />
                    ) : sheetDetails.savedMetas.length > 0 ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#9CC8E4]" aria-hidden="true" />
                    ) : (
                      <ArrowDownToLine className="h-4 w-4 shrink-0 text-[#9D94B4]" aria-hidden="true" />
                    )}
                    <span className="truncate">
                      {sheetDetails.activeJob
                        ? `Cancel download (${Math.round(sheetDetails.activeJob.progress * 100)}%)`
                        : sheetDetails.savedMetas.length > 0
                          ? `Manage offline download`
                          : `Save ${sheetDetails.downloadEpTag || 'episode'} offline`}
                    </span>
                  </span>
                </button>
              )}

              <div className="my-1.5 border-t border-[#B6A5E0]/10" />

              <button
                type="button"
                onClick={() => {
                  const target: PendingHeartTarget = {
                    seriesTitle: sheetDetails.seriesTitle,
                    likeTargetSeries: sheetDetails.item.likeTargetSeries,
                    likeTargetSubSeries: sheetDetails.item.likeTargetSubSeries,
                    isLiked: sheetDetails.item.isLiked,
                  };
                  handleCloseActions();
                  setPendingHeartTarget(target);
                }}
                className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#EAE6F3] transition-colors hover:bg-[#1C1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <Heart
                  className={`h-4 w-4 shrink-0 ${
                    sheetDetails.item.isLiked ? 'fill-[#E087A8] text-[#E087A8]' : 'text-[#9D94B4]'
                  }`}
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="block truncate">
                    {sheetDetails.item.isLiked ? 'Unpin series' : 'Pin series to Continue'}
                  </span>
                  <span className="block truncate text-xs font-normal text-[#8C82A6]">
                    {sheetDetails.item.isLiked
                      ? 'Pinned series always stay on Continue'
                      : 'Keep pinned on Continue automatically'}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onSelectSeries(sheetDetails.item.series, sheetDetails.item.subSeries, null);
                  handleCloseActions();
                }}
                className="flex w-full min-h-[44px] items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#EAE6F3] transition-colors hover:bg-[#1C1730] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <span className="flex items-center gap-2.5">
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#9D94B4]" aria-hidden="true" />
                  <span>Open series page</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onRemoveSeries(sheetDetails.item);
                  handleCloseActions();
                }}
                className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#E087A8] transition-colors hover:bg-[#E087A8]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E087A8]"
              >
                <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate">Remove from Continue</span>
                  <span className="block truncate text-xs font-normal text-[#E087A8]/75">
                    {sheetDetails.item.isLiked
                      ? 'Unpins series · keeps listening history'
                      : 'Keeps your listening history'}
                  </span>
                </span>
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* LIKE / UNLIKE CONFIRMATION DIALOG */}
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
