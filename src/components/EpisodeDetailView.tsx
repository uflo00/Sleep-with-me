import React, { useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  History,
  Link2,
  Pause,
  Play,
  Sparkles,
} from 'lucide-react';
import type { CutKind, ProgressEntry, UnifiedEpisode } from '../types/podcast';
import { getProgressKey } from '../hooks/useBedtimePlayer';
import { formatEpisodeOrderLabel } from '../lib/catalog';

interface EpisodeDetailViewProps {
  episode: UnifiedEpisode;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  isFavorite: boolean;
  progressMap: Record<string, ProgressEntry>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onToggleFavorite: (episodeId: string) => void;
  onBack: () => void;
  onNavigateSeries: (seriesName: string, subSeries?: string | null, season?: string | null) => void;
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

export function EpisodeDetailView({
  episode,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  isFavorite,
  progressMap,
  onPlayCut,
  onToggleFavorite,
  onBack,
  onNavigateSeries,
}: EpisodeDetailViewProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  const isCurrentEp = activeEpisodeId === episode.id;
  const hasRemaster = Boolean(episode.originalCut && episode.fullCut?.isRemaster);
  const fullLabel = hasRemaster
    ? 'Remaster'
    : episode.feedOrigin === 'bonus'
    ? 'Bonus Full'
    : 'Full Episode';

  const fullProgress = episode.fullCut
    ? progressMap[getProgressKey(episode.id, 'full')]
    : undefined;
  const storyProgress = episode.storyCut
    ? progressMap[getProgressKey(episode.id, 'story')]
    : undefined;
  const originalProgress = episode.originalCut
    ? progressMap[getProgressKey(episode.id, 'original')]
    : undefined;

  const activeProgress = isCurrentEp
    ? activeCutKind === 'story'
      ? storyProgress
      : activeCutKind === 'original'
      ? originalProgress
      : fullProgress
    : fullProgress || storyProgress || originalProgress;

  const progressRatio =
    activeProgress && activeProgress.durationSec > 0
      ? Math.min(1, activeProgress.positionSec / activeProgress.durationSec)
      : 0;

  const handleCopyPermalink = async () => {
    const url = `${window.location.origin}/episode/${encodeURIComponent(episode.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <section aria-label="Episode details" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#B6A5E0]/10 pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-4 py-2 text-xs font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyPermalink}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3.5 py-2 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] whitespace-nowrap shrink-0"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#E3C578]" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            <span>{copied ? 'Link Copied' : 'Copy Link'}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleFavorite(episode.id)}
            aria-pressed={isFavorite}
            className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              isFavorite
                ? 'border-[#E3C578]/45 bg-[#E3C578]/12 text-[#E3C578]'
                : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0]'
            }`}
          >
            <Bookmark className={`h-3.5 w-3.5 ${isFavorite ? 'fill-current' : ''}`} />
            <span>{isFavorite ? 'Saved' : 'Save'}</span>
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B] p-6 sm:p-8">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-[200px_1fr] lg:gap-8">
          <div className="aspect-square w-40 overflow-hidden rounded-xl border border-[#B6A5E0]/15 bg-[#181428] sm:w-48 md:w-full">
            <img
              src={imgFailed ? episode.fallbackArtwork : episode.artworkUrl}
              alt={`${episode.displayTitle} artwork`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          </div>

          <div className="min-w-0 space-y-4">
            {/* Unboxed clickable hierarchy metadata */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9D94B4]">
              <button
                type="button"
                onClick={() => onNavigateSeries(episode.series)}
                className="font-medium text-[#B8A3E3] hover:text-[#E4DFF0] hover:underline"
              >
                {episode.series}
              </button>
              {episode.subSeries && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => onNavigateSeries(episode.series, episode.subSeries)}
                    className="text-[#B8A3E3]/90 hover:text-[#E4DFF0] hover:underline"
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
                    className="text-[#C9C1DC] hover:text-[#E4DFF0] hover:underline"
                  >
                    {episode.season}
                  </button>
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
              {episode.pubDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatDate(episode.pubDate)}</span>
                </>
              )}
              {episode.remasterInfo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E3C578]">
                    Remastered {formatDate(episode.remasterInfo.remasteredPubDate)}
                  </span>
                </>
              )}
            </div>

            <h1 className="font-display text-2xl font-semibold leading-snug text-[#E4DFF0] text-balance sm:text-3xl">
              {episode.displayTitle}
            </h1>

            {episode.displayTitle !== episode.title && (
              <p className="text-xs text-[#7D7496]">Feed title: {episode.title}</p>
            )}

            {/* Audio Cuts */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {episode.fullCut && (
                <button
                  type="button"
                  onClick={() => onPlayCut(episode, 'full')}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                  <span>{fullLabel}</span>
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
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isCurrentEp && activeCutKind === 'story' && isPlaying
                      ? 'border-[#E3C578]/70 bg-[#E3C578]/20 text-[#E3C578]'
                      : 'border-[#A288D9]/35 bg-[#181428] text-[#E4DFF0] hover:border-[#A288D9]/70'
                  }`}
                >
                  {isCurrentEp && activeCutKind === 'story' && isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Sparkles className="h-4 w-4 text-[#A288D9]" />
                  )}
                  <span>Story Only</span>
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
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                  <span>Original</span>
                  {episode.originalCut.durationLabel && (
                    <span className="font-mono-nums text-xs text-[#9D94B4]">
                      {episode.originalCut.durationLabel}
                    </span>
                  )}
                </button>
              )}
            </div>

            {progressRatio > 0.01 && (
              <div className="pt-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C1730]">
                  <div
                    className="h-full rounded-full bg-[#A288D9]"
                    style={{ width: `${Math.round(progressRatio * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {episode.description && (
              <div className="border-t border-[#B6A5E0]/10 pt-4 text-sm leading-relaxed text-[#B6AFC9] whitespace-pre-line">
                {episode.description}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
