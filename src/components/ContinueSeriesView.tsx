import React from 'react';
import {
  Check,
  ChevronRight,
  Heart,
  Info,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  X,
} from 'lucide-react';
import type { CutKind, UnifiedEpisode } from '../types/podcast';
import { formatTimecode } from '../hooks/useBedtimePlayer';
import { formatEpisodeOrderLabel } from '../lib/catalog';
import type { ContinueSeriesItem } from '../lib/continuing';

interface ContinueSeriesViewProps {
  items: ContinueSeriesItem[];
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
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
}

function getCutLabel(ep: UnifiedEpisode, cutKind: CutKind): string {
  if (cutKind === 'story') return 'Story Only';
  if (cutKind === 'original') return 'Original';
  if (ep.originalCut && ep.fullCut?.isRemaster) return 'Remaster';
  if (ep.feedOrigin === 'all_night' || ep.episodeType === 'all_night') {
    return ep.series === 'All Intros Compilations' ? 'All Intros' : 'All-Night';
  }
  if (ep.feedOrigin === 'bonus') return 'Bonus Full';
  return 'Full';
}

function getEpisodeTag(ep: UnifiedEpisode): string | null {
  return formatEpisodeOrderLabel(ep.episodeOrder, ep.episodeOrderEnd);
}

export function ContinueSeriesView({
  items,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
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
}: ContinueSeriesViewProps) {
  return (
    <section aria-label="Continue listening by series" className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="font-display text-2xl font-semibold text-[#E4DFF0]">Continue</h2>
          {items.length > 0 && (
            <span className="font-mono-nums text-xs text-[#7D7496]">
              {items.length} series
            </span>
          )}
        </div>
        <span className="text-xs text-[#9D94B4]">Liked &amp; recently played</span>
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-[#B6A5E0]/10 bg-[#100E1B] px-6 py-12 text-center">
          <p className="font-display text-lg font-medium text-[#E4DFF0]">
            Nothing to continue yet
          </p>
          <p className="mt-1.5 text-sm text-[#9D94B4]">
            Series you like in the Catalog or episodes you start playing will appear here so you
            can resume right where you left off or jump to the next episode.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onBrowseSeries}
              className="inline-flex min-h-[42px] items-center rounded-xl bg-[#A288D9] px-4 py-2 text-xs font-medium text-[#090711] hover:bg-[#B49EE0]"
            >
              Browse Catalog
            </button>
            <button
              type="button"
              onClick={onBrowseHome}
              className="inline-flex min-h-[42px] items-center rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-4 py-2 text-xs font-medium text-[#E4DFF0] hover:border-[#A288D9]/45"
            >
              Latest Episodes
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3.5">
          {items.map((item) => {
            const {
              scopeKey,
              likeTargetSeries,
              likeTargetSubSeries,
              series,
              subSeries,
              currentEpisode,
              currentCutKind,
              currentProgress,
              hasPlayHistory,
              isCurrentInProgress,
              isLiked,
              nextEpisode,
              nextPreferredCut,
              nextLabel,
            } = item;

            const seriesTitle = subSeries ? `${series} · ${subSeries}` : series;
            const currentEpTag = getEpisodeTag(currentEpisode);
            const isCurrentPlaying =
              activeEpisodeId === currentEpisode.id &&
              activeCutKind === currentCutKind &&
              isPlaying;

            const totalDur =
              currentProgress.durationSec ||
              (currentCutKind === 'story'
                ? currentEpisode.storyCut?.durationSec
                : currentCutKind === 'original'
                ? currentEpisode.originalCut?.durationSec
                : currentEpisode.fullCut?.durationSec) ||
              0;
            const ratio =
              totalDur > 0 ? Math.min(1, currentProgress.positionSec / totalDur) : 0;
            const remainingSec =
              totalDur > 0 ? Math.max(0, totalDur - currentProgress.positionSec) : 0;

            const nextEpTag = nextEpisode ? getEpisodeTag(nextEpisode) : null;
            const nextFullActive = Boolean(
              nextEpisode &&
                activeEpisodeId === nextEpisode.id &&
                (activeCutKind === 'full' || activeCutKind === 'original')
            );
            const nextStoryActive = Boolean(
              nextEpisode && activeEpisodeId === nextEpisode.id && activeCutKind === 'story'
            );

            return (
              <article
                key={scopeKey}
                className="overflow-hidden rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B]"
              >
                {/* Series Header */}
                <div className="flex items-center justify-between gap-2 border-b border-[#B6A5E0]/10 px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      onSelectSeries(
                        series,
                        subSeries,
                        currentEpisode.season ?? nextEpisode?.season ?? null
                      )
                    }
                    className="group flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                  >
                    <img
                      src={currentEpisode.artworkUrl}
                      alt={`${seriesTitle} artwork`}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.src = currentEpisode.fallbackArtwork || '/artwork/art_full.jpg';
                      }}
                      className="h-9 w-9 shrink-0 rounded-lg border border-[#B6A5E0]/15 bg-[#181428] object-cover"
                    />
                    <span className="truncate font-display text-sm font-semibold text-[#C4B3EB] group-hover:text-white">
                      {seriesTitle}
                    </span>
                    {currentEpisode.season && isCurrentInProgress && (
                      <span className="shrink-0 text-xs text-[#8C82A6]">
                        · {currentEpisode.season}
                      </span>
                    )}
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onToggleLikeSeries(likeTargetSeries, likeTargetSubSeries)}
                      aria-pressed={isLiked}
                      aria-label={isLiked ? `Unlike ${seriesTitle}` : `Like ${seriesTitle}`}
                      title={isLiked ? 'Liked · always shown on Continue' : 'Like series'}
                      className={`flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] ${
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
                        className="flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-lg text-[#7D7496] hover:bg-[#19152B] hover:text-[#E4DFF0]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Currently Playing / In-Progress Episode Row */}
                {isCurrentInProgress && (
                  <div>
                    <div className="px-4 py-3.5">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start gap-2 sm:items-center">
                            {currentEpTag && (
                              <span className="mt-0.5 shrink-0 rounded-md bg-[#19152B] px-1.5 py-0.5 font-mono-nums text-[11px] font-medium text-[#C4B3EB] sm:mt-0">
                                {currentEpTag}
                              </span>
                            )}
                            <h3 className="min-w-0 flex-1 text-base font-medium leading-snug text-[#E4DFF0]">
                              <a
                                href={`/episode/${encodeURIComponent(currentEpisode.id)}`}
                                onClick={(e) => {
                                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                                  e.preventDefault();
                                  onOpenEpisode(currentEpisode);
                                }}
                                className="hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                              >
                                {currentEpisode.displayTitle}
                              </a>
                            </h3>
                            <button
                              type="button"
                              onClick={() => onOpenEpisode(currentEpisode)}
                              aria-label={`Episode info for ${currentEpisode.displayTitle}`}
                              title="Episode info"
                              className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-[#8C82A6] hover:bg-[#19152B] hover:text-[#E4DFF0] sm:hidden"
                            >
                              <Info className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9D94B4]">
                            <span
                              className={
                                currentCutKind === 'story'
                                  ? 'font-medium text-[#E3C578]'
                                  : 'font-medium text-[#B8A3E3]'
                              }
                            >
                              {getCutLabel(currentEpisode, currentCutKind)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-nums">
                              {formatTimecode(currentProgress.positionSec)} played
                            </span>
                            {remainingSec > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-nums text-[#8C82A6]">
                                  {formatTimecode(remainingSec)} left
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onPlayCut(currentEpisode, currentCutKind)}
                            aria-label={`${isCurrentPlaying ? 'Pause' : 'Continue'} ${currentEpisode.displayTitle}`}
                            className={`inline-flex flex-1 min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                              isCurrentPlaying
                                ? 'bg-[#E3C578] text-[#0B0914]'
                                : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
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
                            onClick={() => onOpenEpisode(currentEpisode)}
                            aria-label={`Episode info for ${currentEpisode.displayTitle}`}
                            title="Episode info"
                            className="hidden sm:flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] text-[#9D94B4] hover:border-[#A288D9]/40 hover:text-[#E4DFF0]"
                          >
                            <Info className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Subtle progress actions */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-1 text-[11px] text-[#8C82A6]">
                        <button
                          type="button"
                          onClick={() => onRestartCut(currentEpisode, currentCutKind)}
                          className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Restart</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onMarkFinished(currentEpisode, currentCutKind)}
                          className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E3C578]"
                        >
                          <Check className="h-3 w-3" />
                          <span>Mark finished</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDismissProgress(currentEpisode.id, currentCutKind)}
                          className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0]"
                        >
                          <X className="h-3 w-3" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>

                    {/* Listening progress bar */}
                    <div className="h-[3px] w-full bg-[#1C1730]">
                      <div
                        className={`h-full transition-[width] duration-200 ${
                          currentCutKind === 'story' ? 'bg-[#E3C578]' : 'bg-[#A288D9]'
                        }`}
                        style={{ width: `${Math.max(3, Math.round(ratio * 100))}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Next Episode in Season Row */}
                {nextEpisode && nextPreferredCut && (
                  <div
                    className={`px-4 py-3 ${
                      isCurrentInProgress
                        ? 'border-t border-[#B6A5E0]/10 bg-[#0B0914]/55'
                        : 'bg-[#100E1B]'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#9D94B4]">
                      <SkipForward className="h-3.5 w-3.5 text-[#A288D9]" aria-hidden="true" />
                      <span>
                        {hasPlayHistory && !isCurrentInProgress && currentEpTag
                          ? `After ${currentEpTag} · ${nextLabel ?? 'Up next'}`
                          : nextLabel ?? 'Up next'}
                      </span>
                    </div>

                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                      <div className="flex min-w-0 flex-1 items-start gap-2 sm:items-center">
                        {nextEpTag && (
                          <span className="mt-0.5 shrink-0 rounded-md bg-[#19152B] px-1.5 py-0.5 font-mono-nums text-[11px] font-medium text-[#9D94B4] sm:mt-0">
                            {nextEpTag}
                          </span>
                        )}
                        <h4 className="min-w-0 flex-1 text-sm font-medium leading-snug text-[#E4DFF0]">
                          <a
                            href={`/episode/${encodeURIComponent(nextEpisode.id)}`}
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                              e.preventDefault();
                              onOpenEpisode(nextEpisode);
                            }}
                            className="line-clamp-2 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                          >
                            {nextEpisode.displayTitle}
                          </a>
                        </h4>
                        <button
                          type="button"
                          onClick={() => onOpenEpisode(nextEpisode)}
                          aria-label={`Episode info for ${nextEpisode.displayTitle}`}
                          title="Episode info"
                          className="flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-lg text-[#8C82A6] hover:bg-[#19152B] hover:text-[#E4DFF0] sm:hidden"
                        >
                          <Info className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <div className="inline-flex w-full items-center gap-1 rounded-lg border border-[#B6A5E0]/12 bg-[#07060D] p-0.5 sm:w-auto">
                          {nextEpisode.fullCut && (
                            <button
                              type="button"
                              onClick={() => onPlayCut(nextEpisode, 'full')}
                              aria-label={`Play full ${nextEpisode.displayTitle}`}
                              className={`inline-flex flex-1 min-h-[36px] items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                                nextFullActive
                                  ? 'bg-[#A288D9] text-[#090711]'
                                  : !isCurrentInProgress && nextPreferredCut === 'full'
                                  ? 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                                  : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                              }`}
                            >
                              {nextFullActive && isPlaying ? (
                                <Pause className="h-3.5 w-3.5 fill-current" />
                              ) : (
                                <Play className="h-3.5 w-3.5 fill-current" />
                              )}
                              <span>Full</span>
                            </button>
                          )}

                          {nextEpisode.storyCut && (
                            <button
                              type="button"
                              onClick={() => onPlayCut(nextEpisode, 'story')}
                              aria-label={`Play story only ${nextEpisode.displayTitle}`}
                              className={`inline-flex flex-1 min-h-[36px] items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                                nextStoryActive
                                  ? 'bg-[#E3C578] text-[#0B0914]'
                                  : !isCurrentInProgress && nextPreferredCut === 'story'
                                  ? 'bg-[#E3C578] text-[#0B0914] hover:bg-[#EDD493]'
                                  : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                              }`}
                            >
                              {nextStoryActive && isPlaying ? (
                                <Pause className="h-3.5 w-3.5 fill-current" />
                              ) : (
                                <Play className="h-3.5 w-3.5 fill-current" />
                              )}
                              <span>Story</span>
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => onOpenEpisode(nextEpisode)}
                          aria-label={`Episode info for ${nextEpisode.displayTitle}`}
                          title="Episode info"
                          className="hidden sm:flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg border border-[#B6A5E0]/12 bg-[#07060D] text-[#9D94B4] hover:border-[#A288D9]/40 hover:text-[#E4DFF0]"
                        >
                          <Info className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
