import { useEffect, useRef, useState } from 'react';
import { Check, Download, Link2, ShieldCheck, Smartphone, X } from 'lucide-react';
import {
  buildBookmarkHashUrl,
  hasAnyFeedConfigured,
  type FeedConfig,
} from '../lib/feedConfig';

interface InstallPromoBannerProps {
  variant: 'global' | 'downloads';
  isIos: boolean;
  savedPaidFeeds?: FeedConfig;
  downloadedEpisodeCount?: number;
  onInstall: () => void;
  onDismiss?: () => void;
}

export function InstallPromoBanner({
  variant,
  isIos,
  savedPaidFeeds,
  downloadedEpisodeCount = 0,
  onInstall,
  onDismiss,
}: InstallPromoBannerProps) {
  const [copiedBookmark, setCopiedBookmark] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const hasSavedPaid = Boolean(savedPaidFeeds && hasAnyFeedConfigured(savedPaidFeeds));

  const handleCopyBookmark = async () => {
    if (!savedPaidFeeds || !hasSavedPaid) return;
    try {
      await navigator.clipboard.writeText(buildBookmarkHashUrl(savedPaidFeeds));
      setCopiedBookmark(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedBookmark(false);
        copyTimerRef.current = null;
      }, 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (variant === 'downloads') {
    return (
      <div
        role="region"
        aria-label="Install app for protected offline storage"
        className="rounded-2xl border border-[#A288D9]/30 bg-gradient-to-br from-[#17122B] via-[#120F22] to-[#100E1B] p-4 sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#A288D9]/30 bg-[#1F1838] text-[#E3C578]">
              {isIos ? (
                <Smartphone className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium text-[#EAE6F3]">
                {isIos
                  ? 'Add to Home Screen to protect your downloads'
                  : 'Install Sleep With Me for reliable offline listening'}
              </p>
              <p className="text-xs leading-relaxed text-[#A89FC0]">
                {isIos ? (
                  <>
                    Safari can clear browser downloads after 7 days of inactivity, and Home Screen
                    apps use their own separate storage.{' '}
                    {downloadedEpisodeCount === 0
                      ? 'Install first so your offline episodes and listening history stay protected.'
                      : 'Install to your Home Screen to keep future downloads protected and full-screen.'}
                  </>
                ) : (
                  <>
                    Installing gives you full-screen bedtime mode and helps your device keep
                    downloaded episodes protected offline.
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            {isIos && hasSavedPaid && (
              <button
                type="button"
                onClick={handleCopyBookmark}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/20 bg-[#0A0813] px-3 py-1.5 text-xs font-medium text-[#D3CCE3] transition-colors hover:border-[#A288D9]/55 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                {copiedBookmark ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#E3C578]" aria-hidden="true" />
                    <span>Copied SWM+ Link</span>
                  </>
                ) : (
                  <>
                    <Link2 className="h-3.5 w-3.5 text-[#B8A3E3]" aria-hidden="true" />
                    <span>Copy SWM+ Link</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onInstall}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#A288D9] px-3.5 py-1.5 text-xs font-semibold text-[#090711] transition-colors hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isIos ? 'How to Install' : 'Install App'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Install Sleep With Me app"
      className="flex items-start justify-between gap-3 rounded-2xl border border-[#A288D9]/25 bg-[#120F22] px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5 sm:items-center">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#A288D9]/25 bg-[#1B1530] text-[#E3C578]">
            <Smartphone className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#EAE6F3]">
              {isIos
                ? 'Install Sleep With Me on your Home Screen'
                : 'Install the Sleep With Me bedtime app'}
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[#9D94B4]">
              {isIos
                ? 'Keeps offline downloads & listening history safe past Safari\u2019s 7-day limit, with full-screen dark mode.'
                : 'Full-screen dark bedtime player with one-tap launch and more durable offline storage.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onInstall}
          className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 self-start rounded-xl border border-[#A288D9]/45 bg-[#1E1833] px-3.5 py-1.5 text-xs font-medium text-[#EAE6F3] transition-colors hover:border-[#B8A3E3]/70 hover:bg-[#282043] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:self-auto"
        >
          <Download className="h-3.5 w-3.5 text-[#E3C578]" aria-hidden="true" />
          <span>{isIos ? 'How to Install' : 'Install App'}</span>
        </button>
      </div>

      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss install banner"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8C82A6] hover:bg-[#1B1530] hover:text-[#EAE6F3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
