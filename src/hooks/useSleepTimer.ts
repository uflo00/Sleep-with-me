import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { SleepTimerOption } from '../types/podcast';
import {
  SLEEP_MIN_FADE_VOLUME,
  evaluateSleepTimerClock,
  pauseSleepTimerClock,
  resumeSleepTimerClock,
  type SleepTimerClock,
} from '../lib/sleepTimer';

const TIMER_POLL_INTERVAL_MS = 500;

export function resolveSleepTimerPlaybackVolume(
  clock: SleepTimerClock | null,
  nowMs: number
): number {
  if (!clock) return 1;
  const activeClock =
    clock.playingSinceMs !== null ? clock : resumeSleepTimerClock(clock, nowMs);
  const snapshot = evaluateSleepTimerClock(activeClock, nowMs);
  return snapshot.expired ? SLEEP_MIN_FADE_VOLUME : snapshot.targetVolume;
}

/**
 * Manages the bedtime sleep timer with wall-clock accuracy and a gentle 15-second
 * fade-out on platforms that support programmatic volume. Evaluates on both interval
 * ticks and `<audio>` `timeupdate` events so locked screens on iOS/Android still pause
 * reliably even when background `setInterval` timers are throttled.
 */
export function useSleepTimer(
  audioRef: RefObject<HTMLAudioElement | null>,
  isPlayingRef: RefObject<boolean>
) {
  const [sleepTimerMode, setSleepTimerMode] = useState<SleepTimerOption>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  const sleepTimerModeRef = useRef<SleepTimerOption>(sleepTimerMode);
  sleepTimerModeRef.current = sleepTimerMode;

  const clockRef = useRef<SleepTimerClock | null>(null);
  const lastReportedSecRef = useRef<number | null>(null);

  const evaluateNow = useCallback(() => {
    const clock = clockRef.current;
    if (!clock) return;

    const snapshot = evaluateSleepTimerClock(clock, Date.now());
    const audio = audioRef.current;

    if (snapshot.expired) {
      clockRef.current = null;
      lastReportedSecRef.current = null;
      if (audio) {
        audio.pause();
        audio.volume = 1;
      }
      setSleepRemainingSec(null);
      setSleepTimerMode('off');
      return;
    }

    if (audio && clock.playingSinceMs !== null) {
      if (Math.abs(audio.volume - snapshot.targetVolume) > 0.005) {
        audio.volume = snapshot.targetVolume;
      }
    }

    if (lastReportedSecRef.current !== snapshot.remainingSec) {
      lastReportedSecRef.current = snapshot.remainingSec;
      setSleepRemainingSec(snapshot.remainingSec);
    }
  }, [audioRef]);

  const getTargetPlaybackVolume = useCallback(
    () => resolveSleepTimerPlaybackVolume(clockRef.current, Date.now()),
    []
  );

  const handleAudioPlay = useCallback(() => {
    if (!clockRef.current) return;
    clockRef.current = resumeSleepTimerClock(clockRef.current, Date.now());
    evaluateNow();
  }, [evaluateNow]);

  const handleAudioPause = useCallback(() => {
    if (!clockRef.current) return;
    clockRef.current = pauseSleepTimerClock(clockRef.current, Date.now());
    evaluateNow();
  }, [evaluateNow]);

  useEffect(() => {
    if (sleepTimerMode === 'off') {
      clockRef.current = null;
      lastReportedSecRef.current = null;
      setSleepRemainingSec(null);
      if (audioRef.current) audioRef.current.volume = 1;
      return;
    }

    if (sleepTimerMode === 'end') {
      clockRef.current = null;
      lastReportedSecRef.current = null;
      setSleepRemainingSec(null);
      if (audioRef.current) audioRef.current.volume = 1;
      return;
    }

    const totalMs = sleepTimerMode * 60 * 1000;
    const now = Date.now();
    const audio = audioRef.current;
    if (audio) audio.volume = 1;
    const currentlyPlaying = Boolean(
      isPlayingRef.current || (audio && !audio.paused && !audio.ended)
    );

    clockRef.current = {
      bankedRemainingMs: totalMs,
      playingSinceMs: currentlyPlaying ? now : null,
    };
    const initialSec = Math.ceil(totalMs / 1000);
    lastReportedSecRef.current = initialSec;
    setSleepRemainingSec(initialSec);

    const interval = window.setInterval(evaluateNow, TIMER_POLL_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        evaluateNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [audioRef, evaluateNow, isPlayingRef, sleepTimerMode]);

  return {
    sleepTimerMode,
    sleepTimerModeRef,
    setSleepTimerMode,
    sleepRemainingSec,
    setSleepRemainingSec,
    evaluateSleepTimer: evaluateNow,
    getTargetPlaybackVolume,
    handleAudioPlay,
    handleAudioPause,
  };
}
