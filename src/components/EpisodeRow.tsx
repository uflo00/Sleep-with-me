import { memo, useId, useState } from 'react';
import { Check, ChevronDown, Pause, Play, RotateCcw, X } from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  UnifiedEpisode,
} from '../types/podcast';
import { getEpisodeListenCount, getEpisodeProgressSummary } from '../lib/episodeProgress';
import {
  formatCompactSeasonEpisodeLabel,
  formatDate,
  formatTimecode,
  getCutLabel,
  getLatestEpisodeDate,
  getSpecialFeedBadge,
  type SpecialFeedBadge,
} from '../lib/format';
import { makeOfflineKey } from '../lib/offlinePlanner';
import { makeEpisodeMorphKey } from '../lib/viewTransitions';
import { ArtworkImage } from './ArtworkImage';
import { Collapsible } from './Collapsible';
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

  const hasRemaster = Boolean(episode.originalCut && episode.fullCut?.isRemaster);
  const primaryCutKind: CutKind | null = episode.fullCut
    ? 'full'
    : episode.originalCut
      ? 'original'
      : null;
  const primaryCut =
    primaryCutKind === 'full'
      ? episode.fullCut
      : primaryCutKind === 'original'
        ? episode.originalCut
        : null;
  const fullLabel =
    primaryCutKind === 'original'
      ? 'Original'
      : hasRemaster
        ? 'Remaster'
        : episode.feedOrigin === 'all_night' || episode.episodeType === 'all_night'
          ? episode.series === 'All Intros Compilations'
            ? 'All Intros'
            : 'All-Night'
          : 'Full';
  const storyLabel = getCutLabel(episode, 'story');
  const storyMobileLabel = episode.storyCut?.isSynthetic ? 'Story ✨' : 'Story';

  const specialFeedBadge = getSpecialFeedBadge(episode);
  const latestDateLabel = formatDate(getLatestEpisodeDate(episode));
  const seasonEpisodeLabel = formatCompactSeasonEpisodeLabel(
    episode.season,
    episode.episodeOrder,
    episode.episodeOrderEnd
  );
  const showSubSeries = Boolean(
    episode.subSeries &&
      !episode.series.toLowerCase().includes(episode.subSeries.toLowerCase())
  );

  const fullActive = Boolean(primaryCutKind && isCurrentEp && activeCutKind === primaryCutKind);
  const fullPlaying = fullActive && isPlaying;
  const storyPlaying = isCurrentEp && activeCutKind === 'story' && isPlaying;

  const fullOffline = Boolean(
    primaryCutKind && downloadedMap[makeOfflineKey(episode.id, primaryCutKind)]
  );
  const storyOffline = Boolean(
    downloadedMap[makeOfflineKey(episode.id, 'story')] ||
      (episode.storyCut?.isSynthetic &&
        downloadedMap[makeOfflineKey(episode.id, 'full')])
  );
  const showOfflineBtn = Boolean(
    onRequestEpisodeDownload && onManageEpisodeDownloads && onCancelDownload
  );

  return (
    <article
      data-vt-card={makeEpisodeMorphKey(episode.id)}
      className={`overflow-hidden rounded-xl border transition-colors ${
        isCurrentEp
          ? 'border-[#A288D9]/45 bg-[#161226]'
          : isListened
            ? 'border-[#7EC8B0]/18 bg-[#0D0B16] hover:border-[#7EC8B0]/30'
            : 'border-[#B6A5E0]/12 bg-[#100E1B] hover:border-[#B6A5E0]/22'
      }`}
    >
      <div className="flex items-stretch">
        {/* Full-card-height square left artwork — tapping opens the episode detail page */}
        {onOpenEpisode ? (
          <EpisodeLink
            episode={episode}
            onOpenEpisode={onOpenEpisode}
            ariaLabel={`Open ${episode.displayTitle}`}
            dataVtKey={makeEpisodeMorphKey(episode.id)}
            className="group relative block w-[108px] shrink-0 overflow-hidden border-r border-[#B6A5E0]/10 bg-[#181428] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A288D9] min-[390px]:w-[116px] sm:w-[120px]"
          >
            <ArtworkImage
              src={episode.artworkUrl}
              fallbackSrc={episode.fallbackArtwork}
              alt={`${episode.displayTitle} artwork`}
              className={`aspect-square h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] ${
                isListened && !isCurrentEp ? 'opacity-75' : ''
              }`}
            />
            {specialFeedBadge && (
              <span
                className={`pointer-events-none absolute bottom-1.5 left-1.5 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide backdrop-blur-sm ${getBadgeOverlayClass(
                  specialFeedBadge.tone
                )}`}
              >
                {specialFeedBadge.label}
              </span>
            )}
          </EpisodeLink>
        ) : (
          <div className="relative w-[108px] shrink-0 overflow-hidden border-r border-[#B6A5E0]/10 bg-[#181428] min-[390px]:w-[116px] sm:w-[120px]">
            <ArtworkImage
              src={episode.artworkUrl}
              fallbackSrc={episode.fallbackArtwork}
              alt={`${episode.displayTitle} artwork`}
              className={`aspect-square h-full w-full object-cover transition-opacity ${
                isListened && !isCurrentEp ? 'opacity-75' : ''
              }`}
            />
            {specialFeedBadge && (
              <span
                className={`pointer-events-none absolute bottom-1.5 left-1.5 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide backdrop-blur-sm ${getBadgeOverlayClass(
                  specialFeedBadge.tone
                )}`}
              >
                {specialFeedBadge.label}
              </span>
            )}
          </div>
        )}

        {/* Right column: Header + Play Switcher */}
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 px-2.5 py-2.5 min-[390px]:px-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4 sm:py-3">
          {/* Header: Series eyebrow, Title + compact checkmark, Season/Ep + Date + Notes */}
          <div className="flex min-w-0 flex-1 items-start justify-between gap-1.5 min-[390px]:gap-2">
            <div className="min-w-0 flex-1">
              {/* Mobile: entire eyebrow + title taps cleanly into the Episode Detail page */}
              {onOpenEpisode ? (
                <EpisodeLink
                  episode={episode}
                  onOpenEpisode={onOpenEpisode}
                  className="block rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] sm:hidden"
                >
                  <div className="flex min-w-0 items-center gap-1 text-[11px] text-ink-subtle">
                    <span className="min-w-0 truncate font-medium text-[#B8A3E3]">
                      {episode.series}
                    </span>
                    {showSubSeries && (
                      <span className="truncate text-ink-subtle">· {episode.subSeries}</span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <h3
                      className={`line-clamp-2 text-[14px] font-semibold leading-snug ${
                        isListened && !isCurrentEp ? 'text-[#B5AEC9]' : 'text-[#ECE8F6]'
                      }`}
                    >
                      {episode.displayTitle}
                    </h3>
                    {isListened && (
                      <span
                        title={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
                        aria-label={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
                        className="inline-flex shrink-0 items-center gap-0.5 font-mono-nums text-[11px] font-semibold text-[#7EC8B0]"
                      >
                        <Check className="h-3 w-3 shrink-0 stroke-[2.75]" aria-hidden="true" />
                        {listenCount >= 2 && <span>{listenCount}×</span>}
                      </span>
                    )}
                  </div>
                </EpisodeLink>
              ) : null}

              {/* Desktop (or fallback without onOpenEpisode): separate clickable series + episode link */}
              <div className={onOpenEpisode ? 'hidden sm:block' : 'block'}>
                <div className="flex min-w-0 items-center gap-1 text-[11px] text-ink-subtle sm:text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectSeries(episode.series)}
                    className="min-w-0 truncate rounded font-medium text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {episode.series}
                  </button>
                  {showSubSeries && (
                    <span className="truncate text-ink-subtle">· {episode.subSeries}</span>
                  )}
                </div>

                <div className="mt-0.5 flex items-center gap-1.5">
                  <h3
                    className={`line-clamp-2 text-[14px] font-semibold leading-snug sm:text-[15px] ${
                      isListened && !isCurrentEp ? 'text-[#B5AEC9]' : 'text-[#ECE8F6]'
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
                    <span
                      title={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
                      aria-label={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
                      className="inline-flex shrink-0 items-center gap-0.5 font-mono-nums text-[11px] font-semibold text-[#7EC8B0]"
                    >
                      <Check className="h-3 w-3 shrink-0 stroke-[2.75]" aria-hidden="true" />
                      {listenCount >= 2 && <span>{listenCount}×</span>}
                    </span>
                  )}
                </div>
              </div>

              {/* Season/Ep + single most-recent date + Notes toggle */}
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#8C82A6] sm:text-xs">
                {seasonEpisodeLabel && (
                  <span className="font-mono-nums font-medium text-[#C9C1DC]">
                    {seasonEpisodeLabel}
                  </span>
                )}
                {latestDateLabel && (
                  <>
                    {seasonEpisodeLabel && <span aria-hidden="true">·</span>}
                    <span>{latestDateLabel}</span>
                  </>
                )}
                {episode.description && (
                  <>
                    {(seasonEpisodeLabel || latestDateLabel) && <span aria-hidden="true">·</span>}
                    <button
                      type="button"
                      onClick={() => setExpanded((v) => !v)}
                      aria-expanded={expanded}
                      aria-controls={notesPanelId}
                      className="inline-flex items-center gap-0.5 rounded py-0.5 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <span>Notes</span>
                      <ChevronDown
                        className={`h-3 w-3 transition-transform duration-200 ${
                          expanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </>
                )}
              </div>

              {/* In-progress controls when listening */}
              {isInProgress && progressSummary && (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#8C82A6]">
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
                      className="inline-flex items-center gap-1 rounded py-0.5 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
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
                      className="inline-flex items-center gap-1 rounded py-0.5 hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <Check className="h-3 w-3" />
                      <span>Finish</span>
                    </button>
                  )}
                  {onDismissProgress && (
                    <button
                      type="button"
                      onClick={() => onDismissProgress(episode.id, progressSummary.cutKind)}
                      aria-label={`Remove progress for ${episode.displayTitle}`}
                      className="inline-flex items-center gap-1 rounded py-0.5 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <X className="h-3 w-3" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Mobile top-right Offline download button */}
            {showOfflineBtn && (
              <div className="shrink-0 sm:hidden">
                <OfflineDownloadButton
                  episode={episode}
                  downloadedMap={downloadedMap}
                  jobs={jobs}
                  size="xs"
                  onRequestEpisodeDownload={onRequestEpisodeDownload!}
                  onManageEpisodeDownloads={onManageEpisodeDownloads!}
                  onCancelDownload={onCancelDownload!}
                />
              </div>
            )}
          </div>

          {/* Compact single-line Cut Switcher (max 2 cuts) + desktop Offline button */}
          <div className="flex shrink-0 items-center gap-2 self-stretch sm:self-center">
            {(primaryCut || episode.storyCut) && (
              <div className="inline-flex min-w-0 flex-1 flex-nowrap items-center gap-1 rounded-lg border border-[#B6A5E0]/12 bg-[#0B0914] p-0.5 sm:flex-initial sm:rounded-xl sm:p-1">
                {primaryCut && primaryCutKind && (
                  <button
                    type="button"
                    onClick={() => onPlayCut(episode, primaryCutKind)}
                    aria-label={`${fullPlaying ? 'Pause' : 'Play'} ${fullLabel} — ${episode.displayTitle}${fullOffline ? ' (saved offline)' : ''}`}
                    aria-pressed={fullPlaying}
                    className={`inline-flex min-h-[32px] min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] min-[390px]:px-2 sm:min-h-[38px] sm:flex-initial sm:shrink-0 sm:gap-1.5 sm:rounded-lg sm:px-3 sm:py-1.5 sm:text-xs ${
                      fullActive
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
                    {primaryCut.durationLabel && (
                      <span
                        className={`font-mono-nums text-[10px] sm:text-[11px] ${
                          fullActive ? 'text-[#090711]/75' : 'text-[#8C82A6]'
                        }`}
                      >
                        {primaryCut.durationLabel}
                      </span>
                    )}
                    {fullOffline && (
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          fullActive ? 'bg-[#090711]' : 'bg-[#7FB3D5]'
                        }`}
                      />
                    )}
                  </button>
                )}

                {episode.storyCut && (
                  <button
                    type="button"
                    onClick={() => onPlayCut(episode, 'story')}
                    aria-label={`${storyPlaying ? 'Pause' : 'Play'} ${storyLabel} — ${episode.displayTitle}${storyOffline ? ' (saved offline)' : ''}`}
                    aria-pressed={storyPlaying}
                    className={`inline-flex min-h-[32px] min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] min-[390px]:px-2 sm:min-h-[38px] sm:flex-initial sm:shrink-0 sm:gap-1.5 sm:rounded-lg sm:px-3 sm:py-1.5 sm:text-xs ${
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
                    <span className="sm:hidden">{storyMobileLabel}</span>
                    <span className="hidden sm:inline">{storyLabel}</span>
                    {episode.storyCut.durationLabel && (
                      <span
                        className={`font-mono-nums text-[10px] sm:text-[11px] ${
                          isCurrentEp && activeCutKind === 'story'
                            ? 'text-[#0B0914]/75'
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
                )}
              </div>
            )}

            {showOfflineBtn && (
              <div className="hidden shrink-0 sm:flex">
                <OfflineDownloadButton
                  episode={episode}
                  downloadedMap={downloadedMap}
                  jobs={jobs}
                  size="md"
                  onRequestEpisodeDownload={onRequestEpisodeDownload!}
                  onManageEpisodeDownloads={onManageEpisodeDownloads!}
                  onCancelDownload={onCancelDownload!}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Smoothly Collapsible Episode Notes (below card body so artwork stays proportional) */}
      {episode.description && (
        <Collapsible isOpen={expanded} id={notesPanelId}>
          <div className="border-t border-[#B6A5E0]/10 px-3.5 py-3 text-xs leading-relaxed text-[#9D94B4] sm:text-sm">
            <p className="whitespace-pre-line">{episode.description}</p>
          </div>
        </Collapsible>
      )}

      {/* Thin subtle progress/listened underline */}
      {(isInProgress && progressRatio > 0.01) || isListened ? (
        <div className="h-[2px] w-full overflow-hidden bg-[#1C1730]">
          {isInProgress && progressSummary ? (
            <div
              className={`h-full ${
                progressSummary.cutKind === 'story' ? 'bg-[#E3C578]/80' : 'bg-[#A288D9]/75'
              }`}
              style={{ width: `${Math.max(3, Math.round(progressRatio * 100))}%` }}
            />
          ) : (
            <div className="h-full w-full bg-[#7EC8B0]/40" />
          )}
        </div>
      ) : null}
    </article>
  );
});
