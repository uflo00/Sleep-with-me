import { useCallback, useEffect, useRef, useState } from 'react';
import type { CatalogResponse } from '../types/podcast';
import { loadClientCatalog, updateMappingViaGemini } from '../lib/catalog';
import {
  clearSavedPaidFeeds,
  EMPTY_FEED_CONFIG,
  FREE_PUBLIC_FEEDS,
  hasAnyFeedConfigured,
  isUsingFreeFeeds,
  loadFeedState,
  savePaidFeeds,
  scrubFeedHashFromLocation,
  setFeedMode,
  type FeedConfig,
} from '../lib/feedConfig';

const AUTO_MAP_BATCH_SIZE = 25;

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function useCatalog() {
  const initialStateRef = useRef<ReturnType<typeof loadFeedState> | null>(null);
  if (initialStateRef.current === null) {
    initialStateRef.current = loadFeedState();
  }
  const initialFeedState = initialStateRef.current;

  const [savedPaidFeeds, setSavedPaidFeeds] = useState<FeedConfig>(
    () => initialFeedState.paidFeeds
  );
  const [feedConfig, setFeedConfig] = useState<FeedConfig>(() => initialFeedState.activeConfig);

  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [loading, setLoading] = useState(() =>
    hasAnyFeedConfigured(initialFeedState.activeConfig)
  );
  const [loadingStatus, setLoadingStatus] = useState('Loading episodes...');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [autoMapStatus, setAutoMapStatus] = useState<string | null>(null);
  const [autoMapError, setAutoMapError] = useState<string | null>(null);

  const fetchControllerRef = useRef<AbortController | null>(null);
  const fetchRequestIdRef = useRef(0);
  const attemptedAutoMapIdsRef = useRef(new Set<string>());

  const configured = hasAnyFeedConfigured(feedConfig);
  const usingFreeFeeds = isUsingFreeFeeds(feedConfig);

  // Persist and scrub bookmark hash feeds outside render (React StrictMode safe)
  useEffect(() => {
    const imported = initialFeedState.importedFromHash;
    if (!imported) return;
    if (!isUsingFreeFeeds(imported)) {
      savePaidFeeds(imported, true);
    } else {
      setFeedMode('free');
    }
    scrubFeedHashFromLocation();
  }, [initialFeedState]);

  const fetchCatalog = useCallback(async (config: FeedConfig, forceRefresh = false) => {
    fetchControllerRef.current?.abort();
    const requestId = ++fetchRequestIdRef.current;

    if (!hasAnyFeedConfigured(config)) {
      setCatalog(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    if (forceRefresh) {
      attemptedAutoMapIdsRef.current.clear();
    }

    const controller = new AbortController();
    fetchControllerRef.current = controller;

    try {
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      const data = await loadClientCatalog(config, {
        forceRefresh,
        signal: controller.signal,
        onCachedCatalog: (cachedCatalog) => {
          if (requestId === fetchRequestIdRef.current) {
            setCatalog(cachedCatalog);
            setLoading(false);
            setRefreshing(true);
          }
        },
        onStatus: (msg) => {
          if (requestId === fetchRequestIdRef.current) {
            setLoadingStatus(msg);
          }
        },
      });

      if (requestId === fetchRequestIdRef.current) {
        setCatalog(data);
      }
    } catch (err) {
      if (isAbortError(err) || requestId !== fetchRequestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load Sleep With Me feeds.');
    } finally {
      if (requestId === fetchRequestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchCatalog(feedConfig, false);
    return () => {
      fetchControllerRef.current?.abort();
    };
  }, [feedConfig, fetchCatalog]);

  // Automatically classify any newly published unmapped episodes via server Gemini endpoint
  useEffect(() => {
    if (!catalog || !configured || usingFreeFeeds) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const unmapped = catalog.unmappedItems.filter(
      (item) => !attemptedAutoMapIdsRef.current.has(item.id)
    );
    if (unmapped.length === 0) return;

    const controller = new AbortController();
    setAutoMapError(null);

    // Full/Bonus episodes first so Story-Only items can link to them in the next/same pass
    const ordered = [...unmapped].sort(
      (a, b) => (a.feed === 'story' ? 1 : 0) - (b.feed === 'story' ? 1 : 0)
    );

    const run = async () => {
      try {
        let totalUpdated = 0;
        for (let i = 0; i < ordered.length; i += AUTO_MAP_BATCH_SIZE) {
          if (controller.signal.aborted) return;
          const batch = ordered.slice(i, i + AUTO_MAP_BATCH_SIZE);
          setAutoMapStatus(
            `Updating catalog mapping for ${ordered.length} new episode${
              ordered.length === 1 ? '' : 's'
            }...`
          );
          const res = await updateMappingViaGemini(batch, controller.signal);
          batch.forEach((it) => attemptedAutoMapIdsRef.current.add(it.id));
          if (res) totalUpdated += res.updatedCount;
        }
        if (!controller.signal.aborted) {
          setAutoMapStatus(null);
          if (totalUpdated > 0) {
            await fetchCatalog(feedConfig, true);
          }
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setAutoMapStatus(null);
        setAutoMapError(
          err instanceof Error ? err.message : 'Unable to auto-update catalog mapping.'
        );
      }
    };

    void run();
    return () => {
      controller.abort();
    };
  }, [catalog, configured, usingFreeFeeds, feedConfig, fetchCatalog]);

  const savePaidFeedsConfig = useCallback((next: FeedConfig) => {
    savePaidFeeds(next, true);
    setSavedPaidFeeds(next);
    setFeedConfig(next);
  }, []);

  const switchToFreeFeeds = useCallback(() => {
    setFeedMode('free');
    setFeedConfig({ ...FREE_PUBLIC_FEEDS });
  }, []);

  const switchToPaidFeeds = useCallback(() => {
    if (!hasAnyFeedConfigured(savedPaidFeeds)) return;
    setFeedMode('paid');
    setFeedConfig(savedPaidFeeds);
  }, [savedPaidFeeds]);

  const clearPaidFeedsConfig = useCallback(() => {
    clearSavedPaidFeeds();
    setSavedPaidFeeds({ ...EMPTY_FEED_CONFIG });
    setFeedConfig({ ...FREE_PUBLIC_FEEDS });
  }, []);

  const refreshCatalog = useCallback(() => {
    void fetchCatalog(feedConfig, true);
  }, [feedConfig, fetchCatalog]);

  return {
    feedConfig,
    savedPaidFeeds,
    configured,
    usingFreeFeeds,
    catalog,
    loading,
    loadingStatus,
    refreshing,
    error,
    autoMapStatus,
    autoMapError,
    refreshCatalog,
    savePaidFeedsConfig,
    switchToFreeFeeds,
    switchToPaidFeeds,
    clearPaidFeedsConfig,
  };
}
