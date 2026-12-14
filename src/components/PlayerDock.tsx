import { useState } from 'react';
import {
  ChevronUp,
  Loader2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
} from 'lucide-react';
import type { AudioCut, CutKind, SleepTimerOption, UnifiedEpisode } from '../types/podcast';
import type { AutoPlayCandidate } from '../lib/autoPlay';
import { formatTimecode, getCutLabel } from '../lib/format';
import { ArtworkImage } from './ArtworkImage';
import { BedtimePlayerSheet } from './BedtimePlayerSheet';

interface PlayerDockProps {
  episode: UnifiedEpisode | null;
  cut: AudioCut | null;
  cutKind: CutKind;
  isPlaying: boolean;
  isBuffering: boolean;
  isPlayingOffline?: boolean;
  audioError: string | null;
  currentTime: number;
  duration: number;
  playbackRate: number;
  sleepTimerMode: SleepTimerOption;
  sleepRemainingSec: number | null;
  autoPlay: boolean;
  nextAutoPlay: AutoPlayCandidate | null;
  isEpisodeDone: boolean;
  nextSameType: AutoPlayCandidate | null;
  onTogglePlayPause: () => void;
  onSeek: (sec: number) => void;
  onSkip: (deltaSec: number) => void;
  onSwitchCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onChangeRate: (rate: number) => void;
  onChangeSleepTimer: (mode: SleepTimerOption) => void;
  onToggleAutoPlay: () => void;
  onPlayNext: () => void;
  onPlayNextSameType: () => void;
}

export function PlayerDock({
  episode,
  cut,
  cutKind,
  isPlaying,
  isBuffering,
  isPlayingOffline = false,
  audioError,
  currentTime,
  duration,
  playbackRate,
  sleepTimerMode,
  sleepRemainingSec,
  autoPlay,
  nextAutoPlay,
  isEpisodeDone,
  nextSameType,
  onTogglePlayPause,
  onSeek,
  onSkip,
  onSwitchCut,
  onChangeRate,
  onChangeSleepTimer,
  onToggleAutoPlay,
  onPlayNext,
  onPlayNextSameType,
}: PlayerDockProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  if (!episode || !cut) return null;

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const hasRemaster = Boolean(episode.originalCut && episode.fullCut?.isRemaster);

  const cutDisplayLabel =
    cutKind === 'story'
      ? episode.storyCut?.isSynthetic
        ? 'Story ✨'
        : 'Story Only Cut'
      : cutKind === 'original'
        ? 'Original Cut'
        : hasRemaster
          ? 'Remastered Cut'
          : 'Full Episode';

  const hasMultipleCuts =
    [episode.fullCut, episode.storyCut, episode.originalCut].filter(Boolean).length > 1;

  const showFinishedNext = isEpisodeDone && !autoPlay && Boolean(nextSameType);
  const nextSameTypeCutLabel = nextSameType
    ? getCutLabel(nextSameType.episode, nextSameType.cutKind)
    : null;

  return (
    <>
      <BedtimePlayerSheet
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        episode={episode}
        cutKind={cutKind}
        cutDisplayLabel={cutDisplayLabel}
        hasRemaster={hasRemaster}
        hasMultipleCuts={hasMultipleCuts}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        isPlayingOffline={isPlayingOffline}
        audioError={audioError}
        currentTime={currentTime}
        duration={duration}
        progressPercent={progressPercent}
        playbackRate={playbackRate}
        sleepTimerMode={sleepTimerMode}
        sleepRemainingSec={sleepRemainingSec}
        autoPlay={autoPlay}
        nextAutoPlay={nextAutoPlay}
        isEpisodeDone={isEpisodeDone}
        nextSameType={nextSameType}
        onTogglePlayPause={onTogglePlayPause}
        onSeek={onSeek}
        onSkip={onSkip}
        onSwitchCut={onSwitchCut}
        onChangeRate={onChangeRate}
        onChangeSleepTimer={onChangeSleepTimer}
        onToggleAutoPlay={onToggleAutoPlay}
        onPlayNext={onPlayNext}
        onPlayNextSameType={onPlayNextSameType}
      />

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

        {audioError && !drawerOpen && (
          <div
            role="alert"
            className="border-b border-[#E3C578]/20 bg-[#1B1528] px-4 py-1 text-center text-[11px] text-[#E3C578]"
          >
            {audioError}
          </div>
        )}

        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2.5 px-3.5 py-2.5 sm:gap-3 sm:px-6">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label={`Open player controls for ${episode.displayTitle}`}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
          >
            <ArtworkImage
              src={episode.artworkUrl}
              fallbackSrc={episode.fallbackArtwork || '/artwork/art_full.jpg'}
              alt={episode.displayTitle}
              loading="eager"
              className="h-10 w-10 shrink-0 rounded-lg bg-[#181428] object-cover"
            />
            <span className="min-w-0 flex-1 block">
              <span className="block truncate text-sm font-medium text-[#E4DFF0]">
                {episode.displayTitle}
              </span>
              <span className="flex items-center gap-1.5 text-xs text-[#9D94B4] sm:gap-2">
                <span
                  className={`truncate ${cutKind === 'story' ? 'text-[#E3C578]' : 'text-[#B8A3E3]'}`}
                >
                  {cutDisplayLabel}
                </span>
                {isPlayingOffline && (
                  <span className="shrink-0 rounded-full border border-[#7FB3D5]/35 bg-[#7FB3D5]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#9CC8E4]">
                    Offline
                  </span>
                )}
                <span aria-hidden="true">·</span>
                <span className="shrink-0 font-mono-nums">
                  {formatTimecode(currentTime)} / {formatTimecode(duration)}
                </span>
                {sleepRemainingSec !== null && (
                  <>
                    <span aria-hidden="true" className="hidden sm:inline">
                      ·
                    </span>
                    <span className="hidden shrink-0 font-mono-nums text-[#E3C578] sm:inline">
                      Sleep {formatTimecode(sleepRemainingSec)}
                    </span>
                  </>
                )}
              </span>
            </span>
          </button>

          {/* Desktop Quick Cut Toggle */}
          {hasMultipleCuts && (
            <div className="hidden shrink-0 items-center gap-0.5 rounded-lg border border-[#B6A5E0]/12 bg-[#07060D] p-0.5 lg:inline-flex">
              {episode.fullCut && (
                <button
                  type="button"
                  onClick={() => onSwitchCut(episode, 'full')}
                  aria-pressed={cutKind === 'full'}
                  className={`min-h-[34px] whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
                  aria-pressed={cutKind === 'story'}
                  className={`min-h-[34px] whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    cutKind === 'story'
                      ? 'bg-[#E3C578] text-[#0B0914]'
                      : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                  }`}
                >
                  {episode.storyCut.isSynthetic ? 'Story ✨' : 'Story'}
                </button>
              )}
              {episode.originalCut && (
                <button
                  type="button"
                  onClick={() => onSwitchCut(episode, 'original')}
                  aria-pressed={cutKind === 'original'}
                  className={`min-h-[34px] whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => onSkip(-15)}
              aria-label="Rewind 15 seconds"
              className="hidden min-h-[42px] min-w-[42px] items-center justify-center rounded-lg text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onTogglePlayPause}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#A288D9] text-[#090711] transition-colors hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
            >
              {isBuffering ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSkip(30)}
              aria-label="Forward 30 seconds"
              className="hidden min-h-[42px] min-w-[42px] items-center justify-center rounded-lg text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
            >
              <RotateCw className="h-4 w-4" />
            </button>

            {showFinishedNext && nextSameType && (
              <button
                type="button"
                onClick={onPlayNextSameType}
                title={`Next (${nextSameTypeCutLabel}): ${nextSameType.episode.displayTitle}`}
                aria-label={`Play next ${nextSameTypeCutLabel} episode: ${nextSameType.episode.displayTitle}`}
                className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:min-h-[38px] sm:px-2.5 sm:text-xs ${
                  nextSameType.cutKind === 'story'
                    ? 'border-[#E3C578]/40 bg-[#E3C578]/14 text-[#E3C578] hover:border-[#E3C578]/65 hover:bg-[#E3C578]/22'
                    : 'border-[#A288D9]/40 bg-[#A288D9]/15 text-[#E4DFF0] hover:border-[#A288D9]/65 hover:bg-[#A288D9]/25'
                }`}
              >
                <SkipForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Next</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open sleep timer and player controls"
              className={`flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                sleepTimerMode !== 'off'
                  ? 'bg-[#E3C578]/10 text-[#E3C578]'
                  : 'text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0]'
              }`}
            >
              <Moon className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Expand player"
              className="hidden min-h-[42px] min-w-[42px] items-center justify-center rounded-lg text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
