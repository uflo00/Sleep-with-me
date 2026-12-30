import { createContext, useContext, type ReactNode } from 'react';
import { useOfflineLibrary } from '../hooks/useOfflineLibrary';

export type OfflineLibraryContextValue = ReturnType<typeof useOfflineLibrary>;

const OfflineLibraryContext = createContext<OfflineLibraryContextValue | null>(null);

export function OfflineLibraryProvider({ children }: { children: ReactNode }) {
  const offline = useOfflineLibrary();
  return (
    <OfflineLibraryContext.Provider value={offline}>{children}</OfflineLibraryContext.Provider>
  );
}

export function useOfflineLibraryContext(): OfflineLibraryContextValue {
  const ctx = useContext(OfflineLibraryContext);
  if (!ctx) {
    throw new Error('useOfflineLibraryContext must be used inside <OfflineLibraryProvider>.');
  }
  return ctx;
}
