import type { FeedKind, SeriesCategoryId, UnifiedEpisode } from '../types/podcast';
import type { FeedConfig } from './feedRegistry';
import { slugify } from './format';

export type FeedCutVariant = 'full' | 'story';
export type FeedExportSource = 'free' | 'plus';
export type PlusFeedSlot = FeedKind;

export type PodcastPlatform = 'ios' | 'macos' | 'android' | 'desktop';

export type PodcastAppId =
  | 'copy'
  | 'apple'
  | 'pocketcasts'
  | 'overcast'
  | 'castro'
  | 'antennapod'
  | 'podcastaddict';

export interface PodcastAppDefinition {
  id: PodcastAppId;
  label: string;
  shortLabel: string;
  platforms: readonly PodcastPlatform[];
}

export interface SeriesFeedManifestEntry {
  slug: string;
  series: string;
  subSeries: string | null;
  category: SeriesCategoryId;
  categoryLabel: string;
  title: string;
  isSerial: boolean;
  freeFullCount: number;
  freeStoryCount: number;
  plusFullCount: number;
  plusStoryCount: number;
  plusFullSlots: PlusFeedSlot[];
  plusStorySlots: PlusFeedSlot[];
  artworkUrl: string;
}

export interface FeedsManifest {
  version: 1;
  builtAt: string;
  mappingUpdatedAt: string;
  hasFreeFeeds: boolean;
  hasPlusTemplates: boolean;
  plusDefaultPrefixes: Partial<Record<PlusFeedSlot, string>>;
  entries: SeriesFeedManifestEntry[];
}

export const PLUS_FEED_SLOTS: readonly PlusFeedSlot[] = [
  'full',
  'bonus',
  'story',
  'all_night',
] as const;

export const PLUS_SLOT_QUERY_PARAM: Readonly<Record<PlusFeedSlot, string>> = {
  full: 'f',
  bonus: 'b',
  story: 's',
  all_night: 'a',
};

export const PLUS_SLOT_PREFIX_PARAM: Readonly<Record<PlusFeedSlot, string>> = {
  full: 'pf',
  bonus: 'pb',
  story: 'ps',
  all_night: 'pa',
};

export const PLUS_SLOT_CONFIG_KEY: Readonly<Record<PlusFeedSlot, keyof FeedConfig>> = {
  full: 'fullUrl',
  bonus: 'bonusUrl',
  story: 'storyUrl',
  all_night: 'allIntroAllNightUrl',
};

export const PLUS_SLOT_LABEL: Readonly<Record<PlusFeedSlot, string>> = {
  full: 'Full Episodes',
  bonus: 'Bonus Episodes',
  story: 'Story Only',
  all_night: 'All Intro / All Nights',
};

export const PODCAST_APPS: readonly PodcastAppDefinition[] = [
  {
    id: 'apple',
    label: 'Apple Podcasts',
    shortLabel: 'Apple Podcasts',
    platforms: ['ios', 'macos'],
  },
  {
    id: 'pocketcasts',
    label: 'Pocket Casts',
    shortLabel: 'Pocket Casts',
    platforms: ['ios', 'android', 'macos', 'desktop'],
  },
  {
    id: 'overcast',
    label: 'Overcast',
    shortLabel: 'Overcast',
    platforms: ['ios'],
  },
  {
    id: 'castro',
    label: 'Castro',
    shortLabel: 'Castro',
    platforms: ['ios'],
  },
  {
    id: 'antennapod',
    label: 'AntennaPod',
    shortLabel: 'AntennaPod',
    platforms: ['android'],
  },
  {
    id: 'podcastaddict',
    label: 'Podcast Addict',
    shortLabel: 'Podcast Addict',
    platforms: ['android'],
  },
  {
    id: 'copy',
    label: 'Copy RSS Link',
    shortLabel: 'Copy RSS',
    platforms: ['ios', 'macos', 'android', 'desktop'],
  },
] as const;

const PODCAST_APP_BY_ID: Readonly<Record<PodcastAppId, PodcastAppDefinition>> = Object.fromEntries(
  PODCAST_APPS.map((app) => [app.id, app])
) as Record<PodcastAppId, PodcastAppDefinition>;

const SUPERCAST_TOKEN_RE = /^[A-Za-z0-9_-]{6,128}$/;
const SUPERCAST_PREFIX_RE = /^[A-Za-z0-9_-]{4,32}$/;
const FEED_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

export function makeSeriesFeedSlug(seriesName: string, subSeriesName?: string | null): string {
  const base = slugify(seriesName);
  if (!subSeriesName) return base;
  const sub = slugify(subSeriesName);
  return sub ? `${base}--${sub}` : base;
}

export function makeFeedFileName(slug: string, cut: FeedCutVariant): string {
  return cut === 'story' ? `${slug}-story.xml` : `${slug}.xml`;
}

export function parseFeedFileName(
  fileName: string
): { slug: string; cut: FeedCutVariant } | null {
  if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    return null;
  }
  if (!fileName.endsWith('.xml')) return null;
  const stem = fileName.slice(0, -4);
  if (!stem || stem.startsWith('_')) return null;
  if (stem.endsWith('-story')) {
    const slug = stem.slice(0, -6);
    return FEED_SLUG_RE.test(slug) ? { slug, cut: 'story' } : null;
  }
  return FEED_SLUG_RE.test(stem) ? { slug: stem, cut: 'full' } : null;
}

export function isValidSupercastToken(value: string): boolean {
  return SUPERCAST_TOKEN_RE.test(value);
}

export function isValidSupercastPrefix(value: string): boolean {
  return SUPERCAST_PREFIX_RE.test(value);
}

/**
 * Extracts the subscriber feed token from a Supercast RSS feed URL
 * (`https://feeds.supercast.com/feeds/<token>`).
 */
export function extractSupercastToken(feedUrl: string): string | null {
  const trimmed = feedUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.hostname.toLowerCase() !== 'feeds.supercast.com') return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2 || segments[0].toLowerCase() !== 'feeds') return null;
    const token = segments[segments.length - 1];
    return isValidSupercastToken(token) ? token : null;
  } catch {
    return null;
  }
}

/**
 * Extracts the 8-character show/feed prefix from a Supercast episode audio URL
 * (`https://feeds.supercast.com/<prefix>/<file>.mp3?key=<token>&v=<ver>`).
 */
export function extractSupercastEnclosurePrefix(audioUrl: string): string | null {
  const trimmed = audioUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.toLowerCase() !== 'feeds.supercast.com') return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return null;
    const prefix = segments[0];
    if (prefix.toLowerCase() === 'feeds') return null;
    return isValidSupercastPrefix(prefix) ? prefix : null;
  } catch {
    return null;
  }
}

/**
 * Detects each configured SWM+ feed slot's Supercast enclosure prefix directly from
 * the already-loaded browser catalog (zero extra network requests).
 */
export function detectSupercastPrefixesFromEpisodes(
  episodes: ReadonlyArray<UnifiedEpisode>
): Partial<Record<PlusFeedSlot, string>> {
  const found: Partial<Record<PlusFeedSlot, string>> = {};
  for (const ep of episodes) {
    const cuts = [ep.fullCut, ep.storyCut, ep.originalCut];
    for (const cut of cuts) {
      if (!cut || cut.isSynthetic || found[cut.feed]) continue;
      const prefix = extractSupercastEnclosurePrefix(cut.audioUrl);
      if (prefix) {
        found[cut.feed] = prefix;
      }
    }
    if (found.full && found.bonus && found.story && found.all_night) break;
  }
  return found;
}

export function extractPaidFeedTokens(
  paidFeeds: FeedConfig | null | undefined
): Partial<Record<PlusFeedSlot, string>> {
  if (!paidFeeds) return {};
  const tokens: Partial<Record<PlusFeedSlot, string>> = {};
  for (const slot of PLUS_FEED_SLOTS) {
    const key = PLUS_SLOT_CONFIG_KEY[slot];
    const token = extractSupercastToken(paidFeeds[key]);
    if (token) tokens[slot] = token;
  }
  return tokens;
}

export function hasAnySupercastToken(paidFeeds: FeedConfig | null | undefined): boolean {
  const tokens = extractPaidFeedTokens(paidFeeds);
  return Object.keys(tokens).length > 0;
}

/**
 * Accepts either a full Supercast feed URL (`https://feeds.supercast.com/feeds/<token>`)
 * or a bare Supercast token and normalizes it to a canonical Supercast feed URL.
 */
export function normalizeSupercastInputToFeedUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const fromUrl = extractSupercastToken(trimmed);
  if (fromUrl) return `https://feeds.supercast.com/feeds/${fromUrl}`;
  if (isValidSupercastToken(trimmed)) {
    return `https://feeds.supercast.com/feeds/${trimmed}`;
  }
  return null;
}

export interface MissingPlusSlotsAnalysis {
  /** All unique SWM+ feed slots referenced by the target entries that do not yet have a saved token. */
  missingSlots: PlusFeedSlot[];
  /** Slots that are strictly required (sole slot for at least one selected entry). */
  requiredSlots: PlusFeedSlot[];
  /** Count of target entries that currently cannot be exported at all (zero matching saved tokens). */
  unexportableCount: number;
  /** Count of target entries that have at least one matching saved token. */
  exportableCount: number;
}

export function analyzeMissingPlusSlots(
  entries: ReadonlyArray<SeriesFeedManifestEntry>,
  cut: FeedCutVariant,
  paidFeeds: FeedConfig | null | undefined
): MissingPlusSlotsAnalysis {
  const tokens = extractPaidFeedTokens(paidFeeds);
  const missingSet = new Set<PlusFeedSlot>();
  const requiredSet = new Set<PlusFeedSlot>();
  let unexportableCount = 0;
  let exportableCount = 0;

  for (const entry of entries) {
    const slots = cut === 'story' ? entry.plusStorySlots : entry.plusFullSlots;
    const matchedSlots = slots.filter((slot) => Boolean(tokens[slot]));
    const missingForEntry = slots.filter((slot) => !tokens[slot]);

    if (matchedSlots.length === 0) {
      unexportableCount++;
      for (const slot of missingForEntry) missingSet.add(slot);
      if (slots.length === 1) {
        requiredSet.add(slots[0]);
      }
    } else {
      exportableCount++;
    }
  }

  return {
    missingSlots: PLUS_FEED_SLOTS.filter((slot) => missingSet.has(slot)),
    requiredSlots: PLUS_FEED_SLOTS.filter((slot) => requiredSet.has(slot)),
    unexportableCount,
    exportableCount,
  };
}

export interface BuildSeriesFeedUrlOptions {
  origin: string;
  slug: string;
  cut: FeedCutVariant;
  source: FeedExportSource;
  paidFeeds?: FeedConfig | null;
  plusSlots?: readonly PlusFeedSlot[];
  detectedPrefixes?: Partial<Record<PlusFeedSlot, string>>;
  defaultPrefixes?: Partial<Record<PlusFeedSlot, string>>;
}

/**
 * Builds the final subscribeable RSS URL for either a static free series feed
 * (`/feeds/<slug>.xml`) or a stateless SWM+ filtered feed (`/feeds/plus/<slug>.xml?f=...`).
 */
export function buildSeriesFeedUrl(options: BuildSeriesFeedUrlOptions): string | null {
  const cleanOrigin = options.origin.replace(/\/+$/, '');
  const fileName = makeFeedFileName(options.slug, options.cut);

  if (options.source === 'free') {
    return `${cleanOrigin}/feeds/${fileName}`;
  }

  const tokens = extractPaidFeedTokens(options.paidFeeds);
  const candidateSlots: readonly PlusFeedSlot[] =
    options.plusSlots && options.plusSlots.length > 0
      ? options.plusSlots
      : options.cut === 'story'
        ? ['story']
        : ['full', 'bonus', 'all_night'];

  const params = new URLSearchParams();
  let matchedCount = 0;

  for (const slot of candidateSlots) {
    const token = tokens[slot];
    if (!token) continue;
    params.set(PLUS_SLOT_QUERY_PARAM[slot], token);
    matchedCount++;

    const detected = options.detectedPrefixes?.[slot];
    const defaultPrefix = options.defaultPrefixes?.[slot];
    if (detected && defaultPrefix && detected !== defaultPrefix && isValidSupercastPrefix(detected)) {
      params.set(PLUS_SLOT_PREFIX_PARAM[slot], detected);
    }
  }

  if (matchedCount === 0) return null;
  return `${cleanOrigin}/feeds/plus/${fileName}?${params.toString()}`;
}

const ILLEGAL_XML_CONTROL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

export function escapeXml(value: string): string {
  return value
    .replace(ILLEGAL_XML_CONTROL_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function getDefaultPodcastApp(platform: PodcastPlatform): PodcastAppId {
  return platform === 'ios' || platform === 'macos' ? 'apple' : 'copy';
}

export function getPodcastAppDefinition(appId: PodcastAppId): PodcastAppDefinition {
  return PODCAST_APP_BY_ID[appId] ?? PODCAST_APP_BY_ID.copy;
}

export function getOrderedPodcastApps(platform: PodcastPlatform): PodcastAppDefinition[] {
  const preferredOrder: Record<PodcastPlatform, PodcastAppId[]> = {
    ios: ['apple', 'pocketcasts', 'overcast', 'castro', 'copy', 'antennapod', 'podcastaddict'],
    macos: ['apple', 'pocketcasts', 'copy', 'overcast', 'castro', 'antennapod', 'podcastaddict'],
    android: ['pocketcasts', 'antennapod', 'podcastaddict', 'copy', 'apple', 'overcast', 'castro'],
    desktop: ['copy', 'pocketcasts', 'apple', 'overcast', 'castro', 'antennapod', 'podcastaddict'],
  };
  return preferredOrder[platform].map((id) => PODCAST_APP_BY_ID[id]);
}

function stripHttpScheme(url: string): string {
  return url.replace(/^https?:\/\//i, '');
}

/**
 * Returns the app-specific deep link for subscribing to an RSS feed, or `null` for `copy`.
 */
export function buildPodcastAppDeepLink(appId: PodcastAppId, rssUrl: string): string | null {
  const trimmed = rssUrl.trim();
  if (!trimmed || appId === 'copy') return null;
  const hostAndPath = stripHttpScheme(trimmed);
  switch (appId) {
    case 'apple':
      return `podcast://${hostAndPath}`;
    case 'pocketcasts':
      return `pktc://subscribe/${hostAndPath}`;
    case 'overcast':
      return `overcast://x-callback-url/add?url=${encodeURIComponent(trimmed)}`;
    case 'castro':
      return `castro://subscribe/${hostAndPath}`;
    case 'antennapod':
      return `antennapod-subscribe://${hostAndPath}`;
    case 'podcastaddict':
      return `podcastaddict://${hostAndPath}`;
    default:
      return null;
  }
}

export interface OpmlFeedOutline {
  title: string;
  xmlUrl: string;
  categoryLabel: string;
  htmlUrl?: string;
}

/**
 * Generates a standards-compliant OPML 2.0 subscription file grouped by category.
 * Pocket Casts, Overcast, Castro, AntennaPod, and Podcast Addict all import nested outlines cleanly.
 */
export function buildOpmlDocument(
  feeds: ReadonlyArray<OpmlFeedOutline>,
  title = 'Sleep With Me — Selected Series'
): string {
  const byCategory = new Map<string, OpmlFeedOutline[]>();
  for (const feed of feeds) {
    const group = byCategory.get(feed.categoryLabel);
    if (group) group.push(feed);
    else byCategory.set(feed.categoryLabel, [feed]);
  }

  const nowRfc = new Date().toUTCString();
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(title)}</title>`,
    `    <dateCreated>${escapeXml(nowRfc)}</dateCreated>`,
    '  </head>',
    '  <body>',
  ];

  for (const [categoryLabel, groupFeeds] of byCategory.entries()) {
    const groupName = `Sleep With Me — ${categoryLabel}`;
    lines.push(`    <outline text="${escapeXml(groupName)}" title="${escapeXml(groupName)}">`);
    for (const item of groupFeeds) {
      const htmlAttr = item.htmlUrl ? ` htmlUrl="${escapeXml(item.htmlUrl)}"` : '';
      lines.push(
        `      <outline type="rss" text="${escapeXml(item.title)}" title="${escapeXml(item.title)}" xmlUrl="${escapeXml(item.xmlUrl)}"${htmlAttr} />`
      );
    }
    lines.push('    </outline>');
  }

  lines.push('  </body>', '</opml>', '');
  return lines.join('\n');
}

export interface HydratePlusFeedResult {
  ok: true;
  xml: string;
  etag: string;
  itemCount: number;
}

export interface HydratePlusFeedError {
  ok: false;
  status: number;
  message: string;
}

const TEMPLATE_META_RE = /<!--swm:meta\s+hash=([a-z0-9]+)(?:\s+prefixes=([^\s>]*))?\s*-->/i;
const TEMPLATE_ITEM_RE = /<!--swm:slot=(full|bonus|story|all_night)-->([\s\S]*?)<!--\/swm-->/g;
const ENCLOSURE_TAG_RE = /<enclosure[ \t\n\r][^<>]*>/gi;
const ATOM_LINK_TAG_RE = /<atom:link[ \t\n\r][^<>]*>/gi;

function isXmlWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function isXmlNameStartChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  if (code >= 0x80) {
    return !/\s/.test(ch);
  }
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    ch === '_' ||
    ch === ':'
  );
}

function isXmlNameChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    isXmlNameStartChar(ch) ||
    (code >= 48 && code <= 57) || // 0-9
    ch === '-' ||
    ch === '.'
  );
}

function rewriteXmlTagAttributes(
  tag: string,
  tagNameLength: number,
  rewriteAttrValue: (attrNameLower: string, attrValue: string) => string | null
): string {
  const end = tag.length - 1;
  let i = tagNameLength;
  let lastEmitted = 0;
  let out = '';

  while (i < end) {
    const wsStart = i;
    while (i < end && isXmlWhitespace(tag[i])) i++;
    if (i >= end || tag[i] === '/' || tag[i] === '>') break;
    if (i === wsStart) break;
    if (!isXmlNameStartChar(tag[i])) break;

    const nameStart = i;
    i++;
    while (i < end && isXmlNameChar(tag[i])) i++;
    const attrName = tag.slice(nameStart, i);

    const afterName = i;
    while (i < end && isXmlWhitespace(tag[i])) i++;
    if (i >= end) break;

    if (tag[i] !== '=') {
      if (i > afterName) {
        i = afterName;
        continue;
      }
      break;
    }

    i++;
    const afterEq = i;
    while (i < end && isXmlWhitespace(tag[i])) i++;
    if (i >= end) break;

    const quote = tag[i];
    if (quote === '"' || quote === "'") {
      const valueStart = i + 1;
      const closeIdx = tag.indexOf(quote, valueStart);
      if (closeIdx === -1 || closeIdx >= end) break;

      const attrValue = tag.slice(valueStart, closeIdx);
      const replacement = rewriteAttrValue(attrName.toLowerCase(), attrValue);
      if (replacement !== null && replacement !== attrValue) {
        out += tag.slice(lastEmitted, valueStart) + replacement;
        lastEmitted = closeIdx;
      }

      i = closeIdx + 1;
    } else if (i > afterEq) {
      i = afterEq;
      continue;
    } else {
      let sawQuote = false;
      while (i < end && !isXmlWhitespace(tag[i])) {
        if (tag[i] === '"' || tag[i] === "'") {
          sawQuote = true;
          break;
        }
        i++;
      }
      if (sawQuote) break;
    }
  }

  return lastEmitted === 0 ? tag : out + tag.slice(lastEmitted);
}

function parseTemplateDefaultPrefixes(raw: string | undefined): Partial<Record<PlusFeedSlot, string>> {
  const result: Partial<Record<PlusFeedSlot, string>> = {};
  if (!raw) return result;
  for (const pair of raw.split(',')) {
    const [slot, prefix] = pair.split('=');
    if (
      (slot === 'full' || slot === 'bonus' || slot === 'story' || slot === 'all_night') &&
      prefix &&
      isValidSupercastPrefix(prefix)
    ) {
      result[slot] = prefix;
    }
  }
  return result;
}

function canonicalizePlusSelfUrl(
  canonicalSelfUrl: string,
  tokens: Partial<Record<PlusFeedSlot, string>>,
  prefixOverrides: Partial<Record<PlusFeedSlot, string>>
): string {
  const trimmed = canonicalSelfUrl.trim();
  if (!trimmed) return '';

  const canonicalParams = new URLSearchParams();
  for (const slot of PLUS_FEED_SLOTS) {
    const token = tokens[slot];
    if (token) canonicalParams.set(PLUS_SLOT_QUERY_PARAM[slot], token);
    const prefix = prefixOverrides[slot];
    if (prefix) canonicalParams.set(PLUS_SLOT_PREFIX_PARAM[slot], prefix);
  }
  const queryString = canonicalParams.toString();

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    try {
      const parsed = new URL(trimmed, 'https://placeholder.invalid');
      if (parsed.origin !== 'https://placeholder.invalid') {
        return '';
      }
      return `${parsed.pathname}${queryString ? `?${queryString}` : ''}`;
    } catch {
      return '';
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';
    parsed.search = queryString;
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Statelessly hydrates a scrubbed SWM+ RSS template with the subscriber's Supercast
 * token(s) from query parameters (`f`, `b`, `s`, `a`) in < 1 ms CPU.
 *
 * - Validates every token and optional prefix override strictly.
 * - Drops any item whose feed slot token wasn't supplied.
 * - Computes a deterministic ETag without embedding any secret token bytes.
 */
export function hydratePlusFeedTemplate(
  templateXml: string,
  searchParams: URLSearchParams,
  canonicalSelfUrl: string
): HydratePlusFeedResult | HydratePlusFeedError {
  const tokens: Partial<Record<PlusFeedSlot, string>> = {};
  const prefixOverrides: Partial<Record<PlusFeedSlot, string>> = {};

  for (const slot of PLUS_FEED_SLOTS) {
    const rawToken = searchParams.get(PLUS_SLOT_QUERY_PARAM[slot])?.trim() ?? '';
    if (rawToken) {
      if (!isValidSupercastToken(rawToken)) {
        return {
          ok: false,
          status: 400,
          message: `Invalid Supercast token format for parameter "${PLUS_SLOT_QUERY_PARAM[slot]}".`,
        };
      }
      tokens[slot] = rawToken;
    }

    const rawPrefix = searchParams.get(PLUS_SLOT_PREFIX_PARAM[slot])?.trim() ?? '';
    if (rawPrefix) {
      if (!isValidSupercastPrefix(rawPrefix)) {
        return {
          ok: false,
          status: 400,
          message: `Invalid Supercast prefix format for parameter "${PLUS_SLOT_PREFIX_PARAM[slot]}".`,
        };
      }
      prefixOverrides[slot] = rawPrefix;
    }
  }

  const suppliedSlots = PLUS_FEED_SLOTS.filter((slot) => Boolean(tokens[slot]));
  if (suppliedSlots.length === 0) {
    return {
      ok: false,
      status: 400,
      message:
        'Missing Supercast feed token query parameter (expected one or more of f, b, s, a).',
    };
  }

  const metaMatch = templateXml.match(TEMPLATE_META_RE);
  const templateHash = metaMatch?.[1] ?? 'v1';
  const defaultPrefixes = parseTemplateDefaultPrefixes(metaMatch?.[2]);

  const effectivePrefixes: Partial<Record<PlusFeedSlot, string>> = {};
  for (const slot of suppliedSlots) {
    const prefix = prefixOverrides[slot] ?? defaultPrefixes[slot];
    if (prefix) effectivePrefixes[slot] = prefix;
  }

  let keptCount = 0;
  let hydrated = templateXml.replace(TEMPLATE_META_RE, '');

  hydrated = hydrated.replace(
    TEMPLATE_ITEM_RE,
    (_fullMatch: string, slotRaw: string, itemXml: string) => {
      const slot = slotRaw as PlusFeedSlot;
      const token = tokens[slot];
      const prefix = effectivePrefixes[slot];
      if (!token || !prefix) return '';
      keptCount++;
      const slotUpper = slot.toUpperCase();
      const tokenPlaceholder = `{{TOKEN_${slotUpper}}}`;
      const prefixPlaceholder = `{{PREFIX_${slotUpper}}}`;
      return itemXml.replace(ENCLOSURE_TAG_RE, (tag: string) =>
        rewriteXmlTagAttributes(tag, '<enclosure'.length, (attrName, attrValue) => {
          if (attrName !== 'url') return null;
          return attrValue
            .replaceAll(tokenPlaceholder, () => token)
            .replaceAll(prefixPlaceholder, () => prefix);
        })
      );
    }
  );

  if (keptCount === 0) {
    return {
      ok: false,
      status: 404,
      message:
        'None of the provided SWM+ feed tokens match the episodes in this series feed.',
    };
  }

  const safeSelfUrl = canonicalizePlusSelfUrl(canonicalSelfUrl, tokens, prefixOverrides);
  const escapedSelfUrl = escapeXml(safeSelfUrl);
  hydrated = hydrated.replace(ATOM_LINK_TAG_RE, (tag: string) =>
    rewriteXmlTagAttributes(tag, '<atom:link'.length, (attrName, attrValue) => {
      if (attrName !== 'href' || attrValue !== '{{SELF_URL}}') return null;
      return escapedSelfUrl;
    })
  );
  // Collapse blank lines left by omitted optional slot blocks
  hydrated = hydrated.replace(/\n{3,}/g, '\n\n');

  const prefixSig = suppliedSlots
    .map((slot) => `${PLUS_SLOT_QUERY_PARAM[slot]}:${effectivePrefixes[slot] ?? ''}`)
    .join('-');
  const etag = `W/"${templateHash}-${prefixSig}"`;

  return {
    ok: true,
    xml: hydrated,
    etag,
    itemCount: keptCount,
  };
}
