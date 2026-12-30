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
  const trimmed = value.trim();
  if (!trimmed.includes('<![CDATA[')) return trimmed;
  let out = '';
  let pos = 0;
  while (pos < trimmed.length) {
    const start = trimmed.indexOf('<![CDATA[', pos);
    if (start === -1) {
      out += trimmed.slice(pos);
      break;
    }
    out += trimmed.slice(pos, start);
    const end = trimmed.indexOf(']]>', start + 9);
    if (end === -1) {
      out += trimmed.slice(start + 9);
      break;
    }
    out += trimmed.slice(start + 9, end);
    pos = end + 3;
  }
  return out.trim();
}

function safeFromCodePoint(codePoint: number, fallback: string): string {
  if (
    !Number.isInteger(codePoint) ||
    codePoint <= 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return fallback;
  }
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return fallback;
  }
}

const HTML_ENTITY_RE = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]+));/g;
const RAW_HTML_TAG_RE = /<(?:\/?[a-z][a-z0-9:-]*(?:\/|\s[^>]*)?>|!--)/i;
const ENTITY_ENCODED_TAG_OPEN_RE = /&(?:lt|#0*60|#x0*3c);(?:\/?[a-z][a-z0-9:-]*\b|!--)/i;
const ENTITY_ENCODED_GT_RE = /&(?:gt|#0*62|#x0*3e);/i;

export function decodeHtmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(
    HTML_ENTITY_RE,
    (match, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (dec !== undefined) {
        return safeFromCodePoint(Number(dec), match);
      }
      if (hex !== undefined) {
        return safeFromCodePoint(parseInt(hex, 16), match);
      }
      if (name !== undefined) {
        const lower = name.toLowerCase();
        return Object.hasOwn(NAMED_HTML_ENTITIES, lower) ? NAMED_HTML_ENTITIES[lower] : match;
      }
      return match;
    }
  );
}

const MAX_HTML_STRIP_PASSES = 10;
const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;

export function cleanDescriptionHtml(rawHtml: string): string {
  const hasRawHtml = RAW_HTML_TAG_RE.test(rawHtml);
  const hasEntityEncodedHtml =
    !hasRawHtml &&
    ENTITY_ENCODED_TAG_OPEN_RE.test(rawHtml) &&
    ENTITY_ENCODED_GT_RE.test(rawHtml);
  let html = hasEntityEncodedHtml ? decodeHtmlEntities(rawHtml) : rawHtml;

  for (let pass = 0; pass < MAX_HTML_STRIP_PASSES; pass++) {
    const next = html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
    if (next === html) break;
    html = next;
  }

  const withoutNoise = html
    .replace(
      /<p(?:\s[^>]*)?>\s*<strong(?:\s[^>]*)?>\s*<a[^>]*supercast[^>]*>[\s\S]*?<\/p\s*>/gi,
      ''
    )
    .replace(/📢\s*Share[\s\S]*?Manage Subscription/gi, '');
  const withSpaces = withoutNoise
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withSpaces)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const attrValueRegexCache = new Map<string, RegExp>();

function isXmlWhitespace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function findTagEnd(xml: string, start: number): { end: number; selfClosing: boolean } {
  let quote: '"' | "'" | null = null;
  for (let i = start; i < xml.length; i++) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return { end: i, selfClosing: i > start && xml[i - 1] === '/' };
    }
  }
  return { end: -1, selfClosing: false };
}

function extractTag(xml: string, tag: string): string {
  const tagLower = tag.toLowerCase();
  const openPrefix = `<${tagLower}`;
  const closePrefix = `</${tagLower}`;
  let pos = 0;

  while (pos < xml.length) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) return '';

    if (xml.startsWith('<![CDATA[', lt)) {
      const cdataEnd = xml.indexOf(']]>', lt + 9);
      if (cdataEnd === -1) return '';
      pos = cdataEnd + 3;
      continue;
    }

    if (xml.slice(lt, lt + openPrefix.length).toLowerCase() === openPrefix) {
      const boundary = xml[lt + openPrefix.length];
      if (boundary === '>' || boundary === '/' || isXmlWhitespace(boundary)) {
        const { end, selfClosing } = findTagEnd(xml, lt + openPrefix.length);
        if (end === -1) return '';
        if (selfClosing) {
          pos = end + 1;
          continue;
        }
        const contentStart = end + 1;
        let scanPos = contentStart;
        while (scanPos < xml.length) {
          const nextLt = xml.indexOf('<', scanPos);
          if (nextLt === -1) return '';
          if (xml.startsWith('<![CDATA[', nextLt)) {
            const cdataEnd = xml.indexOf(']]>', nextLt + 9);
            if (cdataEnd === -1) return '';
            scanPos = cdataEnd + 3;
            continue;
          }
          if (xml.slice(nextLt, nextLt + closePrefix.length).toLowerCase() === closePrefix) {
            let j = nextLt + closePrefix.length;
            while (j < xml.length && isXmlWhitespace(xml[j])) j++;
            if (j < xml.length && xml[j] === '>') {
              return stripCdata(xml.slice(contentStart, nextLt));
            }
          }
          scanPos = nextLt + 1;
        }
        return '';
      }
    }

    pos = lt + 1;
  }

  return '';
}

function extractAttr(xml: string, tag: string, attr: string): string {
  const openPrefix = `<${tag.toLowerCase()}`;
  let attrRegex = attrValueRegexCache.get(attr);
  if (!attrRegex) {
    const escapedAttr = escapeRegExp(attr);
    // Support double-quoted values containing apostrophes and vice versa
    attrRegex = new RegExp(`(?:^|\\s)${escapedAttr}\\s*=\\s*(?:"([^"]+)"|'([^']+)')`, 'i');
    attrValueRegexCache.set(attr, attrRegex);
  }

  let pos = 0;
  while (pos < xml.length) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) return '';

    if (xml.startsWith('<![CDATA[', lt)) {
      const cdataEnd = xml.indexOf(']]>', lt + 9);
      if (cdataEnd === -1) return '';
      pos = cdataEnd + 3;
      continue;
    }

    if (xml.slice(lt, lt + openPrefix.length).toLowerCase() === openPrefix) {
      const boundary = xml[lt + openPrefix.length];
      if (boundary === '>' || boundary === '/' || isXmlWhitespace(boundary)) {
        const { end, selfClosing } = findTagEnd(xml, lt + openPrefix.length);
        if (end === -1) return '';
        const attrSliceEnd = selfClosing ? end - 1 : end;
        const attrsPart = xml.slice(lt + openPrefix.length, attrSliceEnd);
        const match = attrsPart.match(attrRegex);
        const raw = match ? (match[1] ?? match[2] ?? '') : '';
        if (raw) return decodeHtmlEntities(raw);
        pos = end + 1;
        continue;
      }
    }

    pos = lt + 1;
  }

  return '';
}

function sanitizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || ASCII_CONTROL_RE.test(trimmed)) return '';
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '';
    try {
      const resolved = new URL(trimmed, 'https://example.invalid');
      return resolved.origin === 'https://example.invalid' ? trimmed : '';
    } catch {
      return '';
    }
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : '';
  } catch {
    return '';
  }
}

function stripXmlComments(xml: string): string {
  if (!xml.includes('<!--')) return xml;
  let out = '';
  let pos = 0;
  while (pos < xml.length) {
    const cdataIdx = xml.indexOf('<![CDATA[', pos);
    const commentIdx = xml.indexOf('<!--', pos);
    if (commentIdx === -1) {
      out += xml.slice(pos);
      break;
    }
    if (cdataIdx !== -1 && cdataIdx < commentIdx) {
      const cdataEnd = xml.indexOf(']]>', cdataIdx + 9);
      if (cdataEnd === -1) {
        out += xml.slice(pos);
        break;
      }
      out += xml.slice(pos, cdataEnd + 3);
      pos = cdataEnd + 3;
    } else {
      const commentEnd = xml.indexOf('-->', commentIdx + 4);
      if (commentEnd === -1) {
        out += xml.slice(pos, commentIdx);
        break;
      }
      out += xml.slice(pos, commentIdx);
      pos = commentEnd + 3;
    }
  }
  return out;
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

function extractItemBlocks(xml: string): { header: string; itemBlocks: string[] } {
  const itemBlocks: string[] = [];
  let firstItemStart = -1;
  let inItem = false;
  let itemBodyStart = -1;
  let pos = 0;

  while (pos < xml.length) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) break;

    if (xml.startsWith('<![CDATA[', lt)) {
      const cdataEnd = xml.indexOf(']]>', lt + 9);
      if (cdataEnd === -1) break;
      pos = cdataEnd + 3;
      continue;
    }

    if (inItem && xml.slice(lt, lt + 6).toLowerCase() === '</item') {
      let j = lt + 6;
      while (j < xml.length && isXmlWhitespace(xml[j])) j++;
      if (j < xml.length && xml[j] === '>') {
        itemBlocks.push(xml.slice(itemBodyStart, lt));
        inItem = false;
        itemBodyStart = -1;
        pos = j + 1;
        continue;
      }
    }

    if (xml.slice(lt, lt + 5).toLowerCase() === '<item') {
      const boundary = xml[lt + 5];
      if (boundary === '>' || boundary === '/' || isXmlWhitespace(boundary)) {
        const { end, selfClosing } = findTagEnd(xml, lt + 5);
        if (end === -1) break;
        if (!selfClosing) {
          if (inItem) {
            itemBlocks.push(xml.slice(itemBodyStart, lt));
          } else if (firstItemStart === -1) {
            firstItemStart = lt;
          }
          inItem = true;
          itemBodyStart = end + 1;
        }
        pos = end + 1;
        continue;
      }
    }

    pos = lt + 1;
  }

  if (inItem && itemBodyStart !== -1) {
    itemBlocks.push(xml.slice(itemBodyStart));
  }

  const header = firstItemStart === -1 ? xml : xml.slice(0, firstItemStart);
  return { header, itemBlocks };
}

export function parseRssFeed(xml: string, feed: FeedKind): ParsedFeed {
  const cleanedXml = stripXmlComments(xml);
  const { header, itemBlocks } = extractItemBlocks(cleanedXml);
  const channelArtwork =
    sanitizeHttpUrl(extractAttr(header, 'itunes:image', 'href')) ||
    sanitizeHttpUrl(extractTag(header, 'url')) ||
    LOCAL_ARTWORK[feed];

  const items: RawFeedItem[] = [];
  for (const raw of itemBlocks) {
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
