import { useCallback, useEffect, useMemo, useState } from 'react';
import type { UnifiedEpisode } from '../types/podcast';
import {
  detectSupercastPrefixesFromEpisodes,
  getOrderedPodcastApps,
  type FeedsManifest,
  type PlusFeedSlot,
  type PodcastAppDefinition,
  type PodcastAppId,
  type PodcastPlatform,
} from '../lib/podcastFeeds';
import {
  detectPodcastPlatform,
  loadPreferredPodcastApp,
  savePreferredPodcastApp,
} from '../lib/podcastFeedsClient';

let cachedManifest: FeedsManifest | null = null;
let manifestPromise: Promise<FeedsManifest | null> | null = null;
let cacheGeneration = 0;

export function resetFeedsManifestCache(): void {
  cacheGeneration += 1;
  cachedManifest = null;
  manifestPromise = null;
}

export async function fetchFeedsManifest(): Promise<FeedsManifest | null> {
  if (cachedManifest) return cachedManifest;
  if (!manifestPromise) {
    const generation = cacheGeneration;
    const request = fetch('/feeds/manifest.json', { cache: 'no-cache' })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as FeedsManifest;
        if (!data || !Array.isArray(data.entries)) return null;
        if (generation === cacheGeneration) {
          cachedManifest = data;
        }
        return data;
      })
      .catch(() => null)
      .finally(() => {
        if (manifestPromise === request) {
          manifestPromise = null;
        }
      });
    manifestPromise = request;
  }
  return manifestPromise;
}

const appListeners = new Set<(next: PodcastAppId) => void>();

function broadcastPreferredApp(next: PodcastAppId): void {
  savePreferredPodcastApp(next);
  for (const listener of appListeners) {
    listener(next);
  }
}

export interface UsePodcastFeedsResult {
  platform: PodcastPlatform;
  preferredApp: PodcastAppId;
  setPreferredApp: (appId: PodcastAppId) => void;
  orderedApps: PodcastAppDefinition[];
  manifest: FeedsManifest | null;
  manifestLoading: boolean;
  detectedPrefixes: Partial<Record<PlusFeedSlot, string>>;
}

export function usePodcastFeeds(
  episodes: ReadonlyArray<UnifiedEpisode> = []
): UsePodcastFeedsResult {
  const platform = useMemo(() => detectPodcastPlatform(), []);
  const orderedApps = useMemo(() => getOrderedPodcastApps(platform), [platform]);

  const [preferredApp, setPreferredAppState] = useState<PodcastAppId>(() =>
    loadPreferredPodcastApp(platform)
  );
  const [manifest, setManifest] = useState<FeedsManifest | null>(cachedManifest);
  const [manifestLoading, setManifestLoading] = useState<boolean>(!cachedManifest);

  useEffect(() => {
    const listener = (next: PodcastAppId) => setPreferredAppState(next);
    appListeners.add(listener);
    return () => {
      appListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (cachedManifest) {
      setManifest(cachedManifest);
      setManifestLoading(false);
      return;
    }

    let cancelled = false;

    const loadManifest = () => {
      if (cachedManifest || cancelled) return;
      setManifestLoading(true);
      void fetchFeedsManifest().then((data) => {
        if (cancelled) return;
        setManifest(data);
        setManifestLoading(false);
        if (data && typeof window !== 'undefined') {
          window.removeEventListener('online', handleOnline);
        }
      });
    };

    const handleOnline = () => {
      if (!cachedManifest) {
        loadManifest();
      }
    };

    loadManifest();

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
    }

    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
      }
    };
  }, []);

  const setPreferredApp = useCallback((appId: PodcastAppId) => {
    broadcastPreferredApp(appId);
  }, []);

  const detectedPrefixes = useMemo(
    () => detectSupercastPrefixesFromEpisodes(episodes),
    [episodes]
  );

  return {
    platform,
    preferredApp,
    setPreferredApp,
    orderedApps,
    manifest,
    manifestLoading,
    detectedPrefixes,
  };
}
