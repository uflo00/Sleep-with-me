import { memo } from 'react';
import { Check, Info, Pause, Play, RotateCcw } from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  UnifiedEpisode,
} from '../types/podcast';
import { getEpisodeListenCount, getEpisodeProgressSummary } from '../lib/episodeProgress';
import { formatEpisodeOrderLabel, getCutLabel } from '../lib/format';
import { makeOfflineKey } from '../lib/offlinePlanner';
import { EpisodeLink } from './EpisodeLink';
import { OfflineDownloadButton } from './OfflineDownloadButton';

interface SeriesEpisodeItemProps {
  episode: UnifiedEpisode;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  progressMap: Record<string, ProgressEntry>;
  /** Active lap number for the enclosing series/season (1 = first listen, 2+ = re-listen lap). */
  targetLap?: number;
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
}

export const SeriesEpisodeItem = memo(function SeriesEpisodeItem({
  episode,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  progressMap,
  targetLap = 1,
  downloadedMap = {},
  jobs = {},
  onPlayCut,
  onOpenEpisode,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
}: SeriesEpisodeItemProps) {
  const isCurrentEp = activeEpisodeId === episode.id;
  const progressSummary = getEpisodeProgressSummary(
    episode,
    progressMap,
    activeEpisodeId,
    activeCutKind
  );
  const listenCount = progressSummary?.listenCount ?? getEpisodeListenCount(episode, progressMap);
  const isInProgress = Boolean(progressSummary?.inProgress);
  const doneThisLap = listenCount >= targetLap && !isInProgress;
  const heardPreviousLap = listenCount > 0 && listenCount < targetLap && !isInProgress;
  const isReListening = isInProgress && listenCount > 0;
  const progressRatio = progressSummary?.ratio ?? 0;

  const episodeTag = formatEpisodeOrderLabel(episode.episodeOrder, episode.episodeOrderEnd);

  const primaryCutKind: CutKind | null = episode.fullCut
    ? 'full'
    : !episode.storyCut && episode.originalCut
      ? 'original'
      : null;

  const fullActive =
    isCurrentEp && (activeCutKind === 'full' || activeCutKind === 'original');
  const storyActive = isCurrentEp && activeCutKind === 'story';

  const primaryOffline = Boolean(
    primaryCutKind && downloadedMap[makeOfflineKey(episode.id, primaryCutKind)]
  );
  const storyOffline = Boolean(
    downloadedMap[makeOfflineKey(episode.id, 'story')] ||
      (episode.storyCut?.isSynthetic && downloadedMap[makeOfflineKey(episode.id, 'full')])
  );
  const showOfflineBtn = Boolean(
    onRequestEpisodeDownload && onManageEpisodeDownloads && onCancelDownload
  );

  return (
    <article
      className={`overflow-hidden rounded-xl border transition-colors ${
        isCurrentEp
          ? 'border-[#A288D9]/45 bg-[#161226]'
          : doneThisLap
            ? 'border-[#7EC8B0]/15 bg-[#0C0A15] hover:border-[#7EC8B0]/30'
            : 'border-[#B6A5E0]/10 bg-[#100E1B] hover:border-[#B6A5E0]/20'
      }`}
    >
      <div className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        {/* Episode label + Listened state + Title (+ mobile Info button) */}
        <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
          {episodeTag ? (
            <span
              title={
                doneThisLap
                  ? listenCount >= 2
                    ? `Listened ${listenCount} times`
                    : 'Listened'
                  : undefined
              }
              className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-mono-nums text-[11px] font-medium sm:mt-0 ${
                doneThisLap
                  ? 'border border-[#7EC8B0]/25 bg-[#7EC8B0]/14 text-[#8ED6BE]'
                  : 'bg-[#19152B] text-[#9D94B4]'
              }`}
            >
              {doneThisLap && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
              <span>{episodeTag}</span>
              {doneThisLap && listenCount >= 2 && (
                <span className="text-[10px] opacity-90">· {listenCount}×</span>
              )}
            </span>
          ) : doneThisLap ? (
            <span
              title={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
              aria-label={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
              className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-[#7EC8B0]/25 bg-[#7EC8B0]/14 px-1.5 py-0.5 font-mono-nums text-[11px] font-medium text-[#8ED6BE] sm:mt-0"
            >
              <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{listenCount >= 2 ? `${listenCount}×` : 'Listened'}</span>
            </span>
          ) : null}

          {heardPreviousLap && (
            <span
              title={`Listened ${listenCount}× on an earlier lap · still up on Lap ${targetLap}`}
              className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-[#E3C578]/25 bg-[#E3C578]/10 px-1.5 py-0.5 font-mono-nums text-[10px] font-medium text-[#E3C578] sm:mt-0"
            >
              <RotateCcw className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              <span>{listenCount}×</span>
            </span>
          )}

          <div className="min-w-0 flex-1">
            <h4
              className={`text-sm font-medium leading-snug sm:text-[15px] ${
                doneThisLap && !isCurrentEp ? 'text-[#9E96B5]' : 'text-[#E4DFF0]'
              }`}
            >
              {onOpenEpisode ? (
                <EpisodeLink
                  episode={episode}
                  onOpenEpisode={onOpenEpisode}
                  className="line-clamp-2 rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                >
                  {episode.displayTitle}
                </EpisodeLink>
              ) : (
                <span className="line-clamp-2">{episode.displayTitle}</span>
              )}
            </h4>

            {isInProgress && (
              <p className="mt-0.5 font-mono-nums text-[11px] text-[#B8A3E3]">
                {isReListening ? `Lap ${listenCount + 1} · ` : ''}
                {Math.round(progressRatio * 100)}% played
              </p>
            )}
          </div>

          {/* Info button on mobile top-right */}
          {onOpenEpisode && (
            <button
              type="button"
              onClick={() => onOpenEpisode(episode)}
              aria-label={`Episode info for ${episode.displayTitle}`}
              title="Episode info"
              className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-[#8C82A6] transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:hidden"
            >
              <Info className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Story vs Full (or Original fallback) + Offline Download + desktop Info button */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex flex-1 items-center gap-1 rounded-lg border border-[#B6A5E0]/12 bg-[#0B0914] p-0.5 sm:flex-initial">
            {primaryCutKind && (
              <button
                type="button"
                onClick={() => onPlayCut(episode, primaryCutKind)}
                aria-label={`${fullActive && isPlaying ? 'Pause' : 'Play'} ${
                  primaryCutKind === 'original' ? 'original' : 'full episode'
                } ${episode.displayTitle}${primaryOffline ? ' (saved offline)' : ''}`}
                aria-pressed={fullActive && isPlaying}
                className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex-initial ${
                  fullActive
                    ? 'bg-[#A288D9] text-[#090711]'
                    : doneThisLap
                      ? 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                      : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {fullActive && isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>{primaryCutKind === 'original' ? 'Original' : 'Full'}</span>
                {primaryOffline && (
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${fullActive ? 'bg-[#090711]' : 'bg-[#7FB3D5]'}`}
                  />
                )}
              </button>
            )}

            {episode.storyCut && (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'story')}
                aria-label={`${storyActive && isPlaying ? 'Pause' : 'Play'} ${getCutLabel(episode, 'story')} ${episode.displayTitle}${storyOffline ? ' (saved offline)' : ''}`}
                aria-pressed={storyActive && isPlaying}
                className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex-initial ${
                  storyActive
                    ? 'bg-[#E3C578] text-[#0B0914]'
                    : doneThisLap
                      ? 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                      : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {storyActive && isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>{episode.storyCut.isSynthetic ? 'Story ✨' : 'Story'}</span>
                {storyOffline && (
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${storyActive ? 'bg-[#0B0914]' : 'bg-[#7FB3D5]'}`}
                  />
                )}
              </button>
            )}
          </div>

          {showOfflineBtn && (
            <OfflineDownloadButton
              episode={episode}
              downloadedMap={downloadedMap}
              jobs={jobs}
              onRequestEpisodeDownload={onRequestEpisodeDownload!}
              onManageEpisodeDownloads={onManageEpisodeDownloads!}
              onCancelDownload={onCancelDownload!}
            />
          )}

          {/* Info button inline on desktop */}
          {onOpenEpisode && (
            <button
              type="button"
              onClick={() => onOpenEpisode(episode)}
              aria-label={`Episode info for ${episode.displayTitle}`}
              title="Episode info"
              className="hidden min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-[#B6A5E0]/12 bg-[#0B0914] text-[#9D94B4] transition-colors hover:border-[#A288D9]/40 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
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
        {doneThisLap && <div className="h-full w-full bg-[#7EC8B0]/45" />}
      </div>
    </article>
  );
});
