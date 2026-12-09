import {
  ChevronDown,
  ListVideo,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
} from 'lucide-react';
import type { CutKind, SleepTimerOption, UnifiedEpisode } from '../types/podcast';
import type { AutoPlayCandidate } from '../lib/autoPlay';
import { formatEpisodeOrderLabel, formatTimecode, getCutLabel } from '../lib/format';
import { ArtworkImage } from './ArtworkImage';
import { ModalDialog } from './ModalDialog';

const PLAYBACK_RATES = [0.85, 0.95, 1.0, 1.1, 1.25] as const;

const TIMER_OPTIONS: ReadonlyArray<{ value: SleepTimerOption; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 15, label: '15m' },
  { value: 30, label: '30m' },
  { value: 45, label: '45m' },
  { value: 60, label: '60m' },
  { value: 'end', label: 'End' },
];

interface BedtimePlayerSheetProps {
  isOpen: boolean;
  onClose: () => void;
  episode: UnifiedEpisode;
  cutKind: CutKind;
  cutDisplayLabel: string;
  hasRemaster: boolean;
  hasMultipleCuts: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  isPlayingOffline?: boolean;
  audioError: string | null;
  currentTime: number;
  duration: number;
  progressPercent: number;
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

export function BedtimePlayerSheet({
  isOpen,
  onClose,
  episode,
  cutKind,
  cutDisplayLabel,
  hasRemaster,
  hasMultipleCuts,
  isPlaying,
  isBuffering,
  isPlayingOffline = false,
  audioError,
  currentTime,
  duration,
  progressPercent,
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
}: BedtimePlayerSheetProps) {
  const nextEpTag = nextAutoPlay
    ? formatEpisodeOrderLabel(
        nextAutoPlay.episode.episodeOrder,
        nextAutoPlay.episode.episodeOrderEnd
      )
    : null;
  const nextCutLabel = nextAutoPlay
    ? nextAutoPlay.cutKind === 'story'
      ? 'Story Only'
      : nextAutoPlay.episode.originalCut && nextAutoPlay.episode.fullCut?.isRemaster
        ? 'Remastered'
        : 'Full'
    : null;

  const showFinishedNext = isEpisodeDone && !autoPlay && Boolean(nextSameType);
  const nextSameTypeEpTag = nextSameType
    ? formatEpisodeOrderLabel(
        nextSameType.episode.episodeOrder,
        nextSameType.episode.episodeOrderEnd
      )
    : null;
  const nextSameTypeCutLabel = nextSameType
    ? getCutLabel(nextSameType.episode, nextSameType.cutKind)
    : null;

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel="Bedtime player controls"
      backdropClassName="fixed inset-0 z-40 flex items-end justify-center bg-[#040308]/75 backdrop-blur-sm"
      containerClassName="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-[#B6A5E0]/15 bg-[#100E1B] p-6 pb-8 shadow-2xl"
    >
      <div className="mx-auto mb-5 h-1.5 w-10 rounded-full bg-[#B6A5E0]/25" />

      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <ArtworkImage
            src={episode.artworkUrl}
            fallbackSrc={episode.fallbackArtwork || '/artwork/art_full.jpg'}
            alt={episode.displayTitle}
            loading="eager"
            className="h-14 w-14 shrink-0 rounded-xl bg-[#181428] object-cover"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#9D94B4]">
              <span>
                {episode.series} · {cutDisplayLabel}
              </span>
              {isPlayingOffline && (
                <span className="rounded-full border border-[#7FB3D5]/35 bg-[#7FB3D5]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#9CC8E4]">
                  Offline
                </span>
              )}
            </div>
            <h3 className="mt-0.5 truncate font-display text-lg font-semibold text-[#E4DFF0]">
              {episode.displayTitle}
            </h3>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close player drawer"
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <ChevronDown className="h-5 w-5" />
        </button>
      </div>

      {/* Scrubber */}
      <div className="mt-6 space-y-2">
        <input
          type="range"
          aria-label="Seek audio position"
          aria-valuetext={`${formatTimecode(currentTime)} of ${formatTimecode(duration)}`}
          min={0}
          max={Math.max(1, duration)}
          value={Math.min(currentTime, duration || 1)}
          onChange={(e) => onSeek(Number(e.target.value))}
          style={{
            background: `linear-gradient(to right, #A288D9 ${progressPercent}%, rgba(182,165,224,0.18) ${progressPercent}%)`,
          }}
          className="sleep-scrubber h-2 w-full rounded-full"
        />
        <div className="flex justify-between font-mono-nums text-xs text-[#9D94B4]">
          <span>{formatTimecode(currentTime)}</span>
          <span>-{formatTimecode(Math.max(0, duration - currentTime))}</span>
        </div>
      </div>

      {/* Primary Transport */}
      <div
        className={`mt-4 flex items-center justify-center ${
          showFinishedNext ? 'gap-4 sm:gap-6' : 'gap-6'
        }`}
      >
        <button
          type="button"
          onClick={() => onSkip(-15)}
          aria-label="Rewind 15 seconds"
          className="flex min-h-[48px] min-w-[48px] flex-col items-center justify-center rounded-xl text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <RotateCcw className="h-5 w-5" />
          <span className="mt-0.5 font-mono-nums text-[10px]">15s</span>
        </button>

        <button
          type="button"
          onClick={onTogglePlayPause}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-[#A288D9] text-[#090711] transition-colors hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
        >
          {isBuffering ? (
            <Loader2 className="h-6 w-6 animate-spin" />
          ) : isPlaying ? (
            <Pause className="h-6 w-6 fill-current" />
          ) : (
            <Play className="ml-0.5 h-6 w-6 fill-current" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSkip(30)}
          aria-label="Forward 30 seconds"
          className="flex min-h-[48px] min-w-[48px] flex-col items-center justify-center rounded-xl text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <RotateCw className="h-5 w-5" />
          <span className="mt-0.5 font-mono-nums text-[10px]">30s</span>
        </button>

        {showFinishedNext && nextSameType && (
          <button
            type="button"
            onClick={onPlayNextSameType}
            title={`Next (${nextSameTypeCutLabel}): ${nextSameType.episode.displayTitle}`}
            aria-label={`Play next ${nextSameTypeCutLabel} episode: ${nextSameType.episode.displayTitle}`}
            className={`flex min-h-[48px] min-w-[52px] flex-col items-center justify-center rounded-xl border px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
              nextSameType.cutKind === 'story'
                ? 'border-[#E3C578]/35 bg-[#E3C578]/12 text-[#E3C578] hover:border-[#E3C578]/60 hover:bg-[#E3C578]/20'
                : 'border-[#A288D9]/35 bg-[#A288D9]/14 text-[#E4DFF0] hover:border-[#A288D9]/60 hover:bg-[#A288D9]/24'
            }`}
          >
            <SkipForward className="h-5 w-5" aria-hidden="true" />
            <span className="mt-0.5 text-[10px] font-medium">Next</span>
          </button>
        )}
      </div>

      {showFinishedNext && nextSameType && (
        <p className="mt-2 truncate text-center text-[11px] text-[#9D94B4]">
          <span className="text-[#8C82A6]">Up next: </span>
          {nextSameTypeEpTag && (
            <span className="mr-1 font-mono-nums text-[#B8A3E3]">{nextSameTypeEpTag}</span>
          )}
          <span className="text-[#D3CCE3]">{nextSameType.episode.displayTitle}</span>
          <span className="text-[#8C82A6]"> · </span>
          <span
            className={nextSameType.cutKind === 'story' ? 'text-[#E3C578]' : 'text-[#B8A3E3]'}
          >
            {nextSameTypeCutLabel}
          </span>
        </p>
      )}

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
                aria-pressed={cutKind === 'full'}
                className={`min-h-[44px] rounded-lg px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
                aria-pressed={cutKind === 'story'}
                className={`min-h-[44px] rounded-lg px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  cutKind === 'story'
                    ? 'bg-[#E3C578] text-[#0B0914]'
                    : 'text-[#C9C1DC] hover:bg-[#19152B]'
                }`}
              >
                Story Only
                {episode.storyCut.durationLabel ? ` · ${episode.storyCut.durationLabel}` : ''}
              </button>
            )}
            {episode.originalCut && (
              <button
                type="button"
                onClick={() => onSwitchCut(episode, 'original')}
                aria-pressed={cutKind === 'original'}
                className={`min-h-[44px] rounded-lg px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  cutKind === 'original'
                    ? 'bg-[#C9C1DC] text-[#0B0914]'
                    : 'text-[#C9C1DC] hover:bg-[#19152B]'
                }`}
              >
                Original
                {episode.originalCut.durationLabel ? ` · ${episode.originalCut.durationLabel}` : ''}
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
                autoPlay && sleepTimerMode !== 'end' ? 'text-[#B8A3E3]' : 'text-[#8C82A6]'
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
                autoPlay ? 'translate-x-6 bg-[#090711]' : 'translate-x-1 bg-[#9D94B4]'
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
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[#A288D9]/30 bg-[#181428] px-2.5 text-xs font-medium text-[#E4DFF0] transition-colors hover:border-[#A288D9]/60 hover:bg-[#231D3A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
              aria-pressed={sleepTimerMode === opt.value}
              onClick={() => onChangeSleepTimer(opt.value)}
              className={`min-h-[40px] rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
          {PLAYBACK_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              aria-pressed={playbackRate === rate}
              onClick={() => onChangeRate(rate)}
              className={`min-h-[40px] rounded-lg font-mono-nums text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
        <p role="alert" className="mt-4 text-center text-xs text-[#E3C578]">
          {audioError}
        </p>
      )}
    </ModalDialog>
  );
}
