import { memo } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Heart,
  Pause,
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
  formatDurationLabel,
  formatEpisodeOrderLabel,
  formatTimecode,
  getCutDurationLabel,
  getCutLabel,
} from '../lib/format';
import { makeOfflineKey } from '../lib/offlinePlanner';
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
  if (cutKind === 'story') return 'Story Only';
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
    nextStoryEpisode,
    nextFullEpisode,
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

  const primaryNextOffline = Boolean(
    nextEpisode && downloadedMap[makeOfflineKey(nextEpisode.id, primaryNextCut)]
  );
  const altNextOffline = Boolean(
    nextEpisode && alternateNextCut && downloadedMap[makeOfflineKey(nextEpisode.id, alternateNextCut)]
  );

  const nextPrimaryDuration = nextEpisode ? getCutDurationLabel(nextEpisode, primaryNextCut) : '';
  const nextAltDuration =
    nextEpisode && alternateNextCut ? getCutDurationLabel(nextEpisode, alternateNextCut) : '';

  const companionNext = nextStoryEpisode
    ? {
        episode: nextStoryEpisode,
        cutKind: 'story' as CutKind,
        isStory: true,
        heading: 'Next Story Only',
        buttonLabel: 'Play Story',
      }
    : nextFullEpisode
      ? {
          episode: nextFullEpisode,
          cutKind: (nextFullEpisode.fullCut ? 'full' : 'original') as CutKind,
          isStory: false,
          heading: `Next ${getCutLabel(nextFullEpisode, nextFullEpisode.fullCut ? 'full' : 'original', 'full')}`,
          buttonLabel: `Play ${getCutLabel(nextFullEpisode, nextFullEpisode.fullCut ? 'full' : 'original')}`,
        }
      : null;

  const companionTag = companionNext
    ? formatEpisodeOrderLabel(
        companionNext.episode.episodeOrder,
        companionNext.episode.episodeOrderEnd
      )
    : null;
  const companionDuration = companionNext
    ? getCutDurationLabel(companionNext.episode, companionNext.cutKind)
    : '';
  const isCompanionPlaying = Boolean(
    companionNext &&
      activeEpisodeId === companionNext.episode.id &&
      activeCutKind === companionNext.cutKind &&
      isPlaying
  );
  const companionOffline = Boolean(
    companionNext &&
      downloadedMap[makeOfflineKey(companionNext.episode.id, companionNext.cutKind)]
  );
  const prefersCompanionStyle = Boolean(
    companionNext &&
      hasPlayHistory &&
      (companionNext.isStory ? currentCutKind === 'story' : currentCutKind !== 'story')
  );

  const seriesProgressSummary =
    lapStats.total > 0
      ? lapStats.isAllCaughtUpOnLap
        ? lapStats.completedLaps >= 2
          ? `${lapStats.completedLaps} laps finished`
          : `All ${lapStats.total} listened`
        : lapStats.currentLap >= 2
          ? `Lap ${lapStats.currentLap} · ${lapStats.doneThisLap}/${lapStats.total}`
          : lapStats.hasActivity
            ? `${lapStats.doneThisLap} of ${lapStats.total} listened`
            : `${lapStats.total} episode${lapStats.total === 1 ? '' : 's'}`
      : null;

  const showUpNextHero = Boolean(nextEpisode && nextPreferredCut);
  const showDualTimeline = hasPlayHistory && showUpNextHero;

  return (
    <article className="overflow-hidden rounded-2xl border border-[#B6A5E0]/15 bg-[#100E1B] shadow-md shadow-black/25">
      {/* SERIES HEADER — clear artwork, progress, Like, and explicit Series page link */}
      <div className="flex items-center justify-between gap-2.5 border-b border-[#B6A5E0]/10 px-4 py-3">
        <button
          type="button"
          onClick={() => onSelectSeries(series, subSeries, null)}
          className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <ArtworkImage
            src={nextEpisode?.artworkUrl || currentEpisode.artworkUrl}
            fallbackSrc={currentEpisode.fallbackArtwork || '/artwork/art_full.jpg'}
            alt={`${seriesTitle} artwork`}
            className="h-11 w-11 shrink-0 rounded-xl border border-[#B6A5E0]/15 bg-[#181428] object-cover shadow-sm"
          />
          <span className="min-w-0 flex-1 block">
            <span className="block truncate font-display text-[15px] font-semibold text-[#F0ECF8] group-hover:text-white sm:text-base">
              {seriesTitle}
            </span>
            {seriesProgressSummary && (
              <span className="mt-0.5 block truncate font-mono-nums text-xs text-[#9D94B4]">
                {seriesProgressSummary}
              </span>
            )}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSelectSeries(series, subSeries, null)}
            aria-label={`Open ${seriesTitle} series page`}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#B6A5E0]/15 bg-[#0B0914] px-2.5 py-1.5 text-xs font-medium text-[#C9C1DC] transition-colors hover:border-[#A288D9]/45 hover:bg-[#181428] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
          >
            <span>Series</span>
            <ChevronRight className="h-3.5 w-3.5 text-[#9D94B4]" aria-hidden="true" />
          </button>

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
            title={isLiked ? 'Liked · pinned on Continue' : 'Like series'}
            className={`flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
              isLiked
                ? 'border-[#E087A8]/35 bg-[#E087A8]/12 text-[#E087A8] hover:border-[#E087A8]/60'
                : 'border-transparent text-[#7D7496] hover:border-[#B6A5E0]/15 hover:bg-[#19152B] hover:text-[#E4DFF0]'
            }`}
          >
            <Heart className={`h-4 w-4 ${isLiked ? 'fill-current' : ''}`} />
          </button>

          {!isLiked && !isCurrentInProgress && nextEpisode && (
            <button
              type="button"
              onClick={() => onDismissUpNext(scopeKey, nextEpisode.id)}
              aria-label={`Dismiss ${seriesTitle} from Continue`}
              title="Dismiss from Continue"
              className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-xl text-[#7D7496] transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* STEP 1: LAST PLAYED EPISODE + PROGRESS + CONTINUE / START FROM SCRATCH */}
      {hasPlayHistory && (
        <div
          className={`relative px-4 py-3.5 ${
            showUpNextHero ? 'border-b border-[#B6A5E0]/10 bg-[#0B0914]/65' : 'bg-[#100E1B]'
          }`}
        >
          <div className="flex gap-3">
            {/* Subtle timeline rail connecting Last Played -> Up Next */}
            {showDualTimeline && (
              <div className="flex flex-col items-center pt-1" aria-hidden="true">
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    !isCurrentInProgress
                      ? 'border-[#7EC8B0]/50 bg-[#7EC8B0]/18 text-[#8ED6BE]'
                      : currentCutKind === 'story'
                        ? 'border-[#E3C578]/60 bg-[#E3C578]/20'
                        : 'border-[#A288D9]/60 bg-[#A288D9]/20'
                  }`}
                >
                  {!isCurrentInProgress ? (
                    <Check className="h-2.5 w-2.5" />
                  ) : (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        currentCutKind === 'story' ? 'bg-[#E3C578]' : 'bg-[#A288D9]'
                      }`}
                    />
                  )}
                </span>
                <span className="mt-1 w-px flex-1 bg-gradient-to-b from-[#B6A5E0]/30 to-[#B6A5E0]/10" />
              </div>
            )}

            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0 flex-1">
                  {/* Status & Progress summary line */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                    <span className="font-semibold uppercase tracking-wider text-[#8C82A6]">
                      Last played
                    </span>
                    <span aria-hidden="true" className="text-[#564E6B]">
                      ·
                    </span>
                    <span
                      className={
                        currentCutKind === 'story'
                          ? 'font-medium text-[#E3C578]'
                          : 'font-medium text-[#B8A3E3]'
                      }
                    >
                      {getCutLabel(currentEpisode, currentCutKind)}
                    </span>
                    <span aria-hidden="true" className="text-[#564E6B]">
                      ·
                    </span>
                    {isCurrentInProgress ? (
                      <span className="inline-flex flex-wrap items-center gap-x-1.5 font-mono-nums text-[#D3CCE3]">
                        {isCurrentPlaying && (
                          <span className="rounded bg-[#E3C578]/15 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-[#E3C578]">
                            Playing
                          </span>
                        )}
                        <span>{pct}%</span>
                        {remainingSec > 0 && (
                          <span className="text-[#9D94B4]">
                            ({formatDurationLabel(remainingSec) || formatTimecode(remainingSec)} left)
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-medium text-[#8ED6BE]">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {currentListenCount >= 2
                            ? `Finished · ${currentListenCount}×`
                            : 'Finished'}
                        </span>
                      </span>
                    )}
                  </div>

                  {/* Previous episode title */}
                  <div className="mt-1 flex items-center gap-2">
                    {currentEpTag && (
                      <span className="shrink-0 rounded-md bg-[#19152B] px-1.5 py-0.5 font-mono-nums text-[10px] font-medium text-[#9D94B4]">
                        {currentEpTag}
                      </span>
                    )}
                    <h4 className="min-w-0 flex-1 truncate text-sm font-medium text-[#D8D1E8]">
                      <EpisodeLink
                        episode={currentEpisode}
                        onOpenEpisode={onOpenEpisode}
                        className="rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                      >
                        {currentEpisode.displayTitle}
                      </EpisodeLink>
                    </h4>
                  </div>

                  {/* Crisp progress bar + timecodes */}
                  <div className="mt-2 flex items-center gap-2.5">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#1C1730]">
                      <div
                        className={`h-full rounded-full transition-[width] duration-200 ${
                          !isCurrentInProgress
                            ? 'bg-[#7EC8B0]/70'
                            : currentCutKind === 'story'
                              ? 'bg-[#E3C578]'
                              : 'bg-[#A288D9]'
                        }`}
                        style={{
                          width: isCurrentInProgress ? `${Math.max(4, pct)}%` : '100%',
                        }}
                      />
                    </div>
                    {isCurrentInProgress && totalDur > 0 && (
                      <span className="shrink-0 font-mono-nums text-[10px] text-[#8C82A6]">
                        {formatTimecode(currentProgress.positionSec)} / {formatTimecode(totalDur)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Previous episode secondary actions: Continue / Start from scratch */}
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:pt-1">
                  {isCurrentInProgress ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onPlayCut(currentEpisode, currentCutKind)}
                        aria-label={`${
                          isCurrentPlaying ? 'Pause' : 'Continue'
                        } ${currentEpisode.displayTitle}`}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                          isCurrentPlaying
                            ? 'border-[#E3C578]/50 bg-[#E3C578] text-[#0B0914]'
                            : !showUpNextHero
                              ? 'border-[#A288D9] bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                              : 'border-[#B6A5E0]/20 bg-[#151126] text-[#E4DFF0] hover:border-[#A288D9]/55 hover:bg-[#1E1836]'
                        }`}
                      >
                        {isCurrentPlaying ? (
                          <>
                            <Pause className="h-3.5 w-3.5 fill-current" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>Continue</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onRestartCut(currentEpisode, currentCutKind)}
                        aria-label={`Start ${currentEpisode.displayTitle} from scratch`}
                        title="Start from scratch"
                        className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#B6A5E0]/14 bg-[#100E1B] px-2.5 py-1.5 text-xs font-medium text-[#B8B0CC] transition-colors hover:border-[#A288D9]/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>From scratch</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onMarkFinished(currentEpisode, currentCutKind)}
                        aria-label={`Mark ${currentEpisode.displayTitle} as finished`}
                        title="Mark finished"
                        className="inline-flex min-h-[38px] min-w-[36px] items-center justify-center rounded-xl text-[#8C82A6] transition-colors hover:bg-[#19152B] hover:text-[#8ED6BE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onDismissProgress(currentEpisode.id, currentCutKind)}
                        aria-label={`Clear progress for ${currentEpisode.displayTitle}`}
                        title="Clear progress"
                        className="inline-flex min-h-[38px] min-w-[36px] items-center justify-center rounded-xl text-[#8C82A6] transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
                      className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                        isCurrentPlaying
                          ? 'border-[#E3C578]/50 bg-[#E3C578] text-[#0B0914]'
                          : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-white'
                      }`}
                    >
                      {isCurrentPlaying ? (
                        <>
                          <Pause className="h-3.5 w-3.5 fill-current" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Start from scratch</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: UP NEXT — PRIMARY DEFAULT PLAY ACTION (FULL OR STORY ONLY) */}
      {showUpNextHero && nextEpisode && (
        <div className="bg-gradient-to-b from-[#151126] to-[#110E1E] px-4 py-4">
          <div className="flex gap-3">
            {showDualTimeline && (
              <div className="flex flex-col items-center pt-0.5" aria-hidden="true">
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                    primaryNextCut === 'story'
                      ? 'bg-[#E3C578] text-[#0B0914]'
                      : 'bg-[#A288D9] text-[#090711]'
                  }`}
                >
                  <Play className="ml-[1px] h-2.5 w-2.5 fill-current" />
                </span>
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 font-semibold uppercase tracking-wider ${
                        primaryNextCut === 'story' ? 'text-[#E3C578]' : 'text-[#C4B3EB]'
                      }`}
                    >
                      <SkipForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{nextLabel ?? 'Up next'}</span>
                    </span>
                    <span aria-hidden="true" className="text-[#564E6B]">
                      ·
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        primaryNextCut === 'story' ? 'text-[#E3C578]' : 'text-[#B8A3E3]'
                      }`}
                    >
                      {primaryNextCut === 'story' && (
                        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                      )}
                      <span>{getCutLabel(nextEpisode, primaryNextCut)}</span>
                    </span>
                    {nextPrimaryDuration && (
                      <>
                        <span aria-hidden="true" className="text-[#564E6B]">
                          ·
                        </span>
                        <span className="font-mono-nums text-[#9D94B4]">
                          {nextPrimaryDuration}
                        </span>
                      </>
                    )}
                    {nextEpisode.season &&
                      (!nextLabel || !nextLabel.includes(nextEpisode.season)) && (
                        <>
                          <span aria-hidden="true" className="text-[#564E6B]">
                            ·
                          </span>
                          <span className="text-[#857B9E]">{nextEpisode.season}</span>
                        </>
                      )}
                  </div>

                  <div className="mt-1.5 flex items-start gap-2 sm:items-center">
                    {nextEpTag && (
                      <span className="mt-0.5 shrink-0 rounded-md bg-[#211A3B] px-1.5 py-0.5 font-mono-nums text-[11px] font-medium text-[#D8CCF5] sm:mt-0">
                        {nextEpTag}
                      </span>
                    )}
                    <h3 className="min-w-0 flex-1 font-display text-base font-semibold leading-snug text-[#F6F3FC] sm:text-[17px]">
                      <EpisodeLink
                        episode={nextEpisode}
                        onOpenEpisode={onOpenEpisode}
                        className="line-clamp-2 rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                      >
                        {nextEpisode.displayTitle}
                      </EpisodeLink>
                    </h3>
                  </div>
                </div>

                {/* Default Primary CTA: Play Next (Full or Story Only) + Offline button */}
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPlayCut(nextEpisode, primaryNextCut)}
                    aria-label={`${
                      isNextPrimaryPlaying ? 'Pause' : 'Play next'
                    } ${nextEpisode.displayTitle} (${getCutLabel(nextEpisode, primaryNextCut)})${primaryNextOffline ? ' (saved offline)' : ''}`}
                    className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] sm:flex-initial ${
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
                            ? `Play Next · ${getCutLabel(nextEpisode, primaryNextCut)}`
                            : `Play · ${getCutLabel(nextEpisode, primaryNextCut)}`}
                        </span>
                      </>
                    )}
                    {primaryNextOffline && (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full bg-[#090711]/75"
                      />
                    )}
                  </button>

                  {alternateNextCut && (
                    <button
                      type="button"
                      onClick={() => onPlayCut(nextEpisode, alternateNextCut)}
                      aria-label={`${
                        isNextAltPlaying ? 'Pause' : 'Play next'
                      } ${nextEpisode.displayTitle} (${getCutLabel(nextEpisode, alternateNextCut)})${altNextOffline ? ' (saved offline)' : ''}`}
                      className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                        isNextAltPlaying
                          ? alternateNextCut === 'story'
                            ? 'border-[#E3C578]/70 bg-[#E3C578]/20 text-[#E3C578]'
                            : 'border-[#A288D9]/70 bg-[#A288D9]/20 text-[#D8CCF5]'
                          : alternateNextCut === 'story'
                            ? 'border-[#E3C578]/30 bg-[#0B0914] text-[#EAD39C] hover:border-[#E3C578]/60 hover:bg-[#1E1910]'
                            : 'border-[#B6A5E0]/20 bg-[#0B0914] text-[#D3CCE3] hover:border-[#A288D9]/55 hover:text-white'
                      }`}
                    >
                      {isNextAltPlaying ? (
                        <Pause className="h-3.5 w-3.5 fill-current" />
                      ) : alternateNextCut === 'story' ? (
                        <Sparkles className="h-3.5 w-3.5 text-[#E3C578]" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current" />
                      )}
                      <span>{getShortCutLabel(alternateNextCut)}</span>
                      {nextAltDuration && (
                        <span className="hidden font-mono-nums text-[11px] opacity-75 sm:inline">
                          {nextAltDuration}
                        </span>
                      )}
                      {altNextOffline && (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 rounded-full bg-[#7FB3D5]"
                        />
                      )}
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
                </div>
              </div>

              {/* Companion "Next Story Only" or "Next Full Episode" row when Up Next only has one cut */}
              {companionNext && (
                <div className="mt-3.5 flex flex-col gap-2.5 border-t border-[#B6A5E0]/12 pt-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold uppercase tracking-wider ${
                          companionNext.isStory ? 'text-[#E3C578]' : 'text-[#C4B3EB]'
                        }`}
                      >
                        {companionNext.isStory ? (
                          <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <SkipForward className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        <span>{companionNext.heading}</span>
                      </span>
                      {companionDuration && (
                        <>
                          <span aria-hidden="true" className="text-[#564E6B]">
                            ·
                          </span>
                          <span className="font-mono-nums text-[#9D94B4]">
                            {companionDuration}
                          </span>
                        </>
                      )}
                      {companionNext.episode.season && (
                        <>
                          <span aria-hidden="true" className="text-[#564E6B]">
                            ·
                          </span>
                          <span className="text-[#857B9E]">{companionNext.episode.season}</span>
                        </>
                      )}
                    </div>

                    <div className="mt-1 flex items-center gap-2">
                      {companionTag && (
                        <span
                          className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono-nums text-[10px] font-medium ${
                            companionNext.isStory
                              ? 'bg-[#231D13] text-[#EAD39C]'
                              : 'bg-[#211A3B] text-[#D8CCF5]'
                          }`}
                        >
                          {companionTag}
                        </span>
                      )}
                      <h4
                        className={`min-w-0 flex-1 truncate text-sm font-medium ${
                          companionNext.isStory ? 'text-[#EFE7D4]' : 'text-[#E8E2F6]'
                        }`}
                      >
                        <EpisodeLink
                          episode={companionNext.episode}
                          onOpenEpisode={onOpenEpisode}
                          className={`rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 ${
                            companionNext.isStory
                              ? 'focus-visible:ring-[#E3C578]'
                              : 'focus-visible:ring-[#A288D9]'
                          }`}
                        >
                          {companionNext.episode.displayTitle}
                        </EpisodeLink>
                      </h4>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPlayCut(companionNext.episode, companionNext.cutKind)}
                      aria-label={`${
                        isCompanionPlaying ? 'Pause' : companionNext.buttonLabel
                      } ${companionNext.episode.displayTitle}${companionOffline ? ' (saved offline)' : ''}`}
                      className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 sm:flex-initial ${
                        companionNext.isStory
                          ? isCompanionPlaying || prefersCompanionStyle
                            ? 'bg-[#E3C578] text-[#0B0914] hover:bg-[#EDD493] focus-visible:ring-[#E3C578]'
                            : 'border border-[#E3C578]/35 bg-[#0B0914] text-[#EAD39C] hover:border-[#E3C578]/65 hover:bg-[#1E1910] focus-visible:ring-[#E3C578]'
                          : isCompanionPlaying || prefersCompanionStyle
                            ? 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0] focus-visible:ring-[#A288D9]'
                            : 'border border-[#A288D9]/35 bg-[#0B0914] text-[#D8CCF5] hover:border-[#A288D9]/65 hover:bg-[#1A1530] focus-visible:ring-[#A288D9]'
                      }`}
                    >
                      {isCompanionPlaying ? (
                        <>
                          <Pause className="h-3.5 w-3.5 fill-current" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>{companionNext.buttonLabel}</span>
                        </>
                      )}
                      {companionOffline && (
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${
                            isCompanionPlaying || prefersCompanionStyle
                              ? 'bg-[#0B0914]/75'
                              : 'bg-[#7FB3D5]'
                          }`}
                        />
                      )}
                    </button>

                    {onRequestEpisodeDownload && onManageEpisodeDownloads && onCancelDownload && (
                      <OfflineDownloadButton
                        episode={companionNext.episode}
                        downloadedMap={downloadedMap}
                        jobs={jobs}
                        size="md"
                        className="rounded-xl"
                        onRequestEpisodeDownload={onRequestEpisodeDownload}
                        onManageEpisodeDownloads={onManageEpisodeDownloads}
                        onCancelDownload={onCancelDownload}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </article>
  );
});
