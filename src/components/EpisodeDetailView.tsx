import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ChevronLeft,
  Heart,
  History,
  Link2,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AudioCut,
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  UnifiedEpisode,
} from '../types/podcast';
import { getEpisodeProgressSummary } from '../lib/episodeProgress';
import {
  formatBytes,
  formatDate,
  formatEpisodeOrderLabel,
  formatTimecode,
  getCutLabel,
  getLatestEpisodeDate,
  getSpecialFeedBadge,
} from '../lib/format';
import {
  estimateCutSizeBytes,
  getEpisodeAvailableCuts,
  makeOfflineKey,
} from '../lib/offlinePlanner';
import { makeEpisodeMorphKey } from '../lib/viewTransitions';
import { ArtworkImage } from './ArtworkImage';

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
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [episode.id]);

  const isCurrentEp = activeEpisodeId === episode.id;
  const hasRemaster = Boolean(episode.originalCut && episode.fullCut?.isRemaster);
  const fullLabel = hasRemaster
    ? 'Remaster'
    : episode.feedOrigin === 'all_night' || episode.episodeType === 'all_night'
      ? episode.series === 'All Intros Compilations'
        ? 'All Intros'
        : 'All-Night'
      : episode.feedOrigin === 'bonus'
        ? 'Bonus Full'
        : 'Full Episode';

  const progressSummary = getEpisodeProgressSummary(
    episode,
    progressMap,
    activeEpisodeId,
    activeCutKind
  );
  const progressRatio = progressSummary?.ratio ?? 0;
  const listenCount = progressSummary?.listenCount ?? 0;
  const isInProgress = Boolean(progressSummary?.inProgress);
  const episodeOrderLabel = formatEpisodeOrderLabel(episode.episodeOrder, episode.episodeOrderEnd);

  const defaultCut: CutKind = episode.fullCut
    ? 'full'
    : episode.storyCut
      ? 'story'
      : 'original';
  const targetCut = progressSummary?.cutKind ?? defaultCut;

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

  return (
    <section aria-label="Episode details" className="space-y-5">
      {/* Mobile-friendly top navigation bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#B6A5E0]/10 pb-3">
        <button
          type="button"
          onClick={onBack}
          className="-ml-2 inline-flex min-h-[44px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2 py-2 text-sm font-medium text-[#C4B3EB] transition-colors hover:bg-[#161226] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <ChevronLeft className="h-5 w-5 shrink-0" />
          <span>Back</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopyPermalink}
            aria-label={copied ? 'Episode link copied' : `Copy link to ${episode.displayTitle}`}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-2 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#E3C578]" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            <span>{copied ? 'Copied' : 'Share'}</span>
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
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
              isSeriesLiked
                ? 'border-[#E087A8]/45 bg-[#E087A8]/15 text-[#F2A7C3]'
                : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0]'
            }`}
          >
            <Heart
              className={`h-3.5 w-3.5 ${isSeriesLiked ? 'fill-current text-[#E087A8]' : ''}`}
            />
            <span>{isSeriesLiked ? 'Liked Series' : 'Like Series'}</span>
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B] p-5 sm:p-8">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-[200px_1fr] lg:gap-8">
          <div
            data-vt-key={makeEpisodeMorphKey(episode.id)}
            className="relative aspect-square w-36 overflow-hidden rounded-xl border border-[#B6A5E0]/15 bg-[#181428] sm:w-48 md:w-full"
          >
            <ArtworkImage
              src={episode.artworkUrl}
              fallbackSrc={episode.fallbackArtwork}
              alt={`${episode.displayTitle} artwork`}
              loading="eager"
              className="h-full w-full object-cover"
            />
            {(() => {
              const badge = getSpecialFeedBadge(episode);
              if (!badge) return null;
              const toneClass =
                badge.tone === 'gold'
                  ? 'border-[#E3C578]/40 bg-[#090711]/85 text-[#E3C578]'
                  : badge.tone === 'blue'
                    ? 'border-[#7FB3D5]/40 bg-[#090711]/85 text-[#9CC8E4]'
                    : badge.tone === 'purple'
                      ? 'border-[#A288D9]/40 bg-[#090711]/85 text-[#D0C1F0]'
                      : 'border-[#B6A5E0]/30 bg-[#090711]/85 text-[#C9C1DC]';
              return (
                <span
                  className={`pointer-events-none absolute bottom-2 left-2 rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-wide backdrop-blur-sm ${toneClass}`}
                >
                  {badge.label}
                </span>
              );
            })()}
          </div>

          <div className="min-w-0 space-y-4">
            {/* Unboxed clickable hierarchy metadata */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9D94B4]">
              <button
                type="button"
                onClick={() => onNavigateSeries(episode.series)}
                className="rounded font-medium text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
              >
                {episode.series}
              </button>
              {episode.subSeries && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => onNavigateSeries(episode.series, episode.subSeries)}
                    className="rounded text-[#B8A3E3]/90 hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {episode.subSeries}
                  </button>
                </>
              )}
              {episode.season && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      onNavigateSeries(episode.series, episode.subSeries, episode.season)
                    }
                    className="rounded text-[#C9C1DC] hover:text-[#E4DFF0] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                  >
                    {episode.season}
                  </button>
                </>
              )}
              {episodeOrderLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-nums">{episodeOrderLabel}</span>
                </>
              )}
              {(() => {
                const latestDate = formatDate(getLatestEpisodeDate(episode));
                if (!latestDate) return null;
                return (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{latestDate}</span>
                  </>
                );
              })()}
            </div>

            <h1 className="text-balance font-display text-2xl font-semibold leading-snug text-[#E4DFF0] sm:text-3xl">
              {episode.displayTitle}
            </h1>

            {episode.displayTitle !== episode.title && (
              <p className="text-xs text-[#7D7496]">Feed title: {episode.title}</p>
            )}

            {episode.tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {episode.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md border border-[#B6A5E0]/12 bg-[#0B0914] px-2 py-0.5 text-[11px] text-[#9D94B4]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {/* Audio Cuts */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {episode.fullCut && (
                <button
                  type="button"
                  onClick={() => onPlayCut(episode, 'full')}
                  aria-pressed={isCurrentEp && activeCutKind === 'full' && isPlaying}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] ${
                    isCurrentEp && activeCutKind === 'full' && isPlaying
                      ? 'bg-[#E3C578] text-[#0B0914]'
                      : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                  }`}
                >
                  {isCurrentEp && activeCutKind === 'full' && isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 fill-current" />
                  )}
                  <span>
                    {isInProgress &&
                    progressSummary?.cutKind === 'full' &&
                    !(isCurrentEp && activeCutKind === 'full' && isPlaying)
                      ? `Resume ${fullLabel}`
                      : fullLabel}
                  </span>
                  {episode.fullCut.durationLabel && (
                    <span className="font-mono-nums text-xs opacity-80">
                      {episode.fullCut.durationLabel}
                    </span>
                  )}
                </button>
              )}

              {episode.storyCut && (
                <button
                  type="button"
                  onClick={() => onPlayCut(episode, 'story')}
                  aria-pressed={isCurrentEp && activeCutKind === 'story' && isPlaying}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    isCurrentEp && activeCutKind === 'story' && isPlaying
                      ? 'border-[#E3C578]/70 bg-[#E3C578]/20 text-[#E3C578]'
                      : 'border-[#A288D9]/35 bg-[#181428] text-[#E4DFF0] hover:border-[#A288D9]/70'
                  }`}
                >
                  {isCurrentEp && activeCutKind === 'story' && isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : episode.storyCut.isSynthetic ? (
                    <Play className="h-4 w-4 fill-current text-[#E3C578]" />
                  ) : (
                    <Sparkles className="h-4 w-4 text-[#A288D9]" />
                  )}
                  <span>
                    {isInProgress &&
                    progressSummary?.cutKind === 'story' &&
                    !(isCurrentEp && activeCutKind === 'story' && isPlaying)
                      ? `Resume ${getCutLabel(episode, 'story')}`
                      : getCutLabel(episode, 'story')}
                  </span>
                  {episode.storyCut.durationLabel && (
                    <span className="font-mono-nums text-xs text-[#9D94B4]">
                      {episode.storyCut.durationLabel}
                    </span>
                  )}
                </button>
              )}

              {episode.originalCut && (
                <button
                  type="button"
                  onClick={() => onPlayCut(episode, 'original')}
                  aria-pressed={isCurrentEp && activeCutKind === 'original' && isPlaying}
                  className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    isCurrentEp && activeCutKind === 'original' && isPlaying
                      ? 'border-[#C9C1DC]/70 bg-[#C9C1DC]/20 text-[#E4DFF0]'
                      : 'border-[#B6A5E0]/20 bg-[#07060D] text-[#C9C1DC] hover:border-[#B6A5E0]/45 hover:text-[#E4DFF0]'
                  }`}
                >
                  {isCurrentEp && activeCutKind === 'original' && isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <History className="h-4 w-4 text-[#9D94B4]" />
                  )}
                  <span>
                    {isInProgress &&
                    progressSummary?.cutKind === 'original' &&
                    !(isCurrentEp && activeCutKind === 'original' && isPlaying)
                      ? 'Resume Original'
                      : 'Original'}
                  </span>
                  {episode.originalCut.durationLabel && (
                    <span className="font-mono-nums text-xs text-[#9D94B4]">
                      {episode.originalCut.durationLabel}
                    </span>
                  )}
                </button>
              )}
            </div>

            {/* Per-Cut Offline Downloads */}
            {onDownloadCut && onCancelDownload && onRemoveDownload && (
              <div className="space-y-2 rounded-xl border border-[#B6A5E0]/10 bg-[#0B0914]/80 p-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#8C82A6]">
                  Offline Downloads
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {getEpisodeAvailableCuts(episode).map((cut) => {
                    const key = makeOfflineKey(episode.id, cut.kind);
                    const saved = downloadedMap[key];
                    const job = jobs[key];
                    const cutName = getCutLabel(episode, cut.kind);

                    if (saved) {
                      return (
                        <div
                          key={key}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#7FB3D5]/35 bg-[#7FB3D5]/12 pl-3 pr-1.5 py-1 text-xs text-[#9CC8E4]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="font-medium">{cutName}</span>
                          <span className="font-mono-nums text-[11px] opacity-80">
                            {formatBytes(saved.sizeBytes)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRemoveDownload(key)}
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
                          onClick={() => onCancelDownload(key)}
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
                        onClick={() => onDownloadCut(episode, cut)}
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
                          {job?.status === 'error' ? `Retry ${cutName}` : `Save ${cutName}`}
                        </span>
                        <span className="font-mono-nums text-[11px] text-[#8C82A6]">
                          ~{formatBytes(estimateCutSizeBytes(cut))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Listening progress & lap history */}
            <div className="max-w-lg space-y-2 pt-1">
              {isInProgress && progressSummary ? (
                <>
                  <div className="flex items-center justify-between font-mono-nums text-xs text-[#C9C1DC]">
                    <span>
                      {listenCount > 0 ? `Lap ${listenCount + 1} · ` : ''}
                      {formatTimecode(progressSummary.entry.positionSec)} played
                    </span>
                    {progressSummary.remainingSec > 0 && (
                      <span className="text-[#9D94B4]">
                        {formatTimecode(progressSummary.remainingSec)} left
                      </span>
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
                </>
              ) : listenCount > 0 ? (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-[#7EC8B0]/30 bg-[#7EC8B0]/12 px-2.5 py-1 font-mono-nums text-xs font-medium text-[#8ED6BE]">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {listenCount >= 2 ? `Listened ${listenCount} times` : 'Listened'}
                  </span>
                </div>
              ) : null}

              {(onRestartCut || onMarkFinished || onDismissProgress) && (
                <div className="flex flex-wrap items-center gap-1 text-xs text-[#9D94B4]">
                  {isInProgress && onRestartCut && (
                    <button
                      type="button"
                      onClick={() => onRestartCut(episode, targetCut)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Restart from 0:00</span>
                    </button>
                  )}
                  {onMarkFinished && (
                    <button
                      type="button"
                      onClick={() => onMarkFinished(episode, targetCut)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#8ED6BE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>
                        {isInProgress
                          ? 'Mark finished'
                          : listenCount > 0
                            ? `Log Lap ${listenCount + 1}`
                            : 'Mark listened'}
                      </span>
                    </button>
                  )}
                  {(isInProgress || listenCount > 0) && onDismissProgress && (
                    <button
                      type="button"
                      onClick={() => onDismissProgress(episode.id, targetCut)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>{listenCount > 0 ? 'Reset history' : 'Clear progress'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {episode.description && (
              <div className="whitespace-pre-line border-t border-[#B6A5E0]/10 pt-4 text-sm leading-relaxed text-[#B6AFC9]">
                {episode.description}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
