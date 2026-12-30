import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Heart,
  KeyRound,
  Rss,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import type { FeedConfig } from '../lib/feedConfig';
import { makeSeriesScopeKey } from '../lib/episodeProgress';
import {
  analyzeMissingPlusSlots,
  buildOpmlDocument,
  buildPodcastAppDeepLink,
  buildSeriesFeedUrl,
  getPodcastAppDefinition,
  hasAnySupercastToken,
  normalizeSupercastInputToFeedUrl,
  PLUS_SLOT_CONFIG_KEY,
  PLUS_SLOT_LABEL,
  type FeedCutVariant,
  type FeedExportSource,
  type FeedsManifest,
  type OpmlFeedOutline,
  type PlusFeedSlot,
  type PodcastAppDefinition,
  type PodcastAppId,
  type SeriesFeedManifestEntry,
} from '../lib/podcastFeeds';
import { downloadOpmlFile } from '../lib/podcastFeedsClient';
import { getCuratedSeriesArtwork } from '../lib/seriesArtwork';
import { ArtworkImage } from './ArtworkImage';

interface FeedsDirectoryViewProps {
  manifest: FeedsManifest | null;
  manifestLoading: boolean;
  usingFreeFeeds: boolean;
  savedPaidFeeds: FeedConfig;
  detectedPrefixes: Partial<Record<PlusFeedSlot, string>>;
  likedSeries: Record<string, number>;
  preferredApp: PodcastAppId;
  orderedApps: PodcastAppDefinition[];
  onSelectApp: (appId: PodcastAppId) => void;
  onSavePaidFeeds: (config: FeedConfig) => void;
  onBackToCatalog: () => void;
  onOpenSettings: () => void;
}

interface ResolvedFeedRow {
  entry: SeriesFeedManifestEntry;
  count: number;
  url: string | null;
  isLiked: boolean;
  displayArtwork: string;
}

type PendingPlusExport =
  | { kind: 'copy'; entry: SeriesFeedManifestEntry }
  | { kind: 'open'; entry: SeriesFeedManifestEntry; appId: PodcastAppId }
  | { kind: 'opml'; entries: SeriesFeedManifestEntry[] };

interface ReadyAppLaunch {
  title: string;
  appLabel: string;
  deepLink: string;
  rssUrl: string;
  slug: string;
}

export function FeedsDirectoryView({
  manifest,
  manifestLoading,
  usingFreeFeeds,
  savedPaidFeeds,
  detectedPrefixes,
  likedSeries,
  preferredApp,
  orderedApps,
  onSelectApp,
  onSavePaidFeeds,
  onBackToCatalog,
  onOpenSettings,
}: FeedsDirectoryViewProps) {
  const hasSupercast = useMemo(() => hasAnySupercastToken(savedPaidFeeds), [savedPaidFeeds]);
  const canBrowsePlus = Boolean(manifest?.hasPlusTemplates);
  const canUseFree = Boolean(manifest?.hasFreeFeeds);

  const [source, setSource] = useState<FeedExportSource>(() =>
    !usingFreeFeeds && hasSupercast && canBrowsePlus ? 'plus' : canUseFree ? 'free' : 'plus'
  );
  const [cut, setCut] = useState<FeedCutVariant>('full');
  const [query, setQuery] = useState('');
  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(() => new Set());
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [exportedCount, setExportedCount] = useState<number | null>(null);

  const [pendingExport, setPendingExport] = useState<PendingPlusExport | null>(null);
  const [slotDrafts, setSlotDrafts] = useState<Partial<Record<PlusFeedSlot, string>>>({});
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [readyLaunch, setReadyLaunch] = useState<ReadyAppLaunch | null>(null);

  const copyTimerRef = useRef<number | null>(null);
  const exportTimerRef = useRef<number | null>(null);
  const promptCardRef = useRef<HTMLDivElement | null>(null);
  const prevHasSupercastRef = useRef(hasSupercast);

  // Auto-select SWM+ only when the user already has SWM+ active or just switched into paid mode
  useEffect(() => {
    const justConnected = !prevHasSupercastRef.current && hasSupercast;
    prevHasSupercastRef.current = hasSupercast;
    if ((!usingFreeFeeds && hasSupercast && canBrowsePlus) || (justConnected && canBrowsePlus)) {
      setSource('plus');
    } else if (!canBrowsePlus && canUseFree) {
      setSource('free');
    }
  }, [usingFreeFeeds, hasSupercast, canBrowsePlus, canUseFree]);

  // Clear pending export prompts when switching source or cut
  useEffect(() => {
    setPendingExport(null);
    setReadyLaunch(null);
    setTokenError(null);
  }, [source, cut]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current);
    };
  }, []);

  const effectiveSource: FeedExportSource =
    source === 'plus' && canBrowsePlus ? 'plus' : canUseFree ? 'free' : 'plus';

  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://sleep-with-me-player.pages.dev';

  const resolveUrlForEntry = (
    entry: SeriesFeedManifestEntry,
    feedsConfig: FeedConfig = savedPaidFeeds
  ): string | null => {
    if (!manifest) return null;
    return buildSeriesFeedUrl({
      origin,
      slug: entry.slug,
      cut,
      source: effectiveSource,
      paidFeeds: feedsConfig,
      plusSlots: cut === 'story' ? entry.plusStorySlots : entry.plusFullSlots,
      detectedPrefixes,
      defaultPrefixes: manifest.plusDefaultPrefixes,
    });
  };

  const availableRows = useMemo<ResolvedFeedRow[]>(() => {
    if (!manifest) return [];
    const rows: ResolvedFeedRow[] = [];

    for (const entry of manifest.entries) {
      const count =
        effectiveSource === 'plus'
          ? cut === 'story'
            ? entry.plusStoryCount
            : entry.plusFullCount
          : cut === 'story'
            ? entry.freeStoryCount
            : entry.freeFullCount;

      if (count <= 0) continue;

      const url = buildSeriesFeedUrl({
        origin,
        slug: entry.slug,
        cut,
        source: effectiveSource,
        paidFeeds: savedPaidFeeds,
        plusSlots: cut === 'story' ? entry.plusStorySlots : entry.plusFullSlots,
        detectedPrefixes,
        defaultPrefixes: manifest.plusDefaultPrefixes,
      });

      // In Free mode every entry has a static URL; in SWM+ mode show the full list even before tokens are saved
      if (effectiveSource === 'free' && !url) continue;

      const isLiked = Boolean(likedSeries[makeSeriesScopeKey(entry.series, entry.subSeries)]);
      const displayArtwork =
        getCuratedSeriesArtwork(entry.series, entry.subSeries) ||
        entry.artworkUrl ||
        '/artwork/default-cover.svg';

      rows.push({
        entry,
        count,
        url,
        isLiked,
        displayArtwork,
      });
    }

    return rows;
  }, [manifest, effectiveSource, cut, origin, savedPaidFeeds, detectedPrefixes, likedSeries]);

  const normalizedQuery = query.trim().toLowerCase();

  const visibleRows = useMemo(() => {
    if (!normalizedQuery) return availableRows;
    return availableRows.filter((row) => {
      const { entry } = row;
      return (
        entry.title.toLowerCase().includes(normalizedQuery) ||
        entry.series.toLowerCase().includes(normalizedQuery) ||
        (entry.subSeries && entry.subSeries.toLowerCase().includes(normalizedQuery)) ||
        entry.categoryLabel.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [availableRows, normalizedQuery]);

  const groupedByCategory = useMemo(() => {
    const groups = new Map<string, { label: string; rows: ResolvedFeedRow[] }>();
    for (const row of visibleRows) {
      const existing = groups.get(row.entry.category);
      if (existing) {
        existing.rows.push(row);
      } else {
        groups.set(row.entry.category, {
          label: row.entry.categoryLabel,
          rows: [row],
        });
      }
    }
    return [...groups.entries()].map(([id, group]) => ({ id, ...group }));
  }, [visibleRows]);

  const availableSlugSet = useMemo(
    () => new Set(availableRows.map((r) => r.entry.slug)),
    [availableRows]
  );

  const validSelectedRows = useMemo(
    () => availableRows.filter((r) => selectedSlugs.has(r.entry.slug)),
    [availableRows, selectedSlugs]
  );

  const likedAvailableRows = useMemo(
    () => availableRows.filter((r) => r.isLiked),
    [availableRows]
  );

  const pendingTargetEntries = useMemo<SeriesFeedManifestEntry[]>(() => {
    if (!pendingExport) return [];
    return pendingExport.kind === 'opml' ? pendingExport.entries : [pendingExport.entry];
  }, [pendingExport]);

  const pendingAnalysis = useMemo(
    () => analyzeMissingPlusSlots(pendingTargetEntries, cut, savedPaidFeeds),
    [pendingTargetEntries, cut, savedPaidFeeds]
  );

  const toggleSlug = (slug: string) => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  };

  const selectCategoryRows = (rows: ResolvedFeedRow[]) => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev);
      const allChecked = rows.every((r) => next.has(r.entry.slug));
      for (const r of rows) {
        if (allChecked) next.delete(r.entry.slug);
        else next.add(r.entry.slug);
      }
      return next;
    });
  };

  const handleSelectLiked = () => {
    setSelectedSlugs(new Set(likedAvailableRows.map((r) => r.entry.slug)));
  };

  const handleSelectVisible = () => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev);
      for (const r of visibleRows) next.add(r.entry.slug);
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedSlugs(new Set());
  };

  const copyUrlWithFeedback = async (slug: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSlug(slug);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedSlug(null), 1800);
    } catch {
      window.prompt('Copy this RSS feed URL:', url);
    }
  };

  const performOpmlDownload = (
    entries: ReadonlyArray<SeriesFeedManifestEntry>,
    feedsConfig: FeedConfig = savedPaidFeeds
  ) => {
    const outlines: OpmlFeedOutline[] = [];
    for (const entry of entries) {
      const url = resolveUrlForEntry(entry, feedsConfig);
      if (!url) continue;
      outlines.push({
        title:
          cut === 'story'
            ? `Sleep With Me — ${entry.title} (Story Only)`
            : `Sleep With Me — ${entry.title}`,
        xmlUrl: url,
        categoryLabel: entry.categoryLabel,
        htmlUrl: `${origin}/catalog/${encodeURIComponent(entry.category)}/${encodeURIComponent(entry.slug.split('--')[0])}`,
      });
    }

    if (outlines.length === 0) return;

    const cutLabel = cut === 'story' ? 'Story Only' : 'Full Episodes';
    const sourceLabel = effectiveSource === 'plus' ? 'SWM+' : 'Free';
    const opml = buildOpmlDocument(
      outlines,
      `Sleep With Me (${sourceLabel} · ${cutLabel})`
    );
    const filename =
      cut === 'story' ? 'sleep-with-me-story-feeds.opml' : 'sleep-with-me-feeds.opml';
    downloadOpmlFile(opml, filename);

    setExportedCount(outlines.length);
    if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current);
    exportTimerRef.current = window.setTimeout(() => setExportedCount(null), 2600);
  };

  const beginPendingExport = (nextPending: PendingPlusExport) => {
    setPendingExport(nextPending);
    setReadyLaunch(null);
    setSlotDrafts({});
    setTokenError(null);
    requestAnimationFrame(() => {
      promptCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleRowCopyClick = (row: ResolvedFeedRow) => {
    if (row.url) {
      void copyUrlWithFeedback(row.entry.slug, row.url);
      return;
    }
    beginPendingExport({ kind: 'copy', entry: row.entry });
  };

  const handleRowOpenMissingToken = (row: ResolvedFeedRow) => {
    beginPendingExport({ kind: 'open', entry: row.entry, appId: preferredApp });
  };

  const handleExportOpml = () => {
    const targets = validSelectedRows.length > 0 ? validSelectedRows : visibleRows;
    if (targets.length === 0) return;

    const targetEntries = targets.map((r) => r.entry);
    if (effectiveSource === 'plus') {
      const analysis = analyzeMissingPlusSlots(targetEntries, cut, savedPaidFeeds);
      if (analysis.unexportableCount > 0) {
        beginPendingExport({ kind: 'opml', entries: targetEntries });
        return;
      }
    }

    performOpmlDownload(targetEntries);
  };

  const handleSubmitPendingTokens = async (event: FormEvent) => {
    event.preventDefault();
    if (!pendingExport) return;

    const mergedConfig: FeedConfig = { ...savedPaidFeeds };
    let addedCount = 0;

    for (const slot of pendingAnalysis.missingSlots) {
      const raw = (slotDrafts[slot] ?? '').trim();
      if (!raw) continue;
      const normalized = normalizeSupercastInputToFeedUrl(raw);
      if (!normalized) {
        setTokenError(
          `Please enter a valid Supercast URL (https://feeds.supercast.com/feeds/...) or token for ${PLUS_SLOT_LABEL[slot]}.`
        );
        return;
      }
      mergedConfig[PLUS_SLOT_CONFIG_KEY[slot]] = normalized;
      addedCount++;
    }

    if (addedCount === 0) {
      setTokenError('Paste at least one Supercast feed URL above to continue.');
      return;
    }

    const postAnalysis = analyzeMissingPlusSlots(pendingTargetEntries, cut, mergedConfig);
    if (postAnalysis.exportableCount === 0) {
      setTokenError(
        `Please fill in ${pendingAnalysis.missingSlots.map((s) => PLUS_SLOT_LABEL[s]).join(' or ')} to export this selection.`
      );
      return;
    }

    setTokenError(null);
    onSavePaidFeeds(mergedConfig);

    if (pendingExport.kind === 'opml') {
      performOpmlDownload(pendingExport.entries, mergedConfig);
      setPendingExport(null);
      return;
    }

    const resolvedUrl = resolveUrlForEntry(pendingExport.entry, mergedConfig);
    if (!resolvedUrl) {
      setTokenError('Could not build the feed URL — please check your Supercast feed URL.');
      return;
    }

    if (pendingExport.kind === 'copy') {
      await copyUrlWithFeedback(pendingExport.entry.slug, resolvedUrl);
      setPendingExport(null);
      return;
    }

    // For external app deep links, present a direct 1-tap launch link so mobile browsers allow opening the app
    const appDef = getPodcastAppDefinition(pendingExport.appId);
    const deepLink = buildPodcastAppDeepLink(pendingExport.appId, resolvedUrl);
    if (deepLink) {
      setPendingExport(null);
      setReadyLaunch({
        title: pendingExport.entry.title,
        appLabel: appDef.label,
        deepLink,
        rssUrl: resolvedUrl,
        slug: pendingExport.entry.slug,
      });
    } else {
      await copyUrlWithFeedback(pendingExport.entry.slug, resolvedUrl);
      setPendingExport(null);
    }
  };

  const primaryAppDef = getPodcastAppDefinition(preferredApp);

  return (
    <section aria-labelledby="feeds-directory-heading" className="space-y-6">
      {/* Header */}
      <div className="space-y-3">
        <button
          type="button"
          onClick={onBackToCatalog}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg text-xs font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Catalog</span>
        </button>

        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
              <Rss className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <h1
              id="feeds-directory-heading"
              className="font-display text-2xl font-semibold text-ink sm:text-3xl"
            >
              Podcast App Feeds
            </h1>
          </div>
          <p className="max-w-2xl text-xs leading-relaxed text-ink-muted sm:text-sm">
            Follow individual Sleep With Me series in your favorite podcast app with automatic
            season and Episode 1&rarr;N ordering, or select multiple shows to export one OPML file.
          </p>
        </div>
      </div>

      {/* Controls Card */}
      <div className="space-y-4 rounded-2xl border border-border-tint/15 bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* Search */}
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C82A6]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search series or sub-series..."
              aria-label="Filter podcast feeds"
              className="min-h-[42px] w-full rounded-xl border border-border-tint/15 bg-canvas pl-10 pr-9 text-sm text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/45"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[#8C82A6] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Cut selector */}
            <div
              role="group"
              aria-label="Episode cut"
              className="inline-flex rounded-xl border border-border-tint/15 bg-canvas p-0.5 text-xs"
            >
              <button
                type="button"
                onClick={() => setCut('full')}
                aria-pressed={cut === 'full'}
                className={`min-h-[36px] rounded-lg px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  cut === 'full' ? 'bg-[#221B3B] text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                Full
              </button>
              <button
                type="button"
                onClick={() => setCut('story')}
                aria-pressed={cut === 'story'}
                className={`min-h-[36px] rounded-lg px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  cut === 'story' ? 'bg-[#221B3B] text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                Story Only
              </button>
            </div>

            {/* Source selector — always visible when SWM+ templates exist */}
            {canBrowsePlus && canUseFree && (
              <div
                role="group"
                aria-label="Feed source"
                className="inline-flex rounded-xl border border-border-tint/15 bg-canvas p-0.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setSource('free')}
                  aria-pressed={effectiveSource === 'free'}
                  className={`min-h-[36px] rounded-lg px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    effectiveSource === 'free'
                      ? 'bg-[#221B3B] text-ink'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Free Public
                </button>
                <button
                  type="button"
                  onClick={() => setSource('plus')}
                  aria-pressed={effectiveSource === 'plus'}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold ${
                    effectiveSource === 'plus'
                      ? 'bg-gold/18 text-gold'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>SWM+</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Preferred Podcast App picker */}
        <div className="space-y-1.5 border-t border-border-tint/10 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
              1-Tap App Button
            </span>
            <span className="text-[11px] text-ink-subtle">
              Saved automatically for all series pages
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {orderedApps.map((app) => {
              const active = app.id === preferredApp;
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => onSelectApp(app.id)}
                  aria-pressed={active}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    active
                      ? 'border-accent/60 bg-accent/18 text-ink'
                      : 'border-border-tint/12 bg-canvas text-ink-muted hover:border-border-tint/30 hover:text-ink'
                  }`}
                >
                  {active && <Check className="h-3 w-3 text-accent" aria-hidden="true" />}
                  <span>{app.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* SWM+ stateless privacy note */}
        {effectiveSource === 'plus' && canBrowsePlus && (
          <p className="rounded-xl border border-gold/20 bg-gold/6 px-3 py-2 text-[11px] leading-relaxed text-[#DDD0A8]">
            <strong className="font-medium text-gold">Sleep With Me Plus:</strong>{' '}
            {hasSupercast
              ? 'In-browser playback fetches Supercast directly from your browser and never sends URLs to our server. Opt-in SWM+ podcast app links pass your token in the URL query string to our stateless feed filter — our app does not store tokens, though URL query parameters may appear in standard web server, proxy, or CDN access logs unless disabled.'
              : 'Browse the full SWM+ archive & bonus series below. When you export, we’ll ask only for the Supercast URL(s) needed, save them locally in your browser, and build opt-in filtered links that pass your token in the URL query string to our stateless hydrator (not stored by our app, though query parameters may appear in standard host/CDN access logs).'}
          </p>
        )}

        {hasSupercast && manifest && !manifest.hasPlusTemplates && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-tint/15 bg-canvas px-3 py-2 text-[11px] text-ink-muted">
            <span>
              Showing free public series feeds — SWM+ feed templates are not built on this host.
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 rounded text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Settings className="h-3 w-3" aria-hidden="true" />
              <span>Feed Settings</span>
            </button>
          </div>
        )}
      </div>

      {/* Bulk OPML Action Bar */}
      {availableRows.length > 0 && (
        <div className="sticky top-[calc(118px+env(safe-area-inset-top))] z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-tint/20 bg-[#120F1F]/95 px-4 py-3 shadow-lg shadow-black/40 backdrop-blur-md md:top-[calc(73px+env(safe-area-inset-top))]">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-ink">
              {validSelectedRows.length > 0
                ? `${validSelectedRows.length} selected`
                : `${visibleRows.length} feed${visibleRows.length === 1 ? '' : 's'}`}
            </span>

            {likedAvailableRows.length > 0 && (
              <button
                type="button"
                onClick={handleSelectLiked}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#E087A8]/35 bg-[#E087A8]/12 px-2.5 text-[11px] font-medium text-[#F2A7C3] transition-colors hover:border-[#E087A8]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E087A8]"
              >
                <Heart className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>Select Liked ({likedAvailableRows.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSelectVisible}
              className="inline-flex min-h-[32px] items-center rounded-lg border border-border-tint/15 bg-surface px-2.5 text-[11px] font-medium text-ink-soft transition-colors hover:border-accent/45 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Select Visible
            </button>

            {validSelectedRows.length > 0 && (
              <button
                type="button"
                onClick={handleClearSelection}
                className="inline-flex min-h-[32px] items-center rounded-lg px-2 text-[11px] text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Clear
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleExportOpml}
            disabled={visibleRows.length === 0 && validSelectedRows.length === 0}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-[#090711] transition-colors hover:bg-accent-hover disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            {exportedCount !== null ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>Exported {exportedCount} to OPML</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>
                  {validSelectedRows.length > 0
                    ? `Export OPML (${validSelectedRows.length})`
                    : `Export All (${visibleRows.length})`}
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Inline on-demand SWM+ Supercast token prompt (zero modal) */}
      {pendingExport && pendingAnalysis.missingSlots.length > 0 && (
        <div
          ref={promptCardRef}
          role="region"
          aria-label="Enter Supercast feed URL"
          className="rounded-2xl border border-gold/35 bg-[#151123] p-4 shadow-xl shadow-black/40"
        >
          <form onSubmit={handleSubmitPendingTokens} className="space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gold/15 text-gold">
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-ink">
                    {pendingExport.kind === 'opml'
                      ? `Add Supercast URL${pendingAnalysis.missingSlots.length > 1 ? 's' : ''} to export ${pendingExport.entries.length} SWM+ feed${pendingExport.entries.length === 1 ? '' : 's'}`
                      : `Add Supercast URL to export ${pendingExport.entry.title}`}
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Saved only in your browser&apos;s local storage for future exports (in-browser
                    playback fetches Supercast directly). Exported SWM+ podcast app links pass your
                    token in the URL query string to our stateless filter — not stored by our app,
                    though query parameters may appear in standard host/CDN access logs unless
                    disabled.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingExport(null)}
                aria-label="Cancel export"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {pendingAnalysis.missingSlots.map((slot, index) => {
                const isRequired = pendingAnalysis.requiredSlots.includes(slot);
                const inputId = `swm-export-slot-${slot}`;
                return (
                  <div key={slot}>
                    <label
                      htmlFor={inputId}
                      className="flex items-center justify-between gap-2 text-xs font-medium text-ink-soft"
                    >
                      <span>{PLUS_SLOT_LABEL[slot]} Feed URL</span>
                      {!isRequired && pendingAnalysis.missingSlots.length > 1 && (
                        <span className="text-[10px] font-normal text-ink-subtle">Optional</span>
                      )}
                    </label>
                    <input
                      id={inputId}
                      type="text"
                      autoFocus={index === 0}
                      value={slotDrafts[slot] ?? ''}
                      onChange={(e) => {
                        setSlotDrafts((prev) => ({ ...prev, [slot]: e.target.value }));
                        if (tokenError) setTokenError(null);
                      }}
                      placeholder="https://feeds.supercast.com/feeds/..."
                      className="mt-1 min-h-[40px] w-full rounded-xl border border-border-tint/20 bg-canvas px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-gold/40"
                    />
                  </div>
                );
              })}
            </div>

            {tokenError && (
              <p role="alert" className="text-xs text-gold">
                {tokenError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-gold px-4 py-2 text-xs font-semibold text-[#120E05] transition-colors hover:bg-[#EDD38E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {pendingExport.kind === 'opml'
                      ? 'Save & Export OPML'
                      : pendingExport.kind === 'copy'
                        ? 'Save & Copy RSS'
                        : `Save & Continue to ${getPodcastAppDefinition(pendingExport.appId).shortLabel}`}
                  </span>
                </button>

                {pendingExport.kind === 'opml' && pendingAnalysis.exportableCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      performOpmlDownload(pendingExport.entries, savedPaidFeeds);
                      setPendingExport(null);
                    }}
                    className="inline-flex min-h-[38px] items-center rounded-xl border border-border-tint/20 bg-surface px-3 py-2 text-xs font-medium text-ink-soft hover:border-accent/45 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    Export {pendingAnalysis.exportableCount} ready feed
                    {pendingAnalysis.exportableCount === 1 ? '' : 's'} only
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setPendingExport(null)}
                className="rounded-lg px-2 py-1 text-xs text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Post-save 1-tap launch banner for external app deep links */}
      {readyLaunch && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sage/35 bg-[#111D1B] px-4 py-3"
        >
          <div className="flex min-w-0 items-center gap-2.5 text-xs">
            <Check className="h-4 w-4 shrink-0 text-sage" aria-hidden="true" />
            <span className="text-ink">
              Saved locally! Ready to follow <strong className="font-semibold">{readyLaunch.title}</strong>:
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={readyLaunch.deepLink}
              onClick={() => setReadyLaunch(null)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-[#090711] hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open in {readyLaunch.appLabel}</span>
            </a>
            <button
              type="button"
              onClick={() => {
                void copyUrlWithFeedback(readyLaunch.slug, readyLaunch.rssUrl);
                setReadyLaunch(null);
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-border-tint/20 bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy RSS</span>
            </button>
            <button
              type="button"
              onClick={() => setReadyLaunch(null)}
              aria-label="Dismiss"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Loading / Empty states */}
      {manifestLoading ? (
        <div className="space-y-3" role="status" aria-live="polite">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-16 animate-pulse rounded-xl border border-border-tint/10 bg-surface"
            />
          ))}
        </div>
      ) : !manifest || availableRows.length === 0 ? (
        <div className="rounded-2xl border border-border-tint/12 bg-surface px-6 py-12 text-center">
          <p className="font-display text-lg font-medium text-ink">
            No series feeds available for this selection yet
          </p>
          <p className="mt-1 text-xs text-ink-muted sm:text-sm">
            {cut === 'story'
              ? 'Try switching back to Full Episodes or check your Feed Settings.'
              : 'Series RSS feeds are generated during static CDN builds.'}
          </p>
          {cut === 'story' && (
            <button
              type="button"
              onClick={() => setCut('full')}
              className="mt-4 inline-flex min-h-[40px] items-center rounded-xl border border-accent/40 bg-[#181428] px-4 py-2 text-xs font-medium text-ink hover:bg-[#231D3A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              Switch to Full Episodes
            </button>
          )}
        </div>
      ) : visibleRows.length === 0 ? (
        <div className="rounded-2xl border border-border-tint/12 bg-surface px-6 py-10 text-center">
          <p className="text-sm font-medium text-ink">No feeds match &ldquo;{query}&rdquo;</p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-3 inline-flex min-h-[38px] items-center rounded-xl border border-accent/40 bg-[#181428] px-4 py-2 text-xs font-medium text-ink hover:bg-[#231D3A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Clear filter
          </button>
        </div>
      ) : (
        /* Category-grouped series list */
        <div className="space-y-6">
          {groupedByCategory.map((group) => {
            const allGroupSelected = group.rows.every((r) => selectedSlugs.has(r.entry.slug));
            return (
              <div key={group.id} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-baseline gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      {group.label}
                    </h2>
                    <span className="font-mono-nums text-xs text-ink-subtle">
                      {group.rows.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => selectCategoryRows(group.rows)}
                    className="rounded px-1.5 py-0.5 text-[11px] font-medium text-ink-muted transition-colors hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {allGroupSelected ? 'Deselect group' : 'Select group'}
                  </button>
                </div>

                <div className="divide-y divide-border-tint/10 overflow-hidden rounded-2xl border border-border-tint/12 bg-surface">
                  {group.rows.map((row) => {
                    const { entry, count, url, isLiked, displayArtwork } = row;
                    const isChecked =
                      selectedSlugs.has(entry.slug) && availableSlugSet.has(entry.slug);
                    const isSub = entry.subSeries !== null;
                    const wantsDeepLink = preferredApp !== 'copy';
                    const deepLink = url ? buildPodcastAppDeepLink(preferredApp, url) : null;
                    const isCopied = copiedSlug === entry.slug;

                    return (
                      <div
                        key={entry.slug}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[#161226]/70 ${
                          isSub ? 'pl-8 sm:pl-10' : ''
                        }`}
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSlug(entry.slug)}
                            aria-label={`Select ${entry.title} for OPML export`}
                            className="h-4 w-4 shrink-0 rounded border-border-tint/30 bg-canvas accent-[#A288D9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          />

                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-border-tint/15 bg-[#181428]">
                            <ArtworkImage
                              src={displayArtwork}
                              fallbackSrc="/artwork/default-cover.svg"
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-medium text-ink">
                                {isSub ? entry.subSeries : entry.series}
                              </span>
                              {isLiked && (
                                <Heart
                                  className="h-3 w-3 shrink-0 fill-current text-[#E087A8]"
                                  aria-label="Liked series"
                                />
                              )}
                            </div>
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-ink-muted">
                              {isSub && (
                                <span className="truncate text-ink-subtle">{entry.series}</span>
                              )}
                              <span className="font-mono-nums">
                                {count} ep{count === 1 ? '' : 's'}
                              </span>
                              {entry.isSerial && (
                                <span className="rounded bg-accent/12 px-1.5 py-0.2 text-[10px] text-[#C8B7EE]">
                                  Serial
                                </span>
                              )}
                            </p>
                          </div>
                        </label>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {wantsDeepLink ? (
                            deepLink ? (
                              <a
                                href={deepLink}
                                aria-label={`Follow ${entry.title} in ${primaryAppDef.label}`}
                                title={`Open in ${primaryAppDef.label}`}
                                className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-accent/35 bg-accent/12 px-3 py-1.5 text-xs font-medium text-[#E4DFF0] transition-colors hover:border-accent/65 hover:bg-accent/22 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                <ExternalLink
                                  className="h-3.5 w-3.5 text-accent"
                                  aria-hidden="true"
                                />
                                <span className="hidden sm:inline">{primaryAppDef.shortLabel}</span>
                                <span className="sm:hidden">Follow</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleRowOpenMissingToken(row)}
                                aria-label={`Follow ${entry.title} in ${primaryAppDef.label}`}
                                title={`Add Supercast URL to open in ${primaryAppDef.label}`}
                                className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-accent/35 bg-accent/12 px-3 py-1.5 text-xs font-medium text-[#E4DFF0] transition-colors hover:border-accent/65 hover:bg-accent/22 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                <ExternalLink
                                  className="h-3.5 w-3.5 text-accent"
                                  aria-hidden="true"
                                />
                                <span className="hidden sm:inline">{primaryAppDef.shortLabel}</span>
                                <span className="sm:hidden">Follow</span>
                              </button>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleRowCopyClick(row)}
                              aria-label={`Copy RSS link for ${entry.title}`}
                              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-accent/35 bg-accent/12 px-3 py-1.5 text-xs font-medium text-[#E4DFF0] transition-colors hover:border-accent/65 hover:bg-accent/22 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-sage" aria-hidden="true" />
                                  <span className="text-sage">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                                  <span>Copy RSS</span>
                                </>
                              )}
                            </button>
                          )}

                          {wantsDeepLink && (
                            <button
                              type="button"
                              onClick={() => handleRowCopyClick(row)}
                              aria-label={`Copy RSS link for ${entry.title}`}
                              title={isCopied ? 'Copied!' : 'Copy RSS URL'}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border-tint/15 bg-canvas text-ink-muted transition-colors hover:border-accent/45 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              {isCopied ? (
                                <Check className="h-3.5 w-3.5 text-sage" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Short Compatibility Footer */}
      <div className="rounded-2xl border border-border-tint/10 bg-surface/60 px-4 py-3 text-[11px] leading-relaxed text-ink-muted">
        <p>
          <strong className="font-medium text-ink-soft">App tips:</strong> OPML files import
          multiple series at once in <span className="text-ink-soft">Pocket Casts</span>,{' '}
          <span className="text-ink-soft">Overcast</span>,{' '}
          <span className="text-ink-soft">Castro</span>,{' '}
          <span className="text-ink-soft">AntennaPod</span>, and{' '}
          <span className="text-ink-soft">Podcast Addict</span>. For{' '}
          <span className="text-ink-soft">YouTube Music</span>, copy any RSS URL and paste it under{' '}
          <em>Library &rarr; Podcasts &rarr; Add podcast by RSS</em>.{' '}
          <span className="text-ink-soft">Spotify</span> does not support subscribing to custom RSS
          feeds.
        </p>
      </div>
    </section>
  );
}
