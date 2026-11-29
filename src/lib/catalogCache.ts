import type { CatalogResponse } from '../types/podcast';

const DB_NAME = 'swm_player_db';
const DB_VERSION = 1;
const STORE_NAME = 'catalog_cache';
const CACHE_PREFIX = 'latest_v12::';

export interface CachedCatalogRecord {
  signature: string;
  cachedAt: number;
  catalog: CatalogResponse;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Release handle gracefully if another tab triggers a version upgrade
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB open blocked'));
    };
  });

  return dbPromise;
}

function isValidCachedRecord(
  value: unknown,
  expectedSignature: string
): value is CachedCatalogRecord {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<CachedCatalogRecord>;
  return (
    candidate.signature === expectedSignature &&
    typeof candidate.cachedAt === 'number' &&
    Number.isFinite(candidate.cachedAt) &&
    candidate.catalog != null &&
    typeof candidate.catalog === 'object' &&
    Array.isArray(candidate.catalog.episodes)
  );
}

export async function readCachedCatalog(
  signature: string
): Promise<CachedCatalogRecord | null> {
  try {
    const db = await openDb();
    return await new Promise<CachedCatalogRecord | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(`${CACHE_PREFIX}${signature}`);
      req.onsuccess = () => {
        resolve(isValidCachedRecord(req.result, signature) ? req.result : null);
      };
      req.onerror = () => resolve(null);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function writeCachedCatalog(
  signature: string,
  catalog: CatalogResponse
): Promise<void> {
  try {
    const db = await openDb();
    const activeKey = `${CACHE_PREFIX}${signature}`;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(
        {
          signature,
          cachedAt: Date.now(),
          catalog,
        } satisfies CachedCatalogRecord,
        activeKey
      );

      // Prune outdated cache keys from prior schema versions so storage doesn't grow unbounded
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        for (const key of keysReq.result) {
          if (typeof key === 'string' && key !== activeKey && !key.startsWith(CACHE_PREFIX)) {
            store.delete(key);
          }
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Cache writes are best-effort; ignore quota or private-mode errors
  }
}
