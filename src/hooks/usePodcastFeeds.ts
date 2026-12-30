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

async function fetchFeedsManifestOnce(): Promise<FeedsManifest | null> {
  if (cachedManifest) return cachedManifest;
  if (!manifestPromise) {
    manifestPromise = fetch('/feeds/manifest.json', { cache: 'no-cache' })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as FeedsManifest;
        if (!data || !Array.isArray(data.entries)) return null;
        cachedManifest = data;
        return data;
      })
      .catch(() => null);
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
    fetchFeedsManifestOnce().then((data) => {
      if (cancelled) return;
      setManifest(data);
      setManifestLoading(false);
    });
    return () => {
      cancelled = true;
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
