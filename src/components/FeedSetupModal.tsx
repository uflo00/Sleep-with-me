import { useEffect, useRef, useState, type FormEvent } from 'react';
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
  EMPTY_FEED_CONFIG,
  hasAnyFeedConfigured,
  normalizeFeedConfig,
  type FeedConfig,
  type FeedConfigKey,
} from '../lib/feedConfig';
import { ModalDialog } from './ModalDialog';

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

interface FeedUrlFieldProps {
  id: string;
  label: string;
  helperText?: string;
  value: string;
  compact?: boolean;
  onChange: (value: string) => void;
}

function FeedUrlField({
  id,
  label,
  helperText,
  value,
  compact = false,
  onChange,
}: FeedUrlFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-[#C9C1DC]">
        {label}
      </label>
      {helperText && <p className="mt-0.5 text-[11px] text-[#7D7496]">{helperText}</p>}
      <input
        id={id}
        type="url"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://feeds.supercast.com/feeds/..."
        className={`mt-1.5 w-full rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3.5 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]/45 ${
          compact ? 'min-h-[42px]' : 'min-h-[44px]'
        }`}
      />
    </div>
  );
}

const CORE_FEED_FIELDS: ReadonlyArray<{
  key: FeedConfigKey;
  id: string;
  label: string;
}> = [
  { key: 'fullUrl', id: 'swm-full-feed', label: '1. Full Episodes Feed URL' },
  { key: 'bonusUrl', id: 'swm-bonus-feed', label: '2. Bonus Episodes Feed URL (optional)' },
  { key: 'storyUrl', id: 'swm-story-feed', label: '3. Story Only Feed URL (optional)' },
];

const CURATED_FEED_FIELDS: ReadonlyArray<{
  key: FeedConfigKey;
  id: string;
  label: string;
}> = [
  { key: 'snoreTrekUrl', id: 'swm-tng-feed', label: '5. Snore Trek: Sleepy Star Trek TNG Feed URL' },
  {
    key: 'gbboUrl',
    id: 'swm-gbbo-feed',
    label: '6. Great British Bake You Off to Sleep Feed URL',
  },
];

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
  const [draft, setDraft] = useState<FeedConfig>(() => ({ ...savedPaidFeeds }));
  const [showCuratedFeeds, setShowCuratedFeeds] = useState(
    Boolean(savedPaidFeeds.snoreTrekUrl || savedPaidFeeds.gbboUrl)
  );
  const [copiedLink, setCopiedLink] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraft({ ...savedPaidFeeds });
      setShowCuratedFeeds(Boolean(savedPaidFeeds.snoreTrekUrl || savedPaidFeeds.gbboUrl));
      setValidationError(null);
      setCopiedLink(false);
    }
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [isOpen, savedPaidFeeds]);

  if (!isOpen) return null;

  const normalizedDraft = normalizeFeedConfig(draft);
  const hasSavedPaid = hasAnyFeedConfigured(savedPaidFeeds);
  const hasDraftPaid = hasAnyFeedConfigured(normalizedDraft);
  const hasAnyDraftText = Object.values(draft).some((v) => v.trim().length > 0);

  const updateField = (key: FeedConfigKey, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!hasDraftPaid) {
      setValidationError('Enter at least one valid https:// Supercast RSS feed URL.');
      return;
    }
    setValidationError(null);
    onSavePaidFeeds(normalizedDraft);
  };

  const handleCopyBookmark = async () => {
    if (!hasDraftPaid) return;
    try {
      await navigator.clipboard.writeText(buildBookmarkHashUrl(normalizedDraft));
      setCopiedLink(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedLink(false);
        copyTimerRef.current = null;
      }, 2500);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleClearSaved = () => {
    setDraft({ ...EMPTY_FEED_CONFIG });
    setValidationError(null);
    onClearPaidFeeds();
  };

  const content = (
    <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#B6A5E0]/15 bg-[#100E1B] p-6 shadow-2xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="feed-setup-title" className="font-display text-xl font-semibold text-[#E4DFF0]">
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
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[#B6A5E0]/15 bg-[#100E1B] px-2.5 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Switch to Free</span>
          </button>
        ) : hasSavedPaid ? (
          <button
            type="button"
            onClick={onSwitchToPaid}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[#E3C578]/35 bg-[#E3C578]/10 px-2.5 text-xs font-medium text-[#E3C578] hover:border-[#E3C578]/60 hover:bg-[#E3C578]/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E3C578]"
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

          {CORE_FEED_FIELDS.map((field) => (
            <FeedUrlField
              key={field.key}
              id={field.id}
              label={field.label}
              value={draft[field.key]}
              onChange={(val) => updateField(field.key, val)}
            />
          ))}
        </div>

        {/* Higher-Tier Borefriends Feed */}
        <div className="space-y-3 border-t border-[#B6A5E0]/10 pt-4">
          <p className="text-xs font-medium uppercase tracking-wider text-[#8C82A6]">
            Borefriends &amp; Higher Tiers (optional)
          </p>

          <FeedUrlField
            id="swm-allnight-feed"
            label="4. All Intro / All Nights Feed URL (Borefriends+)"
            helperText="All-Intro compilations & multi-hour supersized All-Night marathons (~380 episodes)."
            value={draft.allIntroAllNightUrl}
            onChange={(val) => updateField('allIntroAllNightUrl', val)}
          />

          {/* Borebesties / Standalone Curated Single-Series Feeds */}
          <div className="rounded-xl border border-[#B6A5E0]/10 bg-[#07060D]/60 p-3">
            <button
              type="button"
              onClick={() => setShowCuratedFeeds((v) => !v)}
              aria-expanded={showCuratedFeeds}
              aria-controls="curated-series-feeds-panel"
              className="flex w-full items-center justify-between gap-2 rounded text-left text-xs font-medium text-[#C9C1DC] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              <span>Borebesties / Standalone Series Feeds (Snore Trek TNG &amp; GBBO)</span>
              {showCuratedFeeds ? (
                <ChevronDown className="h-4 w-4 shrink-0 text-[#8C82A6]" />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-[#8C82A6]" />
              )}
            </button>

            {showCuratedFeeds && (
              <div
                id="curated-series-feeds-panel"
                className="mt-3 space-y-3 border-t border-[#B6A5E0]/10 pt-3"
              >
                <p className="text-[11px] leading-relaxed text-[#7D7496]">
                  Optional single-series feeds included in Borebesties (or standalone Snore Trek).
                  Episodes already in your Main/Story/All-Night feeds are automatically deduplicated,
                  while exclusives like the <span className="text-[#C9C1DC]">Contact</span>{' '}
                  watch-through are kept.
                </p>

                {CURATED_FEED_FIELDS.map((field) => (
                  <FeedUrlField
                    key={field.key}
                    id={field.id}
                    label={field.label}
                    value={draft[field.key]}
                    compact
                    onChange={(val) => updateField(field.key, val)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-[#7D7496]">
          Your private Supercast URLs stay strictly in your browser&apos;s local storage and are
          fetched directly from Supercast—never stored on or proxied through our server.
        </p>

        {validationError && (
          <p role="alert" className="text-xs text-[#E3C578]">
            {validationError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyBookmark}
              disabled={!hasDraftPaid}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 py-2 text-xs font-medium text-[#C9C1DC] hover:border-[#A288D9]/45 hover:text-[#E4DFF0] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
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
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/10 bg-transparent px-2.5 py-2 text-xs font-medium text-[#8C82A6] hover:border-[#B6A5E0]/25 hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear URLs</span>
              </button>
            )}
          </div>

          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A288D9] px-5 py-2.5 text-sm font-medium text-[#090711] hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
          >
            <span>Save &amp; Use Paid Feeds</span>
          </button>
        </div>
      </form>
    </div>
  );

  if (!canClose) {
    return (
      <div className="mx-auto flex min-h-[60vh] items-center justify-center py-8">{content}</div>
    );
  }

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="feed-setup-title"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-[#040308]/80 p-4 backdrop-blur-sm"
      containerClassName="w-full max-w-xl"
    >
      {content}
    </ModalDialog>
  );
}
