import { memo } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Heart,
  History,
  Info,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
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
  formatTimecode,
  getCutDurationLabel,
  getCutLabel,
} from '../lib/format';
import { ArtworkImage } from './ArtworkImage';
import { EpisodeLink } from './EpisodeLink';
import { OfflineDownloadButton } from './OfflineDownloadButton';

export interface PendingHeartTarget {
  seriesTitle: string;
  likeTargetSeries: string;
  likeTargetSubSeries: string | null;
  isLiked: boolean;
}

interface ContinueSeriesCardProps {
  item: ContinueSeriesItem;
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
  onRequestHeartToggle: (target: PendingHeartTarget) => void;
  onOpenEpisode: (episode: UnifiedEpisode) => void;
  onSelectSeries: (seriesName: string, subSeries?: string | null, season?: string | null) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
}

function getShortCutLabel(cutKind: CutKind): string {
  if (cutKind === 'story') return 'Story';
  if (cutKind === 'original') return 'Original';
  return 'Full';
}

export const ContinueSeriesCard = memo(function ContinueSeriesCard({
  item,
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
  onRequestHeartToggle,
  onOpenEpisode,
  onSelectSeries,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
}: ContinueSeriesCardProps) {
  const {
    scopeKey,
    likeTargetSeries,
    likeTargetSubSeries,
    series,
    subSeries,
    currentEpisode,
    currentCutKind,
    currentProgress,
    currentListenCount,
    hasPlayHistory,
    isCurrentInProgress,
    isLiked,
    nextEpisode,
    nextPreferredCut,
    nextLabel,
    lapStats,
  } = item;

  const seriesTitle = subSeries ? `${series} · ${subSeries}` : series;
  const currentEpTag = formatEpisodeOrderLabel(
    currentEpisode.episodeOrder,
    currentEpisode.episodeOrderEnd
  );
  const isCurrentPlaying =
    activeEpisodeId === currentEpisode.id && activeCutKind === currentCutKind && isPlaying;

  const totalDur =
    currentProgress.durationSec ||
    (currentCutKind === 'story'
      ? currentEpisode.storyCut?.durationSec
      : currentCutKind === 'original'
        ? currentEpisode.originalCut?.durationSec
        : currentEpisode.fullCut?.durationSec) ||
    0;
  const ratio = totalDur > 0 ? Math.min(1, currentProgress.positionSec / totalDur) : 0;
  const pct = Math.round(ratio * 100);
  const remainingSec = totalDur > 0 ? Math.max(0, totalDur - currentProgress.positionSec) : 0;

  const nextEpTag = nextEpisode
    ? formatEpisodeOrderLabel(nextEpisode.episodeOrder, nextEpisode.episodeOrderEnd)
    : null;
  const hasDualNextCuts = Boolean(nextEpisode?.fullCut && nextEpisode?.storyCut);
  const primaryNextCut: CutKind = nextPreferredCut ?? 'full';
  const alternateNextCut: CutKind | null = hasDualNextCuts
    ? primaryNextCut === 'story'
      ? 'full'
      : 'story'
    : null;

  const isNextPrimaryPlaying = Boolean(
    nextEpisode &&
      activeEpisodeId === nextEpisode.id &&
      activeCutKind === primaryNextCut &&
      isPlaying
  );
  const isNextAltPlaying = Boolean(
    nextEpisode &&
      alternateNextCut &&
      activeEpisodeId === nextEpisode.id &&
      activeCutKind === alternateNextCut &&
      isPlaying
  );

  const nextDurationLabel = nextEpisode ? getCutDurationLabel(nextEpisode, primaryNextCut) : '';

  const lapBadgeText =
    lapStats.total > 0
      ? lapStats.currentLap >= 2
        ? `Lap ${lapStats.currentLap} · ${lapStats.doneThisLap}/${lapStats.total}`
        : lapStats.hasActivity
          ? `${lapStats.doneThisLap}/${lapStats.total}`
          : `${lapStats.total} eps`
      : null;

  const showUpNextHero = Boolean(nextEpisode && nextPreferredCut);

  return (
    <article className="overflow-hidden rounded-2xl border border-[#B6A5E0]/14 bg-[#100E1B] shadow-sm">
      {/* Series Header — clicking navigates to the Series page */}
      <div className="flex items-center justify-between gap-2 border-b border-[#B6A5E0]/10 px-4 py-2.5">
        <button
          type="button"
          onClick={() => onSelectSeries(series, subSeries, null)}
          className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
        >
          <ArtworkImage
            src={nextEpisode?.artworkUrl || currentEpisode.artworkUrl}
            fallbackSrc={currentEpisode.fallbackArtwork || '/artwork/art_full.jpg'}
            alt={`${seriesTitle} artwork`}
            className="h-9 w-9 shrink-0 rounded-lg border border-[#B6A5E0]/15 bg-[#181428] object-cover"
          />
          <span className="min-w-0 flex-1 block">
            <span className="flex items-center gap-2">
              <span className="truncate font-display text-sm font-semibold text-[#D6C9F2] group-hover:text-white">
                {seriesTitle}
              </span>
              {lapBadgeText && (
                <span className="hidden shrink-0 rounded-full border border-[#B6A5E0]/15 bg-[#171327] px-2 py-0.5 font-mono-nums text-[10px] font-medium text-[#A99FC2] sm:inline-flex">
                  {lapBadgeText}
                </span>
              )}
            </span>
            <span className="inline-flex items-center gap-0.5 text-[11px] text-[#857B9E] group-hover:text-[#B8A3E3]">
              <span>Go to series</span>
              <ChevronRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {lapBadgeText && (
            <span className="inline-flex shrink-0 rounded-full border border-[#B6A5E0]/15 bg-[#171327] px-2 py-0.5 font-mono-nums text-[10px] font-medium text-[#A99FC2] sm:hidden">
              {lapBadgeText}
            </span>
          )}

          <button
            type="button"
            onClick={() =>
              onRequestHeartToggle({
                seriesTitle,
                likeTargetSeries,
                likeTargetSubSeries,
                isLiked,
              })
            }
            aria-pressed={isLiked}
            aria-label={isLiked ? `Unlike ${seriesTitle}` : `Like ${seriesTitle}`}
            title={isLiked ? 'Liked · always shown on Continue' : 'Like series'}
            className={`flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
              isLiked
                ? 'text-[#E087A8] hover:bg-[#19152B]'
                : 'text-[#7D7496] hover:bg-[#19152B] hover:text-[#E4DFF0]'
            }`}
          >
            <Heart className={`h-4 w-4 ${isLiked ? 'fill-current' : ''}`} />
          </button>

          {!isLiked && !isCurrentInProgress && nextEpisode && (
            <button
              type="button"
              onClick={() => onDismissUpNext(scopeKey, nextEpisode.id)}
              aria-label={`Dismiss ${seriesTitle} from Continue`}
              title="Dismiss"
              className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-[#7D7496] hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* PRIMARY SECTION: Up Next (Default Play Action) */}
      {showUpNextHero && nextEpisode && (
        <div className="px-4 py-4">
          <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#B8A3E3]">
                <SkipForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{nextLabel ?? 'Up next'}</span>
              </div>

              <div className="mt-1.5 flex items-start gap-2 sm:items-center">
                {nextEpTag && (
                  <span className="mt-0.5 shrink-0 rounded-md bg-[#1D1733] px-1.5 py-0.5 font-mono-nums text-[11px] font-medium text-[#CFC1EE] sm:mt-0">
                    {nextEpTag}
                  </span>
                )}
                <h3 className="min-w-0 flex-1 text-base font-medium leading-snug text-[#F0ECF8]">
                  <EpisodeLink
                    episode={nextEpisode}
                    onOpenEpisode={onOpenEpisode}
                    className="line-clamp-2 rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {nextEpisode.displayTitle}
                  </EpisodeLink>
                </h3>
                <button
                  type="button"
                  onClick={() => onOpenEpisode(nextEpisode)}
                  aria-label={`Episode info for ${nextEpisode.displayTitle}`}
                  title="Episode info"
                  className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-[#8C82A6] hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:hidden"
                >
                  <Info className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9D94B4]">
                <span
                  className={
                    primaryNextCut === 'story'
                      ? 'font-medium text-[#E3C578]'
                      : 'font-medium text-[#B8A3E3]'
                  }
                >
                  {getCutLabel(nextEpisode, primaryNextCut)}
                </span>
                {nextDurationLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-nums">{nextDurationLabel}</span>
                  </>
                )}
                {nextEpisode.season && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#857B9E]">{nextEpisode.season}</span>
                  </>
                )}
              </div>
            </div>

            {/* Default Primary CTA: Play Next (+ optional alternate cut) */}
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => onPlayCut(nextEpisode, primaryNextCut)}
                aria-label={`${
                  isNextPrimaryPlaying ? 'Pause' : 'Play next'
                } ${nextEpisode.displayTitle} (${getCutLabel(nextEpisode, primaryNextCut)})`}
                className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex-initial ${
                  primaryNextCut === 'story'
                    ? 'bg-[#E3C578] text-[#0B0914] hover:bg-[#EDD493]'
                    : isNextPrimaryPlaying
                      ? 'bg-[#E3C578] text-[#0B0914]'
                      : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                }`}
              >
                {isNextPrimaryPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>
                      {hasPlayHistory
                        ? hasDualNextCuts
                          ? `Play Next · ${getShortCutLabel(primaryNextCut)}`
                          : 'Play Next'
                        : hasDualNextCuts
                          ? `Play · ${getShortCutLabel(primaryNextCut)}`
                          : 'Play'}
                    </span>
                  </>
                )}
              </button>

              {alternateNextCut && (
                <button
                  type="button"
                  onClick={() => onPlayCut(nextEpisode, alternateNextCut)}
                  aria-label={`${
                    isNextAltPlaying ? 'Pause' : 'Play'
                  } ${nextEpisode.displayTitle} (${getCutLabel(nextEpisode, alternateNextCut)})`}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    isNextAltPlaying
                      ? alternateNextCut === 'story'
                        ? 'border-[#E3C578]/60 bg-[#E3C578]/15 text-[#E3C578]'
                        : 'border-[#A288D9]/60 bg-[#A288D9]/15 text-[#D8CCF5]'
                      : 'border-[#B6A5E0]/16 bg-[#0B0914] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-white'
                  }`}
                >
                  {isNextAltPlaying ? (
                    <Pause className="h-3 w-3 fill-current" />
                  ) : (
                    <Play className="h-3 w-3 fill-current" />
                  )}
                  <span>{getShortCutLabel(alternateNextCut)}</span>
                </button>
              )}

              {onRequestEpisodeDownload && onManageEpisodeDownloads && onCancelDownload && (
                <OfflineDownloadButton
                  episode={nextEpisode}
                  downloadedMap={downloadedMap}
                  jobs={jobs}
                  size="md"
                  className="min-h-[44px] min-w-[44px] rounded-xl"
                  onRequestEpisodeDownload={onRequestEpisodeDownload}
                  onManageEpisodeDownloads={onManageEpisodeDownloads}
                  onCancelDownload={onCancelDownload}
                />
              )}

              <button
                type="button"
                onClick={() => onOpenEpisode(nextEpisode)}
                aria-label={`Episode info for ${nextEpisode.displayTitle}`}
                title="Episode info"
                className="hidden min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] text-[#9D94B4] hover:border-[#A288D9]/40 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
              >
                <Info className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECONDARY SECTION: Last Played Episode + Progress + Continue / Restart */}
      {hasPlayHistory && (
        <div
          className={
            showUpNextHero ? 'border-t border-[#B6A5E0]/10 bg-[#0B0914]/70' : 'bg-[#100E1B]'
          }
        >
          <div className="px-4 py-3">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-medium uppercase tracking-wide text-[#8C82A6]">
                    <History className="h-3 w-3 text-[#7D7496]" aria-hidden="true" />
                    <span>Last played</span>
                  </span>

                  <span aria-hidden="true" className="text-[#564E6B]">
                    ·
                  </span>

                  {isCurrentInProgress ? (
                    <span className="inline-flex flex-wrap items-center gap-x-1.5 font-mono-nums text-[#C9C1DC]">
                      {isCurrentPlaying && (
                        <span className="rounded bg-[#E3C578]/15 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-[#E3C578]">
                          Playing
                        </span>
                      )}
                      <span>
                        {totalDur > 0
                          ? `${formatTimecode(currentProgress.positionSec)} / ${formatTimecode(
                              totalDur
                            )}`
                          : `${formatTimecode(currentProgress.positionSec)} played`}
                      </span>
                      {totalDur > 0 && <span className="text-[#9D94B4]">({pct}%)</span>}
                      {remainingSec > 0 && (
                        <span className="hidden text-[#7D7496] sm:inline">
                          · {formatTimecode(remainingSec)} left
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-medium text-[#9FD6B0]">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {currentListenCount >= 2 ? `Finished · ${currentListenCount}×` : 'Finished'}
                      </span>
                    </span>
                  )}

                  <span aria-hidden="true" className="text-[#564E6B]">
                    ·
                  </span>
                  <span
                    className={
                      currentCutKind === 'story' ? 'text-[#E3C578]/90' : 'text-[#A996DB]'
                    }
                  >
                    {getCutLabel(currentEpisode, currentCutKind)}
                  </span>
                </div>

                <div className="mt-1 flex items-center gap-2">
                  {currentEpTag && (
                    <span className="shrink-0 rounded bg-[#181428] px-1.5 py-0.5 font-mono-nums text-[10px] font-medium text-[#9D94B4]">
                      {currentEpTag}
                    </span>
                  )}
                  <h4 className="min-w-0 flex-1 truncate text-sm font-medium text-[#D3CCE3]">
                    <EpisodeLink
                      episode={currentEpisode}
                      onOpenEpisode={onOpenEpisode}
                      className="rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      {currentEpisode.displayTitle}
                    </EpisodeLink>
                  </h4>
                </div>

                {/* Visual progress bar for the last-played episode */}
                <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#1C1730]">
                  <div
                    className={`h-full rounded-full transition-[width] duration-200 ${
                      !isCurrentInProgress
                        ? 'bg-[#6DB888]/65'
                        : currentCutKind === 'story'
                          ? 'bg-[#E3C578]'
                          : 'bg-[#A288D9]'
                    }`}
                    style={{
                      width: isCurrentInProgress ? `${Math.max(4, pct)}%` : '100%',
                    }}
                  />
                </div>
              </div>

              {/* Secondary Controls */}
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {isCurrentInProgress ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onPlayCut(currentEpisode, currentCutKind)}
                      aria-label={`${
                        isCurrentPlaying ? 'Pause' : 'Continue'
                      } ${currentEpisode.displayTitle}`}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                        isCurrentPlaying
                          ? 'border-[#E3C578]/50 bg-[#E3C578] text-[#0B0914]'
                          : !showUpNextHero
                            ? 'border-[#A288D9] bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                            : 'border-[#A288D9]/35 bg-[#17122B] text-[#E4DFF0] hover:border-[#A288D9]/65 hover:bg-[#211A3D]'
                      }`}
                    >
                      {isCurrentPlaying ? (
                        <>
                          <Pause className="h-3 w-3 fill-current" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3 w-3 fill-current" />
                          <span>Continue</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onRestartCut(currentEpisode, currentCutKind)}
                      aria-label={`Restart ${currentEpisode.displayTitle} from scratch`}
                      title="Start from beginning"
                      className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#B6A5E0]/14 bg-[#100E1B] px-2.5 py-1.5 text-xs font-medium text-[#C9C1DC] transition-colors hover:border-[#A288D9]/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restart</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onMarkFinished(currentEpisode, currentCutKind)}
                      aria-label={`Mark ${currentEpisode.displayTitle} as finished`}
                      title="Mark finished"
                      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-transparent text-[#8C82A6] transition-colors hover:border-[#B6A5E0]/15 hover:bg-[#19152B] hover:text-[#9FD6B0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDismissProgress(currentEpisode.id, currentCutKind)}
                      aria-label={`Remove ${currentEpisode.displayTitle} progress`}
                      title="Clear progress"
                      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-transparent text-[#8C82A6] transition-colors hover:border-[#B6A5E0]/15 hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      isCurrentPlaying
                        ? onPlayCut(currentEpisode, currentCutKind)
                        : onRestartCut(currentEpisode, currentCutKind)
                    }
                    aria-label={`${
                      isCurrentPlaying ? 'Pause' : 'Start from scratch'
                    } ${currentEpisode.displayTitle}`}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      isCurrentPlaying
                        ? 'border-[#E3C578]/50 bg-[#E3C578] text-[#0B0914]'
                        : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-white'
                    }`}
                  >
                    {isCurrentPlaying ? (
                      <>
                        <Pause className="h-3 w-3 fill-current" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="h-3 w-3" />
                        <span>Start from scratch</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </article>
  );
});
