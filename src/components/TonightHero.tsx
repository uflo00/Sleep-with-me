import React, { useEffect, useState } from 'react';
import { Check, History, Pause, Play, RotateCcw, Sparkles, X } from 'lucide-react';
import type { CutKind, ProgressEntry, UnifiedEpisode } from '../types/podcast';
import { StorybookHillsBackdrop } from './SleepBrandMark';
import { formatEpisodeOrderLabel } from '../lib/catalog';
import { formatTimecode, getProgressKey } from '../hooks/useBedtimePlayer';

interface TonightHeroProps {
  featuredEpisode: UnifiedEpisode | null;
  isResuming: boolean;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  progressMap?: Record<string, ProgressEntry>;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onRestartCut?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onMarkFinished?: (episode: UnifiedEpisode, cut: CutKind) => void;
  onDismissProgress?: (episodeId: string, cut: CutKind) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
  statsSummary: string;
}

function formatShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!ts) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ts));
}

export function TonightHero({
  featuredEpisode,
  isResuming,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  progressMap = {},
  onPlayCut,
  onRestartCut,
  onMarkFinished,
  onDismissProgress,
  onOpenEpisode,
  statsSummary,
}: TonightHeroProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [featuredEpisode?.id, featuredEpisode?.artworkUrl]);

  if (!featuredEpisode) return null;

  const isCurrentEp = activeEpisodeId === featuredEpisode.id;
  const fullPlaying = isCurrentEp && activeCutKind === 'full' && isPlaying;
  const storyPlaying = isCurrentEp && activeCutKind === 'story' && isPlaying;
  const originalPlaying = isCurrentEp && activeCutKind === 'original' && isPlaying;
  const hasRemaster = Boolean(featuredEpisode.originalCut && featuredEpisode.fullCut?.isRemaster);

  const fullProg = featuredEpisode.fullCut
    ? progressMap[getProgressKey(featuredEpisode.id, 'full')]
    : undefined;
  const storyProg = featuredEpisode.storyCut
    ? progressMap[getProgressKey(featuredEpisode.id, 'story')]
    : undefined;
  const origProg = featuredEpisode.originalCut
    ? progressMap[getProgressKey(featuredEpisode.id, 'original')]
    : undefined;

  const unfinishedCuts = (
    [
      fullProg ? { cut: 'full' as CutKind, entry: fullProg } : null,
      storyProg ? { cut: 'story' as CutKind, entry: storyProg } : null,
      origProg ? { cut: 'original' as CutKind, entry: origProg } : null,
    ].filter(
      (x): x is { cut: CutKind; entry: ProgressEntry } =>
        Boolean(x && x.entry.positionSec >= 5 && !x.entry.completed)
    )
  ).sort((a, b) => b.entry.updatedAt - a.entry.updatedAt);

  const resumeInfo = unfinishedCuts[0] ?? null;
  const resumeTotal =
    resumeInfo?.entry.durationSec ||
    (resumeInfo?.cut === 'story'
      ? featuredEpisode.storyCut?.durationSec
      : resumeInfo?.cut === 'original'
      ? featuredEpisode.originalCut?.durationSec
      : featuredEpisode.fullCut?.durationSec) ||
    0;
  const resumeRatio =
    resumeInfo && resumeTotal > 0 ? Math.min(1, resumeInfo.entry.positionSec / resumeTotal) : 0;
  const resumeRemaining =
    resumeInfo && resumeTotal > 0 ? Math.max(0, resumeTotal - resumeInfo.entry.positionSec) : 0;
  const heroResuming = isResuming || Boolean(resumeInfo);
  const eyebrowLabel =
    isCurrentEp && isPlaying
      ? 'Now Playing'
      : heroResuming
      ? 'Continue Listening'
      : 'Latest Episode';

  return (
    <section
      aria-label="Tonight's featured episode"
      className="relative overflow-hidden rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B]"
    >
      {/* Atmospheric Sleep With Me hills backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <StorybookHillsBackdrop />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0914] via-[#100E1B]/85 to-transparent" />
      </div>

      <div className="relative z-10 grid grid-cols-1 items-center gap-6 p-5 sm:p-7 md:grid-cols-[176px_1fr] lg:gap-8">
        {/* Official Cover Art with resilient fallback */}
        <div className="relative aspect-square w-32 overflow-hidden rounded-xl border border-[#B6A5E0]/15 bg-[#181428] sm:w-44">
          {!imgFailed ? (
            <img
              src={featuredEpisode.artworkUrl}
              alt={`${featuredEpisode.displayTitle} cover artwork`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <img
              src={featuredEpisode.fallbackArtwork}
              alt="Sleep With Me cover artwork"
              className="h-full w-full object-cover"
            />
          )}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#07060D]/55 via-transparent to-transparent"
          />
        </div>

        {/* Content & Cut Actions */}
        <div className="min-w-0 space-y-3.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#9D94B4]">
            <span className="font-medium text-[#E3C578]">{eyebrowLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{featuredEpisode.series}</span>
            {featuredEpisode.subSeries && (
              <>
                <span aria-hidden="true">·</span>
                <span>{featuredEpisode.subSeries}</span>
              </>
            )}
            {featuredEpisode.season && (
              <>
                <span aria-hidden="true">·</span>
                <span>{featuredEpisode.season}</span>
              </>
            )}
            {formatEpisodeOrderLabel(
              featuredEpisode.episodeOrder,
              featuredEpisode.episodeOrderEnd
            ) && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-nums">
                  {formatEpisodeOrderLabel(
                    featuredEpisode.episodeOrder,
                    featuredEpisode.episodeOrderEnd
                  )}
                </span>
              </>
            )}
            {featuredEpisode.episodeNumber && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-nums">#{featuredEpisode.episodeNumber}</span>
              </>
            )}
            {featuredEpisode.remasterInfo ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#E3C578]">
                  Remastered {formatShortDate(featuredEpisode.remasterInfo.remasteredPubDate)}
                </span>
                {featuredEpisode.pubDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Orig. {formatShortDate(featuredEpisode.pubDate)}</span>
                  </>
                )}
              </>
            ) : (
              featuredEpisode.pubDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatShortDate(featuredEpisode.pubDate)}</span>
                </>
              )
            )}
          </div>

          <h1 className="font-display text-2xl font-semibold leading-snug text-[#E4DFF0] text-balance sm:text-3xl max-w-2xl">
            {onOpenEpisode ? (
              <a
                href={`/episode/${encodeURIComponent(featuredEpisode.id)}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  onOpenEpisode(featuredEpisode);
                }}
                className="hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] rounded"
              >
                {featuredEpisode.displayTitle}
              </a>
            ) : (
              featuredEpisode.displayTitle
            )}
          </h1>

          {featuredEpisode.description && (
            <p className="line-clamp-2 max-w-2xl text-sm leading-relaxed text-[#9D94B4]">
              {featuredEpisode.description}
            </p>
          )}

          {resumeInfo && (
            <div className="max-w-lg space-y-2 pt-0.5">
              <div className="flex items-center justify-between text-xs font-mono-nums text-[#C9C1DC]">
                <span>
                  {formatTimecode(resumeInfo.entry.positionSec)} played
                  {resumeInfo.cut === 'story'
                    ? ' (Story Only)'
                    : resumeInfo.cut === 'original'
                    ? ' (Original)'
                    : hasRemaster
                    ? ' (Remaster)'
                    : ''}
                </span>
                {resumeRemaining > 0 && (
                  <span className="text-[#9D94B4]">{formatTimecode(resumeRemaining)} left</span>
                )}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C1730]">
                <div
                  className={`h-full rounded-full ${
                    resumeInfo.cut === 'story' ? 'bg-[#E3C578]' : 'bg-[#A288D9]'
                  }`}
                  style={{ width: `${Math.max(3, Math.round(resumeRatio * 100))}%` }}
                />
              </div>
              {(onRestartCut || onMarkFinished || onDismissProgress) && (
                <div className="flex flex-wrap items-center gap-1 pt-0.5 text-xs text-[#9D94B4]">
                  {onRestartCut && (
                    <button
                      type="button"
                      onClick={() => onRestartCut(featuredEpisode, resumeInfo.cut)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Restart</span>
                    </button>
                  )}
                  {onMarkFinished && (
                    <button
                      type="button"
                      onClick={() => onMarkFinished(featuredEpisode, resumeInfo.cut)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Mark finished</span>
                    </button>
                  )}
                  {onDismissProgress && (
                    <button
                      type="button"
                      onClick={() => onDismissProgress(featuredEpisode.id, resumeInfo.cut)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Primary Play Cut Buttons */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {featuredEpisode.fullCut && (
              <button
                type="button"
                onClick={() => onPlayCut(featuredEpisode, 'full')}
                className={`inline-flex min-h-[44px] items-center gap-2.5 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  fullPlaying
                    ? 'bg-[#E3C578] text-[#0B0914]'
                    : 'bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0]'
                }`}
              >
                {fullPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
                <span>
                  {resumeInfo?.cut === 'full' && !fullPlaying
                    ? `Resume ${hasRemaster ? 'Remaster' : 'Full Episode'}`
                    : hasRemaster
                    ? 'Remaster'
                    : 'Full Episode'}
                </span>
                {featuredEpisode.fullCut.durationLabel && (
                  <span className="font-mono-nums text-xs opacity-80">
                    {featuredEpisode.fullCut.durationLabel}
                  </span>
                )}
              </button>
            )}

            {featuredEpisode.storyCut && (
              <button
                type="button"
                onClick={() => onPlayCut(featuredEpisode, 'story')}
                className={`inline-flex min-h-[44px] items-center gap-2.5 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  storyPlaying
                    ? 'border-[#E3C578]/60 bg-[#E3C578]/18 text-[#E3C578]'
                    : 'border-[#A288D9]/35 bg-[#181428] text-[#E4DFF0] hover:border-[#A288D9]/70 hover:bg-[#211B36]'
                }`}
              >
                {storyPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Sparkles className="h-4 w-4 text-[#A288D9]" />
                )}
                <span>
                  {resumeInfo?.cut === 'story' && !storyPlaying ? 'Resume Story Only' : 'Story Only'}
                </span>
                {featuredEpisode.storyCut.durationLabel && (
                  <span className="font-mono-nums text-xs text-[#9D94B4]">
                    {featuredEpisode.storyCut.durationLabel}
                  </span>
                )}
              </button>
            )}

            {featuredEpisode.originalCut && (
              <button
                type="button"
                onClick={() => onPlayCut(featuredEpisode, 'original')}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  originalPlaying
                    ? 'border-[#C9C1DC]/70 bg-[#C9C1DC]/20 text-[#E4DFF0]'
                    : 'border-[#B6A5E0]/20 bg-[#100E1B] text-[#C9C1DC] hover:border-[#B6A5E0]/45 hover:text-[#E4DFF0]'
                }`}
              >
                {originalPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <History className="h-4 w-4 text-[#9D94B4]" />
                )}
                <span>
                  {resumeInfo?.cut === 'original' && !originalPlaying
                    ? 'Resume Original'
                    : 'Original'}
                </span>
                {featuredEpisode.originalCut.durationLabel && (
                  <span className="font-mono-nums text-xs text-[#9D94B4]">
                    {featuredEpisode.originalCut.durationLabel}
                  </span>
                )}
              </button>
            )}
          </div>

          <p className="text-xs text-[#7D7496]">{statsSummary}</p>
        </div>
      </div>
    </section>
  );
}
