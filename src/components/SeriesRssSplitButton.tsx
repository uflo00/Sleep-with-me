import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Rss,
  Sparkles,
} from 'lucide-react';
import type { FeedConfig } from '../lib/feedConfig';
import {
  buildOpmlDocument,
  buildPodcastAppDeepLink,
  buildSeriesFeedUrl,
  getPodcastAppDefinition,
  hasAnySupercastToken,
  makeSeriesFeedSlug,
  type FeedCutVariant,
  type FeedExportSource,
  type FeedsManifest,
  type PlusFeedSlot,
  type PodcastAppDefinition,
  type PodcastAppId,
} from '../lib/podcastFeeds';
import { downloadOpmlFile } from '../lib/podcastFeedsClient';

interface SeriesRssSplitButtonProps {
  seriesName: string;
  subSeriesName?: string | null;
  manifest: FeedsManifest | null;
  usingFreeFeeds: boolean;
  savedPaidFeeds: FeedConfig;
  detectedPrefixes: Partial<Record<PlusFeedSlot, string>>;
  preferredApp: PodcastAppId;
  orderedApps: PodcastAppDefinition[];
  onSelectApp: (appId: PodcastAppId) => void;
  onOpenFeedsDirectory?: () => void;
}

export function SeriesRssSplitButton({
  seriesName,
  subSeriesName = null,
  manifest,
  usingFreeFeeds,
  savedPaidFeeds,
  detectedPrefixes,
  preferredApp,
  orderedApps,
  onSelectApp,
  onOpenFeedsDirectory,
}: SeriesRssSplitButtonProps) {
  const slug = useMemo(
    () => makeSeriesFeedSlug(seriesName, subSeriesName),
    [seriesName, subSeriesName]
  );

  const entry = useMemo(
    () => manifest?.entries.find((item) => item.slug === slug) ?? null,
    [manifest, slug]
  );

  const hasSupercast = useMemo(() => hasAnySupercastToken(savedPaidFeeds), [savedPaidFeeds]);
  const canUsePlus = Boolean(
    manifest?.hasPlusTemplates &&
      hasSupercast &&
      entry &&
      (entry.plusFullCount > 0 || entry.plusStoryCount > 0)
  );
  const canUseFree = Boolean(
    manifest?.hasFreeFeeds && entry && (entry.freeFullCount > 0 || entry.freeStoryCount > 0)
  );

  const [menuOpen, setMenuOpen] = useState(false);
  const [source, setSource] = useState<FeedExportSource>(() =>
    !usingFreeFeeds && canUsePlus ? 'plus' : canUseFree ? 'free' : 'plus'
  );
  const [cut, setCut] = useState<FeedCutVariant>('full');
  const [copied, setCopied] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  // Sync default source when switching series or feed mode
  useEffect(() => {
    if (!usingFreeFeeds && canUsePlus) {
      setSource('plus');
    } else if (canUseFree) {
      setSource('free');
    } else if (canUsePlus) {
      setSource('plus');
    }
  }, [slug, usingFreeFeeds, canUsePlus, canUseFree]);

  const effectiveSource: FeedExportSource =
    source === 'plus' && canUsePlus ? 'plus' : canUseFree ? 'free' : 'plus';

  const fullCount =
    entry == null ? 0 : effectiveSource === 'plus' ? entry.plusFullCount : entry.freeFullCount;
  const storyCount =
    entry == null ? 0 : effectiveSource === 'plus' ? entry.plusStoryCount : entry.freeStoryCount;

  const effectiveCut: FeedCutVariant =
    cut === 'story' && storyCount > 0 ? 'story' : fullCount > 0 ? 'full' : 'story';

  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://sleep-with-me-player.pages.dev';

  const feedUrl = useMemo(() => {
    if (!entry) return null;
    if (effectiveSource === 'free' && !canUseFree) return null;
    if (effectiveSource === 'plus' && !canUsePlus) return null;

    return buildSeriesFeedUrl({
      origin,
      slug: entry.slug,
      cut: effectiveCut,
      source: effectiveSource,
      paidFeeds: savedPaidFeeds,
      plusSlots: effectiveCut === 'story' ? entry.plusStorySlots : entry.plusFullSlots,
      detectedPrefixes,
      defaultPrefixes: manifest?.plusDefaultPrefixes,
    });
  }, [
    entry,
    effectiveSource,
    canUseFree,
    canUsePlus,
    origin,
    effectiveCut,
    savedPaidFeeds,
    detectedPrefixes,
    manifest?.plusDefaultPrefixes,
  ]);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  if (!entry || !feedUrl) return null;

  const primaryAppDef = getPodcastAppDefinition(preferredApp);
  const primaryDeepLink = buildPodcastAppDeepLink(preferredApp, feedUrl);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for older browsers without async clipboard permissions
      window.prompt('Copy this RSS feed URL:', feedUrl);
    }
  };

  const handleExportSingleOpml = () => {
    const title =
      effectiveCut === 'story'
        ? `Sleep With Me — ${entry.title} (Story Only)`
        : `Sleep With Me — ${entry.title}`;
    const opml = buildOpmlDocument(
      [
        {
          title,
          xmlUrl: feedUrl,
          categoryLabel: entry.categoryLabel,
          htmlUrl: typeof window !== 'undefined' ? window.location.href : undefined,
        },
      ],
      title
    );
    const suffix = effectiveCut === 'story' ? '-story' : '';
    downloadOpmlFile(opml, `${entry.slug}${suffix}.opml`);
    setMenuOpen(false);
  };

  const activeEpisodeCount = effectiveCut === 'story' ? storyCount : fullCount;

  return (
    <div ref={containerRef} className="relative inline-flex shrink-0">
      <div className="inline-flex min-h-[40px] items-stretch overflow-hidden rounded-xl border border-border-tint/15 bg-surface text-xs font-medium text-ink-soft transition-colors hover:border-accent/45">
        {primaryDeepLink ? (
          <a
            href={primaryDeepLink}
            title={`Follow ${entry.title} in ${primaryAppDef.label}`}
            aria-label={`Follow ${entry.title} in ${primaryAppDef.label}`}
            className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-2 text-ink-soft transition-colors hover:bg-[#191529] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-3"
          >
            <Rss className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span className="hidden sm:inline">{primaryAppDef.shortLabel}</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={handleCopyUrl}
            title={`Copy RSS feed link for ${entry.title}`}
            aria-label={`Copy RSS feed link for ${entry.title}`}
            className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-2 text-ink-soft transition-colors hover:bg-[#191529] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-3"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 shrink-0 text-sage" aria-hidden="true" />
                <span className="hidden text-sage sm:inline">Copied</span>
              </>
            ) : (
              <>
                <Rss className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <span className="hidden sm:inline">Copy RSS</span>
              </>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          aria-label={`More podcast app options for ${entry.title}`}
          title="Choose podcast app or cut"
          className="inline-flex items-center justify-center border-l border-border-tint/15 px-2 text-ink-muted transition-colors hover:bg-[#191529] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        >
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${menuOpen ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {menuOpen && (
        <div
          role="menu"
          aria-label={`Podcast app export options for ${entry.title}`}
          className="absolute right-0 top-[calc(100%+0.5rem)] z-40 w-68 rounded-2xl border border-border-tint/20 bg-[#120F1F] p-2.5 shadow-2xl shadow-black/70"
        >
          {/* Context header */}
          <div className="px-2 pb-2">
            <p className="truncate text-xs font-semibold text-ink">{entry.title}</p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              {activeEpisodeCount} ep{activeEpisodeCount === 1 ? '' : 's'}
              {entry.isSerial ? ' · Serial order' : ''}
              {effectiveSource === 'plus' ? ' · SWM+' : ' · Free feed'}
            </p>
          </div>

          {/* Cut & Source pills */}
          {(fullCount > 0 && storyCount > 0) || (canUsePlus && canUseFree) ? (
            <div className="mb-2 space-y-1.5 border-y border-border-tint/10 py-2">
              {fullCount > 0 && storyCount > 0 && (
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-canvas p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCut('full')}
                    className={`rounded-md px-2 py-1 font-medium transition-colors ${
                      effectiveCut === 'full'
                        ? 'bg-[#221B3B] text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Full ({fullCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCut('story')}
                    className={`rounded-md px-2 py-1 font-medium transition-colors ${
                      effectiveCut === 'story'
                        ? 'bg-[#221B3B] text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Story ({storyCount})
                  </button>
                </div>
              )}

              {canUsePlus && canUseFree && (
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-canvas p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSource('plus')}
                    className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                      effectiveSource === 'plus'
                        ? 'bg-gold/18 text-gold'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>My SWM+</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSource('free')}
                    className={`rounded-md px-2 py-1 font-medium transition-colors ${
                      effectiveSource === 'free'
                        ? 'bg-[#221B3B] text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Free Public
                  </button>
                </div>
              )}

              {effectiveSource === 'plus' && (
                <p className="px-1 text-[10px] leading-snug text-ink-subtle">
                  Stateless filter using your saved Supercast token — never stored or logged.
                </p>
              )}
            </div>
          ) : null}

          {/* Podcast apps list (picking one remembers it) */}
          <div className="space-y-0.5">
            {orderedApps.map((app) => {
              const isSelected = app.id === preferredApp;
              const deepLink = buildPodcastAppDeepLink(app.id, feedUrl);

              if (!deepLink) {
                return (
                  <button
                    key={app.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onSelectApp('copy');
                      void handleCopyUrl();
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink-soft transition-colors hover:bg-[#1E1932] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Copy className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                      <span>{copied ? 'Copied RSS Link!' : app.label}</span>
                    </span>
                    {isSelected && <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />}
                  </button>
                );
              }

              return (
                <a
                  key={app.id}
                  href={deepLink}
                  role="menuitem"
                  onClick={() => {
                    onSelectApp(app.id);
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink-soft transition-colors hover:bg-[#1E1932] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="inline-flex items-center gap-2">
                    <ExternalLink className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                    <span>{app.label}</span>
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />}
                </a>
              );
            })}
          </div>

          {/* Single OPML + All Feeds link */}
          <div className="mt-2 space-y-0.5 border-t border-border-tint/10 pt-2">
            <button
              type="button"
              role="menuitem"
              onClick={handleExportSingleOpml}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink-soft transition-colors hover:bg-[#1E1932] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Download className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <span>Download .opml</span>
            </button>

            {onOpenFeedsDirectory && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenFeedsDirectory();
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-accent transition-colors hover:bg-accent/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span>All feeds &amp; bulk export</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
