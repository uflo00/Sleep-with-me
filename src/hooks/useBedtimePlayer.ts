import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AudioCut, CutKind, UnifiedEpisode } from '../types/podcast';
import {
  resolveNextAutoPlayTrack,
  resolveNextSameTypeTrack,
  type AutoPlayCandidate,
  type AutoPlaySource,
} from '../lib/autoPlay';
import { getProgressKey, getSeriesScopeKey, resolveCut } from '../lib/episodeProgress';
import type { ContinueSeriesItem } from '../lib/continueSeries';
import { getOfflineAudioUrl } from '../lib/offlineStorage';
import { useMediaSession } from './useMediaSession';
import {
  clearLastPlayed,
  readLastPlayed,
  usePlayerLibrary,
  writeLastPlayed,
} from './usePlayerLibrary';
import { useSleepTimer } from './useSleepTimer';

const PROGRESS_SAVE_INTERVAL_MS = 4_000;
const SEEK_END_CLAMP_SEC = 2;

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

interface PreloadedNextTrack {
  episodeId: string;
  cutKind: CutKind;
  resolvedUrl: string;
  objectUrl: string | null;
  isOffline: boolean;
}

export function useBedtimePlayer(
  episodes: UnifiedEpisode[],
  recentEpisodes?: UnifiedEpisode[],
  offlineVersion = 0
) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekCleanupRef = useRef<(() => void) | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const preloadedNextRef = useRef<PreloadedNextTrack | null>(null);
  const playRequestIdRef = useRef(0);
  const suppressNextErrorRef = useRef(false);

  const revokeActiveObjectUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const revokePreloadedNext = useCallback(() => {
    if (preloadedNextRef.current?.objectUrl) {
      URL.revokeObjectURL(preloadedNextRef.current.objectUrl);
    }
    preloadedNextRef.current = null;
  }, []);

  const initialLast = useMemo(() => readLastPlayed(), []);

  const [activeEpisodeId, setActiveEpisodeId] = useState<string | null>(
    () => initialLast?.episodeId ?? null
  );
  const [activeCutKind, setActiveCutKind] = useState<CutKind>(
    () => initialLast?.cutKind ?? 'full'
  );
  const [playbackSource, setPlaybackSource] = useState<AutoPlaySource>(
    () => (initialLast?.source === 'recent' ? 'recent' : 'series')
  );

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isPlayingOffline, setIsPlayingOffline] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const library = usePlayerLibrary();
  const {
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
  } = library;

  const activeEpisode = useMemo(
    () => episodes.find((e) => e.id === activeEpisodeId) ?? null,
    [episodes, activeEpisodeId]
  );

  const activeCut: AudioCut | null = useMemo(
    () => (activeEpisode ? resolveCut(activeEpisode, activeCutKind) : null),
    [activeEpisode, activeCutKind]
  );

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

  const nextSameType: AutoPlayCandidate | null = useMemo(
    () =>
      resolveNextSameTypeTrack(
        activeEpisode,
        activeCutKind,
        playbackSource,
        episodes,
        recentEpisodes
      ),
    [activeEpisode, activeCutKind, playbackSource, episodes, recentEpisodes]
  );

  const activeProgress =
    activeEpisode && activeCut
      ? progressMap[getProgressKey(activeEpisode.id, activeCut.kind)]
      : undefined;
  const isEpisodeDone = Boolean(
    activeEpisode && activeCut && !isPlaying && !isBuffering && activeProgress?.completed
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

  const nextSameTypeRef = useRef<AutoPlayCandidate | null>(nextSameType);
  nextSameTypeRef.current = nextSameType;

  const playbackSourceRef = useRef<AutoPlaySource>(playbackSource);
  playbackSourceRef.current = playbackSource;

  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;

  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;

  const durationRef = useRef(duration);
  durationRef.current = duration;

  const sleepTimer = useSleepTimer(audioRef, isPlayingRef);
  const {
    sleepTimerMode,
    sleepTimerModeRef,
    setSleepTimerMode,
    sleepRemainingSec,
    setSleepRemainingSec,
    evaluateSleepTimer,
    handleAudioPlay: handleSleepTimerPlay,
    handleAudioPause: handleSleepTimerPause,
  } = sleepTimer;

  const startTrackAtPositionRef = useRef<
    (
      episode: UnifiedEpisode,
      resolvedCut: AudioCut,
      startPos: number,
      source?: AutoPlaySource,
      preloaded?: PreloadedNextTrack | null
    ) => Promise<void>
  >(async () => {});

  const clearPendingSeek = useCallback(() => {
    if (pendingSeekCleanupRef.current) {
      pendingSeekCleanupRef.current();
      pendingSeekCleanupRef.current = null;
    }
  }, []);

  const scheduleSeekOnReady = useCallback(
    (audio: HTMLAudioElement, targetPos: number) => {
      clearPendingSeek();
      if (!Number.isFinite(targetPos) || targetPos <= 0) return;

      const applySeek = () => {
        const dur = audio.duration;
        if (Number.isFinite(dur) && dur > 0) {
          audio.currentTime = Math.min(targetPos, Math.max(0, dur - SEEK_END_CLAMP_SEC));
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

  // Create HTMLAudioElement once and bind stable event listeners
  useEffect(() => {
    const audio = audioRef.current ?? new Audio();
    audio.preload = 'metadata';
    audio.playbackRate = playbackRateRef.current;
    audioRef.current = audio;

    let lastSavedTick = 0;

    const onPlay = () => {
      setIsPlaying(true);
      setAudioError(null);
      handleSleepTimerPlay();
    };
    const onPause = () => {
      setIsPlaying(false);
      handleSleepTimerPause();
      const { episodeId, cut } = activeTrackRef.current;
      if (episodeId && cut) {
        persistProgress(
          episodeId,
          cut.kind,
          audio.currentTime,
          audio.duration || cut.durationSec
        );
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
      evaluateSleepTimer();
      const { episodeId, cut } = activeTrackRef.current;
      const t = audio.currentTime;
      const d =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : cut?.durationSec || 0;
      setCurrentTime(t);
      if (d > 0) setDuration(d);
      const now = Date.now();
      if (episodeId && cut && now - lastSavedTick > PROGRESS_SAVE_INTERVAL_MS) {
        lastSavedTick = now;
        persistProgress(episodeId, cut.kind, t, d);
      }
    };
    const onEnded = () => {
      setIsPlaying(false);
      const { episodeId, cut } = activeTrackRef.current;
      if (episodeId && cut) {
        const d = audio.duration || cut.durationSec;
        if (Number.isFinite(d) && d > 0) {
          setCurrentTime(d);
          setDuration(d);
        }
        persistProgress(episodeId, cut.kind, d, d, true);
      }
      if (sleepTimerModeRef.current === 'end') {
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
          if (saved?.completed) {
            persistProgress(
              next.episode.id,
              resolvedNextCut.kind,
              0,
              resolvedNextCut.durationSec || saved.durationSec,
              false
            );
          }

          // Consume matching preloaded URL synchronously so mobile WebKit keeps background audio alive
          let preloaded: PreloadedNextTrack | null = null;
          if (
            preloadedNextRef.current &&
            preloadedNextRef.current.episodeId === next.episode.id &&
            preloadedNextRef.current.cutKind === resolvedNextCut.kind
          ) {
            preloaded = preloadedNextRef.current;
            preloadedNextRef.current = null;
          }

          void startTrackAtPositionRef.current(
            next.episode,
            resolvedNextCut,
            startPos,
            next.source,
            preloaded
          );
        }
      }
    };
    const onError = () => {
      if (suppressNextErrorRef.current) {
        suppressNextErrorRef.current = false;
        return;
      }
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
      clearPendingSeek();
      revokeActiveObjectUrl();
      revokePreloadedNext();
      audio.pause();
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [
    clearPendingSeek,
    evaluateSleepTimer,
    handleSleepTimerPause,
    handleSleepTimerPlay,
    persistProgress,
    progressMapRef,
    revokeActiveObjectUrl,
    revokePreloadedNext,
    setSleepRemainingSec,
    setSleepTimerMode,
    sleepTimerModeRef,
  ]);

  // Pre-resolve the next Auto Play track's offline/stream URL ahead of time so `ended`
  // can swap `audio.src` and invoke `audio.play()` synchronously without an async gap.
  useEffect(() => {
    if (!autoPlay || !nextAutoPlay) {
      revokePreloadedNext();
      return;
    }

    const resolvedCut = resolveCut(nextAutoPlay.episode, nextAutoPlay.cutKind);
    if (!resolvedCut) {
      revokePreloadedNext();
      return;
    }

    let cancelled = false;
    void (async () => {
      const offlineUrl = await getOfflineAudioUrl(nextAutoPlay.episode.id, resolvedCut.kind);
      if (cancelled) {
        if (offlineUrl) URL.revokeObjectURL(offlineUrl);
        return;
      }
      revokePreloadedNext();
      preloadedNextRef.current = {
        episodeId: nextAutoPlay.episode.id,
        cutKind: resolvedCut.kind,
        resolvedUrl: offlineUrl ?? resolvedCut.audioUrl,
        objectUrl: offlineUrl,
        isOffline: Boolean(offlineUrl),
      };
    })();

    return () => {
      cancelled = true;
    };
  }, [autoPlay, nextAutoPlay, offlineVersion, revokePreloadedNext]);

  // Sync audio playback rate when changed
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Flush current playback progress when tab is hidden or closed (crucial on mobile at bedtime)
  useEffect(() => {
    const flushNow = () => {
      const audio = audioRef.current;
      const { episodeId, cut } = activeTrackRef.current;
      if (!audio || !episodeId || !cut) return;
      const pos = audio.currentTime;
      if (!Number.isFinite(pos) || pos <= 0) return;
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : cut.durationSec;
      flushProgressSnapshot(episodeId, cut.kind, pos, dur);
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
  }, [flushProgressSnapshot]);

  // Restore saved last-played episode metadata when episodes load (without auto-playing)
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current || !activeEpisode || !activeCut || !audioRef.current) return;
    initializedRef.current = true;
    const audio = audioRef.current;
    const requestId = ++playRequestIdRef.current;
    const saved = progressMapRef.current[getProgressKey(activeEpisode.id, activeCut.kind)];
    const initialPos = saved && !saved.completed ? saved.positionSec : 0;
    setCurrentTime(initialPos);
    setDuration(activeCut.durationSec || saved?.durationSec || 0);

    void (async () => {
      const offlineUrl = await getOfflineAudioUrl(activeEpisode.id, activeCut.kind);
      if (requestId !== playRequestIdRef.current) {
        if (offlineUrl) URL.revokeObjectURL(offlineUrl);
        return;
      }
      revokeActiveObjectUrl();
      if (offlineUrl) {
        activeObjectUrlRef.current = offlineUrl;
        audio.src = offlineUrl;
        setIsPlayingOffline(true);
      } else if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        audio.src = activeCut.audioUrl;
        setIsPlayingOffline(false);
      } else {
        setIsPlayingOffline(false);
        return;
      }
      audio.playbackRate = playbackRateRef.current;
      if (initialPos > 0) {
        scheduleSeekOnReady(audio, initialPos);
      }
    })();
  }, [activeEpisode, activeCut, progressMapRef, revokeActiveObjectUrl, scheduleSeekOnReady]);

  const startTrackAtPosition = useCallback(
    async (
      episode: UnifiedEpisode,
      resolvedCut: AudioCut,
      startPos: number,
      source?: AutoPlaySource,
      preloaded?: PreloadedNextTrack | null
    ) => {
      const audio = audioRef.current;
      if (!audio) {
        if (preloaded?.objectUrl) URL.revokeObjectURL(preloaded.objectUrl);
        return;
      }

      const requestId = ++playRequestIdRef.current;
      const resolvedSource = source ?? playbackSourceRef.current;

      clearPendingSeek();
      suppressNextErrorRef.current = false;
      setAudioError(null);
      setIsBuffering(true);
      setActiveEpisodeId(episode.id);
      setActiveCutKind(resolvedCut.kind);
      if (source && source !== playbackSourceRef.current) {
        setPlaybackSource(source);
      }
      initializedRef.current = true;

      clearDismissedContinue(getSeriesScopeKey(episode));
      writeLastPlayed({
        episodeId: episode.id,
        cutKind: resolvedCut.kind,
        source: resolvedSource,
      });

      const saved = progressMapRef.current[getProgressKey(episode.id, resolvedCut.kind)];
      setCurrentTime(startPos);
      setDuration(resolvedCut.durationSec || saved?.durationSec || 0);

      let offlineUrl: string | null = null;
      let resolvedAudioSrc: string;

      if (
        preloaded &&
        preloaded.episodeId === episode.id &&
        preloaded.cutKind === resolvedCut.kind
      ) {
        offlineUrl = preloaded.objectUrl;
        resolvedAudioSrc = preloaded.resolvedUrl;
      } else {
        if (preloaded?.objectUrl) URL.revokeObjectURL(preloaded.objectUrl);
        offlineUrl = await getOfflineAudioUrl(episode.id, resolvedCut.kind);
        if (requestId !== playRequestIdRef.current) {
          if (offlineUrl) URL.revokeObjectURL(offlineUrl);
          return;
        }
        resolvedAudioSrc = offlineUrl ?? resolvedCut.audioUrl;
      }

      if (!offlineUrl && typeof navigator !== 'undefined' && navigator.onLine === false) {
        revokeActiveObjectUrl();
        audio.pause();
        suppressNextErrorRef.current = true;
        audio.removeAttribute('src');
        audio.load();
        setIsBuffering(false);
        setIsPlaying(false);
        setIsPlayingOffline(false);
        setAudioError("You're offline and this episode cut isn't downloaded yet.");
        return;
      }

      revokeActiveObjectUrl();
      if (offlineUrl) {
        activeObjectUrlRef.current = offlineUrl;
        audio.src = offlineUrl;
        setIsPlayingOffline(true);
      } else {
        audio.src = resolvedAudioSrc;
        setIsPlayingOffline(false);
      }

      audio.volume = 1;
      audio.playbackRate = playbackRateRef.current;

      if (startPos > 0) {
        scheduleSeekOnReady(audio, startPos);
      }

      try {
        await audio.play();
      } catch (err) {
        if (requestId !== playRequestIdRef.current || isAbortError(err)) return;
        setIsBuffering(false);
        setAudioError('Tap Play to begin audio stream.');
      }
    },
    [clearDismissedContinue, clearPendingSeek, progressMapRef, revokeActiveObjectUrl, scheduleSeekOnReady]
  );

  startTrackAtPositionRef.current = startTrackAtPosition;

  const playEpisodeCut = useCallback(
    async (episode: UnifiedEpisode, requestedCut: CutKind, source?: AutoPlaySource) => {
      const audio = audioRef.current;
      if (!audio) return;

      const resolvedCut = resolveCut(episode, requestedCut);
      if (!resolvedCut) return;

      const { episodeId: curEpId, cut: curCut } = activeTrackRef.current;
      const isSameTrack =
        curEpId === episode.id && curCut?.kind === resolvedCut.kind && Boolean(audio.src);

      if (isSameTrack) {
        if (source && source !== playbackSourceRef.current) {
          setPlaybackSource(source);
          writeLastPlayed({ episodeId: episode.id, cutKind: resolvedCut.kind, source });
        }
        if (audio.paused) {
          const saved = progressMapRef.current[getProgressKey(episode.id, resolvedCut.kind)];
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
          const requestId = ++playRequestIdRef.current;
          try {
            await audio.play();
          } catch (err) {
            if (requestId !== playRequestIdRef.current || isAbortError(err)) return;
            setAudioError('Playback was blocked by browser autoplay rules. Tap Play again.');
          }
        } else {
          audio.pause();
        }
        return;
      }

      if (curEpId && curCut && audio.currentTime > 0) {
        persistProgress(
          curEpId,
          curCut.kind,
          audio.currentTime,
          audio.duration || curCut.durationSec
        );
      }

      const saved = progressMapRef.current[getProgressKey(episode.id, resolvedCut.kind)];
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
    [clearPendingSeek, persistProgress, progressMapRef, startTrackAtPosition]
  );

  const restartEpisodeCut = useCallback(
    async (episode: UnifiedEpisode, requestedCut: CutKind, source?: AutoPlaySource) => {
      const audio = audioRef.current;
      if (!audio) return;

      const resolvedCut = resolveCut(episode, requestedCut);
      if (!resolvedCut) return;

      const { episodeId: curEpId, cut: curCut } = activeTrackRef.current;
      const isSameTrack =
        curEpId === episode.id && curCut?.kind === resolvedCut.kind && Boolean(audio.src);

      if (!isSameTrack && curEpId && curCut && audio.currentTime > 0) {
        persistProgress(
          curEpId,
          curCut.kind,
          audio.currentTime,
          audio.duration || curCut.durationSec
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
          writeLastPlayed({ episodeId: episode.id, cutKind: resolvedCut.kind, source });
        }
        clearPendingSeek();
        audio.currentTime = 0;
        setCurrentTime(0);
        audio.volume = 1;
        const requestId = ++playRequestIdRef.current;
        try {
          await audio.play();
        } catch (err) {
          if (requestId !== playRequestIdRef.current || isAbortError(err)) return;
          setAudioError('Tap Play to begin audio stream.');
        }
        return;
      }

      await startTrackAtPosition(episode, resolvedCut, 0, source);
    },
    [clearPendingSeek, persistProgress, startTrackAtPosition]
  );

  const playCandidate = useCallback(
    async (next: AutoPlayCandidate | null) => {
      if (!next) return;
      const resolvedCut = resolveCut(next.episode, next.cutKind);
      if (!resolvedCut) return;

      const audio = audioRef.current;
      const { episodeId: curEpId, cut: curCut } = activeTrackRef.current;
      if (audio && curEpId && curCut && audio.currentTime > 0) {
        const existingCur = progressMapRef.current[getProgressKey(curEpId, curCut.kind)];
        if (!(existingCur?.completed && (audio.ended || audio.paused))) {
          persistProgress(
            curEpId,
            curCut.kind,
            audio.currentTime,
            audio.duration || curCut.durationSec
          );
        }
      }

      const saved = progressMapRef.current[getProgressKey(next.episode.id, resolvedCut.kind)];
      const startPos = saved && !saved.completed ? saved.positionSec : 0;
      if (saved?.completed) {
        persistProgress(
          next.episode.id,
          resolvedCut.kind,
          0,
          resolvedCut.durationSec || saved.durationSec,
          false
        );
      }

      let preloaded: PreloadedNextTrack | null = null;
      if (
        preloadedNextRef.current &&
        preloadedNextRef.current.episodeId === next.episode.id &&
        preloadedNextRef.current.cutKind === resolvedCut.kind
      ) {
        preloaded = preloadedNextRef.current;
        preloadedNextRef.current = null;
      }

      await startTrackAtPosition(next.episode, resolvedCut, startPos, next.source, preloaded);
    },
    [persistProgress, progressMapRef, startTrackAtPosition]
  );

  const playNextAutoPlay = useCallback(
    () => playCandidate(nextAutoPlayRef.current),
    [playCandidate]
  );

  const playNextSameType = useCallback(
    () => playCandidate(nextSameTypeRef.current),
    [playCandidate]
  );

  const markEpisodeCutFinished = useCallback(
    (episode: UnifiedEpisode, cutKind: CutKind) => {
      const resolvedCut = resolveCut(episode, cutKind);
      const targetKind = resolvedCut?.kind ?? cutKind;
      const existing = progressMapRef.current[getProgressKey(episode.id, targetKind)];
      const audio = audioRef.current;
      const { episodeId: curEpId, cut: curCut } = activeTrackRef.current;
      const isCurrent = curEpId === episode.id && curCut?.kind === targetKind;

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
    [persistProgress, progressMapRef]
  );

  const dismissEpisodeProgress = useCallback(
    (episodeId: string, cutKind: CutKind) => {
      const audio = audioRef.current;
      const { episodeId: curEpId, cut: curCut } = activeTrackRef.current;
      const isCurrent = curEpId === episodeId && curCut?.kind === cutKind;

      if (isCurrent) {
        clearPendingSeek();
        revokeActiveObjectUrl();
        if (audio) {
          audio.pause();
          suppressNextErrorRef.current = true;
          audio.removeAttribute('src');
          audio.load();
        }
        setIsPlaying(false);
        setIsBuffering(false);
        setIsPlayingOffline(false);
        setAudioError(null);
        setCurrentTime(0);
        setDuration(0);
        setActiveEpisodeId(null);
        clearLastPlayed();
      }

      removeEpisodeProgress(episodeId, cutKind);
    },
    [clearPendingSeek, removeEpisodeProgress, revokeActiveObjectUrl]
  );

  const removeSeriesFromContinue = useCallback(
    (
      item: Pick<
        ContinueSeriesItem,
        'scopeKey' | 'isLiked' | 'likeTargetSeries' | 'likeTargetSubSeries' | 'lastPlayedAt'
      >
    ) => {
      if (activeEpisode && getSeriesScopeKey(activeEpisode) === item.scopeKey) {
        const audio = audioRef.current;
        if (audio && !audio.paused) {
          audio.pause();
        }
        setIsPlaying(false);
      }

      const dismissAt = Math.max(Date.now(), item.lastPlayedAt);
      dismissContinueSeries(item.scopeKey, dismissAt);

      if (item.isLiked) {
        unlikeSeries(item.likeTargetSeries, item.likeTargetSubSeries);
      }
    },
    [activeEpisode, dismissContinueSeries, unlikeSeries]
  );

  const togglePlayPause = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !activeEpisode || !activeCut) return;
    if (!audio.src) {
      await playEpisodeCut(activeEpisode, activeCut.kind);
      return;
    }
    if (audio.paused) {
      clearDismissedContinue(getSeriesScopeKey(activeEpisode));
      const saved = progressMapRef.current[getProgressKey(activeEpisode.id, activeCut.kind)];
      const effectiveDur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : activeCut.durationSec;
      const isAtCompletedBoundary =
        audio.ended ||
        (Boolean(saved?.completed) &&
          (audio.currentTime <= 0 ||
            (effectiveDur > 0 && audio.currentTime >= effectiveDur - 2)));
      if (isAtCompletedBoundary) {
        clearPendingSeek();
        audio.currentTime = 0;
        setCurrentTime(0);
        persistProgress(activeEpisode.id, activeCut.kind, 0, effectiveDur, false);
      }
      audio.volume = 1;
      const requestId = ++playRequestIdRef.current;
      try {
        await audio.play();
      } catch (err) {
        if (requestId !== playRequestIdRef.current || isAbortError(err)) return;
        setAudioError('Unable to resume playback.');
      }
    } else {
      audio.pause();
    }
  }, [
    activeEpisode,
    activeCut,
    clearDismissedContinue,
    clearPendingSeek,
    persistProgress,
    playEpisodeCut,
    progressMapRef,
  ]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio || !Number.isFinite(seconds)) return;
      const maxDur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : durationRef.current;
      const clamped = Math.max(0, Math.min(seconds, maxDur || seconds));
      if (audio.readyState >= 1) {
        audio.currentTime = clamped;
      } else {
        scheduleSeekOnReady(audio, clamped);
      }
      setCurrentTime(clamped);
      const { episodeId, cut } = activeTrackRef.current;
      if (episodeId && cut) {
        persistProgress(episodeId, cut.kind, clamped, maxDur);
      }
    },
    [persistProgress, scheduleSeekOnReady]
  );

  const skipBy = useCallback(
    (deltaSeconds: number) => {
      const audio = audioRef.current;
      const base =
        audio && audio.readyState >= 1 ? audio.currentTime : currentTimeRef.current;
      seekTo(base + deltaSeconds);
    },
    [seekTo]
  );

  useMediaSession({
    activeEpisode,
    activeCut,
    hasNextTrack: Boolean(nextAutoPlay),
    onTogglePlayPause: togglePlayPause,
    onSkipBy: skipBy,
    onNextTrack: playNextAutoPlay,
  });

  return {
    activeEpisode,
    activeCut,
    activeCutKind,
    autoPlay,
    toggleAutoPlay,
    nextAutoPlay,
    playNextAutoPlay,
    nextSameType,
    playNextSameType,
    isEpisodeDone,
    isPlaying,
    isBuffering,
    isPlayingOffline,
    audioError,
    currentTime,
    duration,
    playbackRate,
    setPlaybackRate,
    progressMap,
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
    removeSeriesFromContinue,
    togglePlayPause,
    seekTo,
    skipBy,
    toggleLikeSeries,
  };
}
