import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  type TouchEvent,
} from 'react';
import {
  ChevronDown,
  Gauge,
  Layers,
  ListVideo,
  Loader2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
} from 'lucide-react';
import type { CutKind, SleepTimerOption, UnifiedEpisode } from '../types/podcast';
import type { AutoPlayCandidate } from '../lib/autoPlay';
import {
  formatCompactSeasonEpisodeLabel,
  formatTimecode,
  getCutLabel,
} from '../lib/format';
import { ArtworkImage } from './ArtworkImage';
import { Collapsible } from './Collapsible';
import { ModalDialog, type ModalDialogDragHandle } from './ModalDialog';

export type PlayerDrawerPanel = 'timer' | 'speed' | 'cut' | 'queue';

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
  initialDrawer?: PlayerDrawerPanel | null;
  onClose: () => void;
  onDragOpen?: () => void;
  dragHandleRef?: RefObject<ModalDialogDragHandle | null>;
  episode: UnifiedEpisode;
  cutKind: CutKind;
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
  initialDrawer = null,
  onClose,
  onDragOpen,
  dragHandleRef,
  episode,
  cutKind,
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
  const [activeDrawer, setActiveDrawer] = useState<PlayerDrawerPanel | null>(initialDrawer);
  const [renderedDrawer, setRenderedDrawer] = useState<PlayerDrawerPanel | null>(initialDrawer);

  // Buffer pointer/touch scrubber drags locally so dragging stays 60fps without
  // writing to localStorage or thrashing audio.currentTime on every pixel move.
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number | null>(null);
  const isPointerScrubbingRef = useRef(false);
  const scrubPreviewRef = useRef<number | null>(null);
  const removeWindowScrubListenersRef = useRef<(() => void) | null>(null);
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  const clearWindowScrubListeners = useCallback(() => {
    if (removeWindowScrubListenersRef.current) {
      removeWindowScrubListenersRef.current();
      removeWindowScrubListenersRef.current = null;
    }
  }, []);

  const cancelScrub = useCallback(() => {
    clearWindowScrubListeners();
    isPointerScrubbingRef.current = false;
    scrubPreviewRef.current = null;
    setScrubPreviewSec(null);
  }, [clearWindowScrubListeners]);

  const commitScrub = useCallback(() => {
    clearWindowScrubListeners();
    const wasScrubbing = isPointerScrubbingRef.current;
    const pendingSec = scrubPreviewRef.current;
    isPointerScrubbingRef.current = false;
    scrubPreviewRef.current = null;
    setScrubPreviewSec(null);
    if (wasScrubbing && pendingSec !== null && Number.isFinite(pendingSec)) {
      onSeekRef.current(pendingSec);
    }
  }, [clearWindowScrubListeners]);

  const startPointerScrub = useCallback(
    (
      e?:
        | PointerEvent<HTMLInputElement>
        | MouseEvent<HTMLInputElement>
        | TouchEvent<HTMLInputElement>
    ) => {
      if (e && 'button' in e && typeof e.button === 'number' && e.button !== 0) {
        return;
      }
      if (isPointerScrubbingRef.current) return;
      isPointerScrubbingRef.current = true;
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const handleRelease = () => commitScrub();
        window.addEventListener('pointerup', handleRelease);
        window.addEventListener('pointercancel', handleRelease);
        window.addEventListener('mouseup', handleRelease);
        window.addEventListener('touchend', handleRelease);
        window.addEventListener('touchcancel', handleRelease);
        removeWindowScrubListenersRef.current = () => {
          window.removeEventListener('pointerup', handleRelease);
          window.removeEventListener('pointercancel', handleRelease);
          window.removeEventListener('mouseup', handleRelease);
          window.removeEventListener('touchend', handleRelease);
          window.removeEventListener('touchcancel', handleRelease);
        };
      }
    },
    [commitScrub]
  );

  const handleScrubChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const nextSec = Number(e.target.value);
      if (!Number.isFinite(nextSec)) return;
      if (isPointerScrubbingRef.current) {
        scrubPreviewRef.current = nextSec;
        setScrubPreviewSec(nextSec);
      } else {
        scrubPreviewRef.current = null;
        setScrubPreviewSec(null);
        onSeekRef.current(nextSec);
      }
    },
    []
  );

  useEffect(() => {
    cancelScrub();
  }, [episode.id, cutKind, isOpen, cancelScrub]);

  useEffect(() => {
    return () => {
      clearWindowScrubListeners();
    };
  }, [clearWindowScrubListeners]);

  useEffect(() => {
    if (isOpen) {
      setActiveDrawer(initialDrawer);
      if (initialDrawer) setRenderedDrawer(initialDrawer);
    } else {
      setActiveDrawer(null);
    }
  }, [isOpen, initialDrawer]);

  const toggleDrawer = (panel: PlayerDrawerPanel) => {
    setActiveDrawer((cur) => {
      const next = cur === panel ? null : panel;
      if (next) setRenderedDrawer(next);
      return next;
    });
  };

  const epSeasonTag = formatCompactSeasonEpisodeLabel(
    episode.season,
    episode.episodeOrder,
    episode.episodeOrderEnd
  );

  const nextEpTag = nextAutoPlay
    ? formatCompactSeasonEpisodeLabel(
        nextAutoPlay.episode.season,
        nextAutoPlay.episode.episodeOrder,
        nextAutoPlay.episode.episodeOrderEnd
      )
    : null;
  const nextCutLabel = nextAutoPlay
    ? getCutLabel(nextAutoPlay.episode, nextAutoPlay.cutKind)
    : null;

  const showFinishedNext = isEpisodeDone && !autoPlay && Boolean(nextSameType);
  const nextSameTypeEpTag = nextSameType
    ? formatCompactSeasonEpisodeLabel(
        nextSameType.episode.season,
        nextSameType.episode.episodeOrder,
        nextSameType.episode.episodeOrderEnd
      )
    : null;
  const nextSameTypeCutLabel = nextSameType
    ? getCutLabel(nextSameType.episode, nextSameType.cutKind)
    : null;

  const accentHex =
    cutKind === 'story' ? '#E3C578' : cutKind === 'original' ? '#C9C1DC' : '#A288D9';

  const compactCutLabel =
    cutKind === 'story'
      ? episode.storyCut?.isSynthetic
        ? 'Story ✨'
        : 'Story'
      : cutKind === 'original'
        ? 'Original'
        : hasRemaster
          ? 'Remaster'
          : 'Full';

  const sleepToolbarLabel =
    sleepTimerMode === 'off'
      ? 'Sleep'
      : sleepTimerMode === 'end'
        ? 'End'
        : sleepRemainingSec !== null
          ? `${Math.max(1, Math.ceil(sleepRemainingSec / 60))}m`
          : `${sleepTimerMode}m`;

  const visibleDrawer = activeDrawer === 'cut' && !hasMultipleCuts ? null : activeDrawer;

  const displayTime = scrubPreviewSec ?? currentTime;
  const maxDuration = Math.max(1, duration);
  const clampedDisplayTime = Math.min(Math.max(0, displayTime), maxDuration);
  const displayProgressPercent =
    scrubPreviewSec !== null
      ? duration > 0
        ? Math.max(0, Math.min(100, (scrubPreviewSec / duration) * 100))
        : 0
      : progressPercent;

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      onDragOpen={onDragOpen}
      dragHandleRef={dragHandleRef}
      keepMounted={true}
      variant="sheet"
      draggable={true}
      ariaLabel="Bedtime player controls"
      containerClassName="max-h-[94dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-[#B6A5E0]/15 bg-[#0E0B18] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:px-6 sm:pt-4 sm:pb-6"
    >
      {/* Top Bar / Drag Handle */}
      <div className="cursor-grab select-none active:cursor-grabbing">
        <div className="mx-auto mb-2.5 h-1.5 w-11 rounded-full bg-[#B6A5E0]/30 sm:hidden" />
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-[#8C82A6]">Now Playing</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close player drawer"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[#9D94B4] transition-colors hover:bg-[#1B162D] hover:text-[#ECE8F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
          >
            <ChevronDown className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Centered Hero Cover & Title */}
      <div className="mt-3 flex flex-col items-center text-center">
        <div className="relative h-44 w-44 overflow-hidden rounded-2xl border border-[#B6A5E0]/18 bg-[#181428] shadow-2xl shadow-[#A288D9]/15 sm:h-52 sm:w-52">
          <ArtworkImage
            src={episode.artworkUrl}
            fallbackSrc={episode.fallbackArtwork || '/artwork/default-cover.svg'}
            alt={episode.displayTitle}
            loading="eager"
            className="h-full w-full object-cover"
          />
          {isPlayingOffline && (
            <span className="pointer-events-none absolute bottom-2 left-2 rounded-md border border-[#7FB3D5]/35 bg-[#090711]/85 px-1.5 py-0.5 text-[10px] font-medium text-[#9CC8E4] backdrop-blur-sm">
              Offline
            </span>
          )}
        </div>

        <p className="mt-4 max-w-full truncate text-xs text-[#B8A3E3]">
          {episode.series}
          {epSeasonTag ? <span className="font-mono-nums text-[#8C82A6]"> · {epSeasonTag}</span> : null}
        </p>
        <h3 className="mt-0.5 line-clamp-2 font-display text-lg font-semibold leading-snug text-[#F4F0FC] sm:text-xl">
          {episode.displayTitle}
        </h3>
      </div>

      {/* Scrubber */}
      <div className="mt-5 space-y-1.5">
        <input
          type="range"
          aria-label="Seek audio position"
          aria-valuetext={`${formatTimecode(displayTime)} of ${formatTimecode(duration)}`}
          min={0}
          max={maxDuration}
          value={clampedDisplayTime}
          onPointerDown={startPointerScrub}
          onMouseDown={startPointerScrub}
          onTouchStart={startPointerScrub}
          onChange={handleScrubChange}
          onPointerUp={commitScrub}
          onPointerCancel={commitScrub}
          onMouseUp={commitScrub}
          onTouchEnd={commitScrub}
          onTouchCancel={commitScrub}
          onBlur={commitScrub}
          style={{
            background: `linear-gradient(to right, ${accentHex} ${displayProgressPercent}%, rgba(182,165,224,0.16) ${displayProgressPercent}%)`,
          }}
          className="sleep-scrubber h-1.5 w-full rounded-full"
        />
        <div className="flex justify-between font-mono-nums text-[11px] text-[#8C82A6]">
          <span>{formatTimecode(displayTime)}</span>
          <span>-{formatTimecode(Math.max(0, duration - displayTime))}</span>
        </div>
      </div>

      {/* Generous Centered Primary Transport */}
      <div
        className={`mt-4 flex items-center justify-center ${
          showFinishedNext ? 'gap-5 sm:gap-6' : 'gap-7'
        }`}
      >
        <button
          type="button"
          onClick={() => onSkip(-15)}
          aria-label="Rewind 15 seconds"
          className="flex h-12 w-12 flex-col items-center justify-center rounded-xl text-[#C9C1DC] transition-colors hover:bg-[#1B162D] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <RotateCcw className="h-5 w-5" />
          <span className="mt-0.5 font-mono-nums text-[10px] text-[#8C82A6]">15</span>
        </button>

        <button
          type="button"
          onClick={onTogglePlayPause}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          style={{ backgroundColor: accentHex }}
          className="flex h-16 w-16 items-center justify-center rounded-full text-[#090711] shadow-lg transition-transform hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ECE8F6]"
        >
          {isBuffering ? (
            <Loader2 className="h-7 w-7 animate-spin" />
          ) : isPlaying ? (
            <Pause className="h-7 w-7 fill-current" />
          ) : (
            <Play className="ml-0.5 h-7 w-7 fill-current" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSkip(30)}
          aria-label="Forward 30 seconds"
          className="flex h-12 w-12 flex-col items-center justify-center rounded-xl text-[#C9C1DC] transition-colors hover:bg-[#1B162D] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <RotateCw className="h-5 w-5" />
          <span className="mt-0.5 font-mono-nums text-[10px] text-[#8C82A6]">30</span>
        </button>

        {showFinishedNext && nextSameType && (
          <button
            type="button"
            onClick={onPlayNextSameType}
            title={`Next (${nextSameTypeCutLabel}): ${nextSameType.episode.displayTitle}`}
            aria-label={`Play next ${nextSameTypeCutLabel} episode: ${nextSameType.episode.displayTitle}`}
            className={`flex h-12 min-w-[52px] flex-col items-center justify-center rounded-xl border px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
              nextSameType.cutKind === 'story'
                ? 'border-[#E3C578]/35 bg-[#E3C578]/12 text-[#E3C578] hover:border-[#E3C578]/60 hover:bg-[#E3C578]/20'
                : 'border-[#A288D9]/35 bg-[#A288D9]/14 text-[#ECE8F6] hover:border-[#A288D9]/60 hover:bg-[#A288D9]/24'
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
        </p>
      )}

      {audioError && (
        <p role="alert" className="mt-3 text-center text-xs text-[#E3C578]">
          {audioError}
        </p>
      )}

      {/* Smoothly Collapsible Active Inline Drawer (at most 1 open at a time) */}
      <Collapsible isOpen={visibleDrawer !== null}>
        <div className="pt-5">
          {renderedDrawer === 'timer' && (
            <div className="space-y-2 rounded-xl border border-[#B6A5E0]/12 bg-[#090711] p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#9D94B4]">Sleep Timer · gentle 15s fade</span>
                {sleepRemainingSec !== null && (
                  <span className="font-mono-nums text-[#E3C578]">
                    {formatTimecode(sleepRemainingSec)} left
                  </span>
                )}
              </div>
              <div className="grid grid-cols-6 gap-1">
                {TIMER_OPTIONS.map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    aria-pressed={sleepTimerMode === opt.value}
                    onClick={() => onChangeSleepTimer(opt.value)}
                    className={`min-h-[36px] rounded-lg text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      sleepTimerMode === opt.value
                        ? 'bg-[#E3C578]/20 text-[#E3C578]'
                        : 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#ECE8F6]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {renderedDrawer === 'speed' && (
            <div className="space-y-2 rounded-xl border border-[#B6A5E0]/12 bg-[#090711] p-3">
              <span className="block text-[11px] text-[#9D94B4]">Playback Speed</span>
              <div className="grid grid-cols-5 gap-1">
                {PLAYBACK_RATES.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    aria-pressed={playbackRate === rate}
                    onClick={() => onChangeRate(rate)}
                    className={`min-h-[36px] rounded-lg font-mono-nums text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      playbackRate === rate
                        ? 'bg-[#A288D9]/25 text-[#ECE8F6]'
                        : 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#ECE8F6]'
                    }`}
                  >
                    {rate}×
                  </button>
                ))}
              </div>
            </div>
          )}

          {renderedDrawer === 'cut' && hasMultipleCuts && (
            <div className="space-y-2 rounded-xl border border-[#B6A5E0]/12 bg-[#090711] p-3">
              <span className="block text-[11px] text-[#9D94B4]">Episode Version</span>
              <div
                className={`grid gap-1.5 ${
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
                    className={`min-h-[38px] rounded-lg px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      cutKind === 'full'
                        ? 'bg-[#A288D9] text-[#090711]'
                        : 'bg-[#141022] text-[#C9C1DC] hover:bg-[#1C1730]'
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
                    className={`min-h-[38px] rounded-lg px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      cutKind === 'story'
                        ? 'bg-[#E3C578] text-[#0B0914]'
                        : 'bg-[#141022] text-[#C9C1DC] hover:bg-[#1C1730]'
                    }`}
                  >
                    {episode.storyCut.isSynthetic ? 'Story ✨' : 'Story'}
                    {episode.storyCut.durationLabel ? ` · ${episode.storyCut.durationLabel}` : ''}
                  </button>
                )}
                {episode.originalCut && (
                  <button
                    type="button"
                    onClick={() => onSwitchCut(episode, 'original')}
                    aria-pressed={cutKind === 'original'}
                    className={`min-h-[38px] rounded-lg px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                      cutKind === 'original'
                        ? 'bg-[#C9C1DC] text-[#0B0914]'
                        : 'bg-[#141022] text-[#C9C1DC] hover:bg-[#1C1730]'
                    }`}
                  >
                    Original
                    {episode.originalCut.durationLabel ? ` · ${episode.originalCut.durationLabel}` : ''}
                  </button>
                )}
              </div>
            </div>
          )}

          {renderedDrawer === 'queue' && (
            <div className="space-y-2.5 rounded-xl border border-[#B6A5E0]/12 bg-[#090711] p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#ECE8F6]">Auto Play</p>
                  <p className="mt-0.5 truncate text-[11px] text-[#8C82A6]">
                    {!autoPlay
                      ? 'Stops after this episode'
                      : sleepTimerMode === 'end'
                        ? 'Paused by Sleep Timer (End of episode)'
                        : nextAutoPlay
                          ? `${nextAutoPlay.contextLabel} · ${nextCutLabel}`
                          : `End of ${episode.series}`}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPlay}
                  aria-label="Toggle Auto Play"
                  onClick={onToggleAutoPlay}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                    autoPlay
                      ? 'border-[#A288D9] bg-[#A288D9]'
                      : 'border-[#B6A5E0]/20 bg-[#19152B]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                      autoPlay ? 'translate-x-5.5 bg-[#090711]' : 'translate-x-1 bg-[#9D94B4]'
                    }`}
                  />
                </button>
              </div>

              {autoPlay && nextAutoPlay && sleepTimerMode !== 'end' && (
                <div className="flex items-center justify-between gap-2.5 border-t border-[#B6A5E0]/10 pt-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-ink-subtle">
                      Up Next{nextEpTag ? ` · ${nextEpTag}` : ''}
                    </p>
                    <p className="mt-0.5 truncate text-xs font-medium text-[#DFD8F0]">
                      {nextAutoPlay.episode.displayTitle}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onPlayNext}
                    aria-label={`Play next episode: ${nextAutoPlay.episode.displayTitle}`}
                    className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-[#A288D9]/30 bg-[#171326] px-2.5 text-[11px] font-medium text-[#ECE8F6] transition-colors hover:border-[#A288D9]/60 hover:bg-[#221C38] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    <span>Play</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </Collapsible>

      {/* Quiet Bottom Toolbar (triggers 1 inline drawer at a time) */}
      <div
        className={`mt-5 grid gap-1 border-t border-[#B6A5E0]/10 pt-3 ${
          hasMultipleCuts ? 'grid-cols-4' : 'grid-cols-3'
        }`}
      >
        <button
          type="button"
          onClick={() => toggleDrawer('timer')}
          aria-expanded={visibleDrawer === 'timer'}
          aria-label="Sleep timer options"
          className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
            visibleDrawer === 'timer' || sleepTimerMode !== 'off'
              ? 'bg-[#E3C578]/12 text-[#E3C578]'
              : 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#ECE8F6]'
          }`}
        >
          <Moon className="h-4 w-4" aria-hidden="true" />
          <span className="font-mono-nums">{sleepToolbarLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => toggleDrawer('speed')}
          aria-expanded={visibleDrawer === 'speed'}
          aria-label="Playback speed options"
          className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
            visibleDrawer === 'speed' || playbackRate !== 1.0
              ? 'bg-[#A288D9]/15 text-[#ECE8F6]'
              : 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#ECE8F6]'
          }`}
        >
          <Gauge className="h-4 w-4" aria-hidden="true" />
          <span className="font-mono-nums">{playbackRate}×</span>
        </button>

        {hasMultipleCuts && (
          <button
            type="button"
            onClick={() => toggleDrawer('cut')}
            aria-expanded={visibleDrawer === 'cut'}
            aria-label="Switch episode version"
            className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
              visibleDrawer === 'cut'
                ? 'bg-[#A288D9]/15 text-[#ECE8F6]'
                : cutKind === 'story'
                  ? 'text-[#E3C578] hover:bg-[#19152B]'
                  : 'text-[#B8A3E3] hover:bg-[#19152B]'
            }`}
          >
            <Layers className="h-4 w-4" aria-hidden="true" />
            <span className="truncate max-w-full px-1">{compactCutLabel}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => toggleDrawer('queue')}
          aria-expanded={visibleDrawer === 'queue'}
          aria-label="Auto play and up next"
          className={`relative flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
            visibleDrawer === 'queue'
              ? 'bg-[#A288D9]/15 text-[#ECE8F6]'
              : 'text-[#9D94B4] hover:bg-[#19152B] hover:text-[#ECE8F6]'
          }`}
        >
          <span className="relative">
            <ListVideo className="h-4 w-4" aria-hidden="true" />
            {autoPlay && sleepTimerMode !== 'end' && (
              <span
                aria-hidden="true"
                className="absolute -right-1.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[#A288D9]"
              />
            )}
          </span>
          <span>Up Next</span>
        </button>
      </div>
    </ModalDialog>
  );
}
