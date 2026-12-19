import { memo } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Heart,
  History,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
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
  onOpenActions: (item: ContinueSeriesItem) => void;
  onOpenEpisode: (episode: UnifiedEpisode) => void;
  onSelectSeries: (seriesName: string, subSeries?: string | null, season?: string | null) => void;
}

function getCompactCutLabel(episode: UnifiedEpisode, cutKind: CutKind): string {
  if (cutKind === 'story') {
    return episode.storyCut?.isSynthetic ? 'Story ✨' : 'Story';
  }
  return getCutLabel(episode, cutKind);
}

function isCutSavedOffline(
  episode: UnifiedEpisode,
  cutKind: CutKind,
  downloadedMap: Record<string, OfflineDownloadMeta>
): boolean {
  return Boolean(
    downloadedMap[makeOfflineKey(episode.id, cutKind)] ||
      (cutKind === 'story' &&
        episode.storyCut?.isSynthetic &&
        downloadedMap[makeOfflineKey(episode.id, 'full')])
  );
}

function getHeroEyebrow(hasPlayHistory: boolean, nextLabel: string | null): string {
  if (!hasPlayHistory) {
    if (nextLabel === 'Latest episode') return 'Latest episode';
    return 'Start series';
  }
  if (nextLabel?.startsWith('Start over') || nextLabel === 'Start from beginning') {
    return nextLabel;
  }
  if (nextLabel?.startsWith('Next · ')) return nextLabel;
  if (nextLabel?.startsWith('All caught up')) return 'All caught up';
  return 'Up next';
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
  onOpenActions,
  onOpenEpisode,
  onSelectSeries,
}: ContinueSeriesCardProps) {
  const {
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
    listenStats,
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
  const remainingLabel =
    remainingSec > 0 ? formatDurationLabel(remainingSec) || formatTimecode(remainingSec) : '';

  const showUpNextHero = Boolean(nextEpisode && nextPreferredCut);
  const primaryNextCut: CutKind = nextPreferredCut ?? 'full';
  const alternateNextCut: CutKind | null =
    showUpNextHero && nextEpisode?.fullCut && nextEpisode?.storyCut
      ? primaryNextCut === 'story'
        ? 'full'
        : 'story'
      : null;
  const nextEpTag = nextEpisode
    ? formatEpisodeOrderLabel(nextEpisode.episodeOrder, nextEpisode.episodeOrderEnd)
    : null;
  const nextPrimaryDuration = nextEpisode ? getCutDurationLabel(nextEpisode, primaryNextCut) : '';
  const nextAlternateDuration =
    nextEpisode && alternateNextCut ? getCutDurationLabel(nextEpisode, alternateNextCut) : '';

  const isNextPrimaryPlaying = Boolean(
    nextEpisode &&
      activeEpisodeId === nextEpisode.id &&
      activeCutKind === primaryNextCut &&
      isPlaying
  );
  const isNextAlternatePlaying = Boolean(
    nextEpisode &&
      alternateNextCut &&
      activeEpisodeId === nextEpisode.id &&
      activeCutKind === alternateNextCut &&
      isPlaying
  );
  const primaryNextOffline = Boolean(
    nextEpisode && isCutSavedOffline(nextEpisode, primaryNextCut, downloadedMap)
  );
  const alternateNextOffline = Boolean(
    nextEpisode &&
      alternateNextCut &&
      isCutSavedOffline(nextEpisode, alternateNextCut, downloadedMap)
  );

  const alternateCurrentCut: CutKind | null =
    currentEpisode.fullCut && currentEpisode.storyCut
      ? currentCutKind === 'story'
        ? 'full'
        : 'story'
      : null;
  const currentAlternateDuration = alternateCurrentCut
    ? getCutDurationLabel(currentEpisode, alternateCurrentCut)
    : '';
  const isCurrentAlternatePlaying = Boolean(
    alternateCurrentCut &&
      activeEpisodeId === currentEpisode.id &&
      activeCutKind === alternateCurrentCut &&
      isPlaying
  );
  const currentOffline = isCutSavedOffline(currentEpisode, currentCutKind, downloadedMap);
  const alternateCurrentOffline = Boolean(
    alternateCurrentCut && isCutSavedOffline(currentEpisode, alternateCurrentCut, downloadedMap)
  );

  const heroEpisode = showUpNextHero && nextEpisode ? nextEpisode : currentEpisode;
  const activeDownloadJob = [
    makeOfflineKey(heroEpisode.id, 'full'),
    makeOfflineKey(heroEpisode.id, 'story'),
    makeOfflineKey(heroEpisode.id, 'original'),
  ]
    .map((k) => jobs[k])
    .find((j) => j && (j.status === 'downloading' || j.status === 'queued'));

  const seriesProgressSummary =
    listenStats.total > 0
      ? listenStats.listenedCount >= listenStats.total
        ? `All ${listenStats.total} listened`
        : listenStats.listenedCount > 0
          ? `${listenStats.listenedCount} of ${listenStats.total} listened`
          : `${listenStats.total} episode${listenStats.total === 1 ? '' : 's'}`
      : null;

  const heroEyebrow = getHeroEyebrow(hasPlayHistory, nextLabel);

  return (
    <article className="overflow-hidden rounded-2xl border border-[#B6A5E0]/14 bg-[#100E1B] shadow-md shadow-black/25">
      {/* SERIES HEADER — tapping opens the series page; overflow menu holds secondary actions */}
      <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2.5">
        <button
          type="button"
          onClick={() => onSelectSeries(series, subSeries, null)}
          aria-label={`Open ${seriesTitle} series page`}
          className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <ArtworkImage
            src={nextEpisode?.artworkUrl || currentEpisode.artworkUrl}
            fallbackSrc={currentEpisode.fallbackArtwork || '/artwork/art_full.jpg'}
            alt={`${seriesTitle} artwork`}
            className="h-10 w-10 shrink-0 rounded-xl border border-[#B6A5E0]/15 bg-[#181428] object-cover shadow-sm sm:h-11 sm:w-11"
          />
          <span className="block min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <span className="truncate font-display text-[15px] font-semibold text-[#F0ECF8] group-hover:text-white sm:text-base">
                {seriesTitle}
              </span>
              <ChevronRight
                className="h-4 w-4 shrink-0 text-[#7D7496] transition-transform group-hover:translate-x-0.5 group-hover:text-[#C9C1DC]"
                aria-hidden="true"
              />
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 truncate font-mono-nums text-xs text-[#8C82A6]">
              {isLiked && (
                <Heart
                  className="h-3 w-3 shrink-0 fill-[#E087A8] text-[#E087A8]"
                  aria-label="Pinned series"
                />
              )}
              {seriesProgressSummary && <span className="truncate">{seriesProgressSummary}</span>}
              {activeDownloadJob && (
                <span className="shrink-0 text-[#9CC8E4]">
                  ·{' '}
                  {activeDownloadJob.status === 'queued'
                    ? 'Queued'
                    : `Saving ${Math.round(activeDownloadJob.progress * 100)}%`}
                </span>
              )}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenActions(item)}
          aria-label={`More options for ${seriesTitle}`}
          title="More options"
          className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#8C82A6] transition-colors hover:bg-[#19152B] hover:text-[#F0ECF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* MAIN HERO: ONE CALM PRIMARY PLAY ACTION */}
      {showUpNextHero && nextEpisode ? (
        <div className="px-4 pt-1 pb-4">
          <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                <span
                  className={`font-semibold uppercase tracking-wider ${
                    primaryNextCut === 'story' ? 'text-[#E3C578]' : 'text-[#C4B3EB]'
                  }`}
                >
                  {heroEyebrow}
                </span>
                {nextEpTag && (
                  <>
                    <span aria-hidden="true" className="text-[#564E6B]">
                      ·
                    </span>
                    <span className="font-mono-nums text-[#C9C1DC]">{nextEpTag}</span>
                  </>
                )}
                <span aria-hidden="true" className="text-[#564E6B]">
                  ·
                </span>
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    primaryNextCut === 'story' ? 'text-[#E3C578]' : 'text-[#B8A3E3]'
                  }`}
                >
                  {primaryNextCut === 'story' && !nextEpisode.storyCut?.isSynthetic && (
                    <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>{getCutLabel(nextEpisode, primaryNextCut)}</span>
                </span>
                {nextPrimaryDuration && (
                  <>
                    <span aria-hidden="true" className="text-[#564E6B]">
                      ·
                    </span>
                    <span className="font-mono-nums text-[#9D94B4]">{nextPrimaryDuration}</span>
                  </>
                )}
              </div>

              <h3 className="mt-1 font-display text-[17px] font-semibold leading-snug text-[#F6F3FC]">
                <EpisodeLink
                  episode={nextEpisode}
                  onOpenEpisode={onOpenEpisode}
                  className="line-clamp-2 rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                >
                  {nextEpisode.displayTitle}
                </EpisodeLink>
              </h3>
            </div>

            <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
              <button
                type="button"
                onClick={() =>
                  isNextPrimaryPlaying
                    ? onPlayCut(nextEpisode, primaryNextCut)
                    : onRestartCut(nextEpisode, primaryNextCut)
                }
                aria-label={`${
                  isNextPrimaryPlaying ? 'Pause' : 'Play'
                } ${nextEpisode.displayTitle} (${getCutLabel(nextEpisode, primaryNextCut)})${primaryNextOffline ? ' (saved offline)' : ''}`}
                className={`inline-flex min-h-[44px] flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] sm:flex-initial sm:px-5 ${
                  alternateNextCut ? 'sm:min-w-[164px]' : 'sm:min-w-[196px]'
                } ${
                  primaryNextCut === 'story' || isNextPrimaryPlaying
                    ? 'bg-[#E3C578] text-[#0B0914] hover:bg-[#EDD493]'
                    : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                }`}
              >
                {isNextPrimaryPlaying ? (
                  <>
                    <Pause className="h-4 w-4 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-current" />
                    <span>Play {getCutLabel(nextEpisode, primaryNextCut)}</span>
                  </>
                )}
                {primaryNextOffline && (
                  <span
                    aria-hidden="true"
                    title="Saved offline"
                    className="h-1.5 w-1.5 rounded-full bg-[#090711]/75"
                  />
                )}
              </button>

              {alternateNextCut && (
                <button
                  type="button"
                  onClick={() =>
                    isNextAlternatePlaying
                      ? onPlayCut(nextEpisode, alternateNextCut)
                      : onRestartCut(nextEpisode, alternateNextCut)
                  }
                  aria-label={`${
                    isNextAlternatePlaying ? 'Pause' : 'Play'
                  } ${nextEpisode.displayTitle} (${getCutLabel(nextEpisode, alternateNextCut)})${alternateNextOffline ? ' (saved offline)' : ''}`}
                  title={`Play ${getCutLabel(nextEpisode, alternateNextCut)}${nextAlternateDuration ? ` (${nextAlternateDuration})` : ''}`}
                  className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    isNextAlternatePlaying
                      ? alternateNextCut === 'story'
                        ? 'border-[#E3C578]/60 bg-[#E3C578] text-[#0B0914]'
                        : 'border-[#A288D9]/60 bg-[#A288D9] text-[#090711]'
                      : alternateNextCut === 'story'
                        ? 'border-[#E3C578]/30 bg-[#151126] text-[#E3C578] hover:border-[#E3C578]/60 hover:bg-[#1E1836]'
                        : 'border-[#B6A5E0]/20 bg-[#151126] text-[#D3CCE3] hover:border-[#A288D9]/55 hover:bg-[#1E1836] hover:text-white'
                  }`}
                >
                  {isNextAlternatePlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  <span>{getCompactCutLabel(nextEpisode, alternateNextCut)}</span>
                  {alternateNextOffline && (
                    <span
                      aria-hidden="true"
                      title="Saved offline"
                      className={`h-1.5 w-1.5 rounded-full ${
                        isNextAlternatePlaying ? 'bg-[#090711]/75' : 'bg-[#7FB3D5]'
                      }`}
                    />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Fallback when there is only a current episode and no Up Next */
        hasPlayHistory && (
          <div className="px-4 pt-1 pb-4">
            <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                  <span
                    className={`font-semibold uppercase tracking-wider ${
                      !isCurrentInProgress
                        ? 'text-[#8ED6BE]'
                        : currentCutKind === 'story'
                          ? 'text-[#E3C578]'
                          : 'text-[#C4B3EB]'
                    }`}
                  >
                    {isCurrentInProgress ? 'In progress' : 'Finished'}
                  </span>
                  {currentEpTag && (
                    <>
                      <span aria-hidden="true" className="text-[#564E6B]">
                        ·
                      </span>
                      <span className="font-mono-nums text-[#C9C1DC]">{currentEpTag}</span>
                    </>
                  )}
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
                  {isCurrentInProgress && remainingLabel && (
                    <>
                      <span aria-hidden="true" className="text-[#564E6B]">
                        ·
                      </span>
                      <span className="font-mono-nums text-[#9D94B4]">{remainingLabel} left</span>
                    </>
                  )}
                </div>

                <h3 className="mt-1 font-display text-[17px] font-semibold leading-snug text-[#F6F3FC]">
                  <EpisodeLink
                    episode={currentEpisode}
                    onOpenEpisode={onOpenEpisode}
                    className="line-clamp-2 rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {currentEpisode.displayTitle}
                  </EpisodeLink>
                </h3>

                {isCurrentInProgress && (
                  <div className="mt-2.5 flex items-center gap-2.5">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#1C1730]">
                      <div
                        className={`h-full rounded-full ${
                          currentCutKind === 'story' ? 'bg-[#E3C578]' : 'bg-[#A288D9]'
                        }`}
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                    {totalDur > 0 && (
                      <span className="shrink-0 font-mono-nums text-xs text-[#8C82A6]">
                        {pct}%
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                <button
                  type="button"
                  onClick={() =>
                    isCurrentInProgress || isCurrentPlaying
                      ? onPlayCut(currentEpisode, currentCutKind)
                      : onRestartCut(currentEpisode, currentCutKind)
                  }
                  aria-label={`${
                    isCurrentPlaying
                      ? 'Pause'
                      : isCurrentInProgress
                        ? 'Resume'
                        : 'Play again'
                  } ${currentEpisode.displayTitle}`}
                  className={`inline-flex min-h-[44px] flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] sm:flex-initial sm:px-5 ${
                    alternateCurrentCut ? 'sm:min-w-[164px]' : 'sm:min-w-[196px]'
                  } ${
                    currentCutKind === 'story' || isCurrentPlaying
                      ? 'bg-[#E3C578] text-[#0B0914] hover:bg-[#EDD493]'
                      : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                  }`}
                >
                  {isCurrentPlaying ? (
                    <>
                      <Pause className="h-4 w-4 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : isCurrentInProgress ? (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      <span>Resume {getCutLabel(currentEpisode, currentCutKind)}</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="h-4 w-4" />
                      <span>Play again</span>
                    </>
                  )}
                  {currentOffline && (
                    <span
                      aria-hidden="true"
                      title="Saved offline"
                      className="h-1.5 w-1.5 rounded-full bg-[#090711]/75"
                    />
                  )}
                </button>

                {alternateCurrentCut && (
                  <button
                    type="button"
                    onClick={() => onPlayCut(currentEpisode, alternateCurrentCut)}
                    aria-label={`${
                      isCurrentAlternatePlaying ? 'Pause' : 'Play'
                    } ${currentEpisode.displayTitle} (${getCutLabel(currentEpisode, alternateCurrentCut)})${alternateCurrentOffline ? ' (saved offline)' : ''}`}
                    title={`Play ${getCutLabel(currentEpisode, alternateCurrentCut)}${currentAlternateDuration ? ` (${currentAlternateDuration})` : ''}`}
                    className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      isCurrentAlternatePlaying
                        ? alternateCurrentCut === 'story'
                          ? 'border-[#E3C578]/60 bg-[#E3C578] text-[#0B0914]'
                          : 'border-[#A288D9]/60 bg-[#A288D9] text-[#090711]'
                        : alternateCurrentCut === 'story'
                          ? 'border-[#E3C578]/30 bg-[#151126] text-[#E3C578] hover:border-[#E3C578]/60 hover:bg-[#1E1836]'
                          : 'border-[#B6A5E0]/20 bg-[#151126] text-[#D3CCE3] hover:border-[#A288D9]/55 hover:bg-[#1E1836] hover:text-white'
                    }`}
                  >
                    {isCurrentAlternatePlaying ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                    <span>{getCompactCutLabel(currentEpisode, alternateCurrentCut)}</span>
                    {alternateCurrentOffline && (
                      <span
                        aria-hidden="true"
                        title="Saved offline"
                        className={`h-1.5 w-1.5 rounded-full ${
                          isCurrentAlternatePlaying ? 'bg-[#090711]/75' : 'bg-[#7FB3D5]'
                        }`}
                      />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        )
      )}

      {/* QUIET FOOTER: CLEARLY LABELED PREVIOUS EPISODE */}
      {hasPlayHistory && showUpNextHero && (
        <div className="border-t border-[#B6A5E0]/10 bg-[#0B0914]/80 px-4 py-3">
          {/* Explicit "Previous episode" header line */}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
            <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider text-[#8C82A6]">
              <History className="h-3 w-3 shrink-0 text-[#7D7496]" aria-hidden="true" />
              <span>Previous episode</span>
            </span>
            <span aria-hidden="true" className="text-[#564E6B]">
              ·
            </span>
            {isCurrentInProgress ? (
              <span className="inline-flex items-center gap-1.5 font-mono-nums text-[#B8B0CC]">
                {isCurrentPlaying && (
                  <span className="rounded bg-[#E3C578]/15 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-[#E3C578]">
                    Playing
                  </span>
                )}
                <span>{pct}%</span>
                {remainingLabel && <span className="text-[#8C82A6]">({remainingLabel} left)</span>}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-medium text-[#8ED6BE]">
                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {currentListenCount >= 2 ? `Finished · ${currentListenCount}×` : 'Finished'}
                </span>
              </span>
            )}
          </div>

          {/* Previous episode title + lightweight Resume / Restart controls */}
          <div className="mt-1.5 flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {currentEpTag && (
                <span className="shrink-0 rounded bg-[#19152B] px-1.5 py-0.5 font-mono-nums text-[11px] font-medium text-[#9D94B4]">
                  {currentEpTag}
                </span>
              )}
              <EpisodeLink
                episode={currentEpisode}
                onOpenEpisode={onOpenEpisode}
                className="min-w-0 truncate text-xs font-medium text-[#D3CCE3] hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] sm:text-[13px]"
              >
                {currentEpisode.displayTitle}
              </EpisodeLink>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {isCurrentInProgress ? (
                <>
                  <button
                    type="button"
                    onClick={() => onPlayCut(currentEpisode, currentCutKind)}
                    aria-label={`${
                      isCurrentPlaying ? 'Pause' : 'Resume'
                    } previous episode ${currentEpisode.displayTitle}`}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      isCurrentPlaying
                        ? 'border-[#E3C578]/50 bg-[#E3C578] text-[#0B0914]'
                        : 'border-[#B6A5E0]/18 bg-[#151126] text-[#E4DFF0] hover:border-[#A288D9]/55 hover:bg-[#1E1836]'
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
                        <span>Resume</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onRestartCut(currentEpisode, currentCutKind)}
                    aria-label={`Restart previous episode ${currentEpisode.displayTitle} from scratch`}
                    title="Restart previous episode from scratch"
                    className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[#B6A5E0]/14 bg-[#100E1B] px-2 py-1 text-xs font-medium text-[#9D94B4] transition-colors hover:border-[#A288D9]/45 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:px-2.5"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Restart</span>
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
                    isCurrentPlaying ? 'Pause' : 'Replay'
                  } previous episode ${currentEpisode.displayTitle}`}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    isCurrentPlaying
                      ? 'border-[#E3C578]/50 bg-[#E3C578] text-[#0B0914]'
                      : 'border-[#B6A5E0]/14 bg-[#100E1B] text-[#B8B0CC] hover:border-[#A288D9]/45 hover:text-white'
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
                      <span>Replay</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Slim progress bar for in-progress previous episode */}
          {isCurrentInProgress && (
            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#1C1730]">
              <div
                className={`h-full rounded-full transition-[width] duration-200 ${
                  currentCutKind === 'story' ? 'bg-[#E3C578]/85' : 'bg-[#A288D9]/85'
                }`}
                style={{ width: `${Math.max(4, pct)}%` }}
              />
            </div>
          )}
        </div>
      )}
    </article>
  );
});
