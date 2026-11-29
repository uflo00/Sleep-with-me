import { PlusSquare, Share, ShieldCheck, X } from 'lucide-react';
import { hasAnyFeedConfigured, type FeedConfig } from '../lib/feedConfig';
import { ModalDialog } from './ModalDialog';
import { SleepBrandMark } from './SleepBrandMark';

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  isIosNonSafari?: boolean;
  savedPaidFeeds?: FeedConfig;
}

export function InstallAppModal({
  isOpen,
  onClose,
  isIosNonSafari = false,
  savedPaidFeeds,
}: InstallAppModalProps) {
  const hasSavedPaid = Boolean(savedPaidFeeds && hasAnyFeedConfigured(savedPaidFeeds));

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="install-app-title"
      backdropClassName="fixed inset-0 z-50 flex h-dvh items-center justify-center overflow-hidden bg-black/75 p-4 backdrop-blur-sm"
      containerClassName="max-h-full w-full max-w-md overflow-y-auto overscroll-contain touch-pan-y rounded-2xl border border-[#B6A5E0]/20 bg-[#100E1B] p-6 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#A288D9]/30 bg-[#17122B]">
            <SleepBrandMark className="h-8 w-8" />
          </div>
          <div>
            <h2
              id="install-app-title"
              className="font-display text-lg font-semibold text-[#EAE6F3]"
            >
              Install Sleep With Me
            </h2>
            <p className="text-xs text-[#9D94B4]">
              Add to your Home Screen for full-screen bedtime playback &amp; protected downloads
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close install instructions"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#9D94B4] hover:bg-[#1A162B] hover:text-[#EAE6F3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <ol className="mt-5 space-y-3 text-sm text-[#D3CCE3]">
        <li className="flex items-start gap-3 rounded-xl border border-[#B6A5E0]/12 bg-[#0A0813] p-3.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#A288D9]/15 text-[#B8A3E3]">
            <Share className="h-4 w-4" />
          </span>
          <div>
            <p className="font-medium text-[#EAE6F3]">1. Tap the Share button</p>
            <p className="mt-0.5 text-xs text-[#9D94B4]">
              {isIosNonSafari
                ? 'Look for the square-with-arrow Share icon in your browser\u2019s address bar (or open this link in Safari).'
                : 'Look for the square-with-arrow Share icon in Safari\u2019s bottom (or top) toolbar.'}
            </p>
          </div>
        </li>

        <li className="flex items-start gap-3 rounded-xl border border-[#B6A5E0]/12 bg-[#0A0813] p-3.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#A288D9]/15 text-[#B8A3E3]">
            <PlusSquare className="h-4 w-4" />
          </span>
          <div>
            <p className="font-medium text-[#EAE6F3]">
              2. Choose &ldquo;Add to Home Screen&rdquo;
            </p>
            <p className="mt-0.5 text-xs text-[#9D94B4]">
              Scroll down the share sheet, tap{' '}
              <strong className="text-[#E4DFF0]">Add to Home Screen</strong>, then tap{' '}
              <strong className="text-[#E4DFF0]">Add</strong>.
            </p>
          </div>
        </li>
      </ol>

      <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#7FB3D5]/20 bg-[#121626] px-3.5 py-3 text-xs leading-relaxed text-[#BFD7EA]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#7FB3D5]" aria-hidden="true" />
        <span>
          Home Screen apps are exempt from Safari&apos;s 7-day storage wipe, so your offline
          episodes, listening history, and feeds stay safe—and playback opens without browser bars.
        </span>
      </div>

      {hasSavedPaid && (
        <div className="mt-3 rounded-xl border border-[#E3C578]/25 bg-[#171322] p-3.5 text-xs">
          <p className="leading-relaxed text-[#D8CDE8]">
            <strong className="text-[#E3C578]">Using Sleep With Me Plus?</strong> iOS gives Home
            Screen apps separate storage from Safari—after installing, open{' '}
            <strong className="text-[#EAE6F3]">Settings</strong> in the installed app to connect
            your Supercast RSS feeds.
          </p>
        </div>
      )}

      <div className="mt-5 flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-[42px] items-center rounded-xl border border-[#A288D9]/40 bg-[#1E1833] px-5 text-xs font-medium text-[#EAE6F3] hover:bg-[#282043] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
        >
          Got it
        </button>
      </div>
    </ModalDialog>
  );
}
