import React from 'react';
import { Download, MoonStar, Rss, SunDim } from 'lucide-react';
import { SleepBrandMark } from './SleepBrandMark';

export type NavTab = 'home' | 'series' | 'continue';

interface TopNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  bedsideDim: boolean;
  onToggleBedsideDim: () => void;
  usingFreeFeeds?: boolean;
  onOpenFeeds?: () => void;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: 'home', label: 'Latest' },
  { id: 'series', label: 'Catalog' },
  { id: 'continue', label: 'Continue' },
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
}: TopNavProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#B6A5E0]/10 bg-[#07060D]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:gap-8 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] rounded-lg"
        >
          <SleepBrandMark className="h-8 w-8 shrink-0" />
          <span className="font-display text-lg font-semibold tracking-tight text-[#E4DFF0] whitespace-nowrap shrink-0">
            Sleep With Me
          </span>
        </button>

        {/* Zone 2: 3 Clean Single-Line Nav Links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] rounded ${
                  isActive
                    ? 'text-[#E4DFF0]'
                    : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                }`}
              >
                {item.label}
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
        <div className="flex items-center gap-2 shrink-0">
          {canInstallApp && onInstallApp && (
            <button
              type="button"
              onClick={onInstallApp}
              aria-label="Install Sleep With Me app"
              title="Install Sleep With Me app"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#A288D9]/40 bg-[#1B1530] px-2.5 py-2 text-xs font-medium text-[#E4DFF0] transition-colors whitespace-nowrap shrink-0 hover:border-[#B8A3E3]/70 hover:bg-[#241C40] hover:text-white sm:px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <Download className="h-3.5 w-3.5 shrink-0 text-[#E3C578]" />
              <span className="hidden sm:inline">Install</span>
            </button>
          )}

          {onOpenFeeds && (
            <button
              type="button"
              onClick={onOpenFeeds}
              aria-label={usingFreeFeeds ? 'Set up paid Sleep With Me Plus feeds' : 'Manage podcast feeds'}
              title={usingFreeFeeds ? 'Set up paid Sleep With Me Plus feeds' : 'Manage podcast feeds'}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:px-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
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
        className="flex md:hidden items-center justify-around border-t border-[#B6A5E0]/10 px-2"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`min-h-[44px] px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'text-[#E4DFF0] border-b-2 border-[#A288D9]'
                  : 'text-[#9D94B4]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
