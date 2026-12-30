import type { ReactNode } from 'react';
import { CatalogProvider } from './CatalogContext';
import { OfflineLibraryProvider } from './OfflineLibraryContext';
import { PlayerProvider } from './PlayerContext';

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <CatalogProvider>
      <OfflineLibraryProvider>
        <PlayerProvider>{children}</PlayerProvider>
      </OfflineLibraryProvider>
    </CatalogProvider>
  );
}
