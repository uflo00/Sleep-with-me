import { useCallback, useRef, useState } from 'react';
import type { CutKind, ProgressEntry } from '../types/podcast';
import type { AutoPlaySource } from '../lib/autoPlay';
import {
  computeUpdatedProgressEntry,
  getProgressKey,
  makeSeriesScopeKey,
} from '../lib/episodeProgress';
import { makeContinueDismissToken } from '../lib/continueSeries';

export const STORAGE_PROGRESS_KEY = 'swm_progress_v1';
export const STORAGE_LIKED_SERIES_KEY = 'swm_liked_series_v1';
export const STORAGE_LAST_KEY = 'swm_last_played_v1';
export const STORAGE_RATE_KEY = 'swm_playback_rate_v1';
export const STORAGE_DISMISSED_UP_NEXT_KEY = 'swm_dismissed_up_next_v1';
export const STORAGE_AUTOPLAY_KEY = 'swm_autoplay_v1';

const MIN_PLAYBACK_RATE = 0.5;
const MAX_PLAYBACK_RATE = 2.0;

export interface LastPlayedSaved {
  episodeId: string;
  cutKind: CutKind;
  source?: AutoPlaySource;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidCutKind(value: unknown): value is CutKind {
  return value === 'full' || value === 'story' || value === 'original';
}

function safeWriteStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

function safeRemoveStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function readLastPlayed(): LastPlayedSaved | null {
  try {
    const raw = localStorage.getItem(STORAGE_LAST_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return null;
    if (typeof parsed.episodeId !== 'string' || !parsed.episodeId) return null;
    return {
      episodeId: parsed.episodeId,
      cutKind: isValidCutKind(parsed.cutKind) ? parsed.cutKind : 'full',
      source: parsed.source === 'recent' ? 'recent' : 'series',
    };
  } catch {
    return null;
  }
}

export function writeLastPlayed(saved: LastPlayedSaved): void {
  safeWriteStorage(STORAGE_LAST_KEY, saved);
}

export function clearLastPlayed(): void {
  safeRemoveStorage(STORAGE_LAST_KEY);
}

export function readProgressMap(): Record<string, ProgressEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_PROGRESS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return {};
    const sanitized: Record<string, ProgressEntry> = {};
    for (const [key, entry] of Object.entries(parsed)) {
      if (!isPlainRecord(entry)) continue;
      if (typeof entry.positionSec !== 'number' || !Number.isFinite(entry.positionSec)) continue;
      if (typeof entry.durationSec !== 'number' || !Number.isFinite(entry.durationSec)) continue;
      if (typeof entry.updatedAt !== 'number' || !Number.isFinite(entry.updatedAt)) continue;
      sanitized[key] = {
        positionSec: Math.max(0, entry.positionSec),
        durationSec: Math.max(0, entry.durationSec),
        updatedAt: entry.updatedAt,
        completed: Boolean(entry.completed),
        ...(typeof entry.playCount === 'number' && Number.isFinite(entry.playCount)
          ? { playCount: entry.playCount }
          : {}),
        ...(typeof entry.lastCompletedAt === 'number' && Number.isFinite(entry.lastCompletedAt)
          ? { lastCompletedAt: entry.lastCompletedAt }
          : {}),
      };
    }
    return sanitized;
  } catch {
    return {};
  }
}

function readNumberRecord(key: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function readStringRecord(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function readPlaybackRate(): number {
  try {
    const raw = localStorage.getItem(STORAGE_RATE_KEY);
    if (!raw) return 1;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'number' &&
      Number.isFinite(parsed) &&
      parsed >= MIN_PLAYBACK_RATE &&
      parsed <= MAX_PLAYBACK_RATE
    ) {
      return parsed;
    }
    return 1;
  } catch {
    return 1;
  }
}

function readAutoPlay(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_AUTOPLAY_KEY);
    return raw ? JSON.parse(raw) === true : false;
  } catch {
    return false;
  }
}

export function usePlayerLibrary() {
  const [progressMap, setProgressMap] = useState<Record<string, ProgressEntry>>(readProgressMap);
  const [likedSeries, setLikedSeries] = useState<Record<string, number>>(() =>
    readNumberRecord(STORAGE_LIKED_SERIES_KEY)
  );
  const [dismissedUpNext, setDismissedUpNext] = useState<Record<string, string>>(() =>
    readStringRecord(STORAGE_DISMISSED_UP_NEXT_KEY)
  );
  const [autoPlay, setAutoPlayState] = useState<boolean>(readAutoPlay);
  const [playbackRate, setPlaybackRateState] = useState<number>(readPlaybackRate);

  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;

  const setPlaybackRate = useCallback((rate: number) => {
    const clamped = Number.isFinite(rate)
      ? Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, rate))
      : 1;
    setPlaybackRateState(clamped);
    safeWriteStorage(STORAGE_RATE_KEY, clamped);
  }, []);

  const toggleAutoPlay = useCallback(() => {
    setAutoPlayState((prev) => {
      const next = !prev;
      safeWriteStorage(STORAGE_AUTOPLAY_KEY, next);
      return next;
    });
  }, []);

  const persistProgress = useCallback(
    (
      epId: string,
      cut: CutKind,
      pos: number,
      dur: number,
      completed = false,
      forceIncrement = false
    ) => {
      if (!epId || !Number.isFinite(pos)) return;
      const key = getProgressKey(epId, cut);
      setProgressMap((prev) => {
        const next: Record<string, ProgressEntry> = {
          ...prev,
          [key]: computeUpdatedProgressEntry(prev[key], pos, dur, {
            completed,
            forceIncrement,
          }),
        };
        safeWriteStorage(STORAGE_PROGRESS_KEY, next);
        return next;
      });
    },
    []
  );

  /**
   * Synchronously flushes current progress directly to localStorage on `pagehide` / `visibilitychange`
   * (crucial on mobile Safari when users lock their screen at bedtime) and mirrors into state.
   */
  const flushProgressSnapshot = useCallback((epId: string, cut: CutKind, pos: number, dur: number) => {
    if (!epId || !Number.isFinite(pos) || pos <= 0) return;
    const key = getProgressKey(epId, cut);
    const stored = readProgressMap();
    const updated = computeUpdatedProgressEntry(stored[key], pos, dur, {
      preserveExistingCompleted: true,
    });
    stored[key] = updated;
    safeWriteStorage(STORAGE_PROGRESS_KEY, stored);
    setProgressMap((prev) => ({ ...prev, [key]: updated }));
  }, []);

  const removeEpisodeProgress = useCallback((episodeId: string, cutKind: CutKind) => {
    const key = getProgressKey(episodeId, cutKind);
    setProgressMap((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      safeWriteStorage(STORAGE_PROGRESS_KEY, next);
      return next;
    });
  }, []);

  const dismissUpNext = useCallback((scopeKey: string, episodeId: string) => {
    setDismissedUpNext((prev) => {
      const next = { ...prev, [scopeKey]: episodeId };
      safeWriteStorage(STORAGE_DISMISSED_UP_NEXT_KEY, next);
      return next;
    });
  }, []);

  const dismissContinueSeries = useCallback((scopeKey: string, dismissAtMs: number) => {
    const token = makeContinueDismissToken(dismissAtMs);
    setDismissedUpNext((prev) => {
      const next = { ...prev, [scopeKey]: token };
      safeWriteStorage(STORAGE_DISMISSED_UP_NEXT_KEY, next);
      return next;
    });
  }, []);

  const clearDismissedContinue = useCallback((scopeKey: string) => {
    setDismissedUpNext((prev) => {
      if (!(scopeKey in prev)) return prev;
      const next = { ...prev };
      delete next[scopeKey];
      safeWriteStorage(STORAGE_DISMISSED_UP_NEXT_KEY, next);
      return next;
    });
  }, []);

  const unlikeSeries = useCallback((series: string, subSeries?: string | null) => {
    const key = makeSeriesScopeKey(series, subSeries);
    setLikedSeries((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      safeWriteStorage(STORAGE_LIKED_SERIES_KEY, next);
      return next;
    });
  }, []);

  const likedSeriesRef = useRef(likedSeries);
  likedSeriesRef.current = likedSeries;

  const toggleLikeSeries = useCallback((series: string, subSeries?: string | null) => {
    const key = makeSeriesScopeKey(series, subSeries);
    const wasLiked = Boolean(likedSeriesRef.current[key]);
    setLikedSeries((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = Date.now();
      }
      safeWriteStorage(STORAGE_LIKED_SERIES_KEY, next);
      return next;
    });

    // Ensure a newly liked series is not hidden by a prior Continue dismissal
    if (!wasLiked) {
      setDismissedUpNext((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        safeWriteStorage(STORAGE_DISMISSED_UP_NEXT_KEY, next);
        return next;
      });
    }
  }, []);

  return {
    progressMap,
    progressMapRef,
    likedSeries,
    dismissedUpNext,
    autoPlay,
    playbackRate,
    setPlaybackRate,
    toggleAutoPlay,
    persistProgress,
    flushProgressSnapshot,
    removeEpisodeProgress,
    dismissUpNext,
    dismissContinueSeries,
    clearDismissedContinue,
    unlikeSeries,
    toggleLikeSeries,
  };
}
