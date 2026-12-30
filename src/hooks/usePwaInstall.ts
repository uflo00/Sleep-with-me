import { useCallback, useEffect, useMemo, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

// Capture early `beforeinstallprompt` events fired before React mounts
let earlyDeferredPrompt: BeforeInstallPromptEvent | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    earlyDeferredPrompt = event as BeforeInstallPromptEvent;
  });
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    window.matchMedia?.('(display-mode: minimal-ui)').matches === true ||
    nav.standalone === true
  );
}

export function detectIosDevice(userAgent: string, platform = '', maxTouchPoints = 0): boolean {
  const isClassicIos = /iPad|iPhone|iPod/i.test(userAgent);
  const isIpadOs = platform === 'MacIntel' && maxTouchPoints > 1;
  return isClassicIos || isIpadOs;
}

export function detectIosNonSafariBrowser(userAgent: string): boolean {
  return /CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent);
}

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => earlyDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [isIos] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? detectIosDevice(
          window.navigator.userAgent || '',
          window.navigator.platform || '',
          window.navigator.maxTouchPoints || 0
        )
      : false
  );
  const [isIosNonSafari] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? detectIosNonSafariBrowser(window.navigator.userAgent || '')
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      const promptEvent = event as BeforeInstallPromptEvent;
      earlyDeferredPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleAppInstalled = () => {
      earlyDeferredPrompt = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const standaloneQuery = window.matchMedia?.('(display-mode: standalone)');
    const minimalUiQuery = window.matchMedia?.('(display-mode: minimal-ui)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        earlyDeferredPrompt = null;
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    standaloneQuery?.addEventListener?.('change', handleDisplayModeChange);
    minimalUiQuery?.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      standaloneQuery?.removeEventListener?.('change', handleDisplayModeChange);
      minimalUiQuery?.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const canPromptNative = !isInstalled && deferredPrompt !== null;
  const showInstallAction = !isInstalled && (canPromptNative || isIos);

  const promptInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | 'ios-guide' | 'unavailable'
  > => {
    if (isInstalled) return 'unavailable';
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        earlyDeferredPrompt = null;
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') {
          setIsInstalled(true);
        }
        return choice.outcome;
      } catch {
        earlyDeferredPrompt = null;
        setDeferredPrompt(null);
        return 'unavailable';
      }
    }
    if (isIos) {
      return 'ios-guide';
    }
    return 'unavailable';
  }, [deferredPrompt, isInstalled, isIos]);

  return useMemo(
    () => ({
      isInstalled,
      isIos,
      isIosNonSafari,
      canPromptNative,
      showInstallAction,
      promptInstall,
    }),
    [isInstalled, isIos, isIosNonSafari, canPromptNative, showInstallAction, promptInstall]
  );
}
