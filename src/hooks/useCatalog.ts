import { useCallback, useEffect, useRef, useState } from 'react';
import type { CatalogResponse } from '../types/podcast';
import { loadClientCatalog } from '../lib/catalog';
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

  const fetchControllerRef = useRef<AbortController | null>(null);
  const fetchRequestIdRef = useRef(0);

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
    refreshCatalog,
    savePaidFeedsConfig,
    switchToFreeFeeds,
    switchToPaidFeeds,
    clearPaidFeedsConfig,
  };
}
