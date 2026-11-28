import React from 'react';
import { Pause, Play, Sparkles, X } from 'lucide-react';
import type { CutKind, UnifiedEpisode } from '../types/podcast';
import type { UpNextItem } from '../lib/continuing';
import { formatEpisodeOrderLabel } from '../lib/catalog';

interface UpNextShelfProps {
  items: UpNextItem[];
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onOpenEpisode: (episode: UnifiedEpisode) => void;
  onSelectSeries: (seriesName: string, subSeries?: string | null, season?: string | null) => void;
  onDismissUpNext: (scopeKey: string, episodeId: string) => void;
}

function getCutLabel(ep: UnifiedEpisode, cutKind: CutKind): string {
  if (cutKind === 'story') return 'Story Only';
  if (cutKind === 'original') return 'Original';
  if (ep.originalCut && ep.fullCut?.isRemaster) return 'Remaster';
  if (ep.feedOrigin === 'bonus') return 'Bonus Full';
  return 'Full Episode';
}

function getCutDurationLabel(ep: UnifiedEpisode, cutKind: CutKind): string {
  if (cutKind === 'story') return ep.storyCut?.durationLabel || '';
  if (cutKind === 'original') return ep.originalCut?.durationLabel || '';
  return ep.fullCut?.durationLabel || '';
}

function formatPreviousRef(ep: UnifiedEpisode): string {
  const orderLabel = formatEpisodeOrderLabel(ep.episodeOrder, ep.episodeOrderEnd);
  if (ep.season && orderLabel) return `${ep.season} · ${orderLabel}`;
  if (orderLabel) return orderLabel;
  return ep.displayTitle;
}

export function UpNextShelf({
  items,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  onPlayCut,
  onOpenEpisode,
  onSelectSeries,
  onDismissUpNext,
}: UpNextShelfProps) {
  if (items.length === 0) return null;

  return (
    <section aria-label="Up next in your series" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg font-semibold text-[#E4DFF0]">
          Up Next in Your Series
        </h2>
        <span className="text-xs text-[#9D94B4]">Next chronological episode</span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {items.map(({ scopeKey, episode, previousEpisode, preferredCut }) => {
          const isThisPlaying =
            activeEpisodeId === episode.id && activeCutKind === preferredCut && isPlaying;
          const epLabel = formatEpisodeOrderLabel(episode.episodeOrder, episode.episodeOrderEnd);
          const durationLabel = getCutDurationLabel(episode, preferredCut);
          const prevRef = formatPreviousRef(previousEpisode);

          return (
            <article
              key={scopeKey}
              className="flex flex-col justify-between overflow-hidden rounded-xl border border-[#B6A5E0]/12 bg-[#100E1B] transition-colors hover:border-[#A288D9]/35"
            >
              <div className="flex items-center gap-3.5 p-3.5">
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
                    <button
                      type="button"
                      onClick={() =>
                        onSelectSeries(episode.series, episode.subSeries, episode.season)
                      }
                      className="truncate font-medium text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                    >
                      {episode.subSeries ? `${episode.series} · ${episode.subSeries}` : episode.series}
                    </button>
                    {episode.season && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{episode.season}</span>
                      </>
                    )}
                    {epLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-nums">{epLabel}</span>
                      </>
                    )}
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

                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#8C82A6]">
                    <span className="truncate">After {prevRef}</span>
                    <span aria-hidden="true">·</span>
                    <span className={preferredCut === 'story' ? 'text-[#E3C578]' : 'text-[#9D94B4]'}>
                      {getCutLabel(episode, preferredCut)}
                    </span>
                    {durationLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-nums">{durationLabel}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onPlayCut(episode, preferredCut)}
                    aria-label={`${isThisPlaying ? 'Pause' : 'Play'} ${episode.displayTitle}`}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      isThisPlaying
                        ? 'bg-[#E3C578] text-[#0B0914]'
                        : preferredCut === 'story'
                        ? 'border border-[#A288D9]/35 bg-[#181428] text-[#E4DFF0] hover:border-[#A288D9]/70 hover:bg-[#211B36]'
                        : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                    }`}
                  >
                    {isThisPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5 fill-current" />
                        <span>Pause</span>
                      </>
                    ) : preferredCut === 'story' ? (
                      <>
                        <Sparkles className="h-3.5 w-3.5 text-[#E3C578]" />
                        <span>Play</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Play</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onDismissUpNext(scopeKey, episode.id)}
                    aria-label={`Dismiss ${episode.displayTitle} from Up Next`}
                    title="Dismiss suggestion"
                    className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-[#7D7496] transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
