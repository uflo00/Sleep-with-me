import React, { useState } from 'react';
import { Bookmark, Check, ChevronDown, ChevronUp, Pause, Play, RotateCcw, X } from 'lucide-react';
import type { CutKind, ProgressEntry, UnifiedEpisode } from '../types/podcast';
import { formatTimecode } from '../hooks/useBedtimePlayer';
import { formatEpisodeOrderLabel } from '../lib/catalog';
import { getEpisodeProgressSummary } from '../lib/continuing';

interface EpisodeRowProps {
  episode: UnifiedEpisode;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  isFavorite: boolean;
  progressMap: Record<string, ProgressEntry>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress?: (episodeId: string, cut: CutKind) => void;
  onToggleFavorite: (episodeId: string) => void;
  onSelectSeries: (series: string) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
}

function formatDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!ts) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ts));
}

function feedTypeLabel(ep: UnifiedEpisode): string {
  if (ep.episodeType === 'announcement') return 'Update';
  if (ep.feedOrigin === 'bonus') return 'Bonus';
  if (ep.feedOrigin === 'story_exclusive') return 'Story Exclusive';
  return 'Main Feed';
}

export function EpisodeRow({
  episode,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  isFavorite,
  progressMap,
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onToggleFavorite,
  onSelectSeries,
  onOpenEpisode,
}: EpisodeRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const isCurrentEp = activeEpisodeId === episode.id;
  const progressSummary = getEpisodeProgressSummary(
    episode,
    progressMap,
    activeEpisodeId,
    activeCutKind
  );
  const activeProgress = progressSummary?.entry;
  const progressRatio = progressSummary?.ratio ?? 0;

  const hasRemaster = Boolean(episode.originalCut && episode.fullCut?.isRemaster);
  const fullLabel = hasRemaster
    ? 'Remaster'
    : episode.feedOrigin === 'bonus'
    ? 'Bonus Full'
    : 'Full';

  return (
    <article
      className={`rounded-xl border transition-colors ${
        isCurrentEp
          ? 'border-[#A288D9]/45 bg-[#161226]'
          : 'border-[#B6A5E0]/10 bg-[#100E1B] hover:border-[#B6A5E0]/20'
      }`}
    >
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
        {/* Left: Artwork + Title + Unboxed Metadata */}
        <div className="flex min-w-0 flex-1 items-start gap-3.5">
          <div className="relative h-13 w-13 shrink-0 overflow-hidden rounded-lg border border-[#B6A5E0]/12 bg-[#181428] sm:h-14 sm:w-14">
            <img
              src={imgFailed ? episode.fallbackArtwork : episode.artworkUrl}
              alt={`${episode.displayTitle} artwork`}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          </div>

          <div className="min-w-0 flex-1">
            {/* Unboxed Metadata Line */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9D94B4]">
              <button
                type="button"
                onClick={() => onSelectSeries(episode.series)}
                className="font-medium text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
              >
                {episode.series}
              </button>
              {episode.subSeries && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#B8A3E3]/85">{episode.subSeries}</span>
                </>
              )}
              {episode.season && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#9D94B4]">{episode.season}</span>
                </>
              )}
              {formatEpisodeOrderLabel(episode.episodeOrder, episode.episodeOrderEnd) && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-nums">
                    {formatEpisodeOrderLabel(episode.episodeOrder, episode.episodeOrderEnd)}
                  </span>
                </>
              )}
              {episode.episodeNumber && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-nums">#{episode.episodeNumber}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{feedTypeLabel(episode)}</span>
              {episode.remasterInfo ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E3C578]">
                    Remastered {formatDate(episode.remasterInfo.remasteredPubDate)}
                  </span>
                  {episode.pubDate && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Orig. {formatDate(episode.pubDate)}</span>
                    </>
                  )}
                </>
              ) : (
                <>
                  {episode.pubDate && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{formatDate(episode.pubDate)}</span>
                    </>
                  )}
                  {episode.tags.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#7D7496]">{episode.tags[0]}</span>
                    </>
                  )}
                </>
              )}
            </div>

            <h3 className="mt-1 text-base font-medium leading-snug text-[#E4DFF0]">
              {onOpenEpisode ? (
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
              ) : (
                episode.displayTitle
              )}
            </h3>

            {/* Secondary action links: Notes, Save & Progress Controls */}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-[#8C82A6]">
              {episode.description && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  aria-expanded={expanded}
                  className="inline-flex min-h-[28px] items-center gap-1 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                >
                  <span>Notes</span>
                  {expanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => onToggleFavorite(episode.id)}
                aria-pressed={isFavorite}
                className={`inline-flex min-h-[28px] items-center gap-1 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded ${
                  isFavorite ? 'text-[#E3C578]' : 'hover:text-[#E4DFF0]'
                }`}
              >
                <Bookmark className={`h-3.5 w-3.5 ${isFavorite ? 'fill-current' : ''}`} />
                <span>{isFavorite ? 'Saved' : 'Save'}</span>
              </button>
              {progressSummary?.inProgress && (
                <>
                  <span className="font-mono-nums text-[#A288D9]">
                    {Math.round(progressRatio * 100)}%
                    {progressSummary.remainingSec > 0
                      ? ` · ${formatTimecode(progressSummary.remainingSec)} left`
                      : ' played'}
                  </span>
                  {onRestartCut && (
                    <button
                      type="button"
                      onClick={() => onRestartCut(episode, progressSummary.cutKind)}
                      className="inline-flex min-h-[28px] items-center gap-1 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restart</span>
                    </button>
                  )}
                  {onMarkFinished && (
                    <button
                      type="button"
                      onClick={() => onMarkFinished(episode, progressSummary.cutKind)}
                      className="inline-flex min-h-[28px] items-center gap-1 hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                    >
                      <Check className="h-3 w-3" />
                      <span>Mark finished</span>
                    </button>
                  )}
                  {onDismissProgress && (
                    <button
                      type="button"
                      onClick={() => onDismissProgress(episode.id, progressSummary.cutKind)}
                      className="inline-flex min-h-[28px] items-center gap-1 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
                    >
                      <X className="h-3 w-3" />
                      <span>Remove</span>
                    </button>
                  )}
                </>
              )}
              {activeProgress?.completed && <span className="text-[#7D7496]">Finished</span>}
            </div>
          </div>
        </div>

        {/* Right: Per-Episode Cut Switcher (Remaster/Full vs Story Only vs Original) */}
        <div className="flex shrink-0 items-center gap-2 self-stretch sm:self-center">
          <div className="inline-flex w-full sm:w-auto flex-wrap items-center rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] p-1 gap-1">
            {episode.fullCut ? (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'full')}
                className={`inline-flex flex-1 sm:flex-initial min-h-[40px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  isCurrentEp && activeCutKind === 'full'
                    ? 'bg-[#A288D9] text-[#090711]'
                    : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {isCurrentEp && activeCutKind === 'full' && isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>{fullLabel}</span>
                {episode.fullCut.durationLabel && (
                  <span
                    className={`font-mono-nums ${
                      isCurrentEp && activeCutKind === 'full'
                        ? 'text-[#090711]/80'
                        : 'text-[#8C82A6]'
                    }`}
                  >
                    {episode.fullCut.durationLabel}
                  </span>
                )}
              </button>
            ) : (
              <span className="px-3 py-2 text-xs text-[#6C6384] whitespace-nowrap">
                No full cut
              </span>
            )}

            {episode.storyCut ? (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'story')}
                className={`inline-flex flex-1 sm:flex-initial min-h-[40px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  isCurrentEp && activeCutKind === 'story'
                    ? 'bg-[#E3C578] text-[#0B0914]'
                    : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {isCurrentEp && activeCutKind === 'story' && isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>Story Only</span>
                {episode.storyCut.durationLabel && (
                  <span
                    className={`font-mono-nums ${
                      isCurrentEp && activeCutKind === 'story'
                        ? 'text-[#0B0914]/80'
                        : 'text-[#8C82A6]'
                    }`}
                  >
                    {episode.storyCut.durationLabel}
                  </span>
                )}
              </button>
            ) : (
              <span className="px-3 py-2 text-xs text-[#6C6384] whitespace-nowrap">
                No story cut
              </span>
            )}

            {episode.originalCut && (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'original')}
                className={`inline-flex flex-1 sm:flex-initial min-h-[40px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  isCurrentEp && activeCutKind === 'original'
                    ? 'bg-[#C9C1DC] text-[#0B0914]'
                    : 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {isCurrentEp && activeCutKind === 'original' && isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>Original</span>
                {episode.originalCut.durationLabel && (
                  <span
                    className={`font-mono-nums ${
                      isCurrentEp && activeCutKind === 'original'
                        ? 'text-[#0B0914]/80'
                        : 'text-[#8C82A6]'
                    }`}
                  >
                    {episode.originalCut.durationLabel}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Thin subtle progress underline if partially played */}
      {progressSummary?.inProgress && progressRatio > 0.01 && (
        <div className="h-[2px] w-full bg-[#1C1730] overflow-hidden rounded-b-xl">
          <div
            className={`h-full ${
              progressSummary.cutKind === 'story' ? 'bg-[#E3C578]/80' : 'bg-[#A288D9]/75'
            }`}
            style={{ width: `${Math.max(3, Math.round(progressRatio * 100))}%` }}
          />
        </div>
      )}

      {/* Expandable Episode Notes */}
      {expanded && episode.description && (
        <div className="border-t border-[#B6A5E0]/10 px-4 py-3.5 text-sm leading-relaxed text-[#9D94B4]">
          <p className="whitespace-pre-line">{episode.description}</p>
        </div>
      )}
    </article>
  );
}
