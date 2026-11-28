import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ListVideo,
  Loader2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
} from 'lucide-react';
import type { AudioCut, CutKind, UnifiedEpisode } from '../types/podcast';
import { formatTimecode, type SleepTimerOption } from '../hooks/useBedtimePlayer';
import { formatEpisodeOrderLabel } from '../lib/catalog';
import type { AutoPlayCandidate } from '../lib/continuing';

interface PlayerDockProps {
  episode: UnifiedEpisode | null;
  cut: AudioCut | null;
  cutKind: CutKind;
  isPlaying: boolean;
  isBuffering: boolean;
  audioError: string | null;
  currentTime: number;
  duration: number;
  playbackRate: number;
  sleepTimerMode: SleepTimerOption;
  sleepRemainingSec: number | null;
  autoPlay: boolean;
  nextAutoPlay: AutoPlayCandidate | null;
  onTogglePlayPause: () => void;
  onSeek: (sec: number) => void;
  onSkip: (deltaSec: number) => void;
  onSwitchCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onChangeRate: (rate: number) => void;
  onChangeSleepTimer: (mode: SleepTimerOption) => void;
  onToggleAutoPlay: () => void;
  onPlayNext: () => void;
}

const RATES = [0.85, 0.95, 1.0, 1.1, 1.25];
const TIMER_OPTIONS: Array<{ value: SleepTimerOption; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 15, label: '15m' },
  { value: 30, label: '30m' },
  { value: 45, label: '45m' },
  { value: 60, label: '60m' },
  { value: 'end', label: 'End' },
];

export function PlayerDock({
  episode,
  cut,
  cutKind,
  isPlaying,
  isBuffering,
  audioError,
  currentTime,
  duration,
  playbackRate,
  sleepTimerMode,
  sleepRemainingSec,
  autoPlay,
  nextAutoPlay,
  onTogglePlayPause,
  onSeek,
  onSkip,
  onSwitchCut,
  onChangeRate,
  onChangeSleepTimer,
  onToggleAutoPlay,
  onPlayNext,
}: PlayerDockProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  if (!episode || !cut) return null;

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const hasRemaster = Boolean(episode.originalCut && episode.fullCut?.isRemaster);
  const nextEpTag = nextAutoPlay
    ? formatEpisodeOrderLabel(
        nextAutoPlay.episode.episodeOrder,
        nextAutoPlay.episode.episodeOrderEnd
      ) || (nextAutoPlay.episode.episodeNumber ? `#${nextAutoPlay.episode.episodeNumber}` : null)
    : null;
  const nextCutLabel = nextAutoPlay
    ? nextAutoPlay.cutKind === 'story'
      ? 'Story Only'
      : nextAutoPlay.episode.originalCut && nextAutoPlay.episode.fullCut?.isRemaster
      ? 'Remastered'
      : 'Full'
    : null;

  const cutDisplayLabel =
    cutKind === 'story'
      ? 'Story Only Cut'
      : cutKind === 'original'
      ? 'Original Cut'
      : hasRemaster
      ? 'Remastered Cut'
      : 'Full Episode';

  const hasMultipleCuts =
    [episode.fullCut, episode.storyCut, episode.originalCut].filter(Boolean).length > 1;

  return (
    <>
      {/* Expandable Bedtime Sheet */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-[#040308]/75 backdrop-blur-sm"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Bedtime player controls"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-[#B6A5E0]/15 bg-[#100E1B] p-6 pb-8 shadow-2xl"
          >
            <div className="mx-auto mb-5 h-1.5 w-10 rounded-full bg-[#B6A5E0]/25" />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <img
                  src={episode.fallbackArtwork}
                  alt={episode.displayTitle}
                  className="h-14 w-14 shrink-0 rounded-xl object-cover"
                />
                <div className="min-w-0">
                  <p className="text-xs text-[#9D94B4]">
                    {episode.series} · {cutDisplayLabel}
                  </p>
                  <h3 className="mt-0.5 truncate font-display text-lg font-semibold text-[#E4DFF0]">
                    {episode.displayTitle}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close player drawer"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0]"
              >
                <ChevronDown className="h-5 w-5" />
              </button>
            </div>

            {/* Scrubber */}
            <div className="mt-6 space-y-2">
              <input
                type="range"
                aria-label="Seek audio position"
                min={0}
                max={Math.max(1, duration)}
                value={Math.min(currentTime, duration || 1)}
                onChange={(e) => onSeek(Number(e.target.value))}
                style={{
                  background: `linear-gradient(to right, #A288D9 ${progressPercent}%, rgba(182,165,224,0.18) ${progressPercent}%)`,
                }}
                className="sleep-scrubber h-2 w-full rounded-full"
              />
              <div className="flex justify-between text-xs text-[#9D94B4] font-mono-nums">
                <span>{formatTimecode(currentTime)}</span>
                <span>-{formatTimecode(Math.max(0, duration - currentTime))}</span>
              </div>
            </div>

            {/* Primary Transport */}
            <div className="mt-4 flex items-center justify-center gap-6">
              <button
                type="button"
                onClick={() => onSkip(-15)}
                aria-label="Rewind 15 seconds"
                className="flex min-h-[48px] min-w-[48px] flex-col items-center justify-center rounded-xl text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0]"
              >
                <RotateCcw className="h-5 w-5" />
                <span className="mt-0.5 font-mono-nums text-[10px]">15s</span>
              </button>

              <button
                type="button"
                onClick={onTogglePlayPause}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0] transition-colors"
              >
                {isBuffering ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="h-6 w-6 fill-current" />
                ) : (
                  <Play className="h-6 w-6 fill-current ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onSkip(30)}
                aria-label="Forward 30 seconds"
                className="flex min-h-[48px] min-w-[48px] flex-col items-center justify-center rounded-xl text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0]"
              >
                <RotateCw className="h-5 w-5" />
                <span className="mt-0.5 font-mono-nums text-[10px]">30s</span>
              </button>
            </div>

            {/* Cut Switcher inside Player */}
            {hasMultipleCuts && (
              <div className="mt-6">
                <p className="mb-2 text-xs font-medium text-[#9D94B4]">Episode Version</p>
                <div
                  className={`grid gap-2 rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] p-1 ${
                    episode.fullCut && episode.storyCut && episode.originalCut
                      ? 'grid-cols-3'
                      : 'grid-cols-2'
                  }`}
                >
                  {episode.fullCut && (
                    <button
                      type="button"
                      onClick={() => onSwitchCut(episode, 'full')}
                      className={`min-h-[44px] rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                        cutKind === 'full'
                          ? 'bg-[#A288D9] text-[#090711]'
                          : 'text-[#C9C1DC] hover:bg-[#19152B]'
                      }`}
                    >
                      {hasRemaster ? 'Remaster' : 'Full'}
                      {episode.fullCut.durationLabel ? ` · ${episode.fullCut.durationLabel}` : ''}
                    </button>
                  )}
                  {episode.storyCut && (
                    <button
                      type="button"
                      onClick={() => onSwitchCut(episode, 'story')}
                      className={`min-h-[44px] rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                        cutKind === 'story'
                          ? 'bg-[#E3C578] text-[#0B0914]'
                          : 'text-[#C9C1DC] hover:bg-[#19152B]'
                      }`}
                    >
                      Story Only
                      {episode.storyCut.durationLabel
                        ? ` · ${episode.storyCut.durationLabel}`
                        : ''}
                    </button>
                  )}
                  {episode.originalCut && (
                    <button
                      type="button"
                      onClick={() => onSwitchCut(episode, 'original')}
                      className={`min-h-[44px] rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                        cutKind === 'original'
                          ? 'bg-[#C9C1DC] text-[#0B0914]'
                          : 'text-[#C9C1DC] hover:bg-[#19152B]'
                      }`}
                    >
                      Original
                      {episode.originalCut.durationLabel
                        ? ` · ${episode.originalCut.durationLabel}`
                        : ''}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Auto Play Mode */}
            <div className="mt-5 rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <ListVideo
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      autoPlay && sleepTimerMode !== 'end'
                        ? 'text-[#B8A3E3]'
                        : 'text-[#8C82A6]'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#E4DFF0]">Auto Play</p>
                    <p className="mt-0.5 truncate text-[11px] text-[#9D94B4]">
                      {!autoPlay
                        ? 'Stops after this episode'
                        : sleepTimerMode === 'end'
                        ? 'Paused by Sleep Timer (End of episode)'
                        : nextAutoPlay
                        ? `${nextAutoPlay.contextLabel} · ${nextCutLabel}`
                        : `End of ${episode.series}`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPlay}
                  aria-label="Toggle Auto Play"
                  onClick={onToggleAutoPlay}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    autoPlay
                      ? 'border-[#A288D9] bg-[#A288D9]'
                      : 'border-[#B6A5E0]/20 bg-[#19152B]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full transition-transform ${
                      autoPlay
                        ? 'translate-x-6 bg-[#090711]'
                        : 'translate-x-1 bg-[#9D94B4]'
                    }`}
                  />
                </button>
              </div>

              {autoPlay && nextAutoPlay && sleepTimerMode !== 'end' && (
                <div className="mt-2.5 flex items-center justify-between gap-2.5 border-t border-[#B6A5E0]/10 pt-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-[#8C82A6]">
                      <span>Up Next</span>
                      {nextEpTag && (
                        <span className="rounded bg-[#19152B] px-1.5 py-0.5 font-mono-nums text-[#B8A3E3]">
                          {nextEpTag}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs font-medium text-[#D3CCE3]">
                      {nextAutoPlay.episode.displayTitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={onPlayNext}
                    aria-label={`Play next episode: ${nextAutoPlay.episode.displayTitle}`}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[#A288D9]/30 bg-[#181428] px-2.5 text-xs font-medium text-[#E4DFF0] transition-colors hover:border-[#A288D9]/60 hover:bg-[#231D3A]"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    <span>Next</span>
                  </button>
                </div>
              )}
            </div>

            {/* Sleep Timer with gentle 15s fade */}
            <div className="mt-5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-[#9D94B4]">
                  Sleep Timer (fades gently over 15s)
                </span>
                {sleepRemainingSec !== null && (
                  <span className="font-mono-nums text-[#E3C578]">
                    {formatTimecode(sleepRemainingSec)} left
                  </span>
                )}
              </div>
              <div className="grid grid-cols-6 gap-1.5 rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] p-1">
                {TIMER_OPTIONS.map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => onChangeSleepTimer(opt.value)}
                    className={`min-h-[40px] rounded-lg text-xs font-medium transition-colors ${
                      sleepTimerMode === opt.value
                        ? 'bg-[#E3C578]/20 text-[#E3C578]'
                        : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Playback Speed */}
            <div className="mt-5">
              <p className="mb-2 text-xs font-medium text-[#9D94B4]">Playback Speed</p>
              <div className="grid grid-cols-5 gap-1.5 rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] p-1">
                {RATES.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onChangeRate(rate)}
                    className={`min-h-[40px] rounded-lg font-mono-nums text-xs font-medium transition-colors ${
                      playbackRate === rate
                        ? 'bg-[#A288D9]/25 text-[#E4DFF0]'
                        : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>

            {audioError && (
              <p className="mt-4 text-center text-xs text-[#E3C578]">{audioError}</p>
            )}
          </div>
        </div>
      )}

      {/* Persistent Compact Bottom Dock */}
      <aside
        aria-label="Audio player bar"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#B6A5E0]/15 bg-[#0D0A16]/95 backdrop-blur-md"
      >
        <div className="h-[2px] w-full bg-[#1C1730]">
          <div
            className="h-full bg-[#A288D9] transition-[width] duration-200"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2.5 px-3.5 py-2.5 sm:gap-3 sm:px-6">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] rounded-lg"
          >
            <img
              src={episode.fallbackArtwork}
              alt={episode.displayTitle}
              className="h-10 w-10 shrink-0 rounded-lg object-cover"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-[#E4DFF0]">{episode.displayTitle}</p>
              <div className="flex items-center gap-1.5 text-xs text-[#9D94B4] sm:gap-2">
                <span className={`truncate ${cutKind === 'story' ? 'text-[#E3C578]' : 'text-[#B8A3E3]'}`}>
                  {cutDisplayLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 font-mono-nums">
                  {formatTimecode(currentTime)} / {formatTimecode(duration)}
                </span>
                {sleepRemainingSec !== null && (
                  <>
                    <span aria-hidden="true" className="hidden sm:inline">·</span>
                    <span className="hidden shrink-0 font-mono-nums text-[#E3C578] sm:inline">
                      Sleep {formatTimecode(sleepRemainingSec)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </button>

          {/* Desktop Quick Cut Toggle */}
          {hasMultipleCuts && (
            <div className="hidden lg:inline-flex items-center rounded-lg border border-[#B6A5E0]/12 bg-[#07060D] p-0.5 gap-0.5 shrink-0">
              {episode.fullCut && (
                <button
                  type="button"
                  onClick={() => onSwitchCut(episode, 'full')}
                  className={`min-h-[34px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    cutKind === 'full'
                      ? 'bg-[#A288D9] text-[#090711]'
                      : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                  }`}
                >
                  {hasRemaster ? 'Remaster' : 'Full'}
                </button>
              )}
              {episode.storyCut && (
                <button
                  type="button"
                  onClick={() => onSwitchCut(episode, 'story')}
                  className={`min-h-[34px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    cutKind === 'story'
                      ? 'bg-[#E3C578] text-[#0B0914]'
                      : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                  }`}
                >
                  Story
                </button>
              )}
              {episode.originalCut && (
                <button
                  type="button"
                  onClick={() => onSwitchCut(episode, 'original')}
                  className={`min-h-[34px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    cutKind === 'original'
                      ? 'bg-[#C9C1DC] text-[#0B0914]'
                      : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                  }`}
                >
                  Original
                </button>
              )}
            </div>
          )}

          {/* Transport Controls */}
          <div className="flex items-center gap-1 shrink-0 sm:gap-1.5">
            <button
              type="button"
              onClick={() => onSkip(-15)}
              aria-label="Rewind 15 seconds"
              className="hidden sm:flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0]"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onTogglePlayPause}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#A288D9] text-[#090711] hover:bg-[#B49EE0] transition-colors"
            >
              {isBuffering ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="h-5 w-5 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSkip(30)}
              aria-label="Forward 30 seconds"
              className="hidden sm:flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0]"
            >
              <RotateCw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onToggleAutoPlay}
              aria-pressed={autoPlay}
              aria-label={autoPlay ? 'Auto Play is on. Tap to turn off.' : 'Auto Play is off. Tap to turn on.'}
              title={
                autoPlay
                  ? nextAutoPlay
                    ? `Auto Play on · Next: ${nextAutoPlay.episode.displayTitle}`
                    : 'Auto Play on'
                  : 'Turn on Auto Play'
              }
              className={`flex min-h-[42px] min-w-[42px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors sm:px-2.5 ${
                autoPlay
                  ? 'bg-[#A288D9]/20 text-[#C8B7EE] hover:bg-[#A288D9]/28'
                  : 'text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0]'
              }`}
            >
              <ListVideo className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">Auto</span>
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open sleep timer and player controls"
              className={`flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg transition-colors ${
                sleepTimerMode !== 'off'
                  ? 'text-[#E3C578] bg-[#E3C578]/10'
                  : 'text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0]'
              }`}
            >
              <Moon className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Expand player"
              className="hidden sm:flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0]"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
