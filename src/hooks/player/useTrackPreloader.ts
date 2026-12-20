import { useCallback, useEffect, useRef } from 'react';
import type { AutoPlayCandidate } from '../../lib/autoPlay';
import { resolveCut } from '../../lib/episodeProgress';
import type { CutKind } from '../../types/podcast';
import { resolveOfflineUrlForCut, type PreloadedNextTrack } from './audioUtils';

/**
 * Manages OPFS/Blob Object URL ownership for the active track and pre-resolves
 * the next Auto Play track ahead of time so `ended` can swap `audio.src` and
 * call `audio.play()` synchronously on mobile WebKit without an async gap.
 */
export function useTrackPreloader(
  autoPlay: boolean,
  nextAutoPlay: AutoPlayCandidate | null,
  offlineVersion: number
) {
  const activeObjectUrlRef = useRef<string | null>(null);
  const preloadedNextRef = useRef<PreloadedNextTrack | null>(null);

  const revokeActiveObjectUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const setActiveObjectUrl = useCallback(
    (objectUrl: string | null) => {
      revokeActiveObjectUrl();
      activeObjectUrlRef.current = objectUrl;
    },
    [revokeActiveObjectUrl]
  );

  const revokePreloadedNext = useCallback(() => {
    if (preloadedNextRef.current?.objectUrl) {
      URL.revokeObjectURL(preloadedNextRef.current.objectUrl);
    }
    preloadedNextRef.current = null;
  }, []);

  const consumePreloadedNext = useCallback(
    (episodeId: string, cutKind: CutKind): PreloadedNextTrack | null => {
      const current = preloadedNextRef.current;
      if (current && current.episodeId === episodeId && current.cutKind === cutKind) {
        preloadedNextRef.current = null;
        return current;
      }
      return null;
    },
    []
  );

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

  return {
    setActiveObjectUrl,
    revokeActiveObjectUrl,
    revokePreloadedNext,
    consumePreloadedNext,
  };
}
