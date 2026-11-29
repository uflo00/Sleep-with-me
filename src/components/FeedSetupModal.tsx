import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Link2,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildBookmarkHashUrl,
  hasAnyFeedConfigured,
  normalizeFeedConfig,
  type FeedConfig,
} from '../lib/feedConfig';

interface FeedSetupModalProps {
  isOpen: boolean;
  usingFreeFeeds: boolean;
  savedPaidFeeds: FeedConfig;
  canClose: boolean;
  onClose: () => void;
  onSavePaidFeeds: (config: FeedConfig) => void;
  onSwitchToFree: () => void;
  onSwitchToPaid: () => void;
  onClearPaidFeeds: () => void;
}

export function FeedSetupModal({
  isOpen,
  usingFreeFeeds,
  savedPaidFeeds,
  canClose,
  onClose,
  onSavePaidFeeds,
  onSwitchToFree,
  onSwitchToPaid,
  onClearPaidFeeds,
}: FeedSetupModalProps) {
  const [fullUrl, setFullUrl] = useState(savedPaidFeeds.fullUrl);
  const [bonusUrl, setBonusUrl] = useState(savedPaidFeeds.bonusUrl);
  const [storyUrl, setStoryUrl] = useState(savedPaidFeeds.storyUrl);
  const [allIntroAllNightUrl, setAllIntroAllNightUrl] = useState(
    savedPaidFeeds.allIntroAllNightUrl
  );
  const [snoreTrekUrl, setSnoreTrekUrl] = useState(savedPaidFeeds.snoreTrekUrl);
  const [gbboUrl, setGbboUrl] = useState(savedPaidFeeds.gbboUrl);
  const [showCuratedFeeds, setShowCuratedFeeds] = useState(
    Boolean(savedPaidFeeds.snoreTrekUrl || savedPaidFeeds.gbboUrl)
  );
  const [copiedLink, setCopiedLink] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setFullUrl(savedPaidFeeds.fullUrl);
      setBonusUrl(savedPaidFeeds.bonusUrl);
      setStoryUrl(savedPaidFeeds.storyUrl);
      setAllIntroAllNightUrl(savedPaidFeeds.allIntroAllNightUrl);
      setSnoreTrekUrl(savedPaidFeeds.snoreTrekUrl);
      setGbboUrl(savedPaidFeeds.gbboUrl);
      setShowCuratedFeeds(Boolean(savedPaidFeeds.snoreTrekUrl || savedPaidFeeds.gbboUrl));
      setValidationError(null);
      setCopiedLink(false);
    }
  }, [isOpen, savedPaidFeeds]);

  if (!isOpen) return null;

  const draftConfig = normalizeFeedConfig({
    fullUrl,
    bonusUrl,
    storyUrl,
    allIntroAllNightUrl,
    snoreTrekUrl,
    gbboUrl,
  });
  const hasSavedPaid = hasAnyFeedConfigured(savedPaidFeeds);
  const hasDraftPaid = hasAnyFeedConfigured(draftConfig);
  const hasAnyDraftText = Boolean(
    fullUrl.trim() ||
      bonusUrl.trim() ||
      storyUrl.trim() ||
      allIntroAllNightUrl.trim() ||
      snoreTrekUrl.trim() ||
      gbboUrl.trim()
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasDraftPaid) {
      setValidationError('Enter at least one valid https:// Supercast RSS feed URL.');
      return;
    }
    setValidationError(null);
    onSavePaidFeeds(draftConfig);
  };

  const handleCopyBookmark = async () => {
    if (!hasDraftPaid) return;
    try {
      await navigator.clipboard.writeText(buildBookmarkHashUrl(draftConfig));
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleClearSaved = () => {
    setFullUrl('');
    setBonusUrl('');
    setStoryUrl('');
    setAllIntroAllNightUrl('');
    setSnoreTrekUrl('');
    setGbboUrl('');
    setValidationError(null);
    onClearPaidFeeds();
  };

  const content = (
    <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#B6A5E0]/15 bg-[#100E1B] p-6 shadow-2xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-[#E4DFF0]">
            Podcast Feeds
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-[#9D94B4]">
            The free public Sleep With Me feeds work automatically. Connect your{' '}
            <span className="text-[#D3CCE3]">Sleep With Me Plus (Supercast)</span> private RSS
            links below for the ad-free archive, bonus shows, Story-Only catalog, and higher-tier
            feeds. Switching between Free and Paid keeps your saved URLs intact.
          </p>
        </div>
        {canClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close feed settings"
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0]"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Current Feed Status & Non-Destructive Mode Switch */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#B6A5E0]/12 bg-[#07060D] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
              usingFreeFeeds
                ? 'bg-[#A288D9]/15 text-[#C8B7EE]'
                : 'bg-[#E3C578]/15 text-[#E3C578]'
            }`}
          >
            {!usingFreeFeeds && <Sparkles className="h-3 w-3" />}
            <span>{usingFreeFeeds ? 'Free Public Feeds' : 'Sleep With Me Plus'}</span>
          </span>
          <span className="text-[#9D94B4]">
            {usingFreeFeeds
              ? hasSavedPaid
                ? 'Paid URLs stay saved'
                : 'Full + Story Only (ad-supported)'
              : 'Custom private Supercast feeds'}
          </span>
        </div>

        {!usingFreeFeeds ? (
          <button
            type="button"
            onClick={onSwitchToFree}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[#B6A5E0]/15 bg-[#100E1B] px-2.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Switch to Free</span>
          </button>
        ) : hasSavedPaid ? (
          <button
            type="button"
            onClick={onSwitchToPaid}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[#E3C578]/35 bg-[#E3C578]/10 px-2.5 text-xs font-medium text-[#E3C578] hover:border-[#E3C578]/60 hover:bg-[#E3C578]/15"
          >
            <Sparkles className="h-3 w-3" />
            <span>Switch to Paid</span>
          </button>
        ) : null}
      </div>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div className="space-y-3.5">
          <p className="text-xs font-medium uppercase tracking-wider text-[#8C82A6]">
            Core Paid Feeds (Borebuds &amp; above)
          </p>

          <div>
            <label htmlFor="swm-full-feed" className="block text-xs font-medium text-[#C9C1DC]">
              1. Full Episodes Feed URL
            </label>
            <input
              id="swm-full-feed"
              type="url"
              value={fullUrl}
              onChange={(e) => setFullUrl(e.target.value)}
              placeholder="https://feeds.supercast.com/feeds/..."
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3.5 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="swm-bonus-feed" className="block text-xs font-medium text-[#C9C1DC]">
              2. Bonus Episodes Feed URL (optional)
            </label>
            <input
              id="swm-bonus-feed"
              type="url"
              value={bonusUrl}
              onChange={(e) => setBonusUrl(e.target.value)}
              placeholder="https://feeds.supercast.com/feeds/..."
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3.5 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="swm-story-feed" className="block text-xs font-medium text-[#C9C1DC]">
              3. Story Only Feed URL (optional)
            </label>
            <input
              id="swm-story-feed"
              type="url"
              value={storyUrl}
              onChange={(e) => setStoryUrl(e.target.value)}
              placeholder="https://feeds.supercast.com/feeds/..."
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3.5 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none"
            />
          </div>
        </div>

        {/* Higher-Tier Borefriends Feed */}
        <div className="space-y-3 border-t border-[#B6A5E0]/10 pt-4">
          <p className="text-xs font-medium uppercase tracking-wider text-[#8C82A6]">
            Borefriends &amp; Higher Tiers (optional)
          </p>

          <div>
            <label htmlFor="swm-allnight-feed" className="block text-xs font-medium text-[#C9C1DC]">
              4. All Intro / All Nights Feed URL (Borefriends+)
            </label>
            <p className="mt-0.5 text-[11px] text-[#7D7496]">
              All-Intro compilations &amp; multi-hour supersized All-Night marathons (~380 episodes).
            </p>
            <input
              id="swm-allnight-feed"
              type="url"
              value={allIntroAllNightUrl}
              onChange={(e) => setAllIntroAllNightUrl(e.target.value)}
              placeholder="https://feeds.supercast.com/feeds/..."
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3.5 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none"
            />
          </div>

          {/* Borebesties / Standalone Curated Single-Series Feeds */}
          <div className="rounded-xl border border-[#B6A5E0]/10 bg-[#07060D]/60 p-3">
            <button
              type="button"
              onClick={() => setShowCuratedFeeds((v) => !v)}
              aria-expanded={showCuratedFeeds}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium text-[#C9C1DC] hover:text-[#E4DFF0]"
            >
              <span>Borebesties / Standalone Series Feeds (Snore Trek TNG &amp; GBBO)</span>
              {showCuratedFeeds ? (
                <ChevronDown className="h-4 w-4 shrink-0 text-[#8C82A6]" />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-[#8C82A6]" />
              )}
            </button>

            {showCuratedFeeds && (
              <div className="mt-3 space-y-3 border-t border-[#B6A5E0]/10 pt-3">
                <p className="text-[11px] leading-relaxed text-[#7D7496]">
                  Optional single-series feeds included in Borebesties (or standalone Snore Trek).
                  Episodes already in your Main/Story/All-Night feeds are automatically deduplicated,
                  while exclusives like the <span className="text-[#C9C1DC]">Contact</span>{' '}
                  watch-through are kept.
                </p>

                <div>
                  <label htmlFor="swm-tng-feed" className="block text-xs font-medium text-[#C9C1DC]">
                    5. Snore Trek: Sleepy Star Trek TNG Feed URL
                  </label>
                  <input
                    id="swm-tng-feed"
                    type="url"
                    value={snoreTrekUrl}
                    onChange={(e) => setSnoreTrekUrl(e.target.value)}
                    placeholder="https://feeds.supercast.com/feeds/..."
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3.5 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="swm-gbbo-feed" className="block text-xs font-medium text-[#C9C1DC]">
                    6. Great British Bake You Off to Sleep Feed URL
                  </label>
                  <input
                    id="swm-gbbo-feed"
                    type="url"
                    value={gbboUrl}
                    onChange={(e) => setGbboUrl(e.target.value)}
                    placeholder="https://feeds.supercast.com/feeds/..."
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3.5 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-[#7D7496]">
          Your private Supercast URLs stay strictly in your browser&apos;s local storage and are
          fetched directly from Supercast—never stored on or proxied through our server.
        </p>

        {validationError && <p className="text-xs text-[#E3C578]">{validationError}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyBookmark}
              disabled={!hasDraftPaid}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 py-2 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] disabled:opacity-40"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#E3C578]" />
                  <span>Copied Private Link</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5" />
                  <span>Copy Private Bookmark</span>
                </>
              )}
            </button>

            {(hasSavedPaid || hasAnyDraftText) && (
              <button
                type="button"
                onClick={handleClearSaved}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/10 bg-transparent px-2.5 py-2 text-xs font-medium text-[#8C82A6] hover:border-[#B6A5E0]/25 hover:text-[#E4DFF0]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear URLs</span>
              </button>
            )}
          </div>

          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A288D9] px-5 py-2.5 text-sm font-medium text-[#090711] hover:bg-[#B49EE0]"
          >
            <span>Save &amp; Use Paid Feeds</span>
          </button>
        </div>
      </form>
    </div>
  );

  if (!canClose) {
    return (
      <div className="mx-auto flex min-h-[60vh] items-center justify-center py-8">
        {content}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#040308]/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div className="w-full max-w-xl" onClick={(e) => e.stopPropagation()}>
        {content}
      </div>
    </div>
  );
}
