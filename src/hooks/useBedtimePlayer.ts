import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioCut,
  CutKind,
  OfflineDownloadMeta,
  UnifiedEpisode,
} from '../types/podcast';
import {
  resolveNextAutoPlayTrack,
  resolveNextSameTypeTrack,
  type AutoPlayCandidate,
  type AutoPlaySource,
} from '../lib/autoPlay';
import {
  getCutClipBounds,
  getProgressKey,
  getSeriesScopeKey,
  resolveCut,
  toRawAudioTime,
  toRelativeClipTime,
} from '../lib/episodeProgress';
import type { ContinueSeriesItem } from '../lib/continueSeries';
import { makeOfflineKey } from '../lib/offlinePlanner';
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
const SYNTHETIC_CLIP_END_TOLERANCE_SEC = 0.25;

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function setMediaSessionPlaybackState(state: MediaSessionPlaybackState): void {
  try {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = state;
    }
  } catch {
    // Ignore on platforms with partial MediaSession support
  }
}

function hasKnownOfflineCut(
  episodeId: string,
  cut: AudioCut,
  downloadedMap: Record<string, OfflineDownloadMeta>
): boolean {
  if (downloadedMap[makeOfflineKey(episodeId, cut.kind)]) return true;
  if (cut.isSynthetic && cut.kind === 'story') {
    return Boolean(downloadedMap[makeOfflineKey(episodeId, 'full')]);
  }
  return false;
}

async function resolveOfflineUrlForCut(
  episodeId: string,
  cut: AudioCut
): Promise<string | null> {
  const direct = await getOfflineAudioUrl(episodeId, cut.kind);
  if (direct) return direct;
  if (cut.isSynthetic && cut.kind === 'story') {
    return getOfflineAudioUrl(episodeId, 'full');
  }
  return null;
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
  offlineVersion = 0,
  downloadedMap?: Record<string, OfflineDownloadMeta>
) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const downloadedMapRef = useRef<Record<string, OfflineDownloadMeta> | undefined>(downloadedMap);
  downloadedMapRef.current = downloadedMap;
  const pendingSeekCleanupRef = useRef<(() => void) | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const preloadedNextRef = useRef<PreloadedNextTrack | null>(null);
  const playRequestIdRef = useRef(0);
  const suppressNextErrorRef = useRef(false);
  const syntheticEndedGuardRef = useRef(false);
  const isSwitchingTrackRef = useRef(false);
  const awaitingNewSourceMetadataRef = useRef(false);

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
    (audio: HTMLAudioElement, targetPos: number, waitForMetadata = false) => {
      clearPendingSeek();
      if (!Number.isFinite(targetPos) || targetPos <= 0) return;

      const applySeek = () => {
        const dur = audio.duration;
        if (Number.isFinite(dur) && dur > 0) {
          audio.currentTime = Math.min(targetPos, Math.max(0, dur - SEEK_END_CLAMP_SEC));
        } else {
          audio.currentTime = targetPos;
        }
        if (!audio.paused) {
          setMediaSessionPlaybackState('playing');
        }
      };

      if (!waitForMetadata && audio.readyState >= 1) {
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

  // Create HTMLAudioElement once, mount hidden in DOM for reliable mobile background/MediaSession binding, and bind stable listeners
  useEffect(() => {
    const audio =
      audioRef.current ??
      (typeof document !== 'undefined' ? document.createElement('audio') : new Audio());
    audio.preload = 'metadata';
    audio.hidden = true;
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');
    audio.setAttribute('x-webkit-airplay', 'allow');
    audio.playbackRate = playbackRateRef.current;
    if (typeof document !== 'undefined' && document.body && !audio.isConnected) {
      document.body.appendChild(audio);
    }
    audioRef.current = audio;

    let lastSavedTick = 0;

    const handleTrackEnded = () => {
      setIsPlaying(false);
      const { episodeId, cut } = activeTrackRef.current;
      if (episodeId && cut) {
        const bounds = getCutClipBounds(cut, audio.duration);
        const d = bounds.durationSec || cut.durationSec;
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

    const onPlay = () => {
      syntheticEndedGuardRef.current = false;
      setIsPlaying(true);
      setAudioError(null);
      setMediaSessionPlaybackState('playing');
      handleSleepTimerPlay();
    };
    const onPause = () => {
      if (isSwitchingTrackRef.current) {
        return;
      }
      setIsPlaying(false);
      setMediaSessionPlaybackState('paused');
      handleSleepTimerPause();
      if (syntheticEndedGuardRef.current) {
        syntheticEndedGuardRef.current = false;
        return;
      }
      if (awaitingNewSourceMetadataRef.current) {
        return;
      }
      const { episodeId, cut } = activeTrackRef.current;
      if (episodeId && cut) {
        const bounds = getCutClipBounds(cut, audio.duration);
        const relPos = toRelativeClipTime(audio.currentTime, cut, audio.duration);
        persistProgress(
          episodeId,
          cut.kind,
          relPos,
          bounds.durationSec || cut.durationSec
        );
      }
    };
    const onWaiting = () => setIsBuffering(true);
    const onCanPlay = () => {
      awaitingNewSourceMetadataRef.current = false;
      setIsBuffering(false);
    };
    const onLoadedMetadata = () => {
      awaitingNewSourceMetadataRef.current = false;
      setIsBuffering(false);
      const { cut } = activeTrackRef.current;
      const bounds = getCutClipBounds(cut, audio.duration);
      if (bounds.durationSec > 0) {
        setDuration(bounds.durationSec);
      }
    };
    const onTimeUpdate = () => {
      if (isSwitchingTrackRef.current || awaitingNewSourceMetadataRef.current) {
        return;
      }
      evaluateSleepTimer();
      const { episodeId, cut } = activeTrackRef.current;
      const bounds = getCutClipBounds(cut, audio.duration);
      const rawTime = audio.currentTime;
      if (
        episodeId &&
        cut &&
        bounds.hasClipEnd &&
        bounds.endSec > bounds.startSec &&
        !audio.paused &&
        rawTime >= bounds.endSec - SYNTHETIC_CLIP_END_TOLERANCE_SEC
      ) {
        syntheticEndedGuardRef.current = true;
        audio.pause();
        handleTrackEnded();
        return;
      }
      const t = toRelativeClipTime(rawTime, cut, audio.duration);
      const d = bounds.durationSec || cut?.durationSec || 0;
      setCurrentTime(t);
      if (d > 0) setDuration(d);
      const now = Date.now();
      if (episodeId && cut && now - lastSavedTick > PROGRESS_SAVE_INTERVAL_MS) {
        lastSavedTick = now;
        persistProgress(episodeId, cut.kind, t, d);
      }
    };
    const onEnded = () => {
      handleTrackEnded();
    };
    const onError = () => {
      awaitingNewSourceMetadataRef.current = false;
      if (suppressNextErrorRef.current) {
        suppressNextErrorRef.current = false;
        return;
      }
      setIsBuffering(false);
      setIsPlaying(false);
      setMediaSessionPlaybackState('paused');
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
      if (audio.isConnected) {
        audio.remove();
      }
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
      const offlineUrl = await resolveOfflineUrlForCut(nextAutoPlay.episode.id, resolvedCut);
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
      if (isSwitchingTrackRef.current || awaitingNewSourceMetadataRef.current) return;
      const audio = audioRef.current;
      const { episodeId, cut } = activeTrackRef.current;
      if (!audio || !episodeId || !cut) return;
      const bounds = getCutClipBounds(cut, audio.duration);
      const pos = toRelativeClipTime(audio.currentTime, cut, audio.duration);
      if (!Number.isFinite(pos) || pos <= 0) return;
      const dur = bounds.durationSec || cut.durationSec;
      flushProgressSnapshot(episodeId, cut.kind, pos, dur);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        const audio = audioRef.current;
        if (audio && !audio.paused && !audio.ended) {
          setMediaSessionPlaybackState('playing');
        }
        flushNow();
      }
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
    const bounds = getCutClipBounds(activeCut);
    const initialPos = saved && !saved.completed ? saved.positionSec : 0;
    setCurrentTime(initialPos);
    setDuration(bounds.durationSec || saved?.durationSec || 0);

    void (async () => {
      const offlineUrl = await resolveOfflineUrlForCut(activeEpisode.id, activeCut);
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
      const rawStart = toRawAudioTime(initialPos, activeCut);
      if (rawStart > 0) {
        scheduleSeekOnReady(audio, rawStart, true);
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

      // Guard against trailing pause/timeupdate events from the outgoing track
      // leaking the old episode's currentTime into the incoming episode's progress.
      isSwitchingTrackRef.current = true;
      awaitingNewSourceMetadataRef.current = true;
      clearPendingSeek();
      if (!audio.paused) {
        audio.pause();
      }
      syntheticEndedGuardRef.current = false;
      suppressNextErrorRef.current = false;
      setAudioError(null);
      setIsBuffering(true);
      activeTrackRef.current = { episodeId: episode.id, cut: resolvedCut };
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
      const bounds = getCutClipBounds(resolvedCut);
      setCurrentTime(startPos);
      setDuration(bounds.durationSec || saved?.durationSec || 0);

      let offlineUrl: string | null = null;
      let resolvedAudioSrc: string;

      const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      const knownDownloads = downloadedMapRef.current;
      const canSkipOfflineLookup =
        !isOfflineNow &&
        knownDownloads !== undefined &&
        !hasKnownOfflineCut(episode.id, resolvedCut, knownDownloads);

      if (
        preloaded &&
        preloaded.episodeId === episode.id &&
        preloaded.cutKind === resolvedCut.kind
      ) {
        offlineUrl = preloaded.objectUrl;
        resolvedAudioSrc = preloaded.resolvedUrl;
      } else if (canSkipOfflineLookup) {
        if (preloaded?.objectUrl) URL.revokeObjectURL(preloaded.objectUrl);
        resolvedAudioSrc = resolvedCut.audioUrl;
      } else {
        if (preloaded?.objectUrl) URL.revokeObjectURL(preloaded.objectUrl);
        offlineUrl = await resolveOfflineUrlForCut(episode.id, resolvedCut);
        if (requestId !== playRequestIdRef.current) {
          if (offlineUrl) URL.revokeObjectURL(offlineUrl);
          return;
        }
        resolvedAudioSrc = offlineUrl ?? resolvedCut.audioUrl;
      }

      if (!offlineUrl && isOfflineNow) {
        isSwitchingTrackRef.current = false;
        awaitingNewSourceMetadataRef.current = false;
        revokeActiveObjectUrl();
        audio.pause();
        suppressNextErrorRef.current = true;
        audio.removeAttribute('src');
        audio.load();
        setIsBuffering(false);
        setIsPlaying(false);
        setIsPlayingOffline(false);
        setMediaSessionPlaybackState('paused');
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

      // Reset readyState and currentTime synchronously for the new source before scheduling any seek
      audio.load();
      audio.volume = 1;
      audio.playbackRate = playbackRateRef.current;

      const rawStart = toRawAudioTime(startPos, resolvedCut);
      if (rawStart > 0) {
        scheduleSeekOnReady(audio, rawStart, true);
      }

      isSwitchingTrackRef.current = false;
      setMediaSessionPlaybackState('playing');

      try {
        await audio.play();
      } catch (err) {
        if (requestId !== playRequestIdRef.current || isAbortError(err)) return;
        awaitingNewSourceMetadataRef.current = false;
        setIsBuffering(false);
        setMediaSessionPlaybackState('paused');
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
          const bounds = getCutClipBounds(resolvedCut, audio.duration);
          const effectiveDur = bounds.durationSec || resolvedCut.durationSec;
          const relTime = toRelativeClipTime(audio.currentTime, resolvedCut, audio.duration);
          const atClipEnd =
            bounds.hasClipEnd &&
            bounds.endSec > bounds.startSec &&
            audio.currentTime >= bounds.endSec - SEEK_END_CLAMP_SEC;
          if (audio.ended || saved?.completed || atClipEnd) {
            clearPendingSeek();
            const rawZero = toRawAudioTime(0, resolvedCut, audio.duration);
            if (audio.readyState >= 1) {
              audio.currentTime = rawZero;
            } else if (rawZero > 0) {
              scheduleSeekOnReady(audio, rawZero);
            }
            setCurrentTime(0);
            persistProgress(episode.id, resolvedCut.kind, 0, effectiveDur, false);
          } else if (
            bounds.startSec > 0 &&
            audio.readyState >= 1 &&
            audio.currentTime < bounds.startSec - 1
          ) {
            audio.currentTime = toRawAudioTime(relTime, resolvedCut, audio.duration);
          }
          audio.volume = 1;
          setMediaSessionPlaybackState('playing');
          const requestId = ++playRequestIdRef.current;
          try {
            await audio.play();
          } catch (err) {
            if (requestId !== playRequestIdRef.current || isAbortError(err)) return;
            setMediaSessionPlaybackState('paused');
            setAudioError('Playback was blocked by browser autoplay rules. Tap Play again.');
          }
        } else {
          audio.pause();
        }
        return;
      }

      if (curEpId && curCut && !isSwitchingTrackRef.current && !awaitingNewSourceMetadataRef.current) {
        const curBounds = getCutClipBounds(curCut, audio.duration);
        const curRel = toRelativeClipTime(audio.currentTime, curCut, audio.duration);
        if (curRel > 0) {
          const existingCur = progressMapRef.current[getProgressKey(curEpId, curCut.kind)];
          if (!(existingCur?.completed && (audio.ended || audio.paused))) {
            persistProgress(
              curEpId,
              curCut.kind,
              curRel,
              curBounds.durationSec || curCut.durationSec
            );
          }
        }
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
    [clearPendingSeek, persistProgress, progressMapRef, scheduleSeekOnReady, startTrackAtPosition]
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

      if (
        !isSameTrack &&
        curEpId &&
        curCut &&
        !isSwitchingTrackRef.current &&
        !awaitingNewSourceMetadataRef.current
      ) {
        const curBounds = getCutClipBounds(curCut, audio.duration);
        const curRel = toRelativeClipTime(audio.currentTime, curCut, audio.duration);
        if (curRel > 0) {
          const existingCur = progressMapRef.current[getProgressKey(curEpId, curCut.kind)];
          if (!(existingCur?.completed && (audio.ended || audio.paused))) {
            persistProgress(
              curEpId,
              curCut.kind,
              curRel,
              curBounds.durationSec || curCut.durationSec
            );
          }
        }
      }

      const dur =
        (isSameTrack ? getCutClipBounds(resolvedCut, audio.duration).durationSec : 0) ||
        resolvedCut.durationSec;

      persistProgress(episode.id, resolvedCut.kind, 0, dur, false);

      if (isSameTrack) {
        if (source && source !== playbackSourceRef.current) {
          setPlaybackSource(source);
          writeLastPlayed({ episodeId: episode.id, cutKind: resolvedCut.kind, source });
        }
        clearPendingSeek();
        const rawZero = toRawAudioTime(0, resolvedCut, audio.duration);
        if (audio.readyState >= 1) {
          audio.currentTime = rawZero;
        } else if (rawZero > 0) {
          scheduleSeekOnReady(audio, rawZero);
        }
        setCurrentTime(0);
        audio.volume = 1;
        setMediaSessionPlaybackState('playing');
        const requestId = ++playRequestIdRef.current;
        try {
          await audio.play();
        } catch (err) {
          if (requestId !== playRequestIdRef.current || isAbortError(err)) return;
          setMediaSessionPlaybackState('paused');
          setAudioError('Tap Play to begin audio stream.');
        }
        return;
      }

      await startTrackAtPosition(episode, resolvedCut, 0, source);
    },
    [clearPendingSeek, persistProgress, progressMapRef, scheduleSeekOnReady, startTrackAtPosition]
  );

  const playCandidate = useCallback(
    async (next: AutoPlayCandidate | null) => {
      if (!next) return;
      const resolvedCut = resolveCut(next.episode, next.cutKind);
      if (!resolvedCut) return;

      const audio = audioRef.current;
      const { episodeId: curEpId, cut: curCut } = activeTrackRef.current;
      if (
        audio &&
        curEpId &&
        curCut &&
        !isSwitchingTrackRef.current &&
        !awaitingNewSourceMetadataRef.current
      ) {
        const curBounds = getCutClipBounds(curCut, audio.duration);
        const curRel = toRelativeClipTime(audio.currentTime, curCut, audio.duration);
        if (curRel > 0) {
          const existingCur = progressMapRef.current[getProgressKey(curEpId, curCut.kind)];
          if (!(existingCur?.completed && (audio.ended || audio.paused))) {
            persistProgress(
              curEpId,
              curCut.kind,
              curRel,
              curBounds.durationSec || curCut.durationSec
            );
          }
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
        (isCurrent && audio ? getCutClipBounds(resolvedCut, audio.duration).durationSec : 0) ||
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

  const pausePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
    }
  }, []);

  const resumePlayback = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !activeEpisode || !activeCut) return;
    if (!audio.src) {
      await playEpisodeCut(activeEpisode, activeCut.kind);
      return;
    }
    if (!audio.paused && !audio.ended) {
      setMediaSessionPlaybackState('playing');
      return;
    }
    clearDismissedContinue(getSeriesScopeKey(activeEpisode));
    const saved = progressMapRef.current[getProgressKey(activeEpisode.id, activeCut.kind)];
    const bounds = getCutClipBounds(activeCut, audio.duration);
    const effectiveDur = bounds.durationSec || activeCut.durationSec;
    const relTime = toRelativeClipTime(audio.currentTime, activeCut, audio.duration);
    const isAtCompletedBoundary =
      audio.ended ||
      (bounds.hasClipEnd &&
        bounds.endSec > bounds.startSec &&
        audio.currentTime >= bounds.endSec - SEEK_END_CLAMP_SEC) ||
      (Boolean(saved?.completed) &&
        (relTime <= 0 || (effectiveDur > 0 && relTime >= effectiveDur - SEEK_END_CLAMP_SEC)));
    if (isAtCompletedBoundary) {
      clearPendingSeek();
      const rawZero = toRawAudioTime(0, activeCut, audio.duration);
      if (audio.readyState >= 1) {
        audio.currentTime = rawZero;
      } else if (rawZero > 0) {
        scheduleSeekOnReady(audio, rawZero);
      }
      setCurrentTime(0);
      persistProgress(activeEpisode.id, activeCut.kind, 0, effectiveDur, false);
    } else if (
      bounds.startSec > 0 &&
      audio.readyState >= 1 &&
      audio.currentTime < bounds.startSec - 1
    ) {
      audio.currentTime = toRawAudioTime(relTime, activeCut, audio.duration);
    }
    audio.volume = 1;
    setMediaSessionPlaybackState('playing');
    const requestId = ++playRequestIdRef.current;
    try {
      await audio.play();
    } catch (err) {
      if (requestId !== playRequestIdRef.current || isAbortError(err)) return;
      setMediaSessionPlaybackState('paused');
      setAudioError('Unable to resume playback.');
    }
  }, [
    activeEpisode,
    activeCut,
    clearDismissedContinue,
    clearPendingSeek,
    persistProgress,
    playEpisodeCut,
    progressMapRef,
    scheduleSeekOnReady,
  ]);

  const togglePlayPause = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !activeEpisode || !activeCut) return;
    if (!audio.src || audio.paused || audio.ended) {
      await resumePlayback();
    } else {
      pausePlayback();
    }
  }, [activeEpisode, activeCut, pausePlayback, resumePlayback]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio || !Number.isFinite(seconds)) return;
      const { episodeId, cut } = activeTrackRef.current;
      const bounds = getCutClipBounds(cut, audio.duration);
      const maxDur = bounds.durationSec || durationRef.current;
      const clamped = Math.max(0, Math.min(seconds, maxDur || seconds));
      const rawTarget = toRawAudioTime(clamped, cut, audio.duration);
      if (audio.readyState >= 1) {
        audio.currentTime = rawTarget;
      } else if (rawTarget > 0) {
        scheduleSeekOnReady(audio, rawTarget);
      }
      setCurrentTime(clamped);
      if (episodeId && cut) {
        persistProgress(episodeId, cut.kind, clamped, maxDur);
      }
    },
    [persistProgress, scheduleSeekOnReady]
  );

  const skipBy = useCallback(
    (deltaSeconds: number) => {
      const audio = audioRef.current;
      const { cut } = activeTrackRef.current;
      const base =
        audio && audio.readyState >= 1
          ? toRelativeClipTime(audio.currentTime, cut, audio.duration)
          : currentTimeRef.current;
      seekTo(base + deltaSeconds);
    },
    [seekTo]
  );

  useMediaSession({
    activeEpisode,
    activeCut,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    playbackRate,
    hasNextTrack: Boolean(nextAutoPlay),
    onPlay: resumePlayback,
    onPause: pausePlayback,
    onSeekTo: seekTo,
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
