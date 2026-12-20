import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useBedtimePlayer } from '../hooks/useBedtimePlayer';
import type { UnifiedEpisode } from '../types/podcast';
import { useCatalogContext } from './CatalogContext';
import { useOfflineLibraryContext } from './OfflineLibraryContext';

type FullPlayerReturn = ReturnType<typeof useBedtimePlayer>;

/**
 * High-frequency playback clock values (updates multiple times/sec during playback).
 * Kept in its own context so catalog/list views do not re-render on audio `timeupdate`.
 */
export interface PlayerClockContextValue {
  currentTime: number;
  duration: number;
  isBuffering: boolean;
  sleepRemainingSec: number | null;
}

/**
 * Stable playback state and actions that change only on track/play/progress/library transitions.
 */
export type PlayerStateContextValue = Omit<
  FullPlayerReturn,
  'currentTime' | 'duration' | 'isBuffering' | 'sleepRemainingSec'
> & {
  allPlayableEpisodes: UnifiedEpisode[];
};

const PlayerStateContext = createContext<PlayerStateContextValue | null>(null);
const PlayerClockContext = createContext<PlayerClockContextValue | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { episodes, homeRecentEpisodes } = useCatalogContext();
  const offline = useOfflineLibraryContext();

  // Include downloaded episode snapshots so offline audio stays playable even if feeds switch or catalog cache is absent
  const allPlayableEpisodes = useMemo(() => {
    if (offline.downloadedMetaList.length === 0) return episodes;
    const extras: UnifiedEpisode[] = [];
    const seen = new Set<string>(episodes.map((e) => e.id));
    for (const meta of offline.downloadedMetaList) {
      if (!seen.has(meta.episodeId)) {
        seen.add(meta.episodeId);
        extras.push(meta.episodeSnapshot);
      }
    }
    return extras.length > 0 ? [...episodes, ...extras] : episodes;
  }, [episodes, offline.downloadedMetaList]);

  const player = useBedtimePlayer(
    allPlayableEpisodes,
    homeRecentEpisodes,
    offline.downloadedVersion,
    offline.downloadedMap
  );

  const clockValue = useMemo<PlayerClockContextValue>(
    () => ({
      currentTime: player.currentTime,
      duration: player.duration,
      isBuffering: player.isBuffering,
      sleepRemainingSec: player.sleepRemainingSec,
    }),
    [player.currentTime, player.duration, player.isBuffering, player.sleepRemainingSec]
  );

  const stateValue = useMemo<PlayerStateContextValue>(
    () => ({
      allPlayableEpisodes,
      activeEpisode: player.activeEpisode,
      activeCut: player.activeCut,
      activeCutKind: player.activeCutKind,
      autoPlay: player.autoPlay,
      toggleAutoPlay: player.toggleAutoPlay,
      nextAutoPlay: player.nextAutoPlay,
      playNextAutoPlay: player.playNextAutoPlay,
      nextSameType: player.nextSameType,
      playNextSameType: player.playNextSameType,
      isEpisodeDone: player.isEpisodeDone,
      isPlaying: player.isPlaying,
      isPlayingOffline: player.isPlayingOffline,
      audioError: player.audioError,
      playbackRate: player.playbackRate,
      setPlaybackRate: player.setPlaybackRate,
      progressMap: player.progressMap,
      likedSeries: player.likedSeries,
      dismissedUpNext: player.dismissedUpNext,
      sleepTimerMode: player.sleepTimerMode,
      setSleepTimerMode: player.setSleepTimerMode,
      playEpisodeCut: player.playEpisodeCut,
      restartEpisodeCut: player.restartEpisodeCut,
      markEpisodeCutFinished: player.markEpisodeCutFinished,
      dismissEpisodeProgress: player.dismissEpisodeProgress,
      dismissUpNext: player.dismissUpNext,
      removeSeriesFromContinue: player.removeSeriesFromContinue,
      togglePlayPause: player.togglePlayPause,
      seekTo: player.seekTo,
      skipBy: player.skipBy,
      toggleLikeSeries: player.toggleLikeSeries,
    }),
    [
      allPlayableEpisodes,
      player.activeEpisode,
      player.activeCut,
      player.activeCutKind,
      player.autoPlay,
      player.toggleAutoPlay,
      player.nextAutoPlay,
      player.playNextAutoPlay,
      player.nextSameType,
      player.playNextSameType,
      player.isEpisodeDone,
      player.isPlaying,
      player.isPlayingOffline,
      player.audioError,
      player.playbackRate,
      player.setPlaybackRate,
      player.progressMap,
      player.likedSeries,
      player.dismissedUpNext,
      player.sleepTimerMode,
      player.setSleepTimerMode,
      player.playEpisodeCut,
      player.restartEpisodeCut,
      player.markEpisodeCutFinished,
      player.dismissEpisodeProgress,
      player.dismissUpNext,
      player.removeSeriesFromContinue,
      player.togglePlayPause,
      player.seekTo,
      player.skipBy,
      player.toggleLikeSeries,
    ]
  );

  return (
    <PlayerStateContext.Provider value={stateValue}>
      <PlayerClockContext.Provider value={clockValue}>{children}</PlayerClockContext.Provider>
    </PlayerStateContext.Provider>
  );
}

export function usePlayerState(): PlayerStateContextValue {
  const ctx = useContext(PlayerStateContext);
  if (!ctx) {
    throw new Error('usePlayerState must be used inside <PlayerProvider>.');
  }
  return ctx;
}

export function usePlayerClock(): PlayerClockContextValue {
  const ctx = useContext(PlayerClockContext);
  if (!ctx) {
    throw new Error('usePlayerClock must be used inside <PlayerProvider>.');
  }
  return ctx;
}
