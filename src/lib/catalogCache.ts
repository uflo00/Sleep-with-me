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

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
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
        const record = req.result as CachedCatalogRecord | undefined;
        if (record && record.signature === signature && record.catalog) {
          resolve(record);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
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
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(
        {
          signature,
          cachedAt: Date.now(),
          catalog,
        } satisfies CachedCatalogRecord,
        `${CACHE_PREFIX}${signature}`
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore cache write failures
  }
}

export async function clearCachedCatalog(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
