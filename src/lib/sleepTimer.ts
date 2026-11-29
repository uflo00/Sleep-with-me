export const SLEEP_FADE_WINDOW_SEC = 15;
export const SLEEP_MIN_FADE_VOLUME = 0.05;

export interface SleepTimerClock {
  bankedRemainingMs: number;
  playingSinceMs: number | null;
}

export interface SleepTimerSnapshot {
  remainingMs: number;
  remainingSec: number;
  expired: boolean;
  targetVolume: number;
}

/**
 * Computes the remaining sleep timer duration and fade-out volume using wall-clock
 * timestamps rather than counting interval ticks, so throttled/locked mobile screens
 * (iOS Safari, Android Doze, background tabs) still pause accurately on time.
 */
export function evaluateSleepTimerClock(
  clock: SleepTimerClock,
  nowMs: number
): SleepTimerSnapshot {
  const elapsedMs =
    clock.playingSinceMs !== null ? Math.max(0, nowMs - clock.playingSinceMs) : 0;
  const remainingMs = Math.max(0, clock.bankedRemainingMs - elapsedMs);
  const expired = remainingMs <= 0;
  const remainingSec = expired ? 0 : Math.ceil(remainingMs / 1000);

  if (expired) {
    return {
      remainingMs: 0,
      remainingSec: 0,
      expired: true,
      targetVolume: 1,
    };
  }

  const exactRemainingSec = remainingMs / 1000;
  const targetVolume =
    clock.playingSinceMs !== null && exactRemainingSec <= SLEEP_FADE_WINDOW_SEC
      ? Math.max(SLEEP_MIN_FADE_VOLUME, exactRemainingSec / SLEEP_FADE_WINDOW_SEC)
      : 1;

  return {
    remainingMs,
    remainingSec,
    expired: false,
    targetVolume,
  };
}

export function pauseSleepTimerClock(
  clock: SleepTimerClock,
  nowMs: number
): SleepTimerClock {
  if (clock.playingSinceMs === null) return clock;
  const elapsedMs = Math.max(0, nowMs - clock.playingSinceMs);
  return {
    bankedRemainingMs: Math.max(0, clock.bankedRemainingMs - elapsedMs),
    playingSinceMs: null,
  };
}

export function resumeSleepTimerClock(
  clock: SleepTimerClock,
  nowMs: number
): SleepTimerClock {
  if (clock.playingSinceMs !== null || clock.bankedRemainingMs <= 0) return clock;
  return {
    bankedRemainingMs: clock.bankedRemainingMs,
    playingSinceMs: nowMs,
  };
}
