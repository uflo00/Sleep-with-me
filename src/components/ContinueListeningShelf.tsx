import React from 'react';
import { ArrowRight, Check, Pause, Play, RotateCcw, X } from 'lucide-react';
import type { CutKind, UnifiedEpisode } from '../types/podcast';
import { formatTimecode } from '../hooks/useBedtimePlayer';
import { formatEpisodeOrderLabel } from '../lib/catalog';
import type { ContinueListeningItem } from '../lib/continuing';

export type { ContinueListeningItem };

interface ContinueListeningShelfProps {
  items: ContinueListeningItem[];
  totalCount: number;
  hasMore: boolean;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress: (episodeId: string, cut: CutKind) => void;
  onOpenEpisode: (episode: UnifiedEpisode) => void;
  onViewAllInProgress: () => void;
}

function getCutLabel(ep: UnifiedEpisode, cutKind: CutKind): string {
  if (cutKind === 'story') return 'Story Only';
  if (cutKind === 'original') return 'Original';
  if (ep.originalCut && ep.fullCut?.isRemaster) return 'Remaster';
  if (ep.feedOrigin === 'bonus') return 'Bonus Full';
  return 'Full Episode';
}

export function ContinueListeningShelf({
  items,
  totalCount,
  hasMore,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onOpenEpisode,
  onViewAllInProgress,
}: ContinueListeningShelfProps) {
  if (items.length === 0) return null;

  return (
    <section aria-label="Continue listening" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold text-[#E4DFF0]">
          Continue Listening
        </h2>
        {hasMore && (
          <button
            type="button"
            onClick={onViewAllInProgress}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#B8A3E3] transition-colors hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
          >
            <span>All in progress ({totalCount})</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {items.map(({ episode, cutKind, progress }) => {
          const isThisPlaying =
            activeEpisodeId === episode.id && activeCutKind === cutKind && isPlaying;
          const totalDur =
            progress.durationSec ||
            (cutKind === 'story'
              ? episode.storyCut?.durationSec
              : cutKind === 'original'
              ? episode.originalCut?.durationSec
              : episode.fullCut?.durationSec) ||
            0;
          const ratio = totalDur > 0 ? Math.min(1, progress.positionSec / totalDur) : 0;
          const remainingSec = totalDur > 0 ? Math.max(0, totalDur - progress.positionSec) : 0;
          const epLabel = formatEpisodeOrderLabel(episode.episodeOrder, episode.episodeOrderEnd);

          return (
            <article
              key={`${episode.id}::${cutKind}`}
              className="flex flex-col justify-between overflow-hidden rounded-xl border border-[#B6A5E0]/12 bg-[#100E1B] transition-colors hover:border-[#A288D9]/35"
            >
              <div className="p-3.5 pb-2.5">
                <div className="flex items-center gap-3.5">
                  <a
                    href={`/episode/${encodeURIComponent(episode.id)}`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      onOpenEpisode(episode);
                    }}
                    className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[#B6A5E0]/12 bg-[#181428]"
                  >
                    <img
                      src={episode.artworkUrl || episode.fallbackArtwork}
                      alt={episode.displayTitle}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        const target = e.currentTarget;
                        if (target.src !== episode.fallbackArtwork) {
                          target.src = episode.fallbackArtwork;
                        }
                      }}
                      className="h-full w-full object-cover"
                    />
                  </a>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#9D94B4]">
                      <span className="truncate font-medium text-[#B8A3E3]">{episode.series}</span>
                      {epLabel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-nums">{epLabel}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className={cutKind === 'story' ? 'text-[#E3C578]' : 'text-[#9D94B4]'}>
                        {getCutLabel(episode, cutKind)}
                      </span>
                    </div>

                    <h3 className="mt-0.5 truncate text-sm font-medium text-[#E4DFF0]">
                      <a
                        href={`/episode/${encodeURIComponent(episode.id)}`}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                          e.preventDefault();
                          onOpenEpisode(episode);
                        }}
                        className="hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                      >
                        {episode.displayTitle}
                      </a>
                    </h3>

                    <div className="mt-1 flex items-center gap-2 font-mono-nums text-[11px] text-[#8C82A6]">
                      <span>{formatTimecode(progress.positionSec)} played</span>
                      {remainingSec > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatTimecode(remainingSec)} left</span>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onPlayCut(episode, cutKind)}
                    aria-label={`${isThisPlaying ? 'Pause' : 'Resume'} ${episode.displayTitle}`}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      isThisPlaying
                        ? 'bg-[#E3C578] text-[#0B0914]'
                        : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                    }`}
                  >
                    {isThisPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5 fill-current" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Resume</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Compact secondary progress actions */}
                <div className="mt-2.5 flex items-center justify-end gap-1 border-t border-[#B6A5E0]/8 pt-2 text-[11px] text-[#8C82A6]">
                  <button
                    type="button"
                    onClick={() => onRestartCut(episode, cutKind)}
                    aria-label={`Restart ${episode.displayTitle} from beginning`}
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Restart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onMarkFinished(episode, cutKind)}
                    aria-label={`Mark ${episode.displayTitle} finished`}
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    <Check className="h-3 w-3" />
                    <span>Mark finished</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismissProgress(episode.id, cutKind)}
                    aria-label={`Remove ${episode.displayTitle} from Continue Listening`}
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    <X className="h-3 w-3" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>

              <div className="h-[3px] w-full bg-[#1C1730]">
                <div
                  className={`h-full transition-[width] duration-200 ${
                    cutKind === 'story' ? 'bg-[#E3C578]' : 'bg-[#A288D9]'
                  }`}
                  style={{ width: `${Math.max(3, Math.round(ratio * 100))}%` }}
                />
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
