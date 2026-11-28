import React, { useEffect, useState } from 'react';
import { Check, Link2, Trash2, X } from 'lucide-react';
import {
  buildBookmarkHashUrl,
  hasAnyFeedConfigured,
  normalizeFeedConfig,
  type FeedConfig,
} from '../lib/feedConfig';

interface FeedSetupModalProps {
  isOpen: boolean;
  initialConfig: FeedConfig;
  canClose: boolean;
  onClose: () => void;
  onSave: (config: FeedConfig) => void;
  onClearCacheAndFeeds: () => void;
}

export function FeedSetupModal({
  isOpen,
  initialConfig,
  canClose,
  onClose,
  onSave,
  onClearCacheAndFeeds,
}: FeedSetupModalProps) {
  const [fullUrl, setFullUrl] = useState(initialConfig.fullUrl);
  const [bonusUrl, setBonusUrl] = useState(initialConfig.bonusUrl);
  const [storyUrl, setStoryUrl] = useState(initialConfig.storyUrl);
  const [copiedLink, setCopiedLink] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setFullUrl(initialConfig.fullUrl);
      setBonusUrl(initialConfig.bonusUrl);
      setStoryUrl(initialConfig.storyUrl);
      setValidationError(null);
    }
  }, [isOpen, initialConfig]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = normalizeFeedConfig({ fullUrl, bonusUrl, storyUrl });
    if (!hasAnyFeedConfigured(next)) {
      setValidationError('Enter at least one valid https:// RSS feed URL.');
      return;
    }
    setValidationError(null);
    onSave(next);
  };

  const handleCopyBookmark = async () => {
    const next = normalizeFeedConfig({ fullUrl, bonusUrl, storyUrl });
    if (!hasAnyFeedConfigured(next)) return;
    try {
      await navigator.clipboard.writeText(buildBookmarkHashUrl(next));
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard denial
    }
  };

  const content = (
    <div className="w-full max-w-xl rounded-2xl border border-[#B6A5E0]/15 bg-[#100E1B] p-6 shadow-2xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-[#E4DFF0]">
            Supercast RSS Feeds
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-[#9D94B4]">
            Your feed URLs stay strictly in your browser&apos;s local storage and are fetched
            directly from Supercast—nothing is stored on or proxied through a custom server.
          </p>
        </div>
        {canClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close feed settings"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0]"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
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
            2. Bonus Episodes Feed URL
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
            3. Story Only Feed URL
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

        {validationError && <p className="text-xs text-[#E3C578]">{validationError}</p>}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyBookmark}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 py-2 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0]"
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

            {canClose && (
              <button
                type="button"
                onClick={onClearCacheAndFeeds}
                aria-label="Clear saved feeds and cache"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 py-2 text-xs font-medium text-[#9D94B4] hover:border-[#E3C578]/40 hover:text-[#E3C578]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>

          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A288D9] px-5 py-2.5 text-sm font-medium text-[#090711] hover:bg-[#B49EE0]"
          >
            <span>Load Feeds</span>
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
