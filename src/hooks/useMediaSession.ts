import { useEffect, useRef } from 'react';
import type { AudioCut, UnifiedEpisode } from '../types/podcast';

const LOCKSCREEN_SKIP_BACK_SEC = -15;
const LOCKSCREEN_SKIP_FORWARD_SEC = 30;
const POSITION_SYNC_INTERVAL_MS = 5_000;

function inferArtworkMimeType(url: string): string {
  const clean = url.split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  return 'image/png';
}

function resolveAbsoluteArtworkUrl(src: string): string {
  if (!src) return '';
  try {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return new URL(src, window.location.origin).href;
    }
  } catch {
    // Keep original URL if parsing fails
  }
  return src;
}

function safeSetActionHandler(
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
): void {
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // Some WebViews / older Safari builds reject specific MediaSession actions
  }
}

function safeSetPlaybackState(state: MediaSessionPlaybackState): void {
  try {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = state;
    }
  } catch {
    // Ignore on platforms with read-only or partial MediaSession implementations
  }
}

function safeSetPositionState(duration: number, position: number, playbackRate: number): void {
  try {
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      typeof navigator.mediaSession.setPositionState !== 'function'
    ) {
      return;
    }
    if (!Number.isFinite(duration) || duration <= 0) return;
    const safeRate =
      Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const safePosition = Number.isFinite(position)
      ? Math.max(0, Math.min(position, duration))
      : 0;
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: safeRate,
      position: safePosition,
    });
  } catch {
    // Some browsers reject setPositionState during transitions
  }
}

interface UseMediaSessionParams {
  activeEpisode: UnifiedEpisode | null;
  activeCut: AudioCut | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  hasNextTrack: boolean;
  onPlay: () => void | Promise<void>;
  onPause: () => void;
  onSeekTo: (seconds: number) => void;
  onSkipBy: (deltaSeconds: number) => void;
  onNextTrack: () => void | Promise<void>;
}

/**
 * Syncs Media Session metadata, playbackState, positionState, and lockscreen/headphone
 * controls without tearing down handlers during catalog refreshes or progress ticks.
 */
export function useMediaSession({
  activeEpisode,
  activeCut,
  isPlaying,
  isBuffering,
  currentTime,
  duration,
  playbackRate,
  hasNextTrack,
  onPlay,
  onPause,
  onSeekTo,
  onSkipBy,
  onNextTrack,
}: UseMediaSessionParams): void {
  const callbacksRef = useRef({ onPlay, onPause, onSeekTo, onSkipBy, onNextTrack });
  callbacksRef.current = { onPlay, onPause, onSeekTo, onSkipBy, onNextTrack };

  const episodeId = activeEpisode?.id ?? null;
  const displayTitle = activeEpisode?.displayTitle ?? '';
  const series = activeEpisode?.series ?? '';
  const rawArtworkSrc = activeEpisode
    ? activeEpisode.artworkUrl || activeEpisode.fallbackArtwork
    : '';
  const artworkSrc = resolveAbsoluteArtworkUrl(rawArtworkSrc);
  const cutLabel = !activeCut
    ? ''
    : activeCut.kind === 'story'
      ? activeCut.isSynthetic
        ? 'Story ✨'
        : 'Story Only'
      : activeCut.kind === 'original'
        ? 'Original'
        : activeCut.isRemaster
          ? 'Remastered'
          : 'Full Episode';
  const hasActiveTrack = Boolean(episodeId && activeCut);

  // Register metadata and action handlers keyed on primitive values so background
  // catalog refreshes do not tear down or reset active lockscreen controls.
  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      typeof MediaMetadata === 'undefined'
    ) {
      return;
    }

    if (!hasActiveTrack) {
      navigator.mediaSession.metadata = null;
      safeSetPlaybackState('none');
      safeSetActionHandler('play', null);
      safeSetActionHandler('pause', null);
      safeSetActionHandler('stop', null);
      safeSetActionHandler('seekbackward', null);
      safeSetActionHandler('seekforward', null);
      safeSetActionHandler('seekto', null);
      safeSetActionHandler('nexttrack', null);
      return;
    }

    navigator.mediaSession.metadata = new MediaMetadata({
      title: displayTitle,
      artist: 'Drew Ackerman · Sleep With Me',
      album: `${series} (${cutLabel})`,
      artwork: artworkSrc
        ? [
            {
              src: artworkSrc,
              sizes: '512x512',
              type: inferArtworkMimeType(artworkSrc),
            },
          ]
        : [],
    });

    safeSetActionHandler('play', () => void callbacksRef.current.onPlay());
    safeSetActionHandler('pause', () => callbacksRef.current.onPause());
    safeSetActionHandler('stop', () => callbacksRef.current.onPause());
    safeSetActionHandler('seekbackward', (details) =>
      callbacksRef.current.onSkipBy(
        details?.seekOffset ? -Math.abs(details.seekOffset) : LOCKSCREEN_SKIP_BACK_SEC
      )
    );
    safeSetActionHandler('seekforward', (details) =>
      callbacksRef.current.onSkipBy(
        details?.seekOffset ? Math.abs(details.seekOffset) : LOCKSCREEN_SKIP_FORWARD_SEC
      )
    );
    safeSetActionHandler('seekto', (details) => {
      if (typeof details?.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        callbacksRef.current.onSeekTo(details.seekTime);
      }
    });
    safeSetActionHandler(
      'nexttrack',
      hasNextTrack ? () => void callbacksRef.current.onNextTrack() : null
    );
  }, [hasActiveTrack, episodeId, displayTitle, series, cutLabel, artworkSrc, hasNextTrack]);

  // Only clear action handlers on unmount
  useEffect(() => {
    return () => {
      if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
      safeSetActionHandler('play', null);
      safeSetActionHandler('pause', null);
      safeSetActionHandler('stop', null);
      safeSetActionHandler('seekbackward', null);
      safeSetActionHandler('seekforward', null);
      safeSetActionHandler('seekto', null);
      safeSetActionHandler('nexttrack', null);
    };
  }, []);

  // Explicitly keep playbackState synced (including while seeking/buffering Story ✨ cuts)
  // so mobile browsers retain foreground audio focus across screen locks.
  useEffect(() => {
    if (!hasActiveTrack) {
      safeSetPlaybackState('none');
      return;
    }
    safeSetPlaybackState(isPlaying || isBuffering ? 'playing' : 'paused');
  }, [hasActiveTrack, isPlaying, isBuffering]);

  // Keep lock-screen scrubber position/duration synced without flooding every tick
  const lastPositionSyncRef = useRef<{
    episodeId: string | null;
    cutLabel: string;
    isPlaying: boolean;
    duration: number;
    playbackRate: number;
    position: number;
    syncedAt: number;
  }>({
    episodeId: null,
    cutLabel: '',
    isPlaying: false,
    duration: 0,
    playbackRate: 1,
    position: 0,
    syncedAt: 0,
  });

  useEffect(() => {
    if (!hasActiveTrack || duration <= 0) return;
    const now = Date.now();
    const prev = lastPositionSyncRef.current;
    const trackChanged = prev.episodeId !== episodeId || prev.cutLabel !== cutLabel;
    const stateChanged =
      prev.isPlaying !== isPlaying ||
      Math.abs(prev.duration - duration) >= 1 ||
      prev.playbackRate !== playbackRate;
    const jumped = Math.abs(currentTime - prev.position) >= 3;
    const intervalElapsed = now - prev.syncedAt >= POSITION_SYNC_INTERVAL_MS;

    if (!trackChanged && !stateChanged && !jumped && !intervalElapsed) return;

    lastPositionSyncRef.current = {
      episodeId,
      cutLabel,
      isPlaying,
      duration,
      playbackRate,
      position: currentTime,
      syncedAt: now,
    };
    safeSetPositionState(duration, currentTime, playbackRate);
  }, [hasActiveTrack, episodeId, cutLabel, isPlaying, duration, playbackRate, currentTime]);
}
