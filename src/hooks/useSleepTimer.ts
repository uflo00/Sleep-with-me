import { useEffect, useRef, useState, type RefObject } from 'react';
import type { SleepTimerOption } from '../types/podcast';

const FADE_WINDOW_SEC = 15;
const MIN_FADE_VOLUME = 0.05;

/**
 * Manages the bedtime sleep timer with a gentle 15-second fade-out while playing.
 * Side effects (volume fade & pause) run cleanly outside React state updaters.
 */
export function useSleepTimer(
  audioRef: RefObject<HTMLAudioElement | null>,
  isPlayingRef: RefObject<boolean>
) {
  const [sleepTimerMode, setSleepTimerMode] = useState<SleepTimerOption>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  const sleepTimerModeRef = useRef<SleepTimerOption>(sleepTimerMode);
  sleepTimerModeRef.current = sleepTimerMode;

  useEffect(() => {
    if (sleepTimerMode === 'off') {
      setSleepRemainingSec(null);
      if (audioRef.current) audioRef.current.volume = 1;
      return;
    }

    if (sleepTimerMode === 'end') {
      setSleepRemainingSec(null);
      return;
    }

    let remaining = sleepTimerMode * 60;
    setSleepRemainingSec(remaining);

    const interval = window.setInterval(() => {
      if (!isPlayingRef.current) return; // count down only while listening

      remaining -= 1;
      const audio = audioRef.current;

      if (remaining <= 0) {
        if (audio) {
          audio.pause();
          audio.volume = 1;
        }
        setSleepRemainingSec(null);
        setSleepTimerMode('off');
        return;
      }

      if (audio) {
        if (remaining <= FADE_WINDOW_SEC) {
          audio.volume = Math.max(MIN_FADE_VOLUME, remaining / FADE_WINDOW_SEC);
        } else if (audio.volume !== 1) {
          audio.volume = 1;
        }
      }

      setSleepRemainingSec(remaining);
    }, 1000);

    return () => window.clearInterval(interval);
  }, [audioRef, isPlayingRef, sleepTimerMode]);

  return {
    sleepTimerMode,
    sleepTimerModeRef,
    setSleepTimerMode,
    sleepRemainingSec,
    setSleepRemainingSec,
  };
}
