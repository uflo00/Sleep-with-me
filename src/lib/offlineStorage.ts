import type {
  CutKind,
  OfflineDownloadMeta,
  OfflinePreferences,
  StorageEstimateInfo,
  UnifiedEpisode,
} from '../types/podcast';
import { DEFAULT_OFFLINE_PREFERENCES, makeOfflineKey } from './offlinePlanner';

const OFFLINE_DB_NAME = 'swm_offline_db';
const OFFLINE_DB_VERSION = 1;
const META_STORE = 'meta';
const AUDIO_STORE = 'audio';
const OPFS_DIR_NAME = 'swm-offline-audio';
const PREFS_STORAGE_KEY = 'swm_offline_prefs_v1';

let offlineDbPromise: Promise<IDBDatabase> | null = null;

function openOfflineDb(): Promise<IDBDatabase> {
  if (offlineDbPromise) return offlineDbPromise;

  offlineDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline storage (IndexedDB) is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        db.createObjectStore(AUDIO_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        offlineDbPromise = null;
      };
      db.onclose = () => {
        offlineDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      offlineDbPromise = null;
      reject(req.error ?? new Error('Unable to open offline audio database.'));
    };
    req.onblocked = () => {
      offlineDbPromise = null;
      reject(new Error('Offline audio database open was blocked by another tab.'));
    };
  });

  return offlineDbPromise;
}

/** Deterministic, filesystem-safe OPFS filename derived from a composite offline key. */
function keyToOpfsFilename(key: string): string {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  const safePrefix = key
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `${safePrefix || 'ep'}_${hex}.audio`;
}

async function getOpfsAudioDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.getDirectory !== 'function'
    ) {
      return null;
    }
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
  } catch {
    return null;
  }
}

async function tryWriteStreamToOpfs(
  key: string,
  body: ReadableStream<Uint8Array>,
  onProgress?: (receivedBytes: number) => void
): Promise<{ sizeBytes: number } | null> {
  const dir = await getOpfsAudioDir();
  if (!dir) return null;

  const filename = keyToOpfsFilename(key);
  let fileHandle: FileSystemFileHandle;
  try {
    fileHandle = await dir.getFileHandle(filename, { create: true });
  } catch {
    return null;
  }

  // Older Safari exposes OPFS handles on the main thread without createWritable(); fall back to IDB cleanly
  if (typeof fileHandle.createWritable !== 'function') {
    await dir.removeEntry(filename).catch(() => {});
    return null;
  }

  let writable: FileSystemWritableFileStream;
  try {
    writable = await fileHandle.createWritable();
  } catch {
    await dir.removeEntry(filename).catch(() => {});
    return null;
  }

  const reader = body.getReader();
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const chunk = new Uint8Array(new ArrayBuffer(value.byteLength));
        chunk.set(value);
        await writable.write(chunk);
        receivedBytes += value.byteLength;
        onProgress?.(receivedBytes);
      }
    }
    await writable.close();
    return { sizeBytes: receivedBytes };
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // ignore abort cleanup errors
    }
    await dir.removeEntry(filename).catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
}

type OpfsWorkerResponse =
  | { type: 'opened' }
  | { type: 'unsupported' }
  | { type: 'written'; totalBytes: number }
  | { type: 'closed'; sizeBytes: number }
  | { type: 'aborted' }
  | { type: 'error'; message: string };

async function tryWriteStreamToOpfsViaWorker(
  key: string,
  body: ReadableStream<Uint8Array>,
  onProgress?: (receivedBytes: number) => void
): Promise<{ sizeBytes: number } | null> {
  if (typeof Worker === 'undefined') return null;

  let worker: Worker;
  try {
    worker = new Worker(new URL('./opfsWriterWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }

  const filename = keyToOpfsFilename(key);

  const sendAndAwait = (
    payload: Record<string, unknown>,
    transfer: Transferable[] = []
  ): Promise<OpfsWorkerResponse> =>
    new Promise<OpfsWorkerResponse>((resolve, reject) => {
      const handleMessage = (event: MessageEvent<OpfsWorkerResponse>) => {
        cleanup();
        resolve(event.data);
      };
      const handleError = (event: ErrorEvent) => {
        cleanup();
        reject(new Error(event.message || 'OPFS worker failed.'));
      };
      const cleanup = () => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
      };
      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);
      worker.postMessage(payload, transfer);
    });

  try {
    const openRes = await sendAndAwait({
      type: 'open',
      dirName: OPFS_DIR_NAME,
      filename,
    });
    if (openRes.type !== 'opened') {
      worker.terminate();
      return null;
    }
  } catch {
    worker.terminate();
    return null;
  }

  const reader = body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const buffer = new ArrayBuffer(value.byteLength);
        new Uint8Array(buffer).set(value);
        const writeRes = await sendAndAwait({ type: 'write', buffer }, [buffer]);
        if (writeRes.type === 'error') {
          throw new Error(writeRes.message);
        }
        if (writeRes.type === 'written') {
          onProgress?.(writeRes.totalBytes);
        }
      }
    }

    const closeRes = await sendAndAwait({ type: 'close' });
    if (closeRes.type === 'error') {
      throw new Error(closeRes.message);
    }
    if (closeRes.type !== 'closed') {
      throw new Error('Unexpected OPFS worker close response.');
    }
    return { sizeBytes: closeRes.sizeBytes };
  } catch (err) {
    try {
      await sendAndAwait({ type: 'abort' });
    } catch {
      // ignore abort cleanup failure
    }
    await deleteOpfsFile(key);
    throw err;
  } finally {
    reader.releaseLock();
    worker.terminate();
  }
}

async function readOpfsFile(key: string): Promise<File | null> {
  try {
    const dir = await getOpfsAudioDir();
    if (!dir) return null;
    const handle = await dir.getFileHandle(keyToOpfsFilename(key), { create: false });
    return await handle.getFile();
  } catch {
    return null;
  }
}

async function deleteOpfsFile(key: string): Promise<void> {
  try {
    const dir = await getOpfsAudioDir();
    if (!dir) return;
    await dir.removeEntry(keyToOpfsFilename(key));
  } catch {
    // Ignore missing entry
  }
}

function isValidOfflineMeta(value: unknown): value is OfflineDownloadMeta {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<OfflineDownloadMeta>;
  return (
    typeof candidate.key === 'string' &&
    typeof candidate.episodeId === 'string' &&
    (candidate.cutKind === 'full' ||
      candidate.cutKind === 'story' ||
      candidate.cutKind === 'original') &&
    typeof candidate.sizeBytes === 'number' &&
    Number.isFinite(candidate.sizeBytes) &&
    candidate.episodeSnapshot != null &&
    typeof candidate.episodeSnapshot === 'object'
  );
}

export async function listOfflineDownloads(): Promise<OfflineDownloadMeta[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise<OfflineDownloadMeta[]>((resolve) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const store = tx.objectStore(META_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? req.result.filter(isValidOfflineMeta) : [];
        resolve(items);
      };
      req.onerror = () => resolve([]);
      tx.onerror = () => resolve([]);
      tx.onabort = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function readOfflineMeta(key: string): Promise<OfflineDownloadMeta | null> {
  try {
    const db = await openOfflineDb();
    return await new Promise<OfflineDownloadMeta | null>((resolve) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(key);
      req.onsuccess = () => resolve(isValidOfflineMeta(req.result) ? req.result : null);
      req.onerror = () => resolve(null);
      tx.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function putMetaOnly(meta: OfflineDownloadMeta): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readwrite');
    tx.objectStore(META_STORE).put(meta, meta.key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save offline metadata.'));
    tx.onabort = () => reject(tx.error ?? new Error('Offline metadata transaction aborted.'));
  });
}

async function putMetaAndBlobInIdb(meta: OfflineDownloadMeta, blob: Blob): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([META_STORE, AUDIO_STORE], 'readwrite');
    tx.objectStore(META_STORE).put(meta, meta.key);
    tx.objectStore(AUDIO_STORE).put(blob, meta.key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to store offline audio in IndexedDB.'));
    tx.onabort = () => reject(tx.error ?? new Error('Offline audio storage transaction aborted.'));
  });
}

/**
 * Streams a fetch Response into OPFS (when writable streams are supported) or IndexedDB Blob
 * storage, reporting downloaded byte counts along the way.
 */
export async function saveOfflineAudioFromResponse(params: {
  episode: UnifiedEpisode;
  cutKind: CutKind;
  audioUrl: string;
  durationSec: number;
  response: Response;
  onProgress?: (receivedBytes: number, totalBytes: number | null) => void;
}): Promise<OfflineDownloadMeta> {
  const { episode, cutKind, audioUrl, durationSec, response, onProgress } = params;
  const key = makeOfflineKey(episode.id, cutKind);
  const rawContentType = response.headers.get('content-type') || 'audio/mpeg';
  const mimeType = rawContentType.split(';')[0].trim() || 'audio/mpeg';
  const contentLengthHeader = response.headers.get('content-length');
  const parsedTotal = contentLengthHeader ? Number(contentLengthHeader) : NaN;
  const totalBytes = Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : null;

  // Prefer streaming directly to OPFS when available so large multi-hour files avoid RAM spikes
  if (response.body) {
    const opfsDir = await getOpfsAudioDir();
    let canStreamOpfs = false;
    if (opfsDir) {
      try {
        const probe = await opfsDir.getFileHandle('.probe', { create: true });
        canStreamOpfs = typeof probe.createWritable === 'function';
        await opfsDir.removeEntry('.probe').catch(() => {});
      } catch {
        canStreamOpfs = false;
      }
    }

    const written = canStreamOpfs
      ? await tryWriteStreamToOpfs(key, response.body, (received) => {
          onProgress?.(received, totalBytes);
        })
      : opfsDir
        ? await tryWriteStreamToOpfsViaWorker(key, response.body, (received) => {
            onProgress?.(received, totalBytes);
          })
        : null;

    if (written) {
      const meta: OfflineDownloadMeta = {
        key,
        episodeId: episode.id,
        cutKind,
        audioUrl,
        mimeType,
        sizeBytes: written.sizeBytes,
        durationSec,
        downloadedAt: Date.now(),
        storageBackend: 'opfs',
        episodeSnapshot: episode,
      };
      try {
        await putMetaOnly(meta);
      } catch (err) {
        await deleteOpfsFile(key);
        throw err;
      }
      return meta;
    }

    // Fallback: read stream incrementally into chunks -> Blob -> IndexedDB
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let receivedBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
          copy.set(value);
          chunks.push(copy);
          receivedBytes += value.byteLength;
          onProgress?.(receivedBytes, totalBytes);
        }
      }
    } finally {
      reader.releaseLock();
    }

    const blob = new Blob(chunks, { type: mimeType });
    const meta: OfflineDownloadMeta = {
      key,
      episodeId: episode.id,
      cutKind,
      audioUrl,
      mimeType,
      sizeBytes: blob.size || receivedBytes,
      durationSec,
      downloadedAt: Date.now(),
      storageBackend: 'idb',
      episodeSnapshot: episode,
    };
    await putMetaAndBlobInIdb(meta, blob);
    return meta;
  }

  // Fallback when Response.body stream is unavailable
  const blob = await response.blob();
  onProgress?.(blob.size, totalBytes ?? blob.size);
  const meta: OfflineDownloadMeta = {
    key,
    episodeId: episode.id,
    cutKind,
    audioUrl,
    mimeType: blob.type || mimeType,
    sizeBytes: blob.size,
    durationSec,
    downloadedAt: Date.now(),
    storageBackend: 'idb',
    episodeSnapshot: episode,
  };
  await putMetaAndBlobInIdb(meta, blob);
  return meta;
}

/**
 * Returns a playable `blob:` Object URL for a downloaded episode cut, or `null` if not stored.
 * Callers must revoke the returned URL via `URL.revokeObjectURL()` when switching tracks.
 */
export async function getOfflineAudioUrl(
  episodeId: string,
  cutKind: CutKind
): Promise<string | null> {
  const key = makeOfflineKey(episodeId, cutKind);
  const meta = await readOfflineMeta(key);
  if (!meta) return null;

  if (meta.storageBackend === 'opfs') {
    const file = await readOpfsFile(key);
    if (file && file.size > 0) {
      const typed = file.type ? file : new Blob([file], { type: meta.mimeType || 'audio/mpeg' });
      return URL.createObjectURL(typed);
    }
  }

  try {
    const db = await openOfflineDb();
    const blob = await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).get(key);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
      tx.onerror = () => resolve(null);
    });
    if (blob && blob.size > 0) {
      return URL.createObjectURL(blob);
    }
  } catch {
    return null;
  }

  return null;
}

export async function deleteOfflineAudioBatch(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await Promise.all(keys.map((key) => deleteOpfsFile(key)));

  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([META_STORE, AUDIO_STORE], 'readwrite');
      const metaStore = tx.objectStore(META_STORE);
      const audioStore = tx.objectStore(AUDIO_STORE);
      for (const key of keys) {
        metaStore.delete(key);
        audioStore.delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Best-effort deletion
  }
}

export async function clearAllOfflineAudio(): Promise<void> {
  const existing = await listOfflineDownloads();
  await deleteOfflineAudioBatch(existing.map((m) => m.key));
}

export async function getStorageEstimate(): Promise<StorageEstimateInfo | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
    const [est, persisted] = await Promise.all([
      navigator.storage.estimate(),
      typeof navigator.storage.persisted === 'function'
        ? navigator.storage.persisted().catch(() => false)
        : Promise.resolve(false),
    ]);
    return {
      usageBytes: typeof est.usage === 'number' ? est.usage : 0,
      quotaBytes: typeof est.quota === 'number' ? est.quota : 0,
      persisted,
    };
  } catch {
    return null;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.storage?.persist !== 'function') {
      return false;
    }
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export function readOfflinePreferences(): OfflinePreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_OFFLINE_PREFERENCES };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_OFFLINE_PREFERENCES };
    const obj = parsed as Partial<OfflinePreferences>;
    return {
      preferredCut: obj.preferredCut === 'story' ? 'story' : 'full',
      fallbackToOtherCut:
        typeof obj.fallbackToOtherCut === 'boolean' ? obj.fallbackToOtherCut : true,
      hasChosenPreference: Boolean(obj.hasChosenPreference),
    };
  } catch {
    return { ...DEFAULT_OFFLINE_PREFERENCES };
  }
}

export function writeOfflinePreferences(prefs: OfflinePreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
