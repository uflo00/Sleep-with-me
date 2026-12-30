import { useCallback, useRef } from 'react';
import { SEEK_END_CLAMP_SEC, setMediaSessionPlaybackState } from './audioUtils';

export interface AudioSeekQueue {
  clearPendingSeek: () => void;
  scheduleSeekOnReady: (
    audio: HTMLAudioElement,
    targetPos: number,
    waitForMetadata?: boolean
  ) => void;
}

export function createAudioSeekQueue(): AudioSeekQueue {
  let pendingSeekCleanup: (() => void) | null = null;

  const clearPendingSeek = () => {
    if (pendingSeekCleanup) {
      pendingSeekCleanup();
      pendingSeekCleanup = null;
    }
  };

  const scheduleSeekOnReady = (
    audio: HTMLAudioElement,
    targetPos: number,
    waitForMetadata = false
  ) => {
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
    pendingSeekCleanup = () => {
      audio.removeEventListener('loadedmetadata', onReady);
    };
  };

  return { clearPendingSeek, scheduleSeekOnReady };
}

/**
 * Manages deferred `loadedmetadata` seeks when switching audio sources or
 * restoring a saved position before audio metadata has arrived.
 */
export function useAudioSeekQueue(): AudioSeekQueue {
  const queueRef = useRef<AudioSeekQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = createAudioSeekQueue();
  }

  const clearPendingSeek = useCallback(() => {
    queueRef.current?.clearPendingSeek();
  }, []);

  const scheduleSeekOnReady = useCallback(
    (audio: HTMLAudioElement, targetPos: number, waitForMetadata = false) => {
      queueRef.current?.scheduleSeekOnReady(audio, targetPos, waitForMetadata);
    },
    []
  );

  return { clearPendingSeek, scheduleSeekOnReady };
}
