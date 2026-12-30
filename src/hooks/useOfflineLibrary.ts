import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioCut,
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  OfflinePreferences,
  StorageEstimateInfo,
  UnifiedEpisode,
} from '../types/podcast';
import { makeOfflineKey } from '../lib/offlinePlanner';
import {
  clearAllOfflineAudio,
  deleteOfflineAudioBatch,
  getStorageEstimate,
  listOfflineDownloads,
  readOfflinePreferences,
  requestPersistentStorage,
  saveOfflineAudioFromResponse,
  writeOfflinePreferences,
} from '../lib/offlineStorage';

const MAX_CONCURRENT_DOWNLOADS = 2;
const PROGRESS_THROTTLE_MS = 150;

interface QueuedTask {
  key: string;
  episode: UnifiedEpisode;
  cut: AudioCut;
}

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

function isAbortError(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === 'AbortError';
}

function formatDownloadError(err: unknown): string {
  if (err instanceof DOMException && err.name === 'QuotaExceededError') {
    return 'Device storage is full. Remove some downloads to free up space.';
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You appear to be offline.';
  }
  if (err instanceof TypeError) {
    return 'Audio host blocked browser download (CORS) or network failed.';
  }
  return err instanceof Error ? err.message : 'Download failed.';
}

async function fetchAudioForOffline(
  audioUrl: string,
  signal: AbortSignal
): Promise<Response> {
  const directRes = await fetch(audioUrl, {
    mode: 'cors',
    credentials: 'omit',
    signal,
  });
  if (!directRes.ok) {
    throw new Error(`Audio server returned HTTP ${directRes.status}`);
  }
  return directRes;
}

export function useOfflineLibrary() {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [hydrated, setHydrated] = useState(false);
  const [downloadedMap, setDownloadedMap] = useState<Record<string, OfflineDownloadMeta>>({});
  const [downloadedVersion, setDownloadedVersion] = useState(0);
  const [jobs, setJobs] = useState<Record<string, DownloadJobState>>({});
  const [preferences, setPreferences] = useState<OfflinePreferences>(() => readOfflinePreferences());
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimateInfo | null>(null);

  const queueRef = useRef<QueuedTask[]>([]);
  const activeControllersRef = useRef<Map<string, AbortController>>(new Map());
  const activeTaskPromisesRef = useRef<Map<string, Promise<void>>>(new Map());
  const downloadedMapRef = useRef(downloadedMap);
  downloadedMapRef.current = downloadedMap;
  const persistRequestedRef = useRef(false);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const mountedRef = useRef(true);

  const refreshStorageEstimate = useCallback(async () => {
    const est = await getStorageEstimate();
    if (mountedRef.current) {
      setStorageEstimate(est);
    }
  }, []);

  // Hydrate offline downloads from IndexedDB on mount
  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const init = async () => {
      const [items, est] = await Promise.all([listOfflineDownloads(), getStorageEstimate()]);
      if (cancelled) return;
      const map: Record<string, OfflineDownloadMeta> = {};
      for (const item of items) {
        map[item.key] = item;
      }
      setDownloadedMap(map);
      setDownloadedVersion((v) => v + 1);
      setStorageEstimate(est);
      setHydrated(true);
    };
    void init();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      for (const controller of activeControllersRef.current.values()) {
        controller.abort();
      }
      activeControllersRef.current.clear();
      queueRef.current = [];
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, []);

  // Track browser online / offline events
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const syncWakeLock = useCallback(async (shouldHold: boolean) => {
    if (typeof navigator === 'undefined') return;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (shouldHold) {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState &&
        document.visibilityState !== 'visible'
      ) {
        return;
      }
      if ((!wakeLockRef.current || wakeLockRef.current.released) && nav.wakeLock?.request) {
        try {
          const sentinel = await nav.wakeLock.request('screen');
          sentinel.addEventListener?.('release', () => {
            if (wakeLockRef.current === sentinel) {
              wakeLockRef.current = null;
            }
          });
          wakeLockRef.current = sentinel;
        } catch {
          // Wake lock optional; ignore permission / unsupported errors
        }
      }
    } else if (wakeLockRef.current) {
      const current = wakeLockRef.current;
      wakeLockRef.current = null;
      try {
        await current.release();
      } catch {
        // ignore
      }
    }
  }, []);

  // Re-acquire Screen Wake Lock when returning to the foreground with active downloads
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        (activeControllersRef.current.size > 0 || queueRef.current.length > 0)
      ) {
        void syncWakeLock(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [syncWakeLock]);

  const pumpQueueRef = useRef<() => void>(() => {});

  const runTask = useCallback(
    async (task: QueuedTask) => {
      const controller = new AbortController();
      activeControllersRef.current.set(task.key, controller);
      void syncWakeLock(true);

      if (!persistRequestedRef.current) {
        persistRequestedRef.current = true;
        void requestPersistentStorage();
      }

      if (mountedRef.current) {
        setJobs((prev) => ({
          ...prev,
          [task.key]: {
            key: task.key,
            episodeId: task.episode.id,
            cutKind: task.cut.kind,
            episodeTitle: task.episode.displayTitle,
            series: task.episode.series,
            status: 'downloading',
            receivedBytes: 0,
            totalBytes: null,
            progress: 0,
          },
        }));
      }

      let lastProgressEmit = 0;

      try {
        const response = await fetchAudioForOffline(
          task.cut.audioUrl,
          controller.signal
        );

        const savedMeta = await saveOfflineAudioFromResponse({
          episode: task.episode,
          cutKind: task.cut.kind,
          audioUrl: task.cut.audioUrl,
          durationSec: task.cut.durationSec,
          response,
          signal: controller.signal,
          onProgress: (receivedBytes, totalBytes) => {
            const now = Date.now();
            if (now - lastProgressEmit < PROGRESS_THROTTLE_MS && (!totalBytes || receivedBytes < totalBytes)) {
              return;
            }
            lastProgressEmit = now;
            if (!mountedRef.current || controller.signal.aborted) return;
            const progress =
              totalBytes && totalBytes > 0 ? Math.min(0.99, receivedBytes / totalBytes) : 0;
            setJobs((prev) => {
              const cur = prev[task.key];
              if (!cur || cur.status !== 'downloading') return prev;
              return {
                ...prev,
                [task.key]: {
                  ...cur,
                  receivedBytes,
                  totalBytes,
                  progress,
                },
              };
            });
          },
        });

        if (controller.signal.aborted) {
          await deleteOfflineAudioBatch([task.key]);
          return;
        }
        if (savedMeta.sizeBytes <= 0) {
          await deleteOfflineAudioBatch([task.key]);
          throw new Error('Downloaded audio file was empty (0 bytes).');
        }

        if (mountedRef.current && !controller.signal.aborted) {
          setDownloadedMap((prev) => ({ ...prev, [task.key]: savedMeta }));
          setDownloadedVersion((v) => v + 1);
          setJobs((prev) => {
            if (!(task.key in prev)) return prev;
            const next = { ...prev };
            delete next[task.key];
            return next;
          });
          void refreshStorageEstimate();
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) {
          if (mountedRef.current) {
            setJobs((prev) => {
              if (!(task.key in prev)) return prev;
              const next = { ...prev };
              delete next[task.key];
              return next;
            });
          }
        } else if (mountedRef.current) {
          const message = formatDownloadError(err);
          setJobs((prev) => ({
            ...prev,
            [task.key]: {
              key: task.key,
              episodeId: task.episode.id,
              cutKind: task.cut.kind,
              episodeTitle: task.episode.displayTitle,
              series: task.episode.series,
              status: 'error',
              receivedBytes: 0,
              totalBytes: null,
              progress: 0,
              error: message,
            },
          }));
        }
      } finally {
        if (activeControllersRef.current.get(task.key) === controller) {
          activeControllersRef.current.delete(task.key);
        }
        pumpQueueRef.current();
      }
    },
    [refreshStorageEstimate, syncWakeLock]
  );

  const pumpQueue = useCallback(() => {
    while (
      activeControllersRef.current.size < MAX_CONCURRENT_DOWNLOADS &&
      queueRef.current.length > 0
    ) {
      const next = queueRef.current.shift();
      if (!next) break;
      if (downloadedMapRef.current[next.key] || activeControllersRef.current.has(next.key)) {
        continue;
      }
      const taskPromise = runTask(next);
      activeTaskPromisesRef.current.set(next.key, taskPromise);
      void taskPromise.finally(() => {
        if (activeTaskPromisesRef.current.get(next.key) === taskPromise) {
          activeTaskPromisesRef.current.delete(next.key);
        }
      });
    }

    if (activeControllersRef.current.size === 0 && queueRef.current.length === 0) {
      void syncWakeLock(false);
    }
  }, [runTask, syncWakeLock]);

  pumpQueueRef.current = pumpQueue;

  const enqueueBatch = useCallback(
    (items: ReadonlyArray<{ episode: UnifiedEpisode; cut: AudioCut }>) => {
      const queuedMapAdditions: Record<string, DownloadJobState> = {};

      for (const { episode, cut } of items) {
        const key = makeOfflineKey(episode.id, cut.kind);
        if (downloadedMapRef.current[key]) continue;
        if (activeControllersRef.current.has(key)) continue;
        if (queueRef.current.some((t) => t.key === key)) continue;

        queueRef.current.push({
          key,
          episode,
          cut,
        });

        queuedMapAdditions[key] = {
          key,
          episodeId: episode.id,
          cutKind: cut.kind,
          episodeTitle: episode.displayTitle,
          series: episode.series,
          status: 'queued',
          receivedBytes: 0,
          totalBytes: null,
          progress: 0,
        };
      }

      if (Object.keys(queuedMapAdditions).length > 0) {
        setJobs((prev) => ({ ...prev, ...queuedMapAdditions }));
        pumpQueue();
      }
    },
    [pumpQueue]
  );

  const downloadCut = useCallback(
    (episode: UnifiedEpisode, cut: AudioCut) => {
      enqueueBatch([{ episode, cut }]);
    },
    [enqueueBatch]
  );

  const cancelDownload = useCallback(
    (key: string) => {
      queueRef.current = queueRef.current.filter((t) => t.key !== key);
      const controller = activeControllersRef.current.get(key);
      if (controller) {
        controller.abort();
      }
      setJobs((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      pumpQueue();
    },
    [pumpQueue]
  );

  const cancelDownloadKeys = useCallback(
    (keys: string[]) => {
      if (keys.length === 0) return;
      const keySet = new Set(keys);
      queueRef.current = queueRef.current.filter((t) => !keySet.has(t.key));
      for (const key of keySet) {
        activeControllersRef.current.get(key)?.abort();
      }
      setJobs((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const key of keySet) {
          if (key in next) {
            delete next[key];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      pumpQueue();
    },
    [pumpQueue]
  );

  const cancelAllDownloads = useCallback(() => {
    queueRef.current = [];
    for (const controller of activeControllersRef.current.values()) {
      controller.abort();
    }
    setJobs((prev) => {
      const next: Record<string, DownloadJobState> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.status === 'error') next[k] = v;
      }
      return next;
    });
    void syncWakeLock(false);
  }, [syncWakeLock]);

  const dismissJobError = useCallback((key: string) => {
    setJobs((prev) => {
      if (prev[key]?.status !== 'error') return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const clearFailedJobs = useCallback(() => {
    setJobs((prev) => {
      let changed = false;
      const next: Record<string, DownloadJobState> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.status !== 'error') next[k] = v;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  const removeDownloadKeys = useCallback(
    async (keys: string[]) => {
      if (keys.length === 0) return;
      const inflight = keys
        .map((k) => activeTaskPromisesRef.current.get(k))
        .filter((p): p is Promise<void> => Boolean(p));
      cancelDownloadKeys(keys);
      const keySet = new Set(keys);
      setDownloadedMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const k of keySet) {
          if (k in next) {
            delete next[k];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      if (inflight.length > 0) {
        await Promise.allSettled(inflight);
      }
      await deleteOfflineAudioBatch(keys);
      if (mountedRef.current) {
        setDownloadedVersion((v) => v + 1);
      }
      await refreshStorageEstimate();
    },
    [cancelDownloadKeys, refreshStorageEstimate]
  );

  const removeDownload = useCallback(
    async (key: string) => {
      await removeDownloadKeys([key]);
    },
    [removeDownloadKeys]
  );

  const clearAllDownloads = useCallback(async () => {
    const inflight = Array.from(activeTaskPromisesRef.current.values());
    cancelAllDownloads();
    setDownloadedMap({});
    setJobs({});
    if (inflight.length > 0) {
      await Promise.allSettled(inflight);
    }
    await clearAllOfflineAudio();
    if (mountedRef.current) {
      setDownloadedVersion((v) => v + 1);
    }
    await refreshStorageEstimate();
  }, [cancelAllDownloads, refreshStorageEstimate]);

  const updatePreferences = useCallback((patch: Partial<OfflinePreferences>) => {
    setPreferences((prev) => {
      const next: OfflinePreferences = { ...prev, ...patch };
      writeOfflinePreferences(next);
      return next;
    });
  }, []);

  const isCutDownloaded = useCallback(
    (episodeId: string, cutKind: CutKind): boolean =>
      Boolean(downloadedMap[makeOfflineKey(episodeId, cutKind)]),
    [downloadedMap]
  );

  const downloadedMetaList = useMemo(() => Object.values(downloadedMap), [downloadedMap]);

  const downloadedEpisodeCount = useMemo(() => {
    const ids = new Set<string>();
    for (const meta of downloadedMetaList) ids.add(meta.episodeId);
    return ids.size;
  }, [downloadedMetaList]);

  const totalDownloadedBytes = useMemo(
    () => downloadedMetaList.reduce((sum, meta) => sum + meta.sizeBytes, 0),
    [downloadedMetaList]
  );

  const activeJobsList = useMemo(
    () => Object.values(jobs).filter((j) => j.status === 'downloading' || j.status === 'queued'),
    [jobs]
  );

  const failedJobsList = useMemo(
    () => Object.values(jobs).filter((j) => j.status === 'error'),
    [jobs]
  );

  return {
    isOnline,
    hydrated,
    downloadedMap,
    downloadedVersion,
    downloadedMetaList,
    downloadedEpisodeCount,
    totalDownloadedBytes,
    jobs,
    activeJobsList,
    failedJobsList,
    preferences,
    storageEstimate,
    updatePreferences,
    downloadCut,
    enqueueBatch,
    cancelDownload,
    cancelDownloadKeys,
    cancelAllDownloads,
    dismissJobError,
    clearFailedJobs,
    removeDownload,
    removeDownloadKeys,
    clearAllDownloads,
    isCutDownloaded,
  };
}
