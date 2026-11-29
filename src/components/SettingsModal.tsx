import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Link2,
  RotateCcw,
  Rss,
  Sparkles,
  X,
} from 'lucide-react';
import {
  buildBookmarkHashUrl,
  hasAnyFeedConfigured,
  isValidHttpUrl,
  normalizeFeedConfig,
  type FeedConfig,
  type FeedConfigKey,
} from '../lib/feedConfig';
import { ModalDialog } from './ModalDialog';

interface SettingsModalProps {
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
  onChange: (value: string) => void;
}

function FeedUrlField({ id, label, helperText, value, onChange }: FeedUrlFieldProps) {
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
        className="mt-1 min-h-[40px] w-full rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 text-sm text-[#E4DFF0] placeholder:text-[#6C6384] focus:border-[#A288D9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]/45"
      />
    </div>
  );
}

interface ExpandableTierSectionProps {
  id: string;
  title: string;
  subtitle: string;
  configuredCount: number;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function ExpandableTierSection({
  id,
  title,
  subtitle,
  configuredCount,
  expanded,
  onToggle,
  children,
}: ExpandableTierSectionProps) {
  return (
    <div className="rounded-xl border border-[#B6A5E0]/12 bg-[#07060D]/70">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={id}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors hover:bg-[#161226]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#E4DFF0]">{title}</span>
            {configuredCount > 0 ? (
              <span className="rounded-full bg-[#A288D9]/18 px-2 py-0.5 font-mono-nums text-[10px] font-medium text-[#C8B7EE]">
                {configuredCount} saved
              </span>
            ) : (
              <span className="text-[11px] text-[#7D7496]">Optional</span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-[#8C82A6]">{subtitle}</p>
        </div>
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-[#9D94B4]" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-[#9D94B4]" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div id={id} className="space-y-3 border-t border-[#B6A5E0]/10 px-3.5 pb-3.5 pt-3">
          {children}
        </div>
      )}
    </div>
  );
}

const BOREBUDS_FIELDS: ReadonlyArray<{
  key: FeedConfigKey;
  id: string;
  label: string;
}> = [
  { key: 'fullUrl', id: 'swm-full-feed', label: '1. Full Episodes Feed URL' },
  { key: 'bonusUrl', id: 'swm-bonus-feed', label: '2. Bonus Episodes Feed URL (optional)' },
  { key: 'storyUrl', id: 'swm-story-feed', label: '3. Story Only Feed URL (optional)' },
];

const CURATED_FIELDS: ReadonlyArray<{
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

function countConfigured(config: FeedConfig, keys: readonly FeedConfigKey[]): number {
  return keys.filter((key) => isValidHttpUrl(config[key])).length;
}

export function SettingsModal({
  isOpen,
  usingFreeFeeds,
  savedPaidFeeds,
  canClose,
  onClose,
  onSavePaidFeeds,
  onSwitchToFree,
  onSwitchToPaid,
  onClearPaidFeeds,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<FeedConfig>(() => ({ ...savedPaidFeeds }));
  const [showBorebuds, setShowBorebuds] = useState(false);
  const [showBorefriends, setShowBorefriends] = useState(false);
  const [showCuratedFeeds, setShowCuratedFeeds] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraft({ ...savedPaidFeeds });
      setShowBorebuds(false);
      setShowBorefriends(false);
      setShowCuratedFeeds(false);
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

  const borebudsCount = countConfigured(normalizedDraft, ['fullUrl', 'bonusUrl', 'storyUrl']);
  const borefriendsCount = countConfigured(normalizedDraft, ['allIntroAllNightUrl']);
  const curatedCount = countConfigured(normalizedDraft, ['snoreTrekUrl', 'gbboUrl']);

  const updateField = (key: FeedConfigKey, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();

    const invalidBorebuds = (['fullUrl', 'bonusUrl', 'storyUrl'] as const).some(
      (k) => normalizedDraft[k].length > 0 && !isValidHttpUrl(normalizedDraft[k])
    );
    const invalidBorefriends =
      normalizedDraft.allIntroAllNightUrl.length > 0 &&
      !isValidHttpUrl(normalizedDraft.allIntroAllNightUrl);
    const invalidCurated = (['snoreTrekUrl', 'gbboUrl'] as const).some(
      (k) => normalizedDraft[k].length > 0 && !isValidHttpUrl(normalizedDraft[k])
    );

    if (invalidBorebuds || invalidBorefriends || invalidCurated) {
      if (invalidBorebuds) setShowBorebuds(true);
      if (invalidBorefriends) setShowBorefriends(true);
      if (invalidCurated) setShowCuratedFeeds(true);
      setValidationError('Enter valid https:// Supercast RSS feed URLs.');
      return;
    }

    setValidationError(null);

    if (hasDraftPaid) {
      onSavePaidFeeds(normalizedDraft);
      return;
    }

    if (hasSavedPaid) {
      onClearPaidFeeds();
    }
    onClose();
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

  const content = (
    <div className="flex max-h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl border border-[#B6A5E0]/15 bg-[#100E1B] shadow-2xl">
      {/* Pinned Header */}
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#B6A5E0]/10 px-5 py-3.5">
        <h2 id="settings-modal-title" className="font-display text-lg font-semibold text-[#E4DFF0]">
          Settings
        </h2>
        {canClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-xl text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Form wrapping scrollable body + pinned footer */}
      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-5 py-4">
          <section aria-labelledby="settings-feeds-heading" className="space-y-3">
            <div>
              <div className="flex items-center gap-2">
                <Rss className="h-4 w-4 text-[#B8A3E3]" aria-hidden="true" />
                <h3 id="settings-feeds-heading" className="text-sm font-semibold text-[#E4DFF0]">
                  Podcast Feeds
                </h3>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#9D94B4]">
                Free public feeds work automatically. Connect your{' '}
                <span className="text-[#D3CCE3]">Sleep With Me Plus (Supercast)</span> links below
                for ad-free, bonus, and Story-Only archives.
              </p>
            </div>

            {/* Current Feed Status & Non-Destructive Mode Switch */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B6A5E0]/12 bg-[#07060D] px-3 py-2">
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
                      : 'Full + Story Only'
                    : 'Private Supercast feeds'}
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

            <div className="space-y-2">
              {/* Expandable Borebuds & above */}
              <ExpandableTierSection
                id="borebuds-feeds-panel"
                title="Borebuds & above"
                subtitle="Full Episodes, Bonus Episodes & Story Only feeds"
                configuredCount={borebudsCount}
                expanded={showBorebuds}
                onToggle={() => setShowBorebuds((v) => !v)}
              >
                {BOREBUDS_FIELDS.map((field) => (
                  <FeedUrlField
                    key={field.key}
                    id={field.id}
                    label={field.label}
                    value={draft[field.key]}
                    onChange={(val) => updateField(field.key, val)}
                  />
                ))}
              </ExpandableTierSection>

              {/* Expandable Borefriends & higher tiers */}
              <ExpandableTierSection
                id="borefriends-feeds-panel"
                title="Borefriends & higher tiers"
                subtitle="All Intro / All Nights marathons (~380 episodes)"
                configuredCount={borefriendsCount}
                expanded={showBorefriends}
                onToggle={() => setShowBorefriends((v) => !v)}
              >
                <FeedUrlField
                  id="swm-allnight-feed"
                  label="4. All Intro / All Nights Feed URL"
                  helperText="All-Intro compilations & multi-hour supersized All-Night marathons."
                  value={draft.allIntroAllNightUrl}
                  onChange={(val) => updateField('allIntroAllNightUrl', val)}
                />
              </ExpandableTierSection>

              {/* Expandable Borebesties / Standalone Curated Single-Series Feeds */}
              <ExpandableTierSection
                id="curated-series-feeds-panel"
                title="Borebesties / Standalone series"
                subtitle="Snore Trek TNG & Great British Bake Off to Sleep"
                configuredCount={curatedCount}
                expanded={showCuratedFeeds}
                onToggle={() => setShowCuratedFeeds((v) => !v)}
              >
                <p className="text-[11px] leading-relaxed text-[#7D7496]">
                  Optional single-series feeds included in Borebesties (or standalone Snore Trek).
                  Episodes already in your Main/Story/All-Night feeds are automatically
                  deduplicated, while exclusives like the{' '}
                  <span className="text-[#C9C1DC]">Contact</span> watch-through are kept.
                </p>

                {CURATED_FIELDS.map((field) => (
                  <FeedUrlField
                    key={field.key}
                    id={field.id}
                    label={field.label}
                    value={draft[field.key]}
                    onChange={(val) => updateField(field.key, val)}
                  />
                ))}
              </ExpandableTierSection>
            </div>

            <p className="text-[11px] leading-relaxed text-[#7D7496]">
              Private Supercast URLs stay in your browser&apos;s local storage and are fetched
              directly from Supercast—never stored on or proxied through our server.
            </p>

            {validationError && (
              <p role="alert" className="text-xs text-[#E3C578]">
                {validationError}
              </p>
            )}
          </section>
        </div>

        {/* Pinned Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t border-[#B6A5E0]/10 bg-[#100E1B] px-5 py-3">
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

          <button
            type="submit"
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#A288D9] px-5 py-2 text-sm font-medium text-[#090711] hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
          >
            <span>Save</span>
          </button>
        </div>
      </form>
    </div>
  );

  if (!canClose) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-xl items-center justify-center py-6">
        {content}
      </div>
    );
  }

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="settings-modal-title"
      backdropClassName="fixed inset-0 z-50 flex h-dvh items-center justify-center overflow-hidden bg-[#040308]/80 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm sm:p-4"
      containerClassName="flex max-h-full min-h-0 w-full max-w-xl flex-col"
    >
      {content}
    </ModalDialog>
  );
}
