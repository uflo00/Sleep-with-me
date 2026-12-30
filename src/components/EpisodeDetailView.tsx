import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Heart,
  History,
  Link2,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  CUT_KINDS,
  type AudioCut,
  type CutKind,
  type DownloadJobState,
  type OfflineDownloadMeta,
  type ProgressEntry,
  type UnifiedEpisode,
} from '../types/podcast';
import {
  getEpisodeListenCount,
  getEpisodeProgressSummary,
  getProgressKey,
} from '../lib/episodeProgress';
import {
  formatBytes,
  formatCompactSeasonEpisodeLabel,
  formatDate,
  formatTimecode,
  getCutLabel,
  getLatestEpisodeDate,
  getSpecialFeedBadge,
  type SpecialFeedBadge,
} from '../lib/format';
import {
  estimateCutSizeBytes,
  getEpisodeAvailableCuts,
  makeOfflineKey,
} from '../lib/offlinePlanner';
import { makeEpisodeMorphKey } from '../lib/viewTransitions';
import { ArtworkImage } from './ArtworkImage';
import { Collapsible } from './Collapsible';

interface EpisodeDetailViewProps {
  episode: UnifiedEpisode;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  isSeriesLiked: boolean;
  progressMap: Record<string, ProgressEntry>;
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress?: (episodeId: string, cut: CutKind) => void;
  onToggleLikeSeries: (seriesName: string, subSeriesName?: string | null) => void;
  onDownloadCut?: (episode: UnifiedEpisode, cut: AudioCut) => void;
  onCancelDownload?: (key: string) => void;
  onRemoveDownload?: (key: string) => void;
  onBack: () => void;
  onNavigateSeries: (seriesName: string, subSeries?: string | null, season?: string | null) => void;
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

export function EpisodeDetailView({
  episode,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  isSeriesLiked,
  progressMap,
  downloadedMap = {},
  jobs = {},
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onToggleLikeSeries,
  onDownloadCut,
  onCancelDownload,
  onRemoveDownload,
  onBack,
  onNavigateSeries,
}: EpisodeDetailViewProps) {
  const [copied, setCopied] = useState(false);
  const [offlineOpen, setOfflineOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    setOfflineOpen(false);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [episode.id]);

  const isCurrentEp = activeEpisodeId === episode.id;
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

  const progressSummary = getEpisodeProgressSummary(
    episode,
    progressMap,
    activeEpisodeId,
    activeCutKind
  );
  const progressRatio = progressSummary?.ratio ?? 0;
  const listenCount = progressSummary?.listenCount ?? getEpisodeListenCount(episode, progressMap);
  const isInProgress = Boolean(progressSummary?.inProgress);
  const isListened = listenCount > 0 && !isInProgress;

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

  const defaultCut: CutKind = episode.fullCut
    ? 'full'
    : episode.storyCut
      ? 'story'
      : 'original';
  const targetCut = progressSummary?.cutKind ?? defaultCut;

  const fullActive = Boolean(primaryCutKind && isCurrentEp && activeCutKind === primaryCutKind);
  const fullPlaying = fullActive && isPlaying;
  const storyActive = isCurrentEp && activeCutKind === 'story';
  const storyPlaying = storyActive && isPlaying;
  const originalPlaying = isCurrentEp && activeCutKind === 'original' && isPlaying;

  const availableCuts = getEpisodeAvailableCuts(episode);
  const canManageOffline = Boolean(onDownloadCut && onCancelDownload && onRemoveDownload);
  const savedCount = availableCuts.filter(
    (c) => Boolean(downloadedMap[makeOfflineKey(episode.id, c.kind)])
  ).length;
  const activeJob = availableCuts
    .map((c) => jobs[makeOfflineKey(episode.id, c.kind)])
    .find((j) => j && (j.status === 'downloading' || j.status === 'queued'));

  const morphKey = makeEpisodeMorphKey(episode.id);

  const handleCopyPermalink = async () => {
    const url = `${window.location.origin}/episode/${encodeURIComponent(episode.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleResetHistory = () => {
    if (!onDismissProgress) return;
    const cutsToClear = new Set<CutKind>();
    for (const cutKind of CUT_KINDS) {
      if (
        progressMap[getProgressKey(episode.id, cutKind)] ||
        (isCurrentEp && activeCutKind === cutKind)
      ) {
        cutsToClear.add(cutKind);
      }
    }
    if (cutsToClear.size === 0) {
      cutsToClear.add(targetCut);
    }
    for (const cutKind of cutsToClear) {
      onDismissProgress(episode.id, cutKind);
    }
  };

  return (
    <section aria-label="Episode details" className="mx-auto max-w-3xl space-y-5">
      {/* Quiet Top Bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="-ml-2 inline-flex min-h-[40px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-xl px-2 py-1.5 text-sm font-medium text-[#C4B3EB] transition-colors hover:bg-[#161226] hover:text-[#ECE8F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <ChevronLeft className="h-5 w-5 shrink-0" />
          <span>Back</span>
        </button>

        <div className="flex items-center gap-1.5">
          {canManageOffline && (
            <button
              type="button"
              onClick={() => setOfflineOpen((v) => !v)}
              aria-expanded={offlineOpen}
              aria-label="Offline download options"
              className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] sm:px-3 ${
                activeJob || savedCount > 0 || offlineOpen
                  ? 'border-[#7FB3D5]/40 bg-[#7FB3D5]/14 text-[#9CC8E4]'
                  : 'border-[#B6A5E0]/14 bg-[#100E1B] text-[#C9C1DC] hover:border-[#7FB3D5]/45 hover:text-[#9CC8E4]'
              }`}
            >
              {activeJob ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : savedCount > 0 ? (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {activeJob
                  ? activeJob.status === 'queued'
                    ? 'Queued'
                    : `${Math.round(activeJob.progress * 100)}%`
                  : savedCount > 0
                    ? 'Offline'
                    : 'Download'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyPermalink}
            aria-label={copied ? 'Episode link copied' : `Copy link to ${episode.displayTitle}`}
            title={copied ? 'Copied link' : 'Share link'}
            className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#B6A5E0]/14 bg-[#100E1B] px-2.5 py-1.5 text-xs font-medium text-[#C9C1DC] transition-colors hover:border-[#A288D9]/45 hover:text-[#ECE8F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:px-3"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#E3C578]" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Share'}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleLikeSeries(episode.series, episode.subSeries)}
            aria-pressed={isSeriesLiked}
            aria-label={
              isSeriesLiked
                ? `Remove ${episode.subSeries ?? episode.series} from liked series`
                : `Like ${episode.subSeries ?? episode.series}`
            }
            title={isSeriesLiked ? 'Liked series' : 'Like series'}
            className={`inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:px-3 ${
              isSeriesLiked
                ? 'border-[#E087A8]/45 bg-[#E087A8]/15 text-[#F2A7C3]'
                : 'border-[#B6A5E0]/14 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#ECE8F6]'
            }`}
          >
            <Heart
              className={`h-3.5 w-3.5 ${isSeriesLiked ? 'fill-current text-[#E087A8]' : ''}`}
            />
            <span className="hidden sm:inline">{isSeriesLiked ? 'Liked' : 'Like'}</span>
          </button>
        </div>
      </div>

      {/* Hero Card — direct visual continuation of EpisodeRow for seamless card -> detail morphing */}
      <article
        data-vt-card={morphKey}
        className="overflow-hidden rounded-2xl border border-[#B6A5E0]/14 bg-[#100E1B] shadow-xl shadow-black/30"
      >
        {/* Top Split: Left square artwork + Right clean hierarchy */}
        <div className="flex items-stretch">
          <div
            data-vt-key={morphKey}
            className="relative w-[124px] shrink-0 overflow-hidden border-r border-[#B6A5E0]/10 bg-[#181428] sm:w-[168px]"
          >
            <ArtworkImage
              src={episode.artworkUrl}
              fallbackSrc={episode.fallbackArtwork}
              alt={`${episode.displayTitle} artwork`}
              loading="eager"
              className="aspect-square h-full w-full object-cover"
            />
            {specialFeedBadge && (
              <span
                className={`pointer-events-none absolute bottom-2 left-2 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide backdrop-blur-sm sm:text-[11px] ${getBadgeOverlayClass(
                  specialFeedBadge.tone
                )}`}
              >
                {specialFeedBadge.label}
              </span>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 p-3.5 sm:gap-2 sm:p-6">
            {/* Clickable series breadcrumb */}
            <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-[#8C82A6]">
              <button
                type="button"
                onClick={() =>
                  onNavigateSeries(episode.series, episode.subSeries, episode.season)
                }
                className="group inline-flex min-w-0 items-center gap-0.5 rounded font-medium text-[#B8A3E3] hover:text-[#ECE8F6] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
              >
                <span className="truncate">
                  {episode.series}
                  {showSubSeries ? ` · ${episode.subSeries}` : ''}
                </span>
                <ChevronRight
                  className="h-3.5 w-3.5 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-[#ECE8F6]"
                  aria-hidden="true"
                />
              </button>
            </div>

            {/* Title + compact inline listened checkmark */}
            <div className="flex items-start gap-2">
              <h1 className="text-balance font-display text-lg font-semibold leading-snug text-[#F4F0FC] sm:text-2xl">
                {episode.displayTitle}
              </h1>
              {isListened && (
                <span
                  title={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
                  aria-label={listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
                  className="mt-1 inline-flex shrink-0 items-center gap-0.5 font-mono-nums text-xs font-semibold text-[#7EC8B0]"
                >
                  <Check className="h-3.5 w-3.5 shrink-0 stroke-[2.75]" aria-hidden="true" />
                  {listenCount >= 2 && <span>{listenCount}×</span>}
                </span>
              )}
            </div>

            {/* Compact Season/Ep + single most-recent date */}
            {(seasonEpisodeLabel || latestDateLabel) && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8C82A6]">
                {seasonEpisodeLabel && (
                  <button
                    type="button"
                    onClick={() =>
                      onNavigateSeries(episode.series, episode.subSeries, episode.season)
                    }
                    className="rounded font-mono-nums font-medium text-[#C9C1DC] hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {seasonEpisodeLabel}
                  </button>
                )}
                {seasonEpisodeLabel && latestDateLabel && <span aria-hidden="true">·</span>}
                {latestDateLabel && <span>{latestDateLabel}</span>}
              </div>
            )}
          </div>
        </div>

        {/* Play Controls Bar */}
        <div className="space-y-3 border-t border-[#B6A5E0]/10 bg-[#0B0914]/70 p-3.5 sm:px-5 sm:py-4">
          {(primaryCut || episode.storyCut) && (
            <div className="inline-flex w-full flex-nowrap items-center gap-1.5 rounded-xl border border-[#B6A5E0]/12 bg-[#07060D] p-1">
              {primaryCut && primaryCutKind && (
                <button
                  type="button"
                  onClick={() => onPlayCut(episode, primaryCutKind)}
                  aria-pressed={fullPlaying}
                  className={`inline-flex min-h-[42px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] sm:text-sm ${
                    fullActive
                      ? 'bg-[#A288D9] text-[#090711]'
                      : 'text-[#DFD8F0] hover:bg-[#19152B] hover:text-white'
                  }`}
                >
                  {fullPlaying ? (
                    <Pause className="h-4 w-4 shrink-0 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 shrink-0 fill-current" />
                  )}
                  <span>
                    {isInProgress && progressSummary?.cutKind === primaryCutKind && !fullPlaying
                      ? `Resume ${fullLabel}`
                      : fullLabel}
                  </span>
                  {primaryCut.durationLabel && (
                    <span
                      className={`font-mono-nums text-[11px] sm:text-xs ${
                        fullActive ? 'text-[#090711]/75' : 'text-[#8C82A6]'
                      }`}
                    >
                      {primaryCut.durationLabel}
                    </span>
                  )}
                </button>
              )}

              {episode.storyCut && (
                <button
                  type="button"
                  onClick={() => onPlayCut(episode, 'story')}
                  aria-pressed={storyPlaying}
                  className={`inline-flex min-h-[42px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E3C578] sm:text-sm ${
                    storyActive
                      ? 'bg-[#E3C578] text-[#0B0914]'
                      : 'text-[#DFD8F0] hover:bg-[#19152B] hover:text-white'
                  }`}
                >
                  {storyPlaying ? (
                    <Pause className="h-4 w-4 shrink-0 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 shrink-0 fill-current" />
                  )}
                  <span>
                    {isInProgress && progressSummary?.cutKind === 'story' && !storyPlaying
                      ? `Resume ${episode.storyCut.isSynthetic ? 'Story ✨' : 'Story'}`
                      : storyLabel}
                  </span>
                  {episode.storyCut.durationLabel && (
                    <span
                      className={`font-mono-nums text-[11px] sm:text-xs ${
                        storyActive ? 'text-[#0B0914]/75' : 'text-[#8C82A6]'
                      }`}
                    >
                      {episode.storyCut.durationLabel}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}

          {/* Slim in-progress bar */}
          {isInProgress && progressSummary && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between font-mono-nums text-[11px] text-[#9D94B4]">
                <span className="text-[#C9C1DC]">
                  {formatTimecode(progressSummary.entry.positionSec)} played
                </span>
                {progressSummary.remainingSec > 0 && (
                  <span>{formatTimecode(progressSummary.remainingSec)} left</span>
                )}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C1730]">
                <div
                  className={`h-full rounded-full ${
                    progressSummary.cutKind === 'story' ? 'bg-[#E3C578]' : 'bg-[#A288D9]'
                  }`}
                  style={{ width: `${Math.max(3, Math.round(progressRatio * 100))}%` }}
                />
              </div>
            </div>
          )}

          {/* Quiet secondary actions (Restart, Mark listened, Reset, Original cut for remasters) */}
          {(onRestartCut || onMarkFinished || onDismissProgress || (hasRemaster && episode.originalCut)) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#8C82A6]">
              {isInProgress && onRestartCut && (
                <button
                  type="button"
                  onClick={() => onRestartCut(episode, targetCut)}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-1.5 py-1 transition-colors hover:bg-[#19152B] hover:text-[#ECE8F6] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Restart</span>
                </button>
              )}
              {onMarkFinished && (
                <button
                  type="button"
                  onClick={() => onMarkFinished(episode, targetCut)}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-1.5 py-1 transition-colors hover:bg-[#19152B] hover:text-[#8ED6BE] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>
                    {isInProgress
                      ? 'Mark finished'
                      : listenCount > 0
                        ? 'Mark listened again'
                        : 'Mark listened'}
                  </span>
                </button>
              )}
              {(isInProgress || listenCount > 0) && onDismissProgress && (
                <button
                  type="button"
                  onClick={handleResetHistory}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-1.5 py-1 transition-colors hover:bg-[#19152B] hover:text-[#ECE8F6] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>{listenCount > 0 ? 'Reset history' : 'Clear progress'}</span>
                </button>
              )}
              {hasRemaster && episode.originalCut && (
                <button
                  type="button"
                  onClick={() => onPlayCut(episode, 'original')}
                  aria-pressed={originalPlaying}
                  className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-1.5 py-1 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9] ${
                    originalPlaying
                      ? 'bg-[#C9C1DC]/15 text-[#ECE8F6]'
                      : 'hover:bg-[#19152B] hover:text-[#ECE8F6]'
                  }`}
                >
                  {originalPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <History className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {originalPlaying ? 'Pause original' : 'Play original'}
                    {episode.originalCut.durationLabel
                      ? ` (${episode.originalCut.durationLabel})`
                      : ''}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Smoothly Collapsible Per-Cut Offline Downloads Drawer */}
        {canManageOffline && (
          <Collapsible isOpen={offlineOpen}>
            <div className="space-y-2 border-t border-[#B6A5E0]/10 bg-[#080610] p-3.5 sm:px-5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#8C82A6]">
                Save to Device
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {availableCuts.map((cut) => {
                  const key = makeOfflineKey(episode.id, cut.kind);
                  const saved = downloadedMap[key];
                  const job = jobs[key];
                  const cutName = getCutLabel(episode, cut.kind);

                  if (saved) {
                    return (
                      <div
                        key={key}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#7FB3D5]/35 bg-[#7FB3D5]/12 py-1 pl-3 pr-1.5 text-xs text-[#9CC8E4]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="font-medium">{cutName}</span>
                        <span className="font-mono-nums text-[11px] opacity-80">
                          {formatBytes(saved.sizeBytes)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRemoveDownload!(key)}
                          aria-label={`Remove offline ${cutName} cut`}
                          title="Remove offline download"
                          className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-lg text-[#9CC8E4]/80 hover:bg-[#141A2B] hover:text-[#F2A7C3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  }

                  if (job && (job.status === 'downloading' || job.status === 'queued')) {
                    const pct = Math.round(job.progress * 100);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => onCancelDownload!(key)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#7FB3D5]/35 bg-[#7FB3D5]/12 px-3 py-1.5 text-xs font-medium text-[#9CC8E4] hover:border-[#E3C578]/50 hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5]"
                      >
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>
                          {cutName} · {job.status === 'queued' ? 'Queued' : `${pct}%`}
                        </span>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    );
                  }

                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onDownloadCut!(episode, cut)}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${
                        job?.status === 'error'
                          ? 'border-[#E3C578]/40 bg-[#E3C578]/10 text-[#E3C578]'
                          : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#7FB3D5]/45 hover:text-[#9CC8E4]'
                      }`}
                    >
                      {job?.status === 'error' ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <ArrowDownToLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {job?.status === 'error' ? `Retry ${cutName}` : cutName}
                      </span>
                      <span className="font-mono-nums text-[11px] text-[#8C82A6]">
                        ~{formatBytes(estimateCutSizeBytes(cut))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </Collapsible>
        )}
      </article>

      {/* Clean Editorial Episode Notes */}
      {episode.description && (
        <div className="space-y-2 px-1">
          <h2 className="text-xs font-medium uppercase tracking-wider text-[#8C82A6]">
            Episode Notes
          </h2>
          <p className="whitespace-pre-line text-sm leading-relaxed text-[#C4BDD6]">
            {episode.description}
          </p>
        </div>
      )}
    </section>
  );
}
