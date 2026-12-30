import { Download, ShieldCheck, Smartphone } from 'lucide-react';

interface InstallPromoBannerProps {
  isIos: boolean;
  downloadedEpisodeCount?: number;
  onInstall: () => void;
}

export function InstallPromoBanner({
  isIos,
  downloadedEpisodeCount = 0,
  onInstall,
}: InstallPromoBannerProps) {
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
