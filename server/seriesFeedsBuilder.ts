import crypto from 'node:crypto';
import type {
  AudioCut,
  CatalogResponse,
  SeriesCategoryId,
  SeriesSummary,
  SubSeriesSummary,
  UnifiedEpisode,
} from '../src/types/podcast.ts';
import {
  escapeXml,
  extractSupercastEnclosurePrefix,
  makeFeedFileName,
  makeSeriesFeedSlug,
  PLUS_FEED_SLOTS,
  type FeedCutVariant,
  type FeedsManifest,
  type PlusFeedSlot,
  type SeriesFeedManifestEntry,
} from '../src/lib/podcastFeeds.ts';
import { getCuratedSeriesArtwork, isGenericArtworkUrl } from '../src/lib/seriesArtwork.ts';

const SHOW_HOME_URL = 'https://www.sleepwithmepodcast.com/';
const SHOW_PLUS_URL = 'https://www.sleepwithmepodcast.com/plus/';
const SHOW_AUTHOR = 'Drew Ackerman · Sleep With Me';

/** Categories excluded from per-series podcast app feeds (housekeeping / meta notices). */
const EXCLUDED_FEED_CATEGORIES = new Set<SeriesCategoryId>(['feed-meta']);

interface ScopeSpec {
  slug: string;
  series: string;
  subSeries: string | null;
  category: SeriesCategoryId;
  categoryLabel: string;
  title: string;
}

export interface BuildSeriesFeedsInput {
  freeCatalog?: CatalogResponse | null;
  plusCatalog?: CatalogResponse | null;
  plusSlotTokens?: Partial<Record<PlusFeedSlot, string>>;
  mappingUpdatedAt: string;
  siteOrigin?: string;
}

export interface BuildSeriesFeedsOutput {
  freeFiles: Map<string, string>;
  plusTemplates: Map<string, string>;
  manifest: FeedsManifest;
}

const TEMPLATE_PLACEHOLDER_OPEN_RE = /\{\{(?=(?:TOKEN_|PREFIX_|SELF_URL))/gi;

function escapeXmlSafe(value: string): string {
  return escapeXml(value).replace(TEMPLATE_PLACEHOLDER_OPEN_RE, '&#123;{');
}

function isRssCompatibleArtworkUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  const pathPart = trimmed.split(/[?#]/)[0].toLowerCase();
  return pathPart.endsWith('.jpg') || pathPart.endsWith('.jpeg') || pathPart.endsWith('.png');
}

export function sanitizeArtworkUrl(
  url: string | null | undefined,
  secretTokens: ReadonlyArray<string>
): string | null {
  if (!isRssCompatibleArtworkUrl(url)) return null;
  const trimmed = url.trim();
  const activeTokens = secretTokens.filter((t) => t && t.length >= 6);
  if (activeTokens.length === 0 || !activeTokens.some((t) => trimmed.includes(t))) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    for (const [k, v] of Array.from(parsed.searchParams.entries())) {
      if (activeTokens.some((t) => k.includes(t) || v.includes(t))) {
        parsed.searchParams.delete(k);
      }
    }
    if (parsed.hash && activeTokens.some((t) => parsed.hash.includes(t))) {
      parsed.hash = '';
    }
    const cleaned = parsed.toString();
    if (activeTokens.some((t) => cleaned.includes(t))) {
      // Token appeared in hostname or pathname -> cannot scrub safely; drop artwork
      return null;
    }
    return isRssCompatibleArtworkUrl(cleaned) ? cleaned : null;
  } catch {
    return null;
  }
}

function resolveRssChannelArtwork(
  scope: ScopeSpec,
  episodes: ReadonlyArray<UnifiedEpisode>,
  channelArtworks: ReadonlyArray<string>,
  siteOrigin: string,
  secretTokens: ReadonlyArray<string>
): string {
  // 1. Prefer a non-generic JPEG/PNG artwork from the episodes themselves
  for (let i = episodes.length - 1; i >= 0; i--) {
    const safeUrl = sanitizeArtworkUrl(episodes[i].artworkUrl, secretTokens);
    if (
      safeUrl &&
      !isGenericArtworkUrl(episodes[i].artworkUrl, channelArtworks) &&
      !isGenericArtworkUrl(safeUrl, channelArtworks)
    ) {
      return safeUrl;
    }
  }

  // 2. Curated HTTPS JPEG/PNG artwork (skip local .webp which Apple Podcasts rejects)
  const curated = getCuratedSeriesArtwork(scope.series, scope.subSeries);
  const safeCurated = sanitizeArtworkUrl(curated, secretTokens);
  if (safeCurated) {
    return safeCurated;
  }

  // 3. Upstream show cover art (JPEG/PNG)
  for (const ch of channelArtworks) {
    const safeCh = sanitizeArtworkUrl(ch, secretTokens);
    if (safeCh) {
      return safeCh;
    }
  }

  // 4. Local high-res PNG icon fallback
  return `${siteOrigin.replace(/\/+$/, '')}/icons/icon-512.png`;
}

function isSerialScope(scope: ScopeSpec, episodes: ReadonlyArray<UnifiedEpisode>): boolean {
  let orderedCount = 0;
  for (const ep of episodes) {
    if (ep.seasonOrder != null || ep.episodeOrder != null) {
      orderedCount++;
      if (orderedCount >= 2) return true;
    }
  }
  return (
    scope.category === 'tv-film' ||
    scope.category === 'original-fiction' ||
    scope.category === 'read-along'
  );
}

function formatEpisodeRssTitle(ep: UnifiedEpisode, cut: FeedCutVariant): string {
  const base = (ep.displayTitle || ep.title).trim();
  const hasSeasonEpTag = /\bS\d+\s*E\d+\b/i.test(base);
  const hasPartOrEpTag = /\b(?:Part|Ep\.?|Episode|Chapter)\s*\d+\b/i.test(base);

  let title = base;
  if (ep.seasonOrder != null && ep.episodeOrder != null && !hasSeasonEpTag) {
    const epRange =
      ep.episodeOrderEnd != null && ep.episodeOrderEnd > ep.episodeOrder
        ? `E${ep.episodeOrder}-${ep.episodeOrderEnd}`
        : `E${ep.episodeOrder}`;
    title = `S${ep.seasonOrder} ${epRange} · ${base}`;
  } else if (ep.episodeOrder != null && !hasSeasonEpTag && !hasPartOrEpTag) {
    title = `Ep ${ep.episodeOrder} · ${base}`;
  }

  if (cut === 'story' && !/\bstory[\s-]*only\b/i.test(title)) {
    title = `${title} (Story Only)`;
  }
  return title;
}

function selectCutForVariant(ep: UnifiedEpisode, cut: FeedCutVariant): AudioCut | null {
  if (cut === 'story') {
    if (ep.storyCut && !ep.storyCut.isSynthetic) return ep.storyCut;
    return null;
  }
  if (ep.fullCut) return ep.fullCut;
  if (ep.originalCut) return ep.originalCut;
  return null;
}

export function formatRfc2822Date(
  cutPubDate: string | undefined,
  fallbackTimestamp: number,
  fallbackPubDate?: string
): string {
  const parsedCut = cutPubDate ? Date.parse(cutPubDate) : Number.NaN;
  if (Number.isFinite(parsedCut) && parsedCut > 0) {
    return new Date(parsedCut).toUTCString();
  }
  if (fallbackTimestamp && Number.isFinite(fallbackTimestamp) && fallbackTimestamp > 0) {
    return new Date(fallbackTimestamp).toUTCString();
  }
  const parsedFallback = fallbackPubDate ? Date.parse(fallbackPubDate) : Number.NaN;
  if (Number.isFinite(parsedFallback) && parsedFallback > 0) {
    return new Date(parsedFallback).toUTCString();
  }
  return new Date(0).toUTCString();
}

/**
 * Converts a live Supercast episode enclosure URL into a token-free template URL:
 * `https://feeds.supercast.com/{{PREFIX_FULL}}/<file>.mp3?key={{TOKEN_FULL}}&v=...`
 * Returns `null` if the URL doesn't match the expected Supercast token for `slot`.
 */
export function templatizeSupercastEnclosureUrl(
  audioUrl: string,
  slot: PlusFeedSlot,
  expectedToken: string
): { templateUrl: string; prefix: string } | null {
  if (!expectedToken) return null;
  try {
    const parsed = new URL(audioUrl);
    if (parsed.hostname.toLowerCase() !== 'feeds.supercast.com') return null;
    if (parsed.searchParams.get('key') !== expectedToken) return null;

    const prefix = extractSupercastEnclosurePrefix(audioUrl);
    if (!prefix) return null;

    const slotUpper = slot.toUpperCase();
    const pathSegments = parsed.pathname.split('/').filter(Boolean);
    if (pathSegments.length < 2 || pathSegments[0] !== prefix) return null;

    const restPath = pathSegments
      .slice(1)
      .join('/')
      .replace(/\{/g, '%7B')
      .replace(/\}/g, '%7D');
    const queryParts: string[] = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      if (k === 'key') {
        queryParts.push(`key={{TOKEN_${slotUpper}}}`);
      } else if (v === expectedToken) {
        queryParts.push(`${encodeURIComponent(k)}={{TOKEN_${slotUpper}}}`);
      } else {
        queryParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
      }
    }

    const templateUrl = `https://feeds.supercast.com/{{PREFIX_${slotUpper}}}/${restPath}?${queryParts.join('&')}`;
    if (templateUrl.includes(expectedToken)) return null;
    return { templateUrl, prefix };
  } catch {
    return null;
  }
}

function scrubTokensFromText(text: string, secretTokens: ReadonlyArray<string>): string {
  let clean = text;
  for (const token of secretTokens) {
    if (token && clean.includes(token)) {
      clean = clean.replaceAll(token, '');
    }
  }
  return clean;
}

function renderItemXml(params: {
  ep: UnifiedEpisode;
  cut: FeedCutVariant;
  audioCut: AudioCut;
  enclosureUrl: string;
  channelArtworks: ReadonlyArray<string>;
  secretTokens: ReadonlyArray<string>;
}): string {
  const { ep, cut, audioCut, enclosureUrl, channelArtworks, secretTokens } = params;
  const title = scrubTokensFromText(formatEpisodeRssTitle(ep, cut), secretTokens);
  const rawGuid = (audioCut.guid || ep.id).split('?')[0].trim();
  const safeGuid = scrubTokensFromText(rawGuid || `${ep.id}-${cut}`, secretTokens);
  const pubDateRfc = formatRfc2822Date(audioCut.pubDate, ep.timestamp, ep.pubDate);
  const desc = scrubTokensFromText(ep.description || '', secretTokens);
  const lengthAttr = audioCut.audioLength && audioCut.audioLength > 0 ? audioCut.audioLength : 0;
  const typeAttr = audioCut.audioType || 'audio/mpeg';
  const itunesEpType = ep.episodeType === 'bonus' ? 'bonus' : 'full';

  const lines: string[] = [
    '    <item>',
    `      <title>${escapeXmlSafe(title)}</title>`,
    `      <guid isPermaLink="false">${escapeXmlSafe(safeGuid)}</guid>`,
    `      <pubDate>${escapeXmlSafe(pubDateRfc)}</pubDate>`,
    `      <enclosure url="${escapeXml(enclosureUrl)}" length="${lengthAttr}" type="${escapeXmlSafe(typeAttr)}" />`,
  ];

  if (audioCut.durationSec > 0) {
    lines.push(`      <itunes:duration>${Math.floor(audioCut.durationSec)}</itunes:duration>`);
  }
  if (ep.seasonOrder != null && Number.isInteger(ep.seasonOrder) && ep.seasonOrder >= 1) {
    lines.push(`      <itunes:season>${ep.seasonOrder}</itunes:season>`);
  }
  if (ep.episodeOrder != null && Number.isInteger(ep.episodeOrder) && ep.episodeOrder >= 1) {
    lines.push(`      <itunes:episode>${ep.episodeOrder}</itunes:episode>`);
  }
  lines.push(`      <itunes:episodeType>${itunesEpType}</itunes:episodeType>`);

  const safeArtworkUrl = sanitizeArtworkUrl(ep.artworkUrl, secretTokens);
  if (
    safeArtworkUrl &&
    !isGenericArtworkUrl(ep.artworkUrl, channelArtworks) &&
    !isGenericArtworkUrl(safeArtworkUrl, channelArtworks)
  ) {
    lines.push(`      <itunes:image href="${escapeXmlSafe(safeArtworkUrl)}" />`);
  }

  if (desc) {
    lines.push(`      <description>${escapeXmlSafe(desc)}</description>`);
  }

  lines.push('    </item>');
  return lines.join('\n');
}

function renderChannelXml(params: {
  scope: ScopeSpec;
  cut: FeedCutVariant;
  isSerial: boolean;
  selfUrl: string;
  artworkUrl: string;
  itemBlocks: ReadonlyArray<string>;
  isPlusTemplate: boolean;
  templatePrefixes?: Partial<Record<PlusFeedSlot, string>>;
}): string {
  const { scope, cut, isSerial, selfUrl, artworkUrl, itemBlocks, isPlusTemplate, templatePrefixes } =
    params;
  const channelTitle =
    cut === 'story'
      ? `Sleep With Me — ${scope.title} (Story Only)`
      : `Sleep With Me — ${scope.title}`;
  const cutDesc = cut === 'story' ? 'Story-Only cuts' : 'Full episodes';
  const sourceNote = isPlusTemplate
    ? 'Filtered from your personal Sleep With Me Plus feed.'
    : 'Filtered from the free public Sleep With Me feed.';
  const description = `${scope.title} (${cutDesc}) from the Sleep With Me podcast by Drew Ackerman. ${sourceNote} Support the show at ${SHOW_PLUS_URL}`;
  const itunesType = isSerial ? 'serial' : 'episodic';

  const bodyLines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:podcast="https://podcastindex.org/namespace/1.0">',
    '  <channel>',
    `    <title>${escapeXmlSafe(channelTitle)}</title>`,
    `    <link>${escapeXmlSafe(SHOW_HOME_URL)}</link>`,
    `    <atom:link href="${isPlusTemplate ? '{{SELF_URL}}' : escapeXmlSafe(selfUrl)}" rel="self" type="application/rss+xml" />`,
    '    <language>en-us</language>',
    `    <description>${escapeXmlSafe(description)}</description>`,
    `    <itunes:author>${escapeXmlSafe(SHOW_AUTHOR)}</itunes:author>`,
    `    <itunes:type>${itunesType}</itunes:type>`,
    '    <itunes:explicit>false</itunes:explicit>',
    '    <itunes:block>yes</itunes:block>',
    '    <podcast:locked>yes</podcast:locked>',
    `    <itunes:image href="${escapeXmlSafe(artworkUrl)}" />`,
    ...itemBlocks,
    '  </channel>',
    '</rss>',
    '',
  ];

  const xmlBody = bodyLines.join('\n');
  if (!isPlusTemplate) return xmlBody;

  const contentHash = crypto.createHash('sha256').update(xmlBody, 'utf8').digest('hex').slice(0, 12);
  const prefixPairs = PLUS_FEED_SLOTS.filter((slot) => Boolean(templatePrefixes?.[slot]))
    .map((slot) => `${slot}=${templatePrefixes?.[slot]}`)
    .join(',');
  const metaComment = `<!--swm:meta hash=${contentHash}${prefixPairs ? ` prefixes=${prefixPairs}` : ''}-->`;
  return xmlBody.replace('  <channel>\n', `  <channel>\n    ${metaComment}\n`);
}

function collectScopes(catalogs: ReadonlyArray<CatalogResponse | null | undefined>): ScopeSpec[] {
  const bySlug = new Map<string, ScopeSpec>();

  const registerSeries = (s: SeriesSummary) => {
    if (EXCLUDED_FEED_CATEGORIES.has(s.category)) return;
    const seriesSlug = makeSeriesFeedSlug(s.name, null);
    if (!bySlug.has(seriesSlug)) {
      bySlug.set(seriesSlug, {
        slug: seriesSlug,
        series: s.name,
        subSeries: null,
        category: s.category,
        categoryLabel: s.categoryLabel,
        title: s.name,
      });
    }

    if (s.subSeries.length >= 2) {
      for (const sub of s.subSeries) {
        registerSubSeries(s, sub);
      }
    }
  };

  const registerSubSeries = (s: SeriesSummary, sub: SubSeriesSummary) => {
    const subSlug = makeSeriesFeedSlug(s.name, sub.name);
    if (!bySlug.has(subSlug)) {
      bySlug.set(subSlug, {
        slug: subSlug,
        series: s.name,
        subSeries: sub.name,
        category: s.category,
        categoryLabel: s.categoryLabel,
        title: `${s.name}: ${sub.name}`,
      });
    }
  };

  for (const cat of catalogs) {
    if (!cat) continue;
    for (const s of cat.series) {
      registerSeries(s);
    }
  }

  return [...bySlug.values()];
}

function filterScopeEpisodes(
  episodes: ReadonlyArray<UnifiedEpisode>,
  scope: ScopeSpec
): UnifiedEpisode[] {
  const matched = episodes.filter((ep) => {
    if (ep.series !== scope.series) return false;
    if (scope.subSeries !== null && ep.subSeries !== scope.subSeries) return false;
    return true;
  });
  // Standard RSS order: newest first (serial apps reorder via itunes:type=serial + season/episode)
  matched.sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id));
  return matched;
}

/**
 * Verifies that none of the build-time secret Supercast tokens appear anywhere
 * in generated RSS files, templates, or manifest JSON. Throws to fail the build on any leak.
 */
export function assertNoSecretTokensInStrings(
  artifacts: Iterable<[string, string]>,
  secretTokens: ReadonlyArray<string>
): void {
  const nonEmptyTokens = secretTokens.filter((t) => t && t.length >= 6);
  if (nonEmptyTokens.length === 0) return;

  for (const [name, content] of artifacts) {
    for (const token of nonEmptyTokens) {
      if (content.includes(token)) {
        throw new Error(
          `[series-feeds] Security check failed: secret feed token leaked into generated artifact "${name}".`
        );
      }
    }
  }
}

/**
 * Builds all static free per-series/sub-series RSS feeds, scrubbed SWM+ RSS templates,
 * and the `feeds/manifest.json` catalog index.
 */
export function buildSeriesFeeds(input: BuildSeriesFeedsInput): BuildSeriesFeedsOutput {
  const siteOrigin = (input.siteOrigin || 'https://sleep-with-me-player.pages.dev').replace(
    /\/+$/,
    ''
  );
  const freeCatalog = input.freeCatalog ?? null;
  const plusCatalog = input.plusCatalog ?? null;
  const plusSlotTokens = input.plusSlotTokens ?? {};
  const secretTokens = PLUS_FEED_SLOTS.map((slot) => plusSlotTokens[slot]).filter(
    (t): t is string => Boolean(t)
  );

  const freeChannelArtworks = freeCatalog
    ? [freeCatalog.artwork.full, freeCatalog.artwork.story].filter(Boolean)
    : [];
  const plusChannelArtworks = plusCatalog
    ? [
        plusCatalog.artwork.full,
        plusCatalog.artwork.bonus,
        plusCatalog.artwork.story,
        plusCatalog.artwork.all_night ?? '',
      ].filter(Boolean)
    : [];

  const freeFiles = new Map<string, string>();
  const plusTemplates = new Map<string, string>();
  const globalPlusPrefixes: Partial<Record<PlusFeedSlot, string>> = {};
  const manifestEntries: SeriesFeedManifestEntry[] = [];

  const scopes = collectScopes([plusCatalog, freeCatalog]);

  for (const scope of scopes) {
    const freeEpisodes = freeCatalog ? filterScopeEpisodes(freeCatalog.episodes, scope) : [];
    const plusEpisodes = plusCatalog ? filterScopeEpisodes(plusCatalog.episodes, scope) : [];
    const allScopeEpisodes = plusEpisodes.length > 0 ? plusEpisodes : freeEpisodes;
    if (allScopeEpisodes.length === 0) continue;

    const isSerial = isSerialScope(scope, allScopeEpisodes);
    const freeArtworkUrl =
      freeEpisodes.length > 0
        ? resolveRssChannelArtwork(
            scope,
            freeEpisodes,
            freeChannelArtworks,
            siteOrigin,
            secretTokens
          )
        : '';
    const plusArtworkUrl =
      plusEpisodes.length > 0
        ? resolveRssChannelArtwork(
            scope,
            plusEpisodes,
            plusChannelArtworks,
            siteOrigin,
            secretTokens
          )
        : '';
    const artworkUrl = freeArtworkUrl || plusArtworkUrl;

    let freeFullCount = 0;
    let freeStoryCount = 0;
    let plusFullCount = 0;
    let plusStoryCount = 0;
    const plusFullSlotsSet = new Set<PlusFeedSlot>();
    const plusStorySlotsSet = new Set<PlusFeedSlot>();

    // 1. Free static feeds (Full + Story Only)
    if (freeEpisodes.length > 0) {
      for (const cut of ['full', 'story'] as const) {
        const items: string[] = [];
        for (const ep of freeEpisodes) {
          const audioCut = selectCutForVariant(ep, cut);
          if (!audioCut) continue;
          items.push(
            renderItemXml({
              ep,
              cut,
              audioCut,
              enclosureUrl: audioCut.audioUrl,
              channelArtworks: freeChannelArtworks,
              secretTokens,
            })
          );
        }
        if (items.length === 0) continue;

        const fileName = makeFeedFileName(scope.slug, cut);
        const xml = renderChannelXml({
          scope,
          cut,
          isSerial,
          selfUrl: `${siteOrigin}/feeds/${fileName}`,
          artworkUrl: freeArtworkUrl,
          itemBlocks: items,
          isPlusTemplate: false,
        });
        freeFiles.set(fileName, xml);
        if (cut === 'full') freeFullCount = items.length;
        else freeStoryCount = items.length;
      }
    }

    // 2. Scrubbed SWM+ templates (Full + Story Only)
    if (plusEpisodes.length > 0 && secretTokens.length > 0) {
      for (const cut of ['full', 'story'] as const) {
        const itemBlocks: string[] = [];
        const localPrefixes: Partial<Record<PlusFeedSlot, string>> = {};
        const usedSlots = cut === 'full' ? plusFullSlotsSet : plusStorySlotsSet;

        for (const ep of plusEpisodes) {
          const audioCut = selectCutForVariant(ep, cut);
          if (!audioCut) continue;
          const slot = audioCut.feed;
          const expectedToken = plusSlotTokens[slot];
          if (!expectedToken) continue;

          const templatized = templatizeSupercastEnclosureUrl(
            audioCut.audioUrl,
            slot,
            expectedToken
          );
          if (!templatized) continue;

          localPrefixes[slot] = templatized.prefix;
          if (!globalPlusPrefixes[slot]) {
            globalPlusPrefixes[slot] = templatized.prefix;
          }
          usedSlots.add(slot);

          const itemXml = renderItemXml({
            ep,
            cut,
            audioCut,
            enclosureUrl: templatized.templateUrl,
            channelArtworks: plusChannelArtworks,
            secretTokens,
          });
          itemBlocks.push(`    <!--swm:slot=${slot}-->\n${itemXml}\n    <!--/swm-->`);
        }

        if (itemBlocks.length === 0) continue;

        const fileName = makeFeedFileName(scope.slug, cut);
        const templateXml = renderChannelXml({
          scope,
          cut,
          isSerial,
          selfUrl: '{{SELF_URL}}',
          artworkUrl: plusArtworkUrl,
          itemBlocks,
          isPlusTemplate: true,
          templatePrefixes: localPrefixes,
        });
        plusTemplates.set(fileName, templateXml);
        if (cut === 'full') plusFullCount = itemBlocks.length;
        else plusStoryCount = itemBlocks.length;
      }
    }

    if (freeFullCount + freeStoryCount + plusFullCount + plusStoryCount === 0) {
      continue;
    }

    manifestEntries.push({
      slug: scope.slug,
      series: scope.series,
      subSeries: scope.subSeries,
      category: scope.category,
      categoryLabel: scope.categoryLabel,
      title: scope.title,
      isSerial,
      freeFullCount,
      freeStoryCount,
      plusFullCount,
      plusStoryCount,
      plusFullSlots: PLUS_FEED_SLOTS.filter((slot) => plusFullSlotsSet.has(slot)),
      plusStorySlots: PLUS_FEED_SLOTS.filter((slot) => plusStorySlotsSet.has(slot)),
      artworkUrl,
    });
  }

  const manifest: FeedsManifest = {
    version: 1,
    builtAt: new Date().toISOString(),
    mappingUpdatedAt: input.mappingUpdatedAt,
    hasFreeFeeds: freeFiles.size > 0,
    hasPlusTemplates: plusTemplates.size > 0,
    plusDefaultPrefixes: globalPlusPrefixes,
    entries: manifestEntries,
  };

  // Hard security guard: fail the build if any secret token ever leaked
  const allArtifacts: Array<[string, string]> = [
    ...Array.from(freeFiles.entries()).map(([k, v]): [string, string] => [`feeds/${k}`, v]),
    ...Array.from(plusTemplates.entries()).map(([k, v]): [string, string] => [
      `feeds/plus/_templates/${k}`,
      v,
    ]),
    ['feeds/manifest.json', JSON.stringify(manifest)],
  ];
  assertNoSecretTokensInStrings(allArtifacts, secretTokens);

  return {
    freeFiles,
    plusTemplates,
    manifest,
  };
}
