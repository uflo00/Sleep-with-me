import { useEffect, useRef } from 'react';
import type { AudioCut, UnifiedEpisode } from '../types/podcast';

const LOCKSCREEN_SKIP_BACK_SEC = -15;
const LOCKSCREEN_SKIP_FORWARD_SEC = 30;

function inferArtworkMimeType(url: string): string {
  const clean = url.split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  return 'image/png';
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

interface UseMediaSessionParams {
  activeEpisode: UnifiedEpisode | null;
  activeCut: AudioCut | null;
  hasNextTrack: boolean;
  onTogglePlayPause: () => void | Promise<void>;
  onSkipBy: (deltaSeconds: number) => void;
  onNextTrack: () => void | Promise<void>;
}

/**
 * Syncs Media Session metadata and lockscreen/headphone controls without tearing down
 * handlers on every progress tick.
 */
export function useMediaSession({
  activeEpisode,
  activeCut,
  hasNextTrack,
  onTogglePlayPause,
  onSkipBy,
  onNextTrack,
}: UseMediaSessionParams): void {
  const callbacksRef = useRef({ onTogglePlayPause, onSkipBy, onNextTrack });
  callbacksRef.current = { onTogglePlayPause, onSkipBy, onNextTrack };

  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      typeof MediaMetadata === 'undefined'
    ) {
      return;
    }

    if (!activeEpisode || !activeCut) {
      navigator.mediaSession.metadata = null;
      safeSetActionHandler('play', null);
      safeSetActionHandler('pause', null);
      safeSetActionHandler('seekbackward', null);
      safeSetActionHandler('seekforward', null);
      safeSetActionHandler('nexttrack', null);
      return;
    }

    const artworkSrc = activeEpisode.artworkUrl || activeEpisode.fallbackArtwork;
    const cutLabel =
      activeCut.kind === 'story'
        ? activeCut.isSynthetic
          ? 'Story ✨'
          : 'Story Only'
        : activeCut.kind === 'original'
          ? 'Original'
          : activeCut.isRemaster
            ? 'Remastered'
            : 'Full Episode';

    navigator.mediaSession.metadata = new MediaMetadata({
      title: activeEpisode.displayTitle,
      artist: 'Drew Ackerman · Sleep With Me',
      album: `${activeEpisode.series} (${cutLabel})`,
      artwork: [
        {
          src: artworkSrc,
          sizes: '512x512',
          type: inferArtworkMimeType(artworkSrc),
        },
      ],
    });

    safeSetActionHandler('play', () => void callbacksRef.current.onTogglePlayPause());
    safeSetActionHandler('pause', () => void callbacksRef.current.onTogglePlayPause());
    safeSetActionHandler('seekbackward', () =>
      callbacksRef.current.onSkipBy(LOCKSCREEN_SKIP_BACK_SEC)
    );
    safeSetActionHandler('seekforward', () =>
      callbacksRef.current.onSkipBy(LOCKSCREEN_SKIP_FORWARD_SEC)
    );
    safeSetActionHandler(
      'nexttrack',
      hasNextTrack ? () => void callbacksRef.current.onNextTrack() : null
    );

    return () => {
      safeSetActionHandler('play', null);
      safeSetActionHandler('pause', null);
      safeSetActionHandler('seekbackward', null);
      safeSetActionHandler('seekforward', null);
      safeSetActionHandler('nexttrack', null);
    };
  }, [activeEpisode, activeCut, hasNextTrack]);
}
