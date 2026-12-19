import { memo, useId, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Pause, Play, RotateCcw, X } from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  UnifiedEpisode,
} from '../types/podcast';
import { getEpisodeListenCount, getEpisodeProgressSummary } from '../lib/episodeProgress';
import {
  feedTypeLabel,
  formatDate,
  formatEpisodeOrderLabel,
  formatTimecode,
  getCutLabel,
} from '../lib/format';
import { makeOfflineKey } from '../lib/offlinePlanner';
import { ArtworkImage } from './ArtworkImage';
import { EpisodeLink } from './EpisodeLink';
import { OfflineDownloadButton } from './OfflineDownloadButton';

interface EpisodeRowProps {
  episode: UnifiedEpisode;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  progressMap: Record<string, ProgressEntry>;
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress?: (episodeId: string, cut: CutKind) => void;
  onSelectSeries: (series: string) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
}

export const EpisodeRow = memo(function EpisodeRow({
  episode,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  progressMap,
  downloadedMap = {},
  jobs = {},
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onSelectSeries,
  onOpenEpisode,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
}: EpisodeRowProps) {
  const [expanded, setExpanded] = useState(false);
  const notesPanelId = useId();

  const isCurrentEp = activeEpisodeId === episode.id;
  const progressSummary = getEpisodeProgressSummary(
    episode,
    progressMap,
    activeEpisodeId,
    activeCutKind
  );
  const listenCount = progressSummary?.listenCount ?? getEpisodeListenCount(episode, progressMap);
  const isInProgress = Boolean(progressSummary?.inProgress);
  const isListened = listenCount > 0 && !isInProgress;
  const isReListening = isInProgress && listenCount > 0;
  const progressRatio = progressSummary?.ratio ?? 0;
  const episodeOrderLabel = formatEpisodeOrderLabel(episode.episodeOrder, episode.episodeOrderEnd);

  const hasRemaster = Boolean(episode.originalCut && episode.fullCut?.isRemaster);
  const fullLabel = hasRemaster
    ? 'Remaster'
    : episode.feedOrigin === 'all_night' || episode.episodeType === 'all_night'
      ? episode.series === 'All Intros Compilations'
        ? 'All Intros'
        : 'All-Night'
      : 'Full';
  const storyLabel = getCutLabel(episode, 'story');

  const fullPlaying = isCurrentEp && activeCutKind === 'full' && isPlaying;
  const storyPlaying = isCurrentEp && activeCutKind === 'story' && isPlaying;
  const originalPlaying = isCurrentEp && activeCutKind === 'original' && isPlaying;

  const fullOffline = Boolean(downloadedMap[makeOfflineKey(episode.id, 'full')]);
  const storyOffline = Boolean(
    downloadedMap[makeOfflineKey(episode.id, 'story')] ||
      (episode.storyCut?.isSynthetic && fullOffline)
  );
  const originalOffline = Boolean(downloadedMap[makeOfflineKey(episode.id, 'original')]);
  const showOfflineBtn = Boolean(
    onRequestEpisodeDownload && onManageEpisodeDownloads && onCancelDownload
  );

  return (
    <article
      className={`overflow-hidden rounded-xl border transition-colors ${
        isCurrentEp
          ? 'border-[#A288D9]/45 bg-[#161226]'
          : isListened
            ? 'border-[#7EC8B0]/15 bg-[#0C0A15] hover:border-[#7EC8B0]/30'
            : 'border-[#B6A5E0]/10 bg-[#100E1B] hover:border-[#B6A5E0]/20'
      }`}
    >
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
        {/* Left: Artwork + Title + Unboxed Metadata */}
        <div className="flex min-w-0 flex-1 items-start gap-3.5">
          <div className="relative h-13 w-13 shrink-0 overflow-hidden rounded-lg border border-[#B6A5E0]/12 bg-[#181428] sm:h-14 sm:w-14">
            <ArtworkImage
              src={episode.artworkUrl}
              fallbackSrc={episode.fallbackArtwork}
              alt={`${episode.displayTitle} artwork`}
              className={`h-full w-full object-cover transition-opacity ${
                isListened && !isCurrentEp ? 'opacity-70' : ''
              }`}
            />
            {isListened && (
              <span
                title={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
                aria-hidden="true"
                className="absolute bottom-1 right-1 inline-flex h-5 min-w-[20px] items-center justify-center gap-0.5 rounded-full border border-[#7EC8B0]/50 bg-[#0A1816]/90 px-1 font-mono-nums text-[10px] font-semibold text-[#8ED6BE] shadow-sm"
              >
                <Check className="h-3 w-3 shrink-0" />
                {listenCount >= 2 && <span>{listenCount}×</span>}
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            {/* Unboxed Metadata Line */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9D94B4]">
              <button
                type="button"
                onClick={() => onSelectSeries(episode.series)}
                className="rounded font-medium text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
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
              {episodeOrderLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-nums">{episodeOrderLabel}</span>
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

            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h3
                className={`text-base font-medium leading-snug ${
                  isListened && !isCurrentEp ? 'text-[#ABA3C0]' : 'text-[#E4DFF0]'
                }`}
              >
                {onOpenEpisode ? (
                  <EpisodeLink
                    episode={episode}
                    onOpenEpisode={onOpenEpisode}
                    className="rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {episode.displayTitle}
                  </EpisodeLink>
                ) : (
                  episode.displayTitle
                )}
              </h3>
              {isListened && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#7EC8B0]/25 bg-[#7EC8B0]/12 px-2 py-0.5 font-mono-nums text-[11px] font-medium text-[#8ED6BE]">
                  <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{listenCount >= 2 ? `Listened ${listenCount}×` : 'Listened'}</span>
                </span>
              )}
            </div>

            {/* Secondary action links: Notes & Progress Controls */}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-[#8C82A6]">
              {episode.description && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  aria-expanded={expanded}
                  aria-controls={notesPanelId}
                  className="inline-flex min-h-[28px] items-center gap-1 rounded hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                >
                  <span>Notes</span>
                  {expanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              {isInProgress && progressSummary && (
                <>
                  <span className="font-mono-nums text-[#B8A3E3]">
                    {isReListening ? 'Re-listening · ' : ''}
                    {Math.round(progressRatio * 100)}%
                    {progressSummary.remainingSec > 0
                      ? ` · ${formatTimecode(progressSummary.remainingSec)} left`
                      : ' played'}
                  </span>
                  {onRestartCut && (
                    <button
                      type="button"
                      onClick={() => onRestartCut(episode, progressSummary.cutKind)}
                      aria-label={`Restart ${episode.displayTitle}`}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restart</span>
                    </button>
                  )}
                  {onMarkFinished && (
                    <button
                      type="button"
                      onClick={() => onMarkFinished(episode, progressSummary.cutKind)}
                      aria-label={`Mark ${episode.displayTitle} finished`}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <Check className="h-3 w-3" />
                      <span>Mark finished</span>
                    </button>
                  )}
                  {onDismissProgress && (
                    <button
                      type="button"
                      onClick={() => onDismissProgress(episode.id, progressSummary.cutKind)}
                      aria-label={`Remove progress for ${episode.displayTitle}`}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <X className="h-3 w-3" />
                      <span>Remove</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right: Per-Episode Cut Switcher (Remaster/Full vs Story Only vs Original) + Offline button */}
        <div className="flex shrink-0 items-center gap-1.5 self-stretch sm:gap-2 sm:self-center">
          <div
            className={`inline-flex min-w-0 flex-1 items-center gap-1 rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] p-1 sm:flex-initial ${
              episode.originalCut ? 'flex-wrap' : 'flex-nowrap'
            }`}
          >
            {episode.fullCut ? (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'full')}
                aria-label={`${fullPlaying ? 'Pause' : 'Play'} ${fullLabel} — ${episode.displayTitle}${fullOffline ? ' (saved offline)' : ''}`}
                aria-pressed={fullPlaying}
                className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex-initial sm:shrink-0 sm:gap-2 sm:px-3 ${
                  episode.originalCut ? 'shrink-0' : 'min-w-0'
                } ${
                  isCurrentEp && activeCutKind === 'full'
                    ? 'bg-[#A288D9] text-[#090711]'
                    : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {fullPlaying ? (
                  <Pause className="h-3 w-3 shrink-0 fill-current sm:h-3.5 sm:w-3.5" />
                ) : (
                  <Play className="h-3 w-3 shrink-0 fill-current sm:h-3.5 sm:w-3.5" />
                )}
                <span>{fullLabel}</span>
                {episode.fullCut.durationLabel && (
                  <span
                    className={`font-mono-nums text-[11px] sm:text-xs ${
                      isCurrentEp && activeCutKind === 'full'
                        ? 'text-[#090711]/80'
                        : 'text-[#8C82A6]'
                    }`}
                  >
                    {episode.fullCut.durationLabel}
                  </span>
                )}
                {fullOffline && (
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      isCurrentEp && activeCutKind === 'full' ? 'bg-[#090711]' : 'bg-[#7FB3D5]'
                    }`}
                  />
                )}
              </button>
            ) : (
              <span className="min-w-0 flex-1 whitespace-nowrap px-2 py-2 text-center text-xs text-[#6C6384] sm:flex-initial sm:px-3">
                No full cut
              </span>
            )}

            {episode.storyCut ? (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'story')}
                aria-label={`${storyPlaying ? 'Pause' : 'Play'} ${storyLabel} — ${episode.displayTitle}${storyOffline ? ' (saved offline)' : ''}`}
                aria-pressed={storyPlaying}
                className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex-initial sm:shrink-0 sm:gap-2 sm:px-3 ${
                  episode.originalCut ? 'shrink-0' : 'min-w-0'
                } ${
                  isCurrentEp && activeCutKind === 'story'
                    ? 'bg-[#E3C578] text-[#0B0914]'
                    : 'text-[#D3CCE3] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {storyPlaying ? (
                  <Pause className="h-3 w-3 shrink-0 fill-current sm:h-3.5 sm:w-3.5" />
                ) : (
                  <Play className="h-3 w-3 shrink-0 fill-current sm:h-3.5 sm:w-3.5" />
                )}
                <span>{storyLabel}</span>
                {episode.storyCut.durationLabel && (
                  <span
                    className={`font-mono-nums text-[11px] sm:text-xs ${
                      isCurrentEp && activeCutKind === 'story'
                        ? 'text-[#0B0914]/80'
                        : 'text-[#8C82A6]'
                    }`}
                  >
                    {episode.storyCut.durationLabel}
                  </span>
                )}
                {storyOffline && (
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      isCurrentEp && activeCutKind === 'story' ? 'bg-[#0B0914]' : 'bg-[#7FB3D5]'
                    }`}
                  />
                )}
              </button>
            ) : (
              <span className="min-w-0 flex-1 whitespace-nowrap px-2 py-2 text-center text-xs text-[#6C6384] sm:flex-initial sm:px-3">
                No story cut
              </span>
            )}

            {episode.originalCut && (
              <button
                type="button"
                onClick={() => onPlayCut(episode, 'original')}
                aria-label={`${originalPlaying ? 'Pause' : 'Play'} Original — ${episode.displayTitle}${originalOffline ? ' (saved offline)' : ''}`}
                aria-pressed={originalPlaying}
                className={`inline-flex min-h-[40px] flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex-initial sm:gap-2 sm:px-3 ${
                  isCurrentEp && activeCutKind === 'original'
                    ? 'bg-[#C9C1DC] text-[#0B0914]'
                    : 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#E4DFF0]'
                }`}
              >
                {originalPlaying ? (
                  <Pause className="h-3 w-3 shrink-0 fill-current sm:h-3.5 sm:w-3.5" />
                ) : (
                  <Play className="h-3 w-3 shrink-0 fill-current sm:h-3.5 sm:w-3.5" />
                )}
                <span>Original</span>
                {episode.originalCut.durationLabel && (
                  <span
                    className={`font-mono-nums text-[11px] sm:text-xs ${
                      isCurrentEp && activeCutKind === 'original'
                        ? 'text-[#0B0914]/80'
                        : 'text-[#8C82A6]'
                    }`}
                  >
                    {episode.originalCut.durationLabel}
                  </span>
                )}
                {originalOffline && (
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      isCurrentEp && activeCutKind === 'original' ? 'bg-[#0B0914]' : 'bg-[#7FB3D5]'
                    }`}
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
              size="md"
              onRequestEpisodeDownload={onRequestEpisodeDownload!}
              onManageEpisodeDownloads={onManageEpisodeDownloads!}
              onCancelDownload={onCancelDownload!}
            />
          )}
        </div>
      </div>

      {/* Thin subtle progress/listened underline */}
      {(isInProgress && progressRatio > 0.01) || isListened ? (
        <div className="h-[2.5px] w-full overflow-hidden bg-[#1C1730]">
          {isInProgress && progressSummary ? (
            <div
              className={`h-full ${
                progressSummary.cutKind === 'story' ? 'bg-[#E3C578]/80' : 'bg-[#A288D9]/75'
              }`}
              style={{ width: `${Math.max(3, Math.round(progressRatio * 100))}%` }}
            />
          ) : (
            <div className="h-full w-full bg-[#7EC8B0]/45" />
          )}
        </div>
      ) : null}

      {/* Expandable Episode Notes */}
      {expanded && episode.description && (
        <div
          id={notesPanelId}
          className="border-t border-[#B6A5E0]/10 px-4 py-3.5 text-sm leading-relaxed text-[#9D94B4]"
        >
          <p className="whitespace-pre-line">{episode.description}</p>
        </div>
      )}
    </article>
  );
});
