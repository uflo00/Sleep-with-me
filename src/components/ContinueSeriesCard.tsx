import { memo } from 'react';
import {
  Check,
  ChevronRight,
  Heart,
  History,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  UnifiedEpisode,
} from '../types/podcast';
import type { ContinueSeriesItem } from '../lib/continueSeries';
import {
  formatCompactSeasonEpisodeLabel,
  formatDurationLabel,
  formatTimecode,
  getCutDurationLabel,
  getCutLabel,
  getSpecialFeedBadge,
  type SpecialFeedBadge,
} from '../lib/format';
import { makeOfflineKey } from '../lib/offlinePlanner';
import { makeSeriesMorphKey } from '../lib/viewTransitions';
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
  if (cutKind === 'full' && episode.fullCut?.isRemaster && episode.originalCut) {
    return 'Remaster';
  }
  if (cutKind === 'full' && episode.fullCut?.feed === 'bonus') {
    return 'Full';
  }
  return getCutLabel(episode, cutKind);
}

function getBadgeOverlayClass(tone: SpecialFeedBadge['tone']): string {
  switch (tone) {
    case 'gold':
      return 'border-[#E3C578]/40 bg-[#090711]/85 text-[#E3C578]';
    case 'blue':
      return 'border-[#7FB3D5]/40 bg-[#090711]/85 text-[#9CC8E4]';
    case 'purple':
      return 'border-[#A288D9]/40 bg-[#090711]/85 text-[#D0C1F0]';
    default:
      return 'border-[#B6A5E0]/30 bg-[#090711]/85 text-[#C9C1DC]';
  }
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
  const currentEpTag = formatCompactSeasonEpisodeLabel(
    currentEpisode.season,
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
    ? formatCompactSeasonEpisodeLabel(
        nextEpisode.season,
        nextEpisode.episodeOrder,
        nextEpisode.episodeOrderEnd
      )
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
  const heroSpecialBadge = getSpecialFeedBadge(heroEpisode);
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
          ? `${listenStats.listenedCount}/${listenStats.total} listened`
          : `${listenStats.total} ep${listenStats.total === 1 ? '' : 's'}`
      : null;

  const heroEyebrow = getHeroEyebrow(hasPlayHistory, nextLabel);

  return (
    <article className="overflow-hidden rounded-2xl border border-[#B6A5E0]/14 bg-[#100E1B] shadow-md shadow-black/25">
      {/* MAIN HERO WITH FULL-HEIGHT LEFT ARTWORK */}
      <div className="flex items-stretch">
        <button
          type="button"
          data-vt-key={makeSeriesMorphKey(series, subSeries)}
          onClick={() => onSelectSeries(series, subSeries, null)}
          aria-label={`Open ${seriesTitle} series page`}
          className="group relative w-[110px] shrink-0 overflow-hidden border-r border-[#B6A5E0]/10 bg-[#181428] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A288D9] min-[390px]:w-[120px] sm:w-[132px]"
        >
          <ArtworkImage
            src={heroEpisode.artworkUrl || currentEpisode.artworkUrl}
            fallbackSrc={currentEpisode.fallbackArtwork || '/artwork/default-cover.svg'}
            alt={`${seriesTitle} artwork`}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          {isLiked && (
            <span
              aria-label="Pinned series"
              className="pointer-events-none absolute left-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#E087A8]/45 bg-[#090711]/80 text-[#E087A8] backdrop-blur-sm"
            >
              <Heart className="h-3 w-3 fill-current" aria-hidden="true" />
            </span>
          )}
          {heroSpecialBadge && (
            <span
              className={`pointer-events-none absolute bottom-1.5 left-1.5 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide backdrop-blur-sm ${getBadgeOverlayClass(
                heroSpecialBadge.tone
              )}`}
            >
              {heroSpecialBadge.label}
            </span>
          )}
        </button>

        {/* Right column: Series Header + Hero Episode + Play Controls */}
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2.5 p-3 sm:p-4">
          {/* Top row: Series link + overflow menu */}
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectSeries(series, subSeries, null)}
              aria-label={`Open ${seriesTitle} series page`}
              className="group min-w-0 flex-1 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <span className="flex items-center gap-0.5">
                <span className="truncate font-display text-[13px] font-semibold text-[#D9CEF0] group-hover:text-white sm:text-sm">
                  {seriesTitle}
                </span>
                <ChevronRight
                  className="h-3.5 w-3.5 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-[#C9C1DC]"
                  aria-hidden="true"
                />
              </span>
              {(seriesProgressSummary || activeDownloadJob) && (
                <span className="mt-0.5 flex items-center gap-1.5 truncate font-mono-nums text-[11px] text-[#8C82A6]">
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
              )}
            </button>

            <button
              type="button"
              onClick={() => onOpenActions(item)}
              aria-label={`More options for ${seriesTitle}`}
              title="More options"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8C82A6] transition-colors hover:bg-[#19152B] hover:text-[#F0ECF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:h-8 sm:w-8"
            >
              <MoreHorizontal className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Hero Episode Info + Play Row */}
          {showUpNextHero && nextEpisode ? (
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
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
                  {nextPrimaryDuration && (
                    <>
                      <span aria-hidden="true" className="text-[#564E6B]">
                        ·
                      </span>
                      <span className="font-mono-nums text-[#9D94B4]">{nextPrimaryDuration}</span>
                    </>
                  )}
                </div>

                <h3 className="mt-0.5 font-display text-[15px] font-semibold leading-snug text-[#F6F3FC] sm:text-[17px]">
                  <EpisodeLink
                    episode={nextEpisode}
                    onOpenEpisode={onOpenEpisode}
                    className="line-clamp-2 rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {nextEpisode.displayTitle}
                  </EpisodeLink>
                </h3>
              </div>

              <div className="flex w-full shrink-0 flex-nowrap items-center gap-1.5 sm:w-auto sm:gap-2">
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
                  className={`inline-flex min-h-[36px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] sm:min-h-[40px] sm:flex-initial sm:rounded-xl sm:px-4 sm:text-sm ${
                    primaryNextCut === 'story' || isNextPrimaryPlaying
                      ? 'bg-[#E3C578] text-[#0B0914] hover:bg-[#EDD493]'
                      : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                  }`}
                >
                  {isNextPrimaryPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5 shrink-0 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                      <span>Play {getCompactCutLabel(nextEpisode, primaryNextCut)}</span>
                    </>
                  )}
                  {primaryNextOffline && (
                    <span
                      aria-hidden="true"
                      title="Saved offline"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#090711]/75"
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
                    className={`inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:min-h-[40px] sm:rounded-xl sm:px-3.5 ${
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
                      <Pause className="h-3 w-3 shrink-0 fill-current" />
                    ) : (
                      <Play className="h-3 w-3 shrink-0 fill-current" />
                    )}
                    <span>{getCompactCutLabel(nextEpisode, alternateNextCut)}</span>
                    {alternateNextOffline && (
                      <span
                        aria-hidden="true"
                        title="Saved offline"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          isNextAlternatePlaying ? 'bg-[#090711]/75' : 'bg-[#7FB3D5]'
                        }`}
                      />
                    )}
                  </button>
                )}
              </div>
            </div>
          ) : (
            hasPlayHistory && (
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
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
                    {isCurrentInProgress && remainingLabel && (
                      <>
                        <span aria-hidden="true" className="text-[#564E6B]">
                          ·
                        </span>
                        <span className="font-mono-nums text-[#9D94B4]">{remainingLabel} left</span>
                      </>
                    )}
                  </div>

                  <h3 className="mt-0.5 font-display text-[15px] font-semibold leading-snug text-[#F6F3FC] sm:text-[17px]">
                    <EpisodeLink
                      episode={currentEpisode}
                      onOpenEpisode={onOpenEpisode}
                      className="line-clamp-2 rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      {currentEpisode.displayTitle}
                    </EpisodeLink>
                  </h3>

                  {isCurrentInProgress && (
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#1C1730]">
                        <div
                          className={`h-full rounded-full ${
                            currentCutKind === 'story' ? 'bg-[#E3C578]' : 'bg-[#A288D9]'
                          }`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                      {totalDur > 0 && (
                        <span className="shrink-0 font-mono-nums text-[11px] text-[#8C82A6]">
                          {pct}%
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex w-full shrink-0 flex-nowrap items-center gap-1.5 sm:w-auto sm:gap-2">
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
                    className={`inline-flex min-h-[36px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] sm:min-h-[40px] sm:flex-initial sm:rounded-xl sm:px-4 sm:text-sm ${
                      currentCutKind === 'story' || isCurrentPlaying
                        ? 'bg-[#E3C578] text-[#0B0914] hover:bg-[#EDD493]'
                        : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                    }`}
                  >
                    {isCurrentPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5 shrink-0 fill-current" />
                        <span>Pause</span>
                      </>
                    ) : isCurrentInProgress ? (
                      <>
                        <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                        <span>Resume {getCompactCutLabel(currentEpisode, currentCutKind)}</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                        <span>Play again</span>
                      </>
                    )}
                    {currentOffline && (
                      <span
                        aria-hidden="true"
                        title="Saved offline"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#090711]/75"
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
                      className={`inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:min-h-[40px] sm:rounded-xl sm:px-3.5 ${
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
                        <Pause className="h-3 w-3 shrink-0 fill-current" />
                      ) : (
                        <Play className="h-3 w-3 shrink-0 fill-current" />
                      )}
                      <span>{getCompactCutLabel(currentEpisode, alternateCurrentCut)}</span>
                      {alternateCurrentOffline && (
                        <span
                          aria-hidden="true"
                          title="Saved offline"
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            isCurrentAlternatePlaying ? 'bg-[#090711]/75' : 'bg-[#7FB3D5]'
                          }`}
                        />
                      )}
                    </button>
                  )}
                </div>
              </div>
            )
          )}
        </div>
      </div>

      {/* QUIET FOOTER: CLEARLY LABELED PREVIOUS EPISODE */}
      {hasPlayHistory && showUpNextHero && (
        <div className="border-t border-[#B6A5E0]/10 bg-[#0B0914]/80 px-3.5 py-2.5 sm:px-4">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
            <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider text-[#8C82A6]">
              <History className="h-3 w-3 shrink-0 text-ink-subtle" aria-hidden="true" />
              <span>Previous</span>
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
              <span
                title={currentListenCount >= 2 ? `Listened ${currentListenCount} times` : 'Listened'}
                className="inline-flex items-center gap-0.5 font-mono-nums font-semibold text-[#7EC8B0]"
              >
                <Check className="h-3 w-3 shrink-0 stroke-[2.75]" aria-hidden="true" />
                {currentListenCount >= 2 && <span>{currentListenCount}×</span>}
              </span>
            )}
          </div>

          <div className="mt-1 flex items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {currentEpTag && (
                <span className="shrink-0 rounded bg-[#19152B] px-1.5 py-0.5 font-mono-nums text-[10px] font-medium text-[#9D94B4]">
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
                    className={`inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
                    className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[#B6A5E0]/14 bg-[#100E1B] px-2 py-1 text-xs font-medium text-[#9D94B4] transition-colors hover:border-[#A288D9]/45 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:px-2.5"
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
                  className={`inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
