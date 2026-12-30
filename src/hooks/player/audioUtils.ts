import type { AudioCut, CutKind, OfflineDownloadMeta, ProgressEntry } from '../../types/podcast';
import {
  getCutClipBounds,
  getProgressKey,
  toRelativeClipTime,
} from '../../lib/episodeProgress';
import { makeOfflineKey } from '../../lib/offlinePlanner';
import { getOfflineAudioUrl } from '../../lib/offlineStorage';

export const PROGRESS_SAVE_INTERVAL_MS = 4_000;
export const SEEK_END_CLAMP_SEC = 2;
export const SYNTHETIC_CLIP_END_TOLERANCE_SEC = 0.25;

export interface PreloadedNextTrack {
  episodeId: string;
  cutKind: CutKind;
  resolvedUrl: string;
  objectUrl: string | null;
  isOffline: boolean;
}

export interface LoadedAudioTrack {
  episodeId: string | null;
  cutKind: CutKind | null;
}

export function isAudioLoadedForTrack(
  loaded: LoadedAudioTrack,
  target: LoadedAudioTrack,
  audioSrc: string | null | undefined,
  isSwitchingTrack: boolean
): boolean {
  if (isSwitchingTrack) return false;
  if (!target.episodeId || !target.cutKind || !audioSrc) return false;
  return loaded.episodeId === target.episodeId && loaded.cutKind === target.cutKind;
}

export function applyPlaybackRate(audio: HTMLAudioElement, rate: number): void {
  if (!Number.isFinite(rate) || rate <= 0) return;
  if (audio.defaultPlaybackRate !== rate) {
    audio.defaultPlaybackRate = rate;
  }
  if (audio.playbackRate !== rate) {
    audio.playbackRate = rate;
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function setMediaSessionPlaybackState(state: MediaSessionPlaybackState): void {
  try {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = state;
    }
  } catch {
    // Ignore on platforms with partial MediaSession support
  }
}

export function hasKnownOfflineCut(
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

export async function resolveOfflineUrlForCut(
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

/**
 * Creates (or configures) the single managed HTMLAudioElement mounted hidden
 * in the DOM for reliable mobile background playback and Media Session binding.
 */
export function ensureManagedAudioElement(
  existing: HTMLAudioElement | null,
  playbackRate: number
): HTMLAudioElement {
  const audio =
    existing ?? (typeof document !== 'undefined' ? document.createElement('audio') : new Audio());
  audio.preload = 'metadata';
  audio.hidden = true;
  audio.setAttribute('playsinline', '');
  audio.setAttribute('webkit-playsinline', '');
  audio.setAttribute('x-webkit-airplay', 'allow');
  applyPlaybackRate(audio, playbackRate);
  if (typeof document !== 'undefined' && document.body && !audio.isConnected) {
    document.body.appendChild(audio);
  }
  return audio;
}

/**
 * Persists the outgoing track's relative position before switching tracks,
 * without overwriting an already-completed entry when paused/ended.
 */
export function persistOutgoingTrackProgress(
  audio: HTMLAudioElement | null,
  curEpId: string | null,
  curCut: AudioCut | null,
  isSwitching: boolean,
  awaitingMetadata: boolean,
  progressMap: Record<string, ProgressEntry>,
  persistProgress: (
    episodeId: string,
    cutKind: CutKind,
    positionSec: number,
    durationSec: number,
    completed?: boolean
  ) => void
): void {
  if (!audio || !curEpId || !curCut || isSwitching || awaitingMetadata) return;
  const curBounds = getCutClipBounds(curCut, audio.duration);
  const curRel = toRelativeClipTime(audio.currentTime, curCut, audio.duration);
  if (curRel <= 0) return;
  const existingCur = progressMap[getProgressKey(curEpId, curCut.kind)];
  if (existingCur?.completed && (audio.ended || audio.paused)) return;
  persistProgress(
    curEpId,
    curCut.kind,
    curRel,
    curBounds.durationSec || curCut.durationSec
  );
}
