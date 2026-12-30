import { useEffect, useRef, useState } from 'react';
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
import { formatDurationLabel, formatTimecode, getCutLabel } from '../lib/format';
import { ArtworkImage } from './ArtworkImage';
import { BedtimePlayerSheet, type PlayerDrawerPanel } from './BedtimePlayerSheet';
import type { ModalDialogDragHandle } from './ModalDialog';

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
  const [initialDrawer, setInitialDrawer] = useState<PlayerDrawerPanel | null>(null);
  const dockCardRef = useRef<HTMLDivElement | null>(null);
  const sheetDragRef = useRef<ModalDialogDragHandle | null>(null);
  const suppressClickRef = useRef(false);

  const openSheet = (panel: PlayerDrawerPanel | null = null) => {
    if (suppressClickRef.current) return;
    setInitialDrawer(panel);
    setDrawerOpen(true);
  };

  const hasActiveTrack = Boolean(episode && cut);

  // Drag up directly from the mini-player bar to pull the full bedtime player sheet
  // smoothly 1:1 in both directions and snap to whichever state is closer on release.
  useEffect(() => {
    const el = dockCardRef.current;
    if (!el || !hasActiveTrack) return;

    let tracking = false;
    let engaged = false;
    let pointerMode: 'touch' | 'mouse' | null = null;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityY = 0;
    let suppressClickTimer: number | null = null;

    const resolveTargetElement = (target: EventTarget | null): Element | null => {
      if (!target || typeof target !== 'object') return null;
      if (typeof (target as { closest?: unknown }).closest === 'function') {
        return target as Element;
      }
      const parent =
        (target as { parentElement?: Element | null; parentNode?: Element | null }).parentElement ??
        (target as { parentNode?: Element | null }).parentNode ??
        null;
      return parent && typeof parent.closest === 'function' ? parent : null;
    };

    const shouldIgnoreTarget = (target: EventTarget | null): boolean => {
      const el = resolveTargetElement(target);
      return Boolean(el && el.closest('[data-no-drag]'));
    };

    const begin = (x: number, y: number, mode: 'touch' | 'mouse') => {
      tracking = true;
      engaged = false;
      pointerMode = mode;
      startX = x;
      startY = y;
      lastY = y;
      lastTime = performance.now();
      velocityY = 0;
    };

    const move = (x: number, y: number, preventDefault?: () => void) => {
      if (!tracking) return;
      const dx = x - startX;
      const dy = y - startY;

      if (!engaged) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          tracking = false;
          pointerMode = null;
          return;
        }
        if (dy < -8) {
          engaged = true;
          suppressClickRef.current = true;
          sheetDragRef.current?.beginOpenDrag();
        } else {
          return;
        }
      }

      preventDefault?.();
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocityY = (y - lastY) / dt;
      lastY = y;
      lastTime = now;

      sheetDragRef.current?.updateOpenDrag(dy);
    };

    const end = (fromCleanup = false) => {
      if (!tracking) return;
      const wasEngaged = engaged;
      const finalVel = velocityY;
      tracking = false;
      engaged = false;
      pointerMode = null;

      if (wasEngaged) {
        sheetDragRef.current?.endOpenDrag(finalVel);
        if (fromCleanup) {
          suppressClickRef.current = false;
        } else {
          if (suppressClickTimer !== null) {
            window.clearTimeout(suppressClickTimer);
          }
          suppressClickTimer = window.setTimeout(() => {
            suppressClickTimer = null;
            suppressClickRef.current = false;
          }, 0);
        }
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      if (shouldIgnoreTarget(e.target)) return;
      const t = e.touches[0];
      begin(t.clientX, t.clientY, 'touch');
    };

    const onTouchMove = (e: TouchEvent) => {
      if (pointerMode !== 'touch' || e.touches.length !== 1) return;
      const t = e.touches[0];
      move(t.clientX, t.clientY, () => e.preventDefault());
    };

    const onTouchEnd = () => {
      if (pointerMode !== 'touch') return;
      end();
    };

    const onMouseDown = (e: globalThis.MouseEvent) => {
      if (e.button !== 0) return;
      if (shouldIgnoreTarget(e.target)) return;
      begin(e.clientX, e.clientY, 'mouse');
    };

    const onMouseMove = (e: globalThis.MouseEvent) => {
      if (pointerMode !== 'mouse') return;
      move(e.clientX, e.clientY, () => e.preventDefault());
    };

    const onMouseUp = () => {
      if (pointerMode !== 'mouse') return;
      end();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    return () => {
      if (tracking) {
        end(true);
      }
      if (suppressClickTimer !== null) {
        window.clearTimeout(suppressClickTimer);
        suppressClickTimer = null;
      }
      suppressClickRef.current = false;
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [hasActiveTrack]);

  if (!episode || !cut) return null;

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const hasRemaster = Boolean(episode.originalCut && episode.fullCut?.isRemaster);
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

  const hasMultipleCuts =
    [episode.fullCut, episode.storyCut, episode.originalCut].filter(Boolean).length > 1;

  const showFinishedNext = isEpisodeDone && !autoPlay && Boolean(nextSameType);
  const nextSameTypeCutLabel = nextSameType
    ? getCutLabel(nextSameType.episode, nextSameType.cutKind)
    : null;

  const remainingSec = duration > 0 ? Math.max(0, duration - currentTime) : 0;
  const mobileTimeLabel =
    duration > 0
      ? currentTime > 5
        ? `${formatDurationLabel(remainingSec) || formatTimecode(remainingSec)} left`
        : formatDurationLabel(duration) || formatTimecode(duration)
      : formatTimecode(currentTime);

  const sleepActiveChipLabel =
    sleepTimerMode === 'end'
      ? 'End'
      : sleepRemainingSec !== null
        ? `${Math.max(1, Math.ceil(sleepRemainingSec / 60))}m`
        : sleepTimerMode !== 'off'
          ? `${sleepTimerMode}m`
          : null;

  return (
    <>
      <BedtimePlayerSheet
        isOpen={drawerOpen}
        initialDrawer={initialDrawer}
        dragHandleRef={sheetDragRef}
        onDragOpen={() => {
          setInitialDrawer(null);
          setDrawerOpen(true);
        }}
        onClose={() => {
          setDrawerOpen(false);
          setInitialDrawer(null);
        }}
        episode={episode}
        cutKind={cutKind}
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

      {/* Floating Calm Mini-Player Dock (drag up smoothly into full bedtime player) */}
      <aside
        aria-label="Audio player bar"
        className="vt-player-dock swm-dock-enter pointer-events-none fixed inset-x-0 bottom-0 z-30 px-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:px-6 sm:pb-3"
      >
        <div
          ref={dockCardRef}
          className="pointer-events-auto mx-auto max-w-4xl overflow-hidden rounded-2xl border border-[#B6A5E0]/16 bg-[#130F21]/95 shadow-2xl shadow-black/50 backdrop-blur-md"
        >
          <div className="h-[2px] w-full bg-[#1F1A33]">
            <div
              className="h-full transition-[width] duration-200"
              style={{ width: `${progressPercent}%`, backgroundColor: accentHex }}
            />
          </div>

          {audioError && !drawerOpen && (
            <div
              role="alert"
              className="border-b border-[#E3C578]/20 bg-[#1B1528] px-3 py-1 text-center text-[11px] text-[#E3C578]"
            >
              {audioError}
            </div>
          )}

          <div className="flex items-center justify-between gap-2.5 p-2.5 sm:gap-3 sm:px-3.5 sm:py-2.5">
            <button
              type="button"
              onClick={() => openSheet(null)}
              aria-label={`Open player controls for ${episode.displayTitle}${isPlayingOffline ? ' (playing offline)' : ''}`}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:gap-3"
            >
              <ArtworkImage
                src={episode.artworkUrl}
                fallbackSrc={episode.fallbackArtwork || '/artwork/default-cover.svg'}
                alt={episode.displayTitle}
                loading="eager"
                className="h-10 w-10 shrink-0 rounded-lg bg-[#181428] object-cover"
              />
              <span className="block min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-[#F0ECF8] sm:text-sm">
                  {episode.displayTitle}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#8C82A6] sm:text-xs">
                  {isPlayingOffline && (
                    <span
                      title="Playing from offline storage"
                      aria-hidden="true"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#7FB3D5]"
                    />
                  )}
                  <span style={{ color: accentHex }} className="shrink-0 font-medium">
                    {compactCutLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0 font-mono-nums sm:hidden">{mobileTimeLabel}</span>
                  <span className="hidden shrink-0 font-mono-nums sm:inline">
                    {formatTimecode(currentTime)} / {formatTimecode(duration)}
                  </span>
                </span>
              </span>
            </button>

            {/* Desktop Quick Cut Toggle */}
            {hasMultipleCuts && (
              <div
                data-no-drag="true"
                className="hidden shrink-0 items-center gap-0.5 rounded-lg border border-[#B6A5E0]/12 bg-[#07060D] p-0.5 lg:inline-flex"
              >
                {episode.fullCut && (
                  <button
                    type="button"
                    onClick={() => onSwitchCut(episode, 'full')}
                    aria-pressed={cutKind === 'full'}
                    className={`min-h-[32px] whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
                    className={`min-h-[32px] whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
                    className={`min-h-[32px] whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
            <div data-no-drag="true" className="flex shrink-0 items-center gap-1.5">
              {sleepActiveChipLabel && (
                <button
                  type="button"
                  onClick={() => openSheet('timer')}
                  aria-label={`Sleep timer active (${sleepActiveChipLabel}) — adjust sleep timer`}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-[#E3C578]/30 bg-[#E3C578]/12 px-2 font-mono-nums text-[11px] font-medium text-[#E3C578] transition-colors hover:bg-[#E3C578]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E3C578]"
                >
                  <Moon className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{sleepActiveChipLabel}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onSkip(-15)}
                aria-label="Rewind 15 seconds"
                className="hidden h-9 w-9 items-center justify-center rounded-lg text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
              >
                <RotateCcw className="h-4 w-4" />
              </button>

              {showFinishedNext && nextSameType && (
                <button
                  type="button"
                  onClick={onPlayNextSameType}
                  title={`Next (${nextSameTypeCutLabel}): ${nextSameType.episode.displayTitle}`}
                  aria-label={`Play next ${nextSameTypeCutLabel} episode: ${nextSameType.episode.displayTitle}`}
                  className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:text-xs ${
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
                onClick={onTogglePlayPause}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                style={{ backgroundColor: accentHex }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#090711] shadow-sm transition-transform hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ECE8F6]"
              >
                {isBuffering ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onSkip(30)}
                aria-label="Forward 30 seconds"
                className="hidden h-9 w-9 items-center justify-center rounded-lg text-[#C9C1DC] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
              >
                <RotateCw className="h-4 w-4" />
              </button>

              {!sleepActiveChipLabel && (
                <button
                  type="button"
                  onClick={() => openSheet('timer')}
                  aria-label="Open sleep timer"
                  className="hidden h-9 w-9 items-center justify-center rounded-lg text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
                >
                  <Moon className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => openSheet(null)}
                aria-label="Expand player"
                className="hidden h-9 w-9 items-center justify-center rounded-lg text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:flex"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
