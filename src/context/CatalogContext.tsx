import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useCatalog } from '../hooks/useCatalog';
import { getEffectiveReleaseTimestamp } from '../lib/episodeProgress';
import type { UnifiedEpisode } from '../types/podcast';

export interface CatalogContextValue extends ReturnType<typeof useCatalog> {
  episodes: UnifiedEpisode[];
  catalogEpisodesById: Map<string, UnifiedEpisode>;
  homeRecentEpisodes: UnifiedEpisode[];
}

const CatalogContext = createContext<CatalogContextValue | null>(null);

export function CatalogProvider({ children }: { children: ReactNode }) {
  const catalogState = useCatalog();
  const episodes = catalogState.catalog?.episodes ?? [];

  const catalogEpisodesById = useMemo(() => {
    const map = new Map<string, UnifiedEpisode>();
    for (const ep of episodes) map.set(ep.id, ep);
    return map;
  }, [episodes]);

  const homeRecentEpisodes = useMemo(
    () =>
      [...episodes].sort(
        (a, b) =>
          getEffectiveReleaseTimestamp(b) - getEffectiveReleaseTimestamp(a) ||
          b.timestamp - a.timestamp
      ),
    [episodes]
  );

  const value = useMemo<CatalogContextValue>(
    () => ({
      ...catalogState,
      episodes,
      catalogEpisodesById,
      homeRecentEpisodes,
    }),
    [catalogState, episodes, catalogEpisodesById, homeRecentEpisodes]
  );

  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}

export function useCatalogContext(): CatalogContextValue {
  const ctx = useContext(CatalogContext);
  if (!ctx) {
    throw new Error('useCatalogContext must be used inside <CatalogProvider>.');
  }
  return ctx;
}
