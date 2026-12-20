import { useCallback, useRef } from 'react';
import { SEEK_END_CLAMP_SEC, setMediaSessionPlaybackState } from './audioUtils';

/**
 * Manages deferred `loadedmetadata` seeks when switching audio sources or
 * restoring a saved position before audio metadata has arrived.
 */
export function useAudioSeekQueue() {
  const pendingSeekCleanupRef = useRef<(() => void) | null>(null);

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

  return { clearPendingSeek, scheduleSeekOnReady };
}
