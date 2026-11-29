import { Download, Loader2, MoonStar, Rss, SunDim } from 'lucide-react';
import type { NavTab } from '../types/podcast';
import { SleepBrandMark } from './SleepBrandMark';

interface TopNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  bedsideDim: boolean;
  onToggleBedsideDim: () => void;
  usingFreeFeeds?: boolean;
  onOpenFeeds?: () => void;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
  downloadedEpisodeCount?: number;
  activeDownloadCount?: number;
}

const NAV_ITEMS: ReadonlyArray<{ id: NavTab; label: string }> = [
  { id: 'home', label: 'Latest' },
  { id: 'series', label: 'Catalog' },
  { id: 'continue', label: 'Continue' },
  { id: 'downloads', label: 'Downloads' },
];

export function TopNav({
  activeTab,
  onSelectTab,
  bedsideDim,
  onToggleBedsideDim,
  usingFreeFeeds = true,
  onOpenFeeds,
  canInstallApp = false,
  onInstallApp,
  downloadedEpisodeCount = 0,
  activeDownloadCount = 0,
}: TopNavProps) {
  const renderDownloadsBadge = () => {
    if (activeDownloadCount > 0) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#7FB3D5]/20 px-1.5 py-0.5 font-mono-nums text-[10px] font-semibold text-[#9CC8E4]">
          <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
          <span>{activeDownloadCount}</span>
        </span>
      );
    }
    if (downloadedEpisodeCount > 0) {
      return (
        <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-[#7FB3D5]/18 px-1.5 py-0.5 font-mono-nums text-[10px] font-semibold text-[#9CC8E4]">
          {downloadedEpisodeCount}
        </span>
      );
    }
    return null;
  };

  return (
    <header className="sticky top-0 z-30 border-b border-[#B6A5E0]/10 bg-[#07060D]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:gap-8 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          aria-label="Sleep With Me — Go to Latest"
          className="flex min-w-0 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:gap-2.5"
        >
          <SleepBrandMark className="h-7 w-7 shrink-0 sm:h-8 sm:w-8" />
          <span className="shrink-0 whitespace-nowrap font-display text-base font-semibold tracking-tight text-[#E4DFF0] sm:text-lg">
            Sleep With Me
          </span>
        </button>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-6 text-sm font-medium md:flex"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                  isActive ? 'text-[#E4DFF0]' : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                }`}
              >
                <span>{item.label}</span>
                {item.id === 'downloads' && renderDownloadsBadge()}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[1px] h-[2px] rounded-full bg-[#A288D9]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Install, Feeds & Bedside Dim Actions */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {canInstallApp && onInstallApp && (
            <button
              type="button"
              onClick={onInstallApp}
              aria-label="Install Sleep With Me app"
              title="Install Sleep With Me app"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#A288D9]/45 bg-[#1B1530] px-2.5 py-2 text-[11px] font-medium text-[#E4DFF0] transition-colors hover:border-[#B8A3E3]/70 hover:bg-[#241C40] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:px-3 sm:text-xs"
            >
              <Download className="h-3.5 w-3.5 shrink-0 text-[#E3C578]" />
              <span>Install</span>
            </button>
          )}

          {onOpenFeeds && (
            <button
              type="button"
              onClick={onOpenFeeds}
              aria-label={
                usingFreeFeeds ? 'Set up paid Sleep With Me Plus feeds' : 'Manage podcast feeds'
              }
              title={
                usingFreeFeeds ? 'Set up paid Sleep With Me Plus feeds' : 'Manage podcast feeds'
              }
              className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:px-3 sm:text-xs ${
                usingFreeFeeds
                  ? 'border-[#A288D9]/35 bg-[#161226] text-[#D3CCE3] hover:border-[#A288D9]/60 hover:text-white'
                  : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/40 hover:text-[#E4DFF0]'
              }`}
            >
              <Rss className="h-3.5 w-3.5 shrink-0 text-[#B8A3E3]" />
              <span>{usingFreeFeeds ? 'SWM+' : 'Feeds'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleBedsideDim}
            aria-pressed={bedsideDim}
            aria-label={bedsideDim ? 'Disable Bedside Dim' : 'Enable Bedside Dim'}
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] sm:px-3.5 ${
              bedsideDim
                ? 'border-[#E3C578]/40 bg-[#E3C578]/12 text-[#E3C578]'
                : 'border-[#B6A5E0]/15 bg-[#100E1B] text-[#C9C1DC] hover:border-[#A288D9]/40 hover:text-[#E4DFF0]'
            }`}
          >
            {bedsideDim ? <SunDim className="h-3.5 w-3.5" /> : <MoonStar className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{bedsideDim ? 'Dim On' : 'Bedside Dim'}</span>
          </button>
        </div>
      </div>

      {/* Mobile compact secondary tab strip */}
      <nav
        aria-label="Mobile navigation"
        className="flex items-center justify-around border-t border-[#B6A5E0]/10 px-1.5 md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 whitespace-nowrap rounded px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                isActive ? 'border-b-2 border-[#A288D9] text-[#E4DFF0]' : 'text-[#9D94B4]'
              }`}
            >
              <span>{item.label}</span>
              {item.id === 'downloads' && renderDownloadsBadge()}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
