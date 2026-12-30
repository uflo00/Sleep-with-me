import type { FeedKind } from '../../types/podcast';
import { slugify } from '../format';
import { DEFAULT_FALLBACK_ARTWORK } from '../seriesArtwork';

export const LOCAL_ARTWORK: Readonly<Record<FeedKind, string>> = {
  full: DEFAULT_FALLBACK_ARTWORK,
  bonus: DEFAULT_FALLBACK_ARTWORK,
  story: DEFAULT_FALLBACK_ARTWORK,
  all_night: '/artwork/series/all-night-marathons.webp',
};

export interface RawFeedItem {
  id: string;
  feed: FeedKind;
  title: string;
  pubDate: string;
  timestamp: number;
  durationSec: number;
  durationLabel: string;
  guid: string;
  supercastId: string;
  audioUrl: string;
  audioLength?: number;
  audioType?: string;
  imageUrl: string;
  description: string;
  seriesHint?: string;
}

export interface ParsedFeed {
  channelArtwork: string;
  items: RawFeedItem[];
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  apos: "'",
  quot: '"',
  lt: '<',
  gt: '>',
  nbsp: ' ',
  amp: '&',
  mdash: '—',
  ndash: '–',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  hellip: '…',
};

function stripCdata(value: string): string {
  return value.trim().replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
}

function safeFromCodePoint(codePoint: number, fallback: string): string {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
    return fallback;
  }
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return fallback;
  }
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (match, dec: string) => safeFromCodePoint(Number(dec), match))
    .replace(/&#x([0-9a-fA-F]+);/g, (match, hex: string) =>
      safeFromCodePoint(parseInt(hex, 16), match)
    )
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => {
      const lower = name.toLowerCase();
      return Object.hasOwn(NAMED_HTML_ENTITIES, lower) ? NAMED_HTML_ENTITIES[lower] : match;
    });
}

export function cleanDescriptionHtml(rawHtml: string): string {
  const withoutNoise = rawHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<p>\s*<strong>\s*<a[^>]*supercast[^>]*>[\s\S]*?<\/p>/gi, '')
    .replace(/📢\s*Share[\s\S]*?Manage Subscription/gi, '');
  const withSpaces = withoutNoise
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withSpaces)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const tagRegexCache = new Map<string, RegExp>();
const attrRegexCache = new Map<string, RegExp>();

function extractTag(xml: string, tag: string): string {
  let regex = tagRegexCache.get(tag);
  if (!regex) {
    const escaped = escapeRegExp(tag);
    // Match opening tag bounded by whitespace or '>' (not self-closing) up to matching closing tag
    regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    tagRegexCache.set(tag, regex);
  }
  const match = xml.match(regex);
  return match ? stripCdata(match[1]) : '';
}

function extractAttr(xml: string, tag: string, attr: string): string {
  const cacheKey = `${tag}::${attr}`;
  let regex = attrRegexCache.get(cacheKey);
  if (!regex) {
    const escapedTag = escapeRegExp(tag);
    const escapedAttr = escapeRegExp(attr);
    // Support double-quoted values containing apostrophes and vice versa
    regex = new RegExp(
      `<${escapedTag}\\b[^>]*?\\s${escapedAttr}=(?:"([^"]+)"|'([^']+)')`,
      'i'
    );
    attrRegexCache.set(cacheKey, regex);
  }
  const match = xml.match(regex);
  const raw = match ? (match[1] ?? match[2] ?? '') : '';
  return raw ? decodeHtmlEntities(raw) : '';
}

function sanitizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : '';
  } catch {
    return '';
  }
}

export function parseDurationToSec(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Math.floor(Number(trimmed));
  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.floor(parts[0] * 60 + parts[1]);
  return 0;
}

export function formatRssDurationLabel(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.floor(sec) : 0;
  if (safe <= 0) return '';
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  if (h > 0) return `${h}h ${m.toString().padStart(2, '0')}m`;
  if (m === 0) return `${safe}s`;
  return `${m}m`;
}

export function parseRssFeed(xml: string, feed: FeedKind): ParsedFeed {
  const chunks = xml.split(/<item(?:\s[^>]*)?>/i);
  const header = chunks[0] || '';
  const channelArtwork =
    sanitizeHttpUrl(extractAttr(header, 'itunes:image', 'href')) ||
    sanitizeHttpUrl(extractTag(header, 'url')) ||
    LOCAL_ARTWORK[feed];

  const items: RawFeedItem[] = [];
  for (let i = 1; i < chunks.length; i++) {
    const raw = chunks[i].split(/<\/item>/i)[0] || '';
    const audioUrl = sanitizeHttpUrl(extractAttr(raw, 'enclosure', 'url'));
    if (!audioUrl) continue;
    const rawLength = Number(extractAttr(raw, 'enclosure', 'length'));
    const audioLength = Number.isFinite(rawLength) && rawLength > 0 ? Math.floor(rawLength) : undefined;
    const audioType = extractAttr(raw, 'enclosure', 'type').trim() || undefined;

    const title = decodeHtmlEntities(extractTag(raw, 'title'));
    const pubDateRaw = extractTag(raw, 'pubDate');
    const ts = Date.parse(pubDateRaw) || 0;
    const durationRaw = extractTag(raw, 'itunes:duration');
    const durationSec = parseDurationToSec(durationRaw);
    const descriptionRaw =
      extractTag(raw, 'description') ||
      extractTag(raw, 'content:encoded') ||
      extractTag(raw, 'itunes:summary');
    const supercastId = extractTag(raw, 'supercast:episode_id');
    const rawGuid = extractTag(raw, 'guid');
    const safeGuid = rawGuid ? rawGuid.split('?')[0] : '';
    const stableId = `${feed}-${supercastId || safeGuid || slugify(title)}`;
    const itemImage = sanitizeHttpUrl(extractAttr(raw, 'itunes:image', 'href'));

    items.push({
      id: stableId,
      feed,
      title,
      pubDate: ts ? new Date(ts).toISOString() : pubDateRaw,
      timestamp: ts,
      durationSec,
      durationLabel: formatRssDurationLabel(durationSec),
      guid: safeGuid || stableId,
      supercastId,
      audioUrl,
      ...(audioLength ? { audioLength } : {}),
      ...(audioType ? { audioType } : {}),
      imageUrl: itemImage || channelArtwork,
      description: cleanDescriptionHtml(descriptionRaw),
    });
  }

  return { channelArtwork, items };
}
