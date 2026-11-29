import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AudioCut, CutKind, ProgressEntry, UnifiedEpisode } from '../types/podcast';
import {
  makeSeriesScopeKey,
  resolveNextAutoPlayTrack,
  type AutoPlayCandidate,
  type AutoPlaySource,
} from '../lib/continuing';

const STORAGE_PROGRESS_KEY = 'swm_progress_v1';
const STORAGE_FAVORITES_KEY = 'swm_favorites_v1';
const STORAGE_LIKED_SERIES_KEY = 'swm_liked_series_v1';
const STORAGE_LAST_KEY = 'swm_last_played_v1';
const STORAGE_RATE_KEY = 'swm_playback_rate_v1';
const STORAGE_DISMISSED_UP_NEXT_KEY = 'swm_dismissed_up_next_v1';
const STORAGE_AUTOPLAY_KEY = 'swm_autoplay_v1';

export type SleepTimerOption = 'off' | 15 | 30 | 45 | 60 | 'end';

interface LastPlayedSaved {
  episodeId: string;
  cutKind: CutKind;
  source?: AutoPlaySource;
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function getProgressKey(episodeId: string, cutKind: CutKind): string {
  return `${episodeId}::${cutKind}`;
}

export function useBedtimePlayer(
  episodes: UnifiedEpisode[],
  recentEpisodes?: UnifiedEpisode[]
) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekCleanupRef = useRef<(() => void) | null>(null);

  const [activeEpisodeId, setActiveEpisodeId] = useState<string | null>(() => {
    const saved = readJsonStorage<LastPlayedSaved | null>(STORAGE_LAST_KEY, null);
    return saved?.episodeId ?? null;
  });
  const [activeCutKind, setActiveCutKind] = useState<CutKind>(() => {
    const saved = readJsonStorage<LastPlayedSaved | null>(STORAGE_LAST_KEY, null);
    return saved?.cutKind ?? 'full';
  });
  const [playbackSource, setPlaybackSource] = useState<AutoPlaySource>(() => {
    const saved = readJsonStorage<LastPlayedSaved | null>(STORAGE_LAST_KEY, null);
    return saved?.source === 'recent' ? 'recent' : 'series';
  });
  const [autoPlay, setAutoPlayState] = useState<boolean>(() =>
    readJsonStorage<boolean>(STORAGE_AUTOPLAY_KEY, false)
  );

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(() =>
    readJsonStorage<number>(STORAGE_RATE_KEY, 1)
  );

  const [progressMap, setProgressMap] = useState<Record<string, ProgressEntry>>(() =>
    readJsonStorage<Record<string, ProgressEntry>>(STORAGE_PROGRESS_KEY, {})
  );
  const [favorites, setFavorites] = useState<string[]>(() =>
    readJsonStorage<string[]>(STORAGE_FAVORITES_KEY, [])
  );
  const [likedSeries, setLikedSeries] = useState<Record<string, number>>(() =>
    readJsonStorage<Record<string, number>>(STORAGE_LIKED_SERIES_KEY, {})
  );
  const [dismissedUpNext, setDismissedUpNext] = useState<Record<string, string>>(() =>
    readJsonStorage<Record<string, string>>(STORAGE_DISMISSED_UP_NEXT_KEY, {})
  );

  const [sleepTimerMode, setSleepTimerMode] = useState<SleepTimerOption>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  const resolveCut = (ep: UnifiedEpisode, kind: CutKind): AudioCut | null => {
    if (kind === 'story') return ep.storyCut || ep.fullCut || ep.originalCut;
    if (kind === 'original') return ep.originalCut || ep.fullCut || ep.storyCut;
    return ep.fullCut || ep.storyCut || ep.originalCut;
  };

  const activeEpisode = episodes.find((e) => e.id === activeEpisodeId) || null;
  const activeCut: AudioCut | null = activeEpisode
    ? resolveCut(activeEpisode, activeCutKind)
    : null;

  const nextAutoPlay: AutoPlayCandidate | null = useMemo(
    () =>
      resolveNextAutoPlayTrack(
        activeEpisode,
        activeCutKind,
        playbackSource,
        episodes,
        recentEpisodes
      ),
    [activeEpisode, activeCutKind, playbackSource, episodes, recentEpisodes]
  );

  const activeTrackRef = useRef<{ episodeId: string | null; cut: AudioCut | null }>({
    episodeId: activeEpisodeId,
    cut: activeCut,
  });
  activeTrackRef.current = { episodeId: activeEpisodeId, cut: activeCut };

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const autoPlayRef = useRef(autoPlay);
  autoPlayRef.current = autoPlay;

  const nextAutoPlayRef = useRef<AutoPlayCandidate | null>(nextAutoPlay);
  nextAutoPlayRef.current = nextAutoPlay;

  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;

  const playbackSourceRef = useRef<AutoPlaySource>(playbackSource);
  playbackSourceRef.current = playbackSource;

  const startTrackAtPositionRef = useRef<
    (episode: UnifiedEpisode, resolvedCut: AudioCut, startPos: number, source?: AutoPlaySource) => Promise<void>
  >(async () => {});

  const setAutoPlay = useCallback((enabled: boolean) => {
    setAutoPlayState(enabled);
    try {
      localStorage.setItem(STORAGE_AUTOPLAY_KEY, JSON.stringify(enabled));
    } catch {
      // ignore
    }
  }, []);

  const toggleAutoPlay = useCallback(() => {
    setAutoPlayState((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_AUTOPLAY_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const clearPendingSeek = useCallback(() => {
    if (pendingSeekCleanupRef.current) {
      pendingSeekCleanupRef.current();
      pendingSeekCleanupRef.current = null;
    }
  }, []);

  const scheduleSeekOnReady = useCallback(
    (audio: HTMLAudioElement, targetPos: number) => {
      clearPendingSeek();
      if (targetPos <= 0) return;
      const applySeek = () => {
        const dur = audio.duration;
        if (Number.isFinite(dur) && dur > 0) {
          audio.currentTime = Math.min(targetPos, Math.max(0, dur - 2));
        } else {
          audio.currentTime = targetPos;
        }
      };
      if (audio.readyState >= 1) {
        applySeek();
        return;
      }
      const onReady = () => {
        applySeek();
        clearPendingSeek();
      };
      audio.addEventListener('loadedmetadata', onReady);
      pendingSeekCleanupRef.current = () => {
        audio.removeEventListener('loadedmetadata', onReady);
      };
    },
    [clearPendingSeek]
  );

  // Ensure audio element exists once
  useEffect(() => {
    if (!audioRef.current) {
      const audio = new Audio();
      audio.preload = 'metadata';
      audioRef.current = audio;
    }
    return () => {
      clearPendingSeek();
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, [clearPendingSeek]);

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
        const existing = prev[key];
        const prevCount = existing
          ? typeof existing.playCount === 'number' && Number.isFinite(existing.playCount)
            ? Math.max(Math.floor(existing.playCount), existing.completed ? 1 : 0)
            : existing.completed
            ? 1
            : 0
          : 0;
        const wasCompleted = Boolean(existing?.completed);
        const nowCompleted = completed || (dur > 60 && pos >= dur - 25);
        const shouldIncrement =
          (nowCompleted && !wasCompleted) || (nowCompleted && forceIncrement);
        const now = Date.now();
        const nextPlayCount = shouldIncrement ? prevCount + 1 : prevCount;
        const nextLastCompletedAt = shouldIncrement
          ? now
          : existing?.lastCompletedAt ?? (wasCompleted ? existing?.updatedAt : undefined);

        const next: Record<string, ProgressEntry> = {
          ...prev,
          [key]: {
            positionSec: Math.max(0, Math.floor(pos)),
            durationSec: Math.max(0, Math.floor(dur)),
            updatedAt: now,
            completed: nowCompleted,
            ...(nextPlayCount > 0 ? { playCount: nextPlayCount } : {}),
            ...(nextLastCompletedAt ? { lastCompletedAt: nextLastCompletedAt } : {}),
          },
        };
        try {
          localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    []
  );

  // Sync audio playback rate
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
    try {
      localStorage.setItem(STORAGE_RATE_KEY, JSON.stringify(playbackRate));
    } catch {
      // ignore
    }
  }, [playbackRate]);

  // Bind audio element events
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    let lastSavedTick = 0;

    const onPlay = () => {
      setIsPlaying(true);
      setAudioError(null);
    };
    const onPause = () => {
      setIsPlaying(false);
      if (activeEpisodeId && activeCut) {
        persistProgress(activeEpisodeId, activeCut.kind, audio.currentTime, audio.duration || activeCut.durationSec);
      }
    };
    const onWaiting = () => setIsBuffering(true);
    const onCanPlay = () => setIsBuffering(false);
    const onLoadedMetadata = () => {
      setIsBuffering(false);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onTimeUpdate = () => {
      const t = audio.currentTime;
      const d = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : activeCut?.durationSec || 0;
      setCurrentTime(t);
      if (d > 0) setDuration(d);
      const now = Date.now();
      if (activeEpisodeId && activeCut && now - lastSavedTick > 4000) {
        lastSavedTick = now;
        persistProgress(activeEpisodeId, activeCut.kind, t, d);
      }
    };
    const onEnded = () => {
      setIsPlaying(false);
      if (activeEpisodeId && activeCut) {
        const d = audio.duration || activeCut.durationSec;
        persistProgress(activeEpisodeId, activeCut.kind, d, d, true);
      }
      if (sleepTimerMode === 'end') {
        setSleepTimerMode('off');
        setSleepRemainingSec(null);
        return;
      }
      if (autoPlayRef.current && nextAutoPlayRef.current) {
        const next = nextAutoPlayRef.current;
        const resolvedNextCut = resolveCut(next.episode, next.cutKind);
        if (resolvedNextCut) {
          const saved =
            progressMapRef.current[getProgressKey(next.episode.id, resolvedNextCut.kind)];
          const startPos = saved && !saved.completed ? saved.positionSec : 0;
          void startTrackAtPositionRef.current(
            next.episode,
            resolvedNextCut,
            startPos,
            next.source
          );
        }
      }
    };
    const onError = () => {
      setIsBuffering(false);
      setIsPlaying(false);
      setAudioError('Audio stream could not be loaded. Try again or switch cuts.');
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [activeEpisodeId, activeCut, persistProgress, sleepTimerMode]);

  // Flush current playback progress when tab is hidden or closed (crucial on mobile at bedtime)
  useEffect(() => {
    const flushNow = () => {
      const audio = audioRef.current;
      const { episodeId, cut } = activeTrackRef.current;
      if (!audio || !episodeId || !cut) return;
      const pos = audio.currentTime;
      if (!Number.isFinite(pos) || pos <= 0) return;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : cut.durationSec;
      const key = getProgressKey(episodeId, cut.kind);
      try {
        const stored = readJsonStorage<Record<string, ProgressEntry>>(STORAGE_PROGRESS_KEY, {});
        const existing = stored[key];
        const prevCount = existing
          ? typeof existing.playCount === 'number' && Number.isFinite(existing.playCount)
            ? Math.max(Math.floor(existing.playCount), existing.completed ? 1 : 0)
            : existing.completed
            ? 1
            : 0
          : 0;
        const wasCompleted = Boolean(existing?.completed);
        const nowCompleted = dur > 60 && pos >= dur - 25;
        const now = Date.now();
        const nextPlayCount = nowCompleted && !wasCompleted ? prevCount + 1 : prevCount;
        const nextLastCompletedAt =
          nowCompleted && !wasCompleted
            ? now
            : existing?.lastCompletedAt ?? (wasCompleted ? existing?.updatedAt : undefined);

        stored[key] = {
          positionSec: Math.max(0, Math.floor(pos)),
          durationSec: Math.max(0, Math.floor(dur)),
          updatedAt: now,
          completed: nowCompleted,
          ...(nextPlayCount > 0 ? { playCount: nextPlayCount } : {}),
          ...(nextLastCompletedAt ? { lastCompletedAt: nextLastCompletedAt } : {}),
        };
        localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(stored));
      } catch {
        // ignore storage errors
      }
      persistProgress(episodeId, cut.kind, pos, dur);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };

    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [persistProgress]);

  // Restore saved last-played episode metadata when episodes load (without auto-playing)
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current || !activeEpisode || !activeCut || !audioRef.current) return;
    initializedRef.current = true;
    const saved = progressMap[getProgressKey(activeEpisode.id, activeCut.kind)];
    audioRef.current.src = activeCut.audioUrl;
    audioRef.current.playbackRate = playbackRate;
    const initialPos = saved && !saved.completed ? saved.positionSec : 0;
    setCurrentTime(initialPos);
    setDuration(activeCut.durationSec || saved?.durationSec || 0);
    if (initialPos > 0) {
      scheduleSeekOnReady(audioRef.current, initialPos);
    }
  }, [activeEpisode, activeCut, progressMap, playbackRate, scheduleSeekOnReady]);

  // Gentle 15-second fade-out sleep timer (persists countdown across pauses & auto-played tracks)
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

    const totalSec = sleepTimerMode * 60;
    setSleepRemainingSec(totalSec);

    const interval = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (!isPlayingRef.current) return prev; // count down while listening
        const next = prev - 1;
        const audio = audioRef.current;
        if (audio) {
          if (next <= 15 && next > 0) {
            audio.volume = Math.max(0.05, next / 15);
          } else if (next <= 0) {
            audio.pause();
            audio.volume = 1;
            setSleepTimerMode('off');
            return null;
          } else if (audio.volume !== 1) {
            audio.volume = 1;
          }
        }
        return next;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [sleepTimerMode]);

  const startTrackAtPosition = useCallback(
    async (
      episode: UnifiedEpisode,
      resolvedCut: AudioCut,
      startPos: number,
      source?: AutoPlaySource
    ) => {
      const audio = audioRef.current;
      if (!audio) return;

      const resolvedSource = source ?? playbackSourceRef.current;

      clearPendingSeek();
      setAudioError(null);
      setIsBuffering(true);
      setActiveEpisodeId(episode.id);
      setActiveCutKind(resolvedCut.kind);
      if (source && source !== playbackSourceRef.current) {
        setPlaybackSource(source);
      }
      initializedRef.current = true;

      try {
        localStorage.setItem(
          STORAGE_LAST_KEY,
          JSON.stringify({
            episodeId: episode.id,
            cutKind: resolvedCut.kind,
            source: resolvedSource,
          })
        );
      } catch {
        // ignore
      }

      const saved = progressMapRef.current[getProgressKey(episode.id, resolvedCut.kind)];
      audio.volume = 1;
      audio.src = resolvedCut.audioUrl;
      audio.playbackRate = playbackRate;
      setCurrentTime(startPos);
      setDuration(resolvedCut.durationSec || saved?.durationSec || 0);

      if (startPos > 0) {
        scheduleSeekOnReady(audio, startPos);
      }

      try {
        await audio.play();
      } catch {
        setIsBuffering(false);
        setAudioError('Tap Play to begin audio stream.');
      }
    },
    [clearPendingSeek, playbackRate, scheduleSeekOnReady]
  );

  startTrackAtPositionRef.current = startTrackAtPosition;

  const playEpisodeCut = useCallback(
    async (episode: UnifiedEpisode, requestedCut: CutKind, source?: AutoPlaySource) => {
      const audio = audioRef.current;
      if (!audio) return;

      const resolvedCut = resolveCut(episode, requestedCut);
      if (!resolvedCut) return;

      const isSameTrack =
        activeEpisodeId === episode.id &&
        activeCut?.kind === resolvedCut.kind &&
        Boolean(audio.src);

      if (isSameTrack) {
        if (source && source !== playbackSourceRef.current) {
          setPlaybackSource(source);
          try {
            localStorage.setItem(
              STORAGE_LAST_KEY,
              JSON.stringify({ episodeId: episode.id, cutKind: resolvedCut.kind, source })
            );
          } catch {
            // ignore
          }
        }
        if (audio.paused) {
          const saved = progressMap[getProgressKey(episode.id, resolvedCut.kind)];
          if (audio.ended || saved?.completed) {
            clearPendingSeek();
            audio.currentTime = 0;
            setCurrentTime(0);
            persistProgress(
              episode.id,
              resolvedCut.kind,
              0,
              audio.duration || resolvedCut.durationSec,
              false
            );
          }
          audio.volume = 1;
          try {
            await audio.play();
          } catch {
            setAudioError('Playback was blocked by browser autoplay rules. Tap Play again.');
          }
        } else {
          audio.pause();
        }
        return;
      }

      // Save progress of previous track before switching
      if (activeEpisodeId && activeCut && audio.currentTime > 0) {
        persistProgress(
          activeEpisodeId,
          activeCut.kind,
          audio.currentTime,
          audio.duration || activeCut.durationSec
        );
      }

      const saved = progressMap[getProgressKey(episode.id, resolvedCut.kind)];
      const resumePos = saved && !saved.completed ? saved.positionSec : 0;
      if (saved?.completed) {
        persistProgress(
          episode.id,
          resolvedCut.kind,
          0,
          resolvedCut.durationSec || saved.durationSec,
          false
        );
      }
      await startTrackAtPosition(episode, resolvedCut, resumePos, source);
    },
    [
      activeEpisodeId,
      activeCut,
      clearPendingSeek,
      persistProgress,
      progressMap,
      startTrackAtPosition,
    ]
  );

  const restartEpisodeCut = useCallback(
    async (episode: UnifiedEpisode, requestedCut: CutKind, source?: AutoPlaySource) => {
      const audio = audioRef.current;
      if (!audio) return;

      const resolvedCut = resolveCut(episode, requestedCut);
      if (!resolvedCut) return;

      const isSameTrack =
        activeEpisodeId === episode.id &&
        activeCut?.kind === resolvedCut.kind &&
        Boolean(audio.src);

      // Save progress of a different previous track before switching
      if (!isSameTrack && activeEpisodeId && activeCut && audio.currentTime > 0) {
        persistProgress(
          activeEpisodeId,
          activeCut.kind,
          audio.currentTime,
          audio.duration || activeCut.durationSec
        );
      }

      const dur =
        isSameTrack && Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : resolvedCut.durationSec;

      persistProgress(episode.id, resolvedCut.kind, 0, dur, false);

      if (isSameTrack) {
        if (source && source !== playbackSourceRef.current) {
          setPlaybackSource(source);
        }
        clearPendingSeek();
        audio.currentTime = 0;
        setCurrentTime(0);
        audio.volume = 1;
        try {
          await audio.play();
        } catch {
          setAudioError('Tap Play to begin audio stream.');
        }
        return;
      }

      await startTrackAtPosition(episode, resolvedCut, 0, source);
    },
    [activeEpisodeId, activeCut, clearPendingSeek, persistProgress, startTrackAtPosition]
  );

  const playNextAutoPlay = useCallback(async () => {
    const next = nextAutoPlayRef.current;
    if (!next) return;
    const resolvedCut = resolveCut(next.episode, next.cutKind);
    if (!resolvedCut) return;

    const audio = audioRef.current;
    if (audio && activeEpisodeId && activeCut && audio.currentTime > 0) {
      persistProgress(
        activeEpisodeId,
        activeCut.kind,
        audio.currentTime,
        audio.duration || activeCut.durationSec
      );
    }

    const saved = progressMapRef.current[getProgressKey(next.episode.id, resolvedCut.kind)];
    const startPos = saved && !saved.completed ? saved.positionSec : 0;
    await startTrackAtPosition(next.episode, resolvedCut, startPos, next.source);
  }, [activeEpisodeId, activeCut, persistProgress, startTrackAtPosition]);

  const markEpisodeCutFinished = useCallback(
    (episode: UnifiedEpisode, cutKind: CutKind) => {
      const resolvedCut = resolveCut(episode, cutKind);
      const targetKind = resolvedCut?.kind ?? cutKind;
      const existing = progressMap[getProgressKey(episode.id, targetKind)];
      const audio = audioRef.current;
      const isCurrent = activeEpisodeId === episode.id && activeCut?.kind === targetKind;

      if (isCurrent && audio && !audio.paused) {
        audio.pause();
      }

      const dur =
        (isCurrent && audio && Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : 0) ||
        resolvedCut?.durationSec ||
        existing?.durationSec ||
        Math.max(existing?.positionSec ?? 0, 60);

      persistProgress(episode.id, targetKind, dur, dur, true, Boolean(existing?.completed));
    },
    [activeEpisodeId, activeCut, persistProgress, progressMap]
  );

  const dismissEpisodeProgress = useCallback(
    (episodeId: string, cutKind: CutKind) => {
      const key = getProgressKey(episodeId, cutKind);
      const audio = audioRef.current;
      const isCurrent = activeEpisodeId === episodeId && activeCut?.kind === cutKind;

      if (isCurrent) {
        clearPendingSeek();
        if (audio) {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        }
        setIsPlaying(false);
        setIsBuffering(false);
        setCurrentTime(0);
        setDuration(0);
        setActiveEpisodeId(null);
        try {
          localStorage.removeItem(STORAGE_LAST_KEY);
        } catch {
          // ignore
        }
      }

      setProgressMap((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        try {
          localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [activeEpisodeId, activeCut, clearPendingSeek]
  );

  const dismissUpNext = useCallback((scopeKey: string, episodeId: string) => {
    setDismissedUpNext((prev) => {
      const next = { ...prev, [scopeKey]: episodeId };
      try {
        localStorage.setItem(STORAGE_DISMISSED_UP_NEXT_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const togglePlayPause = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !activeEpisode || !activeCut) return;
    if (!audio.src) {
      await playEpisodeCut(activeEpisode, activeCut.kind);
      return;
    }
    if (audio.paused) {
      audio.volume = 1;
      try {
        await audio.play();
      } catch {
        setAudioError('Unable to resume playback.');
      }
    } else {
      audio.pause();
    }
  }, [activeEpisode, activeCut, playEpisodeCut]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const maxDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const clamped = Math.max(0, Math.min(seconds, maxDur || seconds));
      audio.currentTime = clamped;
      setCurrentTime(clamped);
      if (activeEpisodeId && activeCut) {
        persistProgress(activeEpisodeId, activeCut.kind, clamped, maxDur);
      }
    },
    [duration, activeEpisodeId, activeCut, persistProgress]
  );

  const skipBy = useCallback(
    (deltaSeconds: number) => {
      const audio = audioRef.current;
      const base = audio ? audio.currentTime : currentTime;
      seekTo(base + deltaSeconds);
    },
    [currentTime, seekTo]
  );

  const toggleFavorite = useCallback((episodeId: string) => {
    setFavorites((prev) => {
      const exists = prev.includes(episodeId);
      const next = exists ? prev.filter((id) => id !== episodeId) : [episodeId, ...prev];
      try {
        localStorage.setItem(STORAGE_FAVORITES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleLikeSeries = useCallback((series: string, subSeries?: string | null) => {
    const key = makeSeriesScopeKey(series, subSeries);
    setLikedSeries((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = Date.now();
      }
      try {
        localStorage.setItem(STORAGE_LIKED_SERIES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    // Ensure a newly liked series is not hidden by a prior Up Next dismissal
    setDismissedUpNext((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      try {
        localStorage.setItem(STORAGE_DISMISSED_UP_NEXT_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Media Session lockscreen / headphone integration
  useEffect(() => {
    if (!('mediaSession' in navigator) || !activeEpisode || !activeCut) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: activeEpisode.displayTitle,
      artist: 'Drew Ackerman · Sleep With Me',
      album: `${activeEpisode.series} (${
        activeCut.kind === 'story'
          ? 'Story Only'
          : activeCut.kind === 'original'
          ? 'Original'
          : activeCut.isRemaster
          ? 'Remastered'
          : 'Full Episode'
      })`,
      artwork: [
        {
          src: activeEpisode.artworkUrl || activeEpisode.fallbackArtwork,
          sizes: '512x512',
          type: (activeEpisode.artworkUrl || '').endsWith('.webp') ? 'image/webp' : 'image/png',
        },
      ],
    });
    navigator.mediaSession.setActionHandler('play', () => togglePlayPause());
    navigator.mediaSession.setActionHandler('pause', () => togglePlayPause());
    navigator.mediaSession.setActionHandler('seekbackward', () => skipBy(-15));
    navigator.mediaSession.setActionHandler('seekforward', () => skipBy(30));
    navigator.mediaSession.setActionHandler(
      'nexttrack',
      nextAutoPlay ? () => void playNextAutoPlay() : null
    );
  }, [activeEpisode, activeCut, togglePlayPause, skipBy, nextAutoPlay, playNextAutoPlay]);

  return {
    activeEpisode,
    activeCut,
    activeCutKind,
    playbackSource,
    autoPlay,
    setAutoPlay,
    toggleAutoPlay,
    nextAutoPlay,
    playNextAutoPlay,
    isPlaying,
    isBuffering,
    audioError,
    currentTime,
    duration,
    playbackRate,
    setPlaybackRate,
    progressMap,
    favorites,
    likedSeries,
    dismissedUpNext,
    sleepTimerMode,
    setSleepTimerMode,
    sleepRemainingSec,
    playEpisodeCut,
    restartEpisodeCut,
    markEpisodeCutFinished,
    dismissEpisodeProgress,
    dismissUpNext,
    togglePlayPause,
    seekTo,
    skipBy,
    toggleFavorite,
    toggleLikeSeries,
  };
}
