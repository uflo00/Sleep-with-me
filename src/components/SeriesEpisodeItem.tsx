import React from 'react';
import { Check, Info, Pause, Play } from 'lucide-react';
import type { CutKind, ProgressEntry, UnifiedEpisode } from '../types/podcast';
import { formatEpisodeOrderLabel } from '../lib/catalog';
import { getEpisodeProgressSummary } from '../lib/continuing';

interface SeriesEpisodeItemProps {
  episode: UnifiedEpisode;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  progressMap: Record<string, ProgressEntry>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
}

export function SeriesEpisodeItem({
  episode,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  progressMap,
  onPlayCut,
  onOpenEpisode,
}: SeriesEpisodeItemProps) {
  const isCurrentEp = activeEpisodeId === episode.id;
  const progressSummary = getEpisodeProgressSummary(
    episode,
    progressMap,
    activeEpisodeId,
    activeCutKind
  );
  const isInProgress = Boolean(progressSummary?.inProgress);
  const isCompleted = Boolean(progressSummary?.entry.completed && !isInProgress);
  const progressRatio = progressSummary?.ratio ?? 0;

  const episodeTag = formatEpisodeOrderLabel(episode.episodeOrder, episode.episodeOrderEnd);

  const fullActive =
    isCurrentEp && (activeCutKind === 'full' || activeCutKind === 'original');
  const storyActive = isCurrentEp && activeCutKind === 'story';

  return (
    <article
      className={`overflow-hidden rounded-xl border transition-colors ${
        isCurrentEp
          ? 'border-[#A288D9]/45 bg-[#161226]'
          : 'border-[#B6A5E0]/10 bg-[#100E1B] hover:border-[#B6A5E0]/20'
      }`}
    >
      <div className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        {/* Episode label + Title (+ mobile Info button) */}
        <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
          {episodeTag ? (
            <span
              className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-mono-nums text-[11px] font-medium sm:mt-0 ${
                isCompleted
                  ? 'bg-[#A288D9]/15 text-[#B8A3E3]'
                  : 'bg-[#19152B] text-[#9D94B4]'
              }`}
            >
              {isCompleted && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
              <span>{episodeTag}</span>
            </span>
          ) : isCompleted ? (
            <span
              title="Finished"
              aria-label="Finished"
              className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#A288D9]/15 text-[#B8A3E3] sm:mt-0"
            >
              <Check className="h-3 w-3" aria-hidden="true" />
            </span>
          ) : null}

          <h4 className="min-w-0 flex-1 text-sm font-medium leading-snug text-[#E4DFF0] sm:text-[15px]">
            {onOpenEpisode ? (
              <a
                href={`/episode/${encodeURIComponent(episode.id)}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  onOpenEpisode(episode);
                }}
                className="line-clamp-2 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] rounded"
              >
                {episode.displayTitle}
              </a>
            ) : (
              <span className="line-clamp-2">{episode.displayTitle}</span>
            )}
          </h4>

          {/* Info button on mobile top-right */}
          {onOpenEpisode && (
            <button
              type="button"
              onClick={() => onOpenEpisode(episode)}
              aria-label={`Episode info for ${episode.displayTitle}`}
              title="Episode info"
              className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-[#8C82A6] transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] sm:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <Info className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Story vs Full (uses remaster automatically via fullCut) + desktop Info button */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex w-full items-center gap-1 rounded-lg border border-[#B6A5E0]/12 bg-[#0B0914] p-0.5 sm:w-auto">
            {episode.fullCut && (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'full')}
                aria-label={`${fullActive && isPlaying ? 'Pause' : 'Play'} full episode ${episode.displayTitle}`}
                className={`inline-flex flex-1 min-h-[38px] items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  fullActive
                    ? 'bg-[#A288D9] text-[#090711]'
                    : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {fullActive && isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>Full</span>
              </button>
            )}

            {episode.storyCut && (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'story')}
                aria-label={`${storyActive && isPlaying ? 'Pause' : 'Play'} story only ${episode.displayTitle}`}
                className={`inline-flex flex-1 min-h-[38px] items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  storyActive
                    ? 'bg-[#E3C578] text-[#0B0914]'
                    : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {storyActive && isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>Story</span>
              </button>
            )}
          </div>

          {/* Info button inline on desktop */}
          {onOpenEpisode && (
            <button
              type="button"
              onClick={() => onOpenEpisode(episode)}
              aria-label={`Episode info for ${episode.displayTitle}`}
              title="Episode info"
              className="hidden sm:flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-[#B6A5E0]/12 bg-[#0B0914] text-[#9D94B4] transition-colors hover:border-[#A288D9]/40 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <Info className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Listening progress bar */}
      <div className="h-[2.5px] w-full bg-[#1C1730]/75">
        {isInProgress && progressRatio > 0 && (
          <div
            className={`h-full transition-[width] duration-200 ${
              progressSummary?.cutKind === 'story' ? 'bg-[#E3C578]' : 'bg-[#A288D9]'
            }`}
            style={{ width: `${Math.max(4, Math.round(progressRatio * 100))}%` }}
          />
        )}
        {isCompleted && <div className="h-full w-full bg-[#A288D9]/35" />}
      </div>
    </article>
  );
}
