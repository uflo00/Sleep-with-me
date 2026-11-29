import type {
  AudioCut,
  CatalogMappingFile,
  CatalogResponse,
  EpisodeMappingEntry,
  EpisodeType,
  MatchMethod,
  SeasonSummary,
  SeriesCategoryId,
  SeriesCategorySummary,
  SeriesSummary,
  SubSeriesSummary,
  UnifiedEpisode,
  UnmappedFeedItem,
} from '../types/podcast';
import { getFeedSignature, getPublicFeedProxyPath, type FeedConfig } from './feedConfig';
import { readCachedCatalog, writeCachedCatalog } from './catalogCache';
import { isGenericArtworkUrl, resolveSeriesArtwork } from './seriesArtwork';

const LOCAL_ARTWORK = {
  full: '/artwork/art_full.jpg',
  bonus: '/artwork/art_bonus.png',
  story: '/artwork/art_story.png',
  all_night: '/artwork/series/all-night-marathons.webp',
} as const;

export interface RawFeedItem {
  id: string;
  feed: 'full' | 'bonus' | 'story' | 'all_night';
  title: string;
  pubDate: string;
  timestamp: number;
  durationSec: number;
  durationLabel: string;
  guid: string;
  supercastId: string;
  audioUrl: string;
  imageUrl: string;
  description: string;
  seriesHint?: string;
}

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'other'
  );
}

function stripCdata(value: string): string {
  return value.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function cleanDescriptionHtml(rawHtml: string): string {
  const withoutSupercastFooter = rawHtml
    .replace(/<p>\s*<strong>\s*<a[^>]*supercast[^>]*>[\s\S]*?<\/p>/gi, '')
    .replace(/📢\s*Share[\s\S]*?Manage Subscription/gi, '');
  const withSpaces = withoutSupercastFooter
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withSpaces)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTag(xml: string, tag: string): string {
  const openTag = `<${tag}`;
  const closeTag = `</${tag}>`;
  const start = xml.indexOf(openTag);
  if (start === -1) return '';
  const gt = xml.indexOf('>', start);
  if (gt === -1) return '';
  const end = xml.indexOf(closeTag, gt);
  if (end === -1) return '';
  return stripCdata(xml.slice(gt + 1, end));
}

function extractAttr(xml: string, tag: string, attr: string): string {
  const regex = new RegExp(`<${tag}[^>]*?\\s${attr}=["']([^"']+)["']`, 'i');
  const match = xml.match(regex);
  return match ? decodeHtmlEntities(match[1]) : '';
}

function parseDurationToSec(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const parts = trimmed.split(':').map((p) => Number(p) || 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function formatDurationLabel(sec: number): string {
  if (!sec || sec <= 0) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m.toString().padStart(2, '0')}m`;
  if (m === 0) return `${sec}s`;
  return `${m}m`;
}

export function parseRssFeed(
  xml: string,
  feed: 'full' | 'bonus' | 'story' | 'all_night'
): {
  channelArtwork: string;
  items: RawFeedItem[];
} {
  const chunks = xml.split(/<item(?:\s[^>]*)?>/i);
  const header = chunks[0] || '';
  const channelArtwork =
    extractAttr(header, 'itunes:image', 'href') ||
    extractTag(header, 'url') ||
    LOCAL_ARTWORK[feed];

  const items: RawFeedItem[] = [];
  for (let i = 1; i < chunks.length; i++) {
    const raw = chunks[i].split('</item>')[0] || '';
    const audioUrl = extractAttr(raw, 'enclosure', 'url');
    if (!audioUrl) continue;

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

    items.push({
      id: stableId,
      feed,
      title,
      pubDate: ts ? new Date(ts).toISOString() : pubDateRaw,
      timestamp: ts,
      durationSec,
      durationLabel: formatDurationLabel(durationSec),
      guid: safeGuid || stableId,
      supercastId,
      audioUrl,
      imageUrl: extractAttr(raw, 'itunes:image', 'href') || channelArtwork,
      description: cleanDescriptionHtml(descriptionRaw),
    });
  }
  return { channelArtwork, items };
}

export function stripStoryPrefix(title: string): string {
  return title
    .replace(/^\(\s*Story\s+Only(?:\s+from)?\s*\)\s*(?:from\s+)?/i, '')
    .replace(/^Story\s+Only\s*[:\-–—]?\s*(?:from\s+)?/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeExact(title: string): string {
  return stripStoryPrefix(title)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s*\|\s*/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractLeadingEpisodeNumber(title: string): string | null {
  const cleaned = stripStoryPrefix(title);
  const match = cleaned.match(/^(\d{3,4}[a-z]?)(?:\s*[-–—:|]|\s+(?=[A-Za-z]))/i);
  if (!match) return null;
  // Avoid treating calendar years like "1989 Holiday Parade" or "1992 Disney" as episode numbers
  const num = parseInt(match[1], 10);
  if (num >= 1950 && num <= 2030 && !/^\d{4}\s*[-–—:|]/.test(cleaned)) {
    return null;
  }
  return match[1].toLowerCase();
}

function extractVaultNumber(title: string): string | null {
  const vaultMatch = title.match(/(?:from\s+the\s+vault|vault)\s*#?(\d{2,4})\b/i);
  if (vaultMatch) return vaultMatch[1];

  const favMatch = title.match(
    /(?:listener\s+fav(?:orite)?s?|holiday\s+fav(?:orite)?s?|summer\s+fav(?:orite)?s?|classic\s+comeback|lookback\s+classic)\s*(?:from\s*)?(?:[-–—:]\s*)?#?(\d{2,4})\b/i
  );
  if (favMatch) return favMatch[1];

  const preFavMatch = title.match(/#(\d{2,4})\s+listener\s+fav(?:orite)?s?\b/i);
  if (preFavMatch) return preFavMatch[1];

  if (
    /(?:from\s+the\s+vault|saturday\s+special|listener\s+fav)/i.test(title) ||
    !/^\s*#?\d{3,4}\b/.test(stripStoryPrefix(title))
  ) {
    const swmMatch = title.match(/sleep\s+with\s+me\s*#?\s*(\d{2,4})\b/i);
    if (swmMatch) return swmMatch[1];
  }

  return null;
}

function primaryTitleSegment(title: string): string {
  const cleaned = stripStoryPrefix(title).replace(
    /^(\d{3,4}[a-z]?)\s*(?:[-–—:|]\s*|\s+)/i,
    ''
  );
  const firstPipe = cleaned.split('|')[0] || cleaned;
  return firstPipe
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  return intersection / (a.size + b.size - intersection);
}

export const CATEGORY_META: Record<
  SeriesCategoryId,
  { label: string; description: string; order: number }
> = {
  'tv-film': {
    label: 'TV & Film',
    description:
      'Sleepy recaps of Star Trek, Doctor Who, GBBO, The Good Place, and classic movies.',
    order: 1,
  },
  'original-fiction': {
    label: 'Originals',
    description:
      'Original multi-part sagas like Nuns in Space, Big Farm P.I., Get Besos, and Otter Things.',
    order: 2,
  },
  'read-along': {
    label: 'Read With Me',
    description:
      'Slow readings of Frankenstein, The Pickwick Papers, A Christmas Carol, and Alba Salix.',
    order: 3,
  },
  'non-fiction': {
    label: 'Improv & More',
    description:
      'Trending Tuesday, All Intros, All-Night Marathons, Ray & Theme Parks, On Location, Catalogs, and Real Time.',
    order: 4,
  },
  'bonus-editions': {
    label: 'Posty & Bonus',
    description:
      'Subscriber Posty Special Editions (Super Deluxe & Classic), Total Request, Bonus Specials, and Subscriber Summer.',
    order: 5,
  },
  'feed-meta': {
    label: 'Updates',
    description:
      'Audio News, archive notices, welcome tracks, and feed housekeeping.',
    order: 6,
  },
};

export const SERIES_RULES: Array<{
  pattern: RegExp;
  canonical: string;
  category: SeriesCategoryId;
}> = [
  // F. Feed Meta, News & Housekeeping
  {
    pattern: /audio\s+news|calm\s+updates\s+from\s+scoots|discount\s+exchange/i,
    canonical: 'Audio News',
    category: 'feed-meta',
  },
  {
    pattern: /content\s+warning\s+on\s+archives/i,
    canonical: 'Content Warning on Archives',
    category: 'feed-meta',
  },
  {
    pattern:
      /welcome\s+to\s+sleep\s+with\s+me|getting\s+ads\s+in\s+your\s+sleep|mystery\s+bard\s+credits|thanks\s+for\s+supporting\s+the\s+show|thanks\s+for\s+1200/i,
    canonical: 'Welcome & Subscription Notices',
    category: 'feed-meta',
  },

  // A. TV, Film & Webseries Recaps
  {
    pattern:
      /sleep(in['’]?|ing)?\s+with\s+(star\s+trek\s+)?tng|star\s+trek|snore\s+trek|sleep\s+to\s+tng|grapes\s+of\s+khan|\bTNG\b/i,
    canonical: 'Star Trek',
    category: 'tv-film',
  },
  {
    pattern: /sleep(in['’]?|ing)\s+with\s+doctor\s+who|doctor\s+who/i,
    canonical: 'Sleeping With Doctor Who',
    category: 'tv-film',
  },
  {
    pattern: /great\s+british\s+bak(e|ing)(\s+you)?\s+off|gbbo\s+facts/i,
    canonical: 'Great British Bake Off to Sleep',
    category: 'tv-film',
  },
  {
    pattern: /good\s+place(\s+to\s+sleep)?/i,
    canonical: 'The Good Place to Sleep',
    category: 'tv-film',
  },
  {
    pattern:
      /tale\s+of\s+(?:the\s+)?tape|silent\s+films?\s+sleepers|watchalong|bring\s+it\s+on|muppets\s+at\s+disney/i,
    canonical: 'Tale of the Tape, Watchalongs & Silent Films',
    category: 'tv-film',
  },
  {
    pattern: /mandaborian|mandoborian|mandalorian/i,
    canonical: 'The Mandaborian',
    category: 'tv-film',
  },
  {
    pattern: /game\s+of\s+(thrones\s+)?drones/i,
    canonical: 'Game of Thrones Drones',
    category: 'tv-film',
  },
  {
    pattern: /dreaming\s+of\s+newhart/i,
    canonical: 'Dreaming of Newhart',
    category: 'tv-film',
  },
  {
    pattern: /lulling\s+with\s+lasso/i,
    canonical: 'Lulling With Lasso',
    category: 'tv-film',
  },
  {
    pattern: /m[e]?s?tastas(?:nooze|is)|breaking\s+bad/i,
    canonical: 'Breaking Bad (Metastasnooze)',
    category: 'tv-film',
  },
  {
    pattern: /a\s+succ?ess?ion\s+of\s+restful\s+developments/i,
    canonical: 'A Succession of Restful Developments',
    category: 'tv-film',
  },
  {
    pattern: /\bthe\s+guild\b|guild\s+web\s*series/i,
    canonical: 'The Guild Webseries Watch',
    category: 'tv-film',
  },

  // B. Serialized Original Fiction & Story Arcs
  {
    pattern: /nuns\s+in\s+space|stan\s+chronicles/i,
    canonical: 'Nuns in Space / The Stan Chronicles',
    category: 'original-fiction',
  },
  {
    pattern: /big\s+farm(?:\s+in\s+the\s+sky)?(?:\s*p\.?i\.?|\s+S\d+\s*E\d+)/i,
    canonical: 'Big Farm in the Sky P.I.',
    category: 'original-fiction',
  },
  {
    pattern: /get\s+besos\s+in\s+the\s+sky/i,
    canonical: 'Get Besos in the Sky P.I.',
    category: 'original-fiction',
  },
  {
    pattern: /get\s+besos/i,
    canonical: 'Get Besos',
    category: 'original-fiction',
  },
  {
    pattern: /girl\s+from\s+the\s+themepark/i,
    canonical: 'Girl From the Themepark',
    category: 'original-fiction',
  },
  {
    pattern: /multiplex|mutliplex/i,
    canonical: 'Content Multiplex',
    category: 'original-fiction',
  },
  {
    pattern: /otter\s+things/i,
    canonical: 'Otter Things',
    category: 'original-fiction',
  },
  {
    pattern: /journey\s+into\s+the\s+world\s+of\s+friends/i,
    canonical: 'Journey Into the World of Friends',
    category: 'original-fiction',
  },
  {
    pattern: /superdull(\s+stories)?/i,
    canonical: 'Superdull Stories',
    category: 'original-fiction',
  },
  {
    pattern: /after\s+the\s+glass\s+slipper/i,
    canonical: 'After The Glass Slipper',
    category: 'original-fiction',
  },
  {
    pattern: /lady\s+witchbeard/i,
    canonical: 'Tales of Lady Witchbeard',
    category: 'original-fiction',
  },
  {
    pattern: /journey\s+into\s+the\s+land\s+of\s+tomorrow/i,
    canonical: 'Journey Into the Land of Tomorrow',
    category: 'original-fiction',
  },
  {
    pattern: /make\s+great\s+pets/i,
    canonical: 'Make Great Pets',
    category: 'original-fiction',
  },
  {
    pattern: /spice\s+friends/i,
    canonical: 'Spice Friends',
    category: 'original-fiction',
  },
  {
    pattern: /dr\.?\s*triangle\s+(?:&|and)\s+isoc?e?l?c?e?s|isoc?e?l?c?e?s\s+(?:&|and)\s+dr\.?\s*triangle|dr\.?\s*triangle\s+and\s+isoscles/i,
    canonical: 'The Adventures of Dr. Triangle & Isosceles',
    category: 'original-fiction',
  },
  {
    pattern: /as\s+the\s+north\s+pole\s+turns/i,
    canonical: 'As The North Pole Turns',
    category: 'original-fiction',
  },
  {
    pattern: /nothing\s+works,?\s+everything\s+happens/i,
    canonical: 'Nothing Works, Everything Happens',
    category: 'original-fiction',
  },
  {
    pattern: /checking\s+into\s+boredom/i,
    canonical: 'Checking Into Boredom',
    category: 'original-fiction',
  },
  {
    pattern: /happiest\s+holi?day\s+shop/i,
    canonical: 'Happiest Holiday Shop',
    category: 'original-fiction',
  },
  {
    pattern: /great\s+holiday\s+cookie\s+adventure/i,
    canonical: 'The Great Holiday Cookie Adventure',
    category: 'original-fiction',
  },
  {
    pattern: /dreamquilt|bear\s+with\s+a\s+comet/i,
    canonical: 'Dreamquilt',
    category: 'original-fiction',
  },

  // C. Read With Me & Audio Drama Table Reads
  {
    pattern: /frankenstein|\bfrank\s+\d+/i,
    canonical: 'Frankenstein',
    category: 'read-along',
  },
  {
    pattern: /pickwick/i,
    canonical: 'The Pickwick Papers',
    category: 'read-along',
  },
  {
    pattern: /christmas\s+carol/i,
    canonical: 'A Christmas Carol',
    category: 'read-along',
  },
  {
    pattern: /alba\s+salix/i,
    canonical: 'Alba Salix (Table Read)',
    category: 'read-along',
  },

  // E. Posty & Bonus Editions
  {
    pattern: /posty\s+total\s+request/i,
    canonical: 'Posty Total Request',
    category: 'bonus-editions',
  },
  {
    pattern:
      /posty\s+voiced\s+special\s+editions?|posty\s+super\s+deluxe|posty\s+(special\s+)?deluxe|posty\s+special\s+edition|welcome\s+to\s+scooterville/i,
    canonical: 'Posty Special Editions',
    category: 'bonus-editions',
  },
  {
    pattern: /subscriber\s+summer/i,
    canonical: 'Subscriber Summer',
    category: 'bonus-editions',
  },

  // D. Recurring Non-Fiction, Improv & Format Series
  {
    pattern: /all[-\s]+intros?/i,
    canonical: 'All Intros Compilations',
    category: 'non-fiction',
  },
  {
    pattern: /\bnap\s*casts?\b|tommen\s+(?:&|and)\s+pounce|ser\s+pounce/i,
    canonical: 'Napcasts',
    category: 'non-fiction',
  },
  {
    pattern:
      /\bray\b|macy['’]?s.*parade|disney\s+parade|universal\s+hollywood|knott['’]?s|theme\s*park/i,
    canonical: 'Theme Parks & Parades With Ray',
    category: 'non-fiction',
  },
  {
    pattern:
      /on\s+location|(ambient\s+)?(walk|hike)\s+(with\s+me|in\s+)|scoots\s+(on\s+a\s+balcony|with\s+a\s+view)|hyatt\s+i\s+drive/i,
    canonical: 'On Location, Walk With Me & Scoots on a Balcony',
    category: 'non-fiction',
  },
  {
    pattern: /crossover/i,
    canonical: 'Crossovers',
    category: 'non-fiction',
  },
  {
    pattern:
      /fearless\s+flyer|\bcatalogs?\b|leafing\s+through\s+guides|toys\s+r\s+us|jcpenney|radio\s+shack|sharper\s+image|archie\s+mcphee/i,
    canonical: 'Catalogs & Flyers',
    category: 'non-fiction',
  },
  {
    pattern: /\bunboxing\b|bored\s+game\s+builders/i,
    canonical: 'Bored Game & Magic Unboxing',
    category: 'non-fiction',
  },
  {
    pattern:
      /real\s+time(\s+recipe)?|brick\s+builder|tj'?s?\s+(?:shopping\s+list|shop\s*&\s*cook)|ikea\s+(?:[a-z]+\s+){0,2}build|wall\s+bed/i,
    canonical: 'Real Time (Recipes, Builds & Shopping)',
    category: 'non-fiction',
  },
  {
    pattern:
      /retrospective|milestone|behind\s+the\s+scenes|making\s+of\s+(an\s+episode|two\s+series)|ask\s+me\s+anything|\bama\b/i,
    canonical: 'Retrospectives, Milestones & Behind the Scenes',
    category: 'non-fiction',
  },
  {
    pattern: /nature\s+talks\s+back|bernie\s+the\s+butterfly|spring\s+awakening\s+butterfly/i,
    canonical: 'Nature Talks Back (Bernie the Butterfly)',
    category: 'non-fiction',
  },
  {
    pattern: /live\s+show/i,
    canonical: 'Live Shows',
    category: 'non-fiction',
  },
  {
    pattern:
      /trending(?:\s+(?:tea|transcript))?\s+tuesdays?|trendmo\s+tuesday|trending\s+tales\s+rarely\s+told|bore\s+to\s+win|carole\s+king/i,
    canonical: 'Trending Tuesday',
    category: 'non-fiction',
  },
  {
    pattern:
      /holiday|christmas|thanksgiving|x-mas|hannukah|new\s+year|autumnal|state\s+fair|dickens\s+fair|great\s+pumpkin|halloween|may\s+the\s+fourth/i,
    canonical: 'Seasonal, Holiday & State Fair Specials',
    category: 'non-fiction',
  },
];

const SECONDARY_TAG_PATTERNS = [
  /from\s+the\s+vault/i,
  /patreon\s+exclusive/i,
  /swm\+\s+sneak\s+peek/i,
  /on\s+location/i,
  /crossover/i,
  /listener\s+fav/i,
  /autumnal/i,
  /holiday/i,
  /personal\s+story/i,
  /boredom\s+institute/i,
  /guided\s+meditation/i,
  /carole\s+king/i,
];

export function formatEpisodeOrderLabel(
  episodeOrder: number | null,
  episodeOrderEnd?: number | null
): string | null {
  if (episodeOrder === null) return null;
  if (episodeOrderEnd && episodeOrderEnd > episodeOrder) {
    return `Ep ${episodeOrder}–${episodeOrderEnd}`;
  }
  return `Ep ${episodeOrder}`;
}

function parseGenericEpisodeOrder(title: string): {
  episodeOrder: number | null;
  episodeOrderEnd: number | null;
} {
  if (/\bmaking\s+of\b/i.test(title)) {
    return { episodeOrder: null, episodeOrderEnd: null };
  }
  const sxe = title.match(
    /\b(?:S\d+|C\d+)\s*(?:\/\s*(?:S\d+|C\d+))?\s*[-/]?\s*(?:E|Ep\.?)\s*(\d+)(?:\s*(?:\/|&|and|-|–)\s*(?:E|Ep\.?)?\s*(\d+))?/i
  );
  if (sxe) {
    const start = Number(sxe[1]);
    const endRaw = sxe[2] ? Number(sxe[2]) : null;
    const end = endRaw && endRaw > start && endRaw <= start + 15 ? endRaw : null;
    return { episodeOrder: start, episodeOrderEnd: end };
  }
  const epMatch = title.match(
    /\b(?:Episodes?|Ep\.?|Chapter|Part|Pt\.?|Frank|Pickwick)\s*#?(\d+)(?:\s*(?:\/|&|and|-|–)\s*(\d+))?\b/i
  );
  if (epMatch) {
    const start = Number(epMatch[1]);
    const endRaw = epMatch[2] ? Number(epMatch[2]) : null;
    const end = endRaw && endRaw > start && endRaw <= start + 15 ? endRaw : null;
    return { episodeOrder: start, episodeOrderEnd: end };
  }
  const bareEMatch = title.match(
    /\b(?:Finale\s+)?E(\d{1,2})(?:\s*(?:\/|&|and|-|–)\s*E?(\d{1,2}))?\b/i
  );
  if (bareEMatch) {
    const start = Number(bareEMatch[1]);
    const endRaw = bareEMatch[2] ? Number(bareEMatch[2]) : null;
    const end = endRaw && endRaw > start && endRaw <= start + 15 ? endRaw : null;
    return { episodeOrder: start, episodeOrderEnd: end };
  }
  const trailingSeriesNumMatch = title.match(
    /\b(?:Make Great Pets|Spice Friends|Journey Into The Land of Tomorrow(?:\s+Review)?|Otter Things|Tales of Lady Witchbeard|Lady Witchbeard|Get Besos in the Sky P\.?I\.?|Stan Chronicles)\s+(\d{1,2})\b/i
  );
  if (trailingSeriesNumMatch) {
    return { episodeOrder: Number(trailingSeriesNumMatch[1]), episodeOrderEnd: null };
  }
  const hashMatch = title.match(/#(\d+)\b/);
  if (hashMatch) return { episodeOrder: Number(hashMatch[1]), episodeOrderEnd: null };
  return { episodeOrder: null, episodeOrderEnd: null };
}

const EPISODIC_SERIES = new Set([
  'Star Trek',
  'Sleeping With Doctor Who',
  'Great British Bake Off to Sleep',
  'The Good Place to Sleep',
  'Game of Thrones Drones',
  'The Mandaborian',
  'Dreaming of Newhart',
  'Lulling With Lasso',
  'Breaking Bad (Metastasnooze)',
  'A Succession of Restful Developments',
  'The Guild Webseries Watch',
  'Nuns in Space / The Stan Chronicles',
  'Big Farm in the Sky P.I.',
  'Get Besos in the Sky P.I.',
  'Get Besos',
  'Content Multiplex',
  'Otter Things',
  'Journey Into the World of Friends',
  'Tales of Lady Witchbeard',
  'Journey Into the Land of Tomorrow',
  'Make Great Pets',
  'Spice Friends',
  'The Adventures of Dr. Triangle & Isosceles',
  'Nothing Works, Everything Happens',
  'Checking Into Boredom',
  'Happiest Holiday Shop',
  'The Great Holiday Cookie Adventure',
  'Frankenstein',
  'The Pickwick Papers',
  'A Christmas Carol',
  'Alba Salix (Table Read)',
  'Posty Total Request',
  'Posty Special Editions',
]);

export function extractHierarchyMeta(
  cleanTitle: string,
  series: string,
  episodeNumber: string | null,
  vaultNumber?: string | null
): {
  subSeries: string | null;
  subSeriesOrder: number | null;
  season: string | null;
  seasonOrder: number | null;
  episodeOrder: number | null;
  episodeOrderEnd: number | null;
} {
  const epNum = episodeNumber ? parseInt(episodeNumber, 10) : null;
  let subSeries: string | null = null;
  let subSeriesOrder: number | null = null;
  let season: string | null = null;
  let seasonOrder: number | null = null;
  const allowEpisodeOrder = EPISODIC_SERIES.has(series);
  const parsedGeneric = allowEpisodeOrder
    ? parseGenericEpisodeOrder(cleanTitle)
    : { episodeOrder: null, episodeOrderEnd: null };
  let episodeOrder: number | null = parsedGeneric.episodeOrder;
  let episodeOrderEnd: number | null = parsedGeneric.episodeOrderEnd;

  // Never let "From the Vault #NNN" or "Listener Fav #NNN" become episodeOrder for non-Breaking-Bad / non-Posty series
  if (
    episodeOrder !== null &&
    episodeOrder > 30 &&
    series !== 'Breaking Bad (Metastasnooze)' &&
    !series.startsWith('Posty')
  ) {
    episodeOrder = null;
    episodeOrderEnd = null;
  }

  if (series === 'Star Trek') {
    if (/discovery/i.test(cleanTitle)) {
      subSeries = 'Discovery';
      subSeriesOrder = 2;
      season = 'Season 1';
      seasonOrder = 1;
      if (/context\s+for\s+kings/i.test(cleanTitle)) episodeOrder = 3;
      else if (/doves\s+and\s+lambs/i.test(cleanTitle)) episodeOrder = 4;
      else if (/choose\s+your\s+pun/i.test(cleanTitle)) episodeOrder = 5;
    } else if (/grapes\s+of\s+khan/i.test(cleanTitle)) {
      subSeries = 'The Wrath of Khan';
      subSeriesOrder = 3;
      const pt = cleanTitle.match(/part\s*(\d+)/i);
      if (pt) episodeOrder = Number(pt[1]);
    } else if (/deep\s+space\s+nine/i.test(cleanTitle)) {
      subSeries = 'Deep Space Nine';
      subSeriesOrder = 4;
      season = 'Season 6';
      seasonOrder = 6;
      episodeOrder = 18;
    } else if (/voyager/i.test(cleanTitle)) {
      subSeries = 'Voyager';
      subSeriesOrder = 5;
      season = 'Season 7';
      seasonOrder = 7;
      episodeOrder = 20;
    } else if (/\bTOS\b/i.test(cleanTitle)) {
      subSeries = 'The Original Series';
      subSeriesOrder = 6;
      season = 'Season 2';
      seasonOrder = 2;
      episodeOrder = 24;
    } else {
      subSeries = 'The Next Generation';
      subSeriesOrder = 1;
      if (epNum === 557 && /elementary,?\s*dear\s+data/i.test(cleanTitle)) {
        // RSS title erroneously says S6 E15; Elementary, Dear Data is TNG S2 E3
        seasonOrder = 2;
        season = 'Season 2';
        episodeOrder = 3;
      } else {
        const m = cleanTitle.match(/\bS(\d+)\s*(?:E|Ep\.?)\s*(\d+)/i);
        if (m) {
          seasonOrder = Number(m[1]);
          season = `Season ${seasonOrder}`;
          episodeOrder = Number(m[2]);
        } else if (/encounter\s+at\s+farpoint/i.test(cleanTitle)) {
          seasonOrder = 1;
          season = 'Season 1';
          episodeOrder = 1;
        } else if (/imaginary\s+friend/i.test(cleanTitle)) {
          seasonOrder = 5;
          season = 'Season 5';
          episodeOrder = 22;
        } else if (/the\s+game/i.test(cleanTitle)) {
          seasonOrder = 5;
          season = 'Season 5';
          episodeOrder = 6;
        } else if (/tapestry/i.test(cleanTitle)) {
          seasonOrder = 6;
          season = 'Season 6';
          episodeOrder = 15;
        } else if (/the\s+royale/i.test(cleanTitle)) {
          seasonOrder = 2;
          season = 'Season 2';
          episodeOrder = 12;
        } else if (/\bjustice\b/i.test(cleanTitle)) {
          seasonOrder = 1;
          season = 'Season 1';
          episodeOrder = 8;
        } else if (/big\s+goodbye/i.test(cleanTitle)) {
          seasonOrder = 1;
          season = 'Season 1';
          episodeOrder = 12;
        }
      }
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Sleeping With Doctor Who') {
    const m = cleanTitle.match(/\bS(\d+)\s*(?:E|Ep\.?)?\s*(\d+)/i);
    if (m) {
      const sNum = Number(m[1]);
      let eNum = Number(m[2]);
      if (sNum === 2 && eNum === 35 && /girl\s+in\s+the\s+franceplace/i.test(cleanTitle)) {
        eNum = 5;
      }
      if (sNum >= 4) {
        season = 'Series 4 & Specials';
        seasonOrder = 4;
      } else {
        season = `Series ${sNum}`;
        seasonOrder = sNum;
      }
      episodeOrder = eNum;
    } else if (/daleks\s+take\s+manhattan/i.test(cleanTitle)) {
      season = 'Series 3';
      seasonOrder = 3;
      episodeOrder = 4;
    } else {
      const drNum = epNum ?? (vaultNumber ? parseInt(vaultNumber, 10) : null);
      if (drNum !== null && drNum >= 620 && drNum <= 670) {
        season = 'Series 1';
        seasonOrder = 1;
      }
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Great British Bake Off to Sleep') {
    if (/gbbo\s+facts/i.test(cleanTitle)) {
      season = 'Bonus & Facts';
      seasonOrder = 98;
    } else if (/holiday/i.test(cleanTitle)) {
      season = 'Holiday Specials';
      seasonOrder = 99;
    } else {
      const cMatch = cleanTitle.match(/\bC(\d+)\s*\/?\s*S(\d+)/i);
      const sMatch = cleanTitle.match(/\bS(\d+)\s*\/?\s*C(\d+)/i);
      let coll: number | null = null;
      let ser: number | null = null;
      if (cMatch) {
        coll = Number(cMatch[1]);
        ser = Number(cMatch[2]);
      } else if (sMatch) {
        ser = Number(sMatch[1]);
        coll = Number(sMatch[2]);
      }
      if (coll !== null && ser !== null) {
        season = `Collection ${coll} / Series ${ser}`;
        seasonOrder = coll;
      }
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'The Good Place to Sleep') {
    const sxe = cleanTitle.match(
      /\bS(\d+)\s*(?:E|Ep\.?)\s*(\d+)(?:\s*(?:\/|&|and|-|–)\s*(\d+))?/i
    );
    const sOnly = cleanTitle.match(/\b(?:S|Season\s*)(\d+)\b/i);
    if (sxe) {
      seasonOrder = Number(sxe[1]);
      season = `Season ${seasonOrder}`;
      episodeOrder = Number(sxe[2]);
      if (sxe[3] && Number(sxe[3]) > episodeOrder) {
        episodeOrderEnd = Number(sxe[3]);
      }
      if (seasonOrder === 3 && /worst\s+possible\s+use\s+of\s+free\s+will/i.test(cleanTitle)) {
        episodeOrder = 8;
      }
    } else if (sOnly) {
      seasonOrder = Number(sOnly[1]);
      season = `Season ${seasonOrder}`;
      if (/finale/i.test(cleanTitle)) episodeOrder = 13;
    } else if (epNum !== null && epNum >= 670 && epNum <= 695) {
      seasonOrder = 1;
      season = 'Season 1';
    } else if (epNum !== null && epNum >= 705 && epNum <= 745) {
      seasonOrder = 3;
      season = 'Season 3';
    } else if (epNum !== null && epNum >= 810 && epNum <= 870) {
      seasonOrder = 4;
      season = 'Season 4';
    }

    if (episodeOrder === null) {
      const pairMatch = cleanTitle.match(/(?:Episodes?|Ep\.?|\s)(\d{1,2})\s*(?:\/|&|and)\s*(\d{1,2})\b/i);
      if (pairMatch) {
        const start = Number(pairMatch[1]);
        const end = Number(pairMatch[2]);
        if (start >= 1 && start <= 15) {
          episodeOrder = start;
          if (end > start && end <= start + 4) episodeOrderEnd = end;
        }
      } else if (/don'?t\s+let\s+the\s+good\s+life\s+pass\s+you\s+by/i.test(cleanTitle)) {
        episodeOrder = 9;
      } else if (/janet\(s\)/i.test(cleanTitle)) {
        episodeOrder = 10;
      } else if (/book\s+of\s+dougs/i.test(cleanTitle)) {
        episodeOrder = 11;
      } else if (/chidi\s+sees\s+the\s+time\s+knife/i.test(cleanTitle)) {
        episodeOrder = 12;
      } else if (/you'?ve\s+changed\s+man/i.test(cleanTitle)) {
        episodeOrder = 10;
      }
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Game of Thrones Drones') {
    const m = cleanTitle.match(/\b(?:S|Season\s*)([678])\s*(?:E(\d+))?/i);
    if (m) {
      seasonOrder = Number(m[1]);
      season = `Season ${seasonOrder}`;
      if (m[2]) episodeOrder = Number(m[2]);
      else if (/opener/i.test(cleanTitle)) episodeOrder = 1;
      else if (/unpacking|recap/i.test(cleanTitle)) episodeOrder = null;
    } else if (/stormborn/i.test(cleanTitle)) {
      seasonOrder = 7;
      season = 'Season 7';
      episodeOrder = 2;
    } else if (epNum !== null && epNum >= 380 && epNum <= 400) {
      seasonOrder = 6;
      season = 'Season 6';
      if (/home/i.test(cleanTitle)) episodeOrder = 2;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'The Mandaborian') {
    const s3 = cleanTitle.match(/\bS3\s*E(\d+)/i);
    const s2 = cleanTitle.match(/\bS2\s*E(\d+)/i);
    const chap = cleanTitle.match(/Chapter\s*(\d+)/i);
    if (s3) {
      seasonOrder = 3;
      season = 'Season 3';
      episodeOrder = Number(s3[1]);
    } else if (s2) {
      seasonOrder = 2;
      season = 'Season 2';
      episodeOrder = Number(s2[1]);
    } else if (chap) {
      const ch = Number(chap[1]);
      if (ch >= 17) {
        seasonOrder = 3;
        season = 'Season 3';
        episodeOrder = ch - 16;
      } else if (ch >= 9) {
        seasonOrder = 2;
        season = 'Season 2';
        episodeOrder = ch - 8;
      } else {
        seasonOrder = 1;
        season = 'Season 1';
        episodeOrder = ch;
      }
    } else {
      seasonOrder = 1;
      season = 'Season 1';
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Dreaming of Newhart') {
    const m = cleanTitle.match(/\bS(\d+)\s*E(\d+)/i);
    if (m) {
      seasonOrder = Number(m[1]);
      season = `Season ${seasonOrder}`;
      episodeOrder = Number(m[2]);
    } else if (/in\s+the\s+beginning/i.test(cleanTitle)) {
      seasonOrder = 1;
      season = 'Season 1';
      episodeOrder = 1;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Lulling With Lasso') {
    const m = cleanTitle.match(/\bS(\d+)\s*E(\d+)/i);
    if (m) {
      seasonOrder = Number(m[1]);
      season = `Season ${seasonOrder}`;
      episodeOrder = Number(m[2]);
    } else if (/lulling\s+with\s+lasso\s+4\b/i.test(cleanTitle)) {
      seasonOrder = 1;
      season = 'Season 1';
      episodeOrder = 4;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Nuns in Space / The Stan Chronicles') {
    if (/\b(?:S3|Season\s*3)(?=\b|E|\d)/i.test(cleanTitle)) {
      season = 'Season 3: Nuns in Space';
      seasonOrder = 3;
      if (/season\s*3\s*e1\b/i.test(cleanTitle)) episodeOrder = 1;
    } else if (/\bS2(?=\b|E|\d)|stan\s+chronicles/i.test(cleanTitle)) {
      season = 'Season 2: The Stan Chronicles';
      seasonOrder = 2;
      const stanNum = cleanTitle.match(/stan\s+chronicles\s+(\d+)/i);
      if (stanNum) episodeOrder = Number(stanNum[1]);
    } else {
      season = 'Season 1: Nuns in Space';
      seasonOrder = 1;
      if (/pilot/i.test(cleanTitle)) episodeOrder = 1;
      else if (/review/i.test(cleanTitle)) episodeOrder = null;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Get Besos') {
    if (/\bS4(?=\b|E|\d)/i.test(cleanTitle)) {
      season = 'Season 4';
      seasonOrder = 4;
    } else if (/\b(?:S3(?=\b|E|\d)|Season\s*3)/i.test(cleanTitle)) {
      season = 'Season 3';
      seasonOrder = 3;
      if (/finale/i.test(cleanTitle) && episodeOrder === null) episodeOrder = 12;
    } else if (
      /\b(?:S2(?=\b|E|\d)|Season\s*2)/i.test(cleanTitle) ||
      (epNum !== null && epNum >= 342 && epNum <= 410)
    ) {
      season = 'Season 2';
      seasonOrder = 2;
      if (/opener/i.test(cleanTitle) && episodeOrder === null) episodeOrder = 1;
      else if (/finale/i.test(cleanTitle) && episodeOrder === null) episodeOrder = 23;
    } else {
      season = 'Season 1';
      seasonOrder = 1;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Breaking Bad (Metastasnooze)') {
    if (episodeOrder === null) {
      if (epNum === 349) episodeOrder = 34;
      else if (epNum === 352) episodeOrder = 35;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Journey Into the World of Friends') {
    if (episodeOrder === null && epNum === 1201) {
      episodeOrder = 6;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'The Guild Webseries Watch') {
    if (epNum === 1272) {
      episodeOrder = 1;
      episodeOrderEnd = null;
    } else if (epNum === 1276) {
      episodeOrder = 2;
      episodeOrderEnd = null;
    } else if (epNum === 1280) {
      episodeOrder = 3;
      episodeOrderEnd = null;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Big Farm in the Sky P.I.') {
    if (/\b(?:S2|Season\s*2)\b/i.test(cleanTitle) || (epNum !== null && epNum >= 740)) {
      season = 'Season 2';
      seasonOrder = 2;
      if (/season\s+2$/i.test(cleanTitle)) episodeOrder = 1;
      else if (/magic\s+masquerade/i.test(cleanTitle)) episodeOrder = 6;
    } else {
      season = 'Season 1';
      seasonOrder = 1;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Alba Salix (Table Read)') {
    const m = cleanTitle.match(/\bS(\d+)\s*E(\d+)/i);
    if (m) {
      seasonOrder = Number(m[1]);
      season = `Season ${seasonOrder}`;
      episodeOrder = Number(m[2]);
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Tale of the Tape, Watchalongs & Silent Films') {
    if (/silent\s+films|buster\s+keaton/i.test(cleanTitle)) {
      subSeries = 'Silent Films Sleepers';
      subSeriesOrder = 2;
    } else if (/watchalong/i.test(cleanTitle)) {
      subSeries = 'Watchalongs';
      subSeriesOrder = 3;
    } else {
      subSeries = 'Tale of the Tape';
      subSeriesOrder = 1;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Theme Parks & Parades With Ray') {
    if (/parade/i.test(cleanTitle)) {
      subSeries = 'Parades';
      subSeriesOrder = 2;
    } else {
      subSeries = 'Theme Parks & Rides With Ray';
      subSeriesOrder = 1;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Real Time (Recipes, Builds & Shopping)') {
    if (/brick\s+builder/i.test(cleanTitle)) {
      subSeries = 'Brick Builder';
      subSeriesOrder = 2;
    } else {
      subSeries = 'Real Time';
      subSeriesOrder = 1;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Posty Special Editions') {
    if (/super\s+deluxe|voiced\s+special\s+edition|welcome\s+to\s+scooterville/i.test(cleanTitle)) {
      subSeries = 'Super Deluxe';
      subSeriesOrder = 1;
    } else {
      subSeries = 'Classic';
      subSeriesOrder = 2;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'On Location, Walk With Me & Scoots on a Balcony') {
    if (/(?:walk|hike)\s+(?:with\s+me|in\s+)/i.test(cleanTitle)) {
      subSeries = 'Walk & Hike With Me';
      subSeriesOrder = 1;
    } else if (/balcony|with\s+a\s+view/i.test(cleanTitle)) {
      subSeries = 'Scoots on a Balcony';
      subSeriesOrder = 2;
    } else {
      subSeries = 'On Location';
      subSeriesOrder = 3;
    }
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'The Adventures of Dr. Triangle & Isosceles' && episodeOrder === null) {
    if (/bop-?it\s+in\s+bellowsville/i.test(cleanTitle)) episodeOrder = 4;
    else if (/steam\s+gal/i.test(cleanTitle)) episodeOrder = 8;
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'The Great Holiday Cookie Adventure' && episodeOrder === null && epNum === 829) {
    episodeOrder = 1;
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Happiest Holiday Shop' && episodeOrder === null && epNum === 731) {
    episodeOrder = 4;
    return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  return { subSeries, subSeriesOrder, season, seasonOrder, episodeOrder, episodeOrderEnd };
}

function unwrapSurroundingQuotes(text: string): string {
  const t = text.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('“') && t.endsWith('”'))) {
    const inner = t.slice(1, -1).trim();
    if (inner && !inner.includes('"')) return inner;
  }
  return t;
}

const REDUNDANT_SEGMENT_PATTERNS: RegExp[] = [
  /^(?:from\s+the\s+vault|vault|special\s+release\s+from\s+the\s+swm\+\s+vault)\b/i,
  /^(?:sleep\s+with\s+me\s*#?\d*|(?:valentine[’']s\s+day\s+|holiday\s+)?listener\s+fav(?:orite)?(?:\s*#?\d+)?|holiday\s+fav(?:orite)?)/i,
  /^(?:patreon\s+exclusive|swm\+\s*(?:sneak\s+peek|exclusive|bonus)|sleep\s+with\s+me\s*(?:plus|\+)?\s*(?:sneak\s+peek)?|subscriber\s+summer.*|behind\s+the\s+scenes\b.*|extended\s+bonus\s+version|with\s+bonus\s+intro!?|bonus\s+fav.*|bonus\s+show\b.*|extras?)$/i,
  /^(?:trending\s+tuesdays?|trending\s+tales(?:\s+rarely\s+told)?|personal\s+story|boredom\s+institute(?:\s+seminar)?|bore\s+to\s+win|guided\s+meditation|holiday|autumnal|breaking\s+bad)\b/i,
  /^(?:sleep(?:in[’']?|ing)?\s+(?:with|to)|sleepy|snore|snooz(?:e|ing)\s+to)\s+(?:star\s+)?trek\b/i,
  /^(?:sleep(?:in[’']?|ing)?\s+(?:with|to)|snore|snooz(?:e|ing)\s+to)\s+(?:star\s+trek\s+)?(?:tng|discovery|voyager|deep\s+space\s+nine|tos|do?c(?:tor)?\s*who)\b/i,
  /^(?:star\s+trek\b|doctor\s+who\b|tng(?:\s+s\d+.*)?$)/i,
  /^great\s+british\s+bak(?:e|ing)(?:\s+you)?\s+off/i,
  /^(?:the\s+)?good\s+place(?:\s+to\s+sleep)?\b/i,
  /^(?:mand[ao]?borian|mandalorian)\b/i,
  /^game\s+of\s+(?:thrones\s+)?drones\b/i,
  /^dreaming\s+of\s+newhart\b/i,
  /^lulling\s+with\s+lasso\b/i,
  /^m[ae]?s?t?as(?:t?as)?(?:nooze|is)\b/i,
  /^a\s+succ?ess?ion\s+of\s+restful\s+developments\b/i,
  /^(?:the\s+)?guild\s+web\s*series\s+watch\b/i,
  /^nuns\s+in\s+space|^the\s+stan\s+chronicles|^stan\s+chronicles/i,
  /^big\s+farm(?:\s+in\s+the\s+sky)?(?:\s*p\.?i\.?)?(?:\s+s\d+.*)?$/i,
  /^get\s+besos(?:\s+in\s+the\s+sky(?:\s*p\.?i\.?)?)?/i,
  /^read\s+with\s+me\b|^pickwick\s+\d+|^frank\s+\d+/i,
  /^(?:girl\s+from\s+the\s+themepark|(?:content\s+)?mu(?:lt|tl)iplex(?:\s+ep)?|otter\s+things|journey\s+into\s+the\s+(?:world\s+of\s+friends|land\s+of\s+tomorrow)|(?:tales\s+of\s+)?lady\s+witchbeard|make\s+great\s+pets|after\s+the\s+glass\s+slipper|spice\s+friends|as\s+the\s+north\s+pole\s+turns|nothing\s+works,?\s+everything\s+happens|checking\s+into\s+boredom|happiest\s+holi?day\s+shop|(?:the\s+)?great\s+holiday\s+cookie\s+adventure|superdull(?:\s+stories)?)/i,
  /^(?:the\s+)?adventures\s+(?:of\s+)?(?:dr\.?\s*triangle|isoc?e?l?c?e?s)/i,
  /^(?:tale\s+of\s+(?:the\s+)?tape|silent\s+films?\s+sleepers|watchalong|on\s+location|on\s+a\s+balcony|walk\s+with\s+me|scoots\s+on\s+a\s+balcony|scoots\s+with\s+a\s+view|brick\s+builder|rides\s+with\s+ray|ray|real\s*time(?:\s+recip(?:e|ie)s?)?|catalogs?|tj\s+fearless\s+flyer|(?:bored\s+game\s+|magic\s+)?unboxing|(?:recap\s+bonus\s+for\s+)?bore\s*friends|bore\s*besties|(?:#\d+!*\s*)?posty[’']?s?\s+(?:voiced\s+)?(?:special\s+)?(?:editions?|super\s*deluxe|deluxe|total\s+request)|super\s*deluxe(?:\s+(?:edition|version))?\s*#?\d*)(?:\b.*)?$/i,
  /^(?:s\d+\s*e\d+(?:\s*[-–&/]\s*(?:s\d+\s*)?e?\d+)?|s\d+\s+series\s+review|season\s+\d+(?:\s+(?:e\d+|series\s+review|recap))?|ep\.?\s*\d+|episode\s+\d+)$/i,
  /^(?:nature\s+talks\s+back(?:\s+via\s+bernie\s+the\s+butterfly)?|bernie\s+(?:the\s+butterfly|nature\s+talks\s+back))$/i,
  /^alba\s+salix/i,
  /^(?:anniversary\s+)?milestone$/i,
  /^may\s+the\s+fourth(?:\s+be\s+with\s+you)?$/i,
  /^crossover$/i,
];

function isRedundantSegment(seg: string, index = 1, series?: string): boolean {
  const trimmed = seg.replace(/[()]/g, '').trim();
  if (!trimmed) return true;
  if (
    index === 0 &&
    (series === 'Posty Special Editions' || series === 'Bonus Specials')
  ) {
    if (
      /^(?:(?:#\d+!*\s*)?posty[’']?s?\s+(?:voiced\s+)?(?:special\s+)?(?:editions?|super\s*deluxe|deluxe|total\s+request)|super\s*deluxe(?:\s+(?:edition|version))?\s*#?\d*)$/i.test(
        trimmed
      )
    ) {
      return true;
    }
    return false;
  }
  if (series === 'All Intros Compilations' && index > 0 && /all\s+intros?/i.test(trimmed)) {
    return true;
  }
  return REDUNDANT_SEGMENT_PATTERNS.some((re) => re.test(trimmed));
}

function stripInlineSeriesTail(primary: string): string {
  let s = primary.trim();

  // Strip leading Vault / Throwback / Listener Favorite / Posty / Series prefixes
  s = s.replace(
    /^from\s+the\s+vault\s*(?:#?\d+)?\s*[-–—:]\s*(?:\d{2,4}\s*[-–—:]\s*)?/i,
    ''
  );
  s = s.replace(
    /^(?:(?:yet\s+another\s+)?lookback\s+classic|classic\s+comeback|(?:valentine[’']s\s+day\s+)?listener\s+fav(?:orite)?s?)(?:\s+from\s+#?\d+)?(?:\s*[-–—:]\s*|\s+(?=[A-Z]))/i,
    ''
  );
  s = s.replace(
    /^posty\s+voiced(?:\s*[-–—!]\s*|\s+)(?:(?:early\s+release|special\s+edition|super\s*deluxe|deluxe)(?:\s+(?:version|edition))?(?:\s+of)?\s*[-–—:]?\s*)*/i,
    ''
  );
  s = s.replace(/^posty\s+(?:super\s*deluxe|special\s+edition)\s*[-–—:]\s*/i, '');
  s = s.replace(
    /^(?:dreaming\s+of\s+newhart|lulling\s+with\s+lasso|get\s+besos|great\s+british\s+bak(?:e|ing)(?:\s+you)?\s+off(?:\s+to\s+sleep)?)\s*[-–—:]\s*/i,
    ''
  );

  // Strip trailing parentheticals and inline series/episode boilerplate
  s = s.replace(
    /\s*\(\s*(?:story\s+only|from\s+the\s+vault\s*#?\d*|vault\s*#?\d*|patreon\s+exclusive|swm\+[^)]*)\s*\)\s*$/i,
    ''
  );
  s = s.replace(
    /\s*[-–—]\s*(?:sleep(?:in[’']?|ing)?\s+with\s+.*|sleepy\s+star\s+trek.*|snore\s+trek.*|star\s+trek.*|good\s+place.*|great\s+british\s+bak.*|mand[ao]?borian.*|otter\s+things.*|journey\s+into\s+.*|get\s+besos.*|big\s+farm.*|nuns\s+in\s+space.*|stan\s+chronicles.*|sleeping\s+with\s+doctor\s+who.*|posty\s+(?:voiced\s+)?(?:special|super).*|posty$|patreon\s+exclusive|swm\+\s*(?:bonus|exclusive|sneak\s+peek)|listener\s+fav(?:orite)?(?:\s+from\s+the\s+archives)?(?:\s*#?\d+)?|throwback\s+to\s+episode\s+\d+|bonus\s+show\s*#?\d+|all\s+intros(?:\s+[\d\s\-–]+)?|happiest\s+holiday\s+shop\s+ep\.?\s*\d+|game\s+of\s+thrones\s+drones|tj\s+fearless\s+flyer(?:\s+from\s+the\s+vault\s*#?\d+)?)\s*$/i,
    ''
  );
  s = s.replace(/\s+bored\s+game\s+unboxing\s*$/i, '');
  s = s.replace(/\s+TNG\s*$/, '');
  s = s.replace(
    /\s*[-–—]?\s*(?:posty\s+voiced\s+)?(?:special\s+edition\s*[-–—]?\s*)?(?:super\s*deluxe(?:\s+version)?|special\s+edition)(?:\s*#?\d+)?\s*$/i,
    ''
  );
  s = s.replace(
    /\s*[-–—]?\s*(?:from\s+the\s+vault\s*#?\d+|listener\s+fav(?:orite)?\s*(?:from\s+the\s+archives\s*)?#?\d+|#?\d+\s+listener\s+fav(?:orite)?(?:\s+from\s+the\s+archives)?)\s*$/i,
    ''
  );
  s = s.replace(/\s*[-–—]?\s*m[ae]?s?t?as(?:t?as)?(?:nooze|is)(?:\s*#?\d+)?\s*$/i, '');
  s = s.replace(/\s+from\s+episode\s+\d+\s*$/i, '');

  // Strip inline season/episode codes (e.g. TNG S5 E5, C6/S9 E1, C6S9 E1, S9/C6 E10)
  s = s.replace(/\s+TNG\s+S\d+\s*E\d+\s+/gi, ' — ');
  s = s.replace(/\s+(?:C\d+\/?S\d+|S\d+\/C\d+)\s*E\d+\b/gi, '');
  s = s.replace(/\s+S\d+\s*(?:E|Ep\.?)\s*\d+\s*$/i, '');
  s = s.replace(/^(.{3,}?)\s+(?:Ep\.?\s*\d+|E\d+)\s*$/i, '$1');
  s = s.replace(/^(.{3,}?)\s+#\d+\s*$/i, (full, before: string) => {
    if (/don\s+dankle|review$/i.test(before)) return full;
    return before;
  });

  s = s.replace(/\s*[-–—:]\s*$/, '').replace(/\s{2,}/g, ' ').trim();
  return unwrapSurroundingQuotes(s);
}

export function cleanDisplayTitle(
  rawTitle: string,
  meta: {
    episodeNumber: string | null;
    episodeOrder: number | null;
    episodeOrderEnd?: number | null;
    series?: string;
  }
): string {
  let text = stripStoryPrefix(rawTitle);

  // Strip leading podcast episode number ("1493 - ", "711 - ", "831- ")
  if (meta.episodeNumber) {
    const escaped = meta.episodeNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`^${escaped}\\s*(?:[-–—:|]\\s*|\\s+)`, 'i'), '').trim();
  }

  // Strip "(from the Vault #NNN)" before splitting pipes
  text = text.replace(/\(\s*(?:from\s+the\s+vault|vault)\s*#?\d*\s*\)/gi, '').trim();

  // For All-Night Marathons, the referenced series/volume (e.g. "Sleep With TNG - All Night Vol. 2",
  // "All Night Frank Vol 1 - Letters and Chapters 1 - 9") IS the title—do not strip series names.
  if (meta.series === 'All-Night Marathons') {
    const cleaned = text.replace(/\s{2,}/g, ' ').trim();
    return unwrapSurroundingQuotes(cleaned) || rawTitle.trim();
  }

  const segments = text
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) return rawTitle.trim();

  const kept: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const rawSeg = segments[i];
    if (isRedundantSegment(rawSeg, i, meta.series)) continue;
    const segCleaned = stripInlineSeriesTail(rawSeg);
    if (!segCleaned || isRedundantSegment(segCleaned, i, meta.series)) continue;
    kept.push(segCleaned);
  }

  if (kept.length > 0) {
    const result = kept.join(' — ').trim();
    if (
      /^(?:the\s+)?good\s+place(?:\s+to\s+sleep)?\s+(?:episodes?\s*)?\d+\s*(?:\/|&|and)\s*\d+$/i.test(
        result
      )
    ) {
      if (
        meta.episodeOrder !== null &&
        meta.episodeOrderEnd &&
        meta.episodeOrderEnd > meta.episodeOrder
      ) {
        return `Episodes ${meta.episodeOrder}–${meta.episodeOrderEnd}`;
      }
    }
    if (result.length >= 2) return result;
  }

  if (meta.series === 'The Guild Webseries Watch' && /S1E7\s*-\s*S2E5/i.test(text)) {
    return 'S1 E7 – S2 E5';
  }

  // Fallback when all segments were series/episode boilerplate
  if (meta.episodeOrder !== null) {
    if (/frank\s+\d+/i.test(text)) return `Frankenstein Part ${meta.episodeOrder}`;
    if (/pickwick\s+\d+/i.test(text)) return `Pickwick Part ${meta.episodeOrder}`;
    if (meta.episodeOrderEnd && meta.episodeOrderEnd > meta.episodeOrder) {
      return `Episodes ${meta.episodeOrder}–${meta.episodeOrderEnd}`;
    }
    return `Episode ${meta.episodeOrder}`;
  }

  return stripInlineSeriesTail(segments[0] || text) || rawTitle.trim();
}

export function classifyEpisode(
  item: Pick<RawFeedItem, 'title' | 'durationSec' | 'seriesHint'>,
  origin: 'full' | 'bonus' | 'story_exclusive' | 'all_night'
): {
  category: SeriesCategoryId;
  categoryLabel: string;
  series: string;
  subSeries: string | null;
  subSeriesOrder: number | null;
  season: string | null;
  seasonOrder: number | null;
  episodeOrder: number | null;
  episodeOrderEnd: number | null;
  displayTitle: string;
  tags: string[];
  episodeType: EpisodeType;
  episodeNumber: string | null;
  vaultNumber: string | null;
} {
  const cleanTitle = stripStoryPrefix(item.title);
  const episodeNumber = extractLeadingEpisodeNumber(cleanTitle);
  const vaultNumber = extractVaultNumber(cleanTitle);

  const isCrossPromo =
    /^you\s+might\s+also\s+like\b/i.test(cleanTitle) ||
    /^huge\s+deal\s+superlisteners\b/i.test(cleanTitle) ||
    /^superliste?n(?:er)?s\b/i.test(cleanTitle) ||
    /duerme\s+conmigo/i.test(cleanTitle) ||
    /^introducing:\s+chasing\s+sleep\b/i.test(cleanTitle) ||
    /^sleep\s+with\s+me\s+(?:podcast\s+trailer|plus\s+as\s+the\s+ultimate\s+gift)\b/i.test(cleanTitle) ||
    /sale\s+to\s+upgrade.*bore\s*(?:friends|besties)|tng\s+feed\s+has\s+now\s+launched/i.test(cleanTitle) ||
    /^(?:vote\s+now\s+on\s+the\s+future|were\s+you\s+one\s+of\s+the\s+\d+\s+superlisten|you[’']re\s+not\s+alone\s+in\s+the\s+deep|we[’']re\s+rooting\s+for\s+you|if\s+you\s+have\s+been\s+listening\s+longer|this\s+is\s+for\s+you\s+if\s+you\s+have\s+been\s+listening|let\s+one\s+person\s+know\s+about\s+the\s+show)/i.test(
      cleanTitle
    );

  const isAnnouncement =
    isCrossPromo ||
    (item.durationSec > 0 &&
      item.durationSec < 540 &&
      /welcome to sleep with me|audio news|content warning|calm updates from scoots|discount exchange|getting ads|thanks for supporting|mystery bard credits|apple friends subscription/i.test(
        cleanTitle
      )) ||
    /^content\s+warning\s+on\s+archives/i.test(cleanTitle);

  const isAllIntroTitle = /\ball[-\s]+intros?\b/i.test(cleanTitle);
  const isAllNightTitle = /\ball[-\s]+nights?\b|\ball[-\s]+nighters?\b/i.test(cleanTitle);

  let episodeType: EpisodeType =
    origin === 'bonus'
      ? 'bonus'
      : origin === 'story_exclusive'
      ? 'story_exclusive'
      : origin === 'all_night'
      ? 'all_night'
      : 'main';
  if (isAnnouncement) {
    episodeType = 'announcement';
  } else if (isAllNightTitle && origin !== 'story_exclusive') {
    episodeType = 'all_night';
  }

  const segments = cleanTitle
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  let series = isCrossPromo ? 'Welcome & Subscription Notices' : '';
  let category: SeriesCategoryId = isCrossPromo ? 'feed-meta' : 'non-fiction';

  // Keep All-Night marathons & All Intro / All Nights feed compilations cleanly grouped
  // so multi-hour marathons (e.g. "Sleep With TNG - All Night Vol. 2") don't mix into sequential seasons.
  if (!series && !isAnnouncement) {
    if (isAllNightTitle) {
      series = 'All-Night Marathons';
      category = 'non-fiction';
    } else if (origin === 'all_night') {
      series = isAllIntroTitle ? 'All Intros Compilations' : 'All-Night Marathons';
      category = 'non-fiction';
    }
  }

  // Match by canonical rule priority across pipe tags (segments[1..]) so e.g. "| Holiday | Read With Me" maps to Read With Me
  if (!series) {
    for (const rule of SERIES_RULES) {
      for (let i = 1; i < segments.length; i++) {
        if (rule.pattern.test(segments[i])) {
          series = rule.canonical;
          category = rule.category;
          break;
        }
      }
      if (series) break;
    }
  }

  if (!series) {
    for (const rule of SERIES_RULES) {
      if (rule.pattern.test(cleanTitle)) {
        series = rule.canonical;
        category = rule.category;
        break;
      }
    }
  }

  if (!series) {
    if (isAnnouncement) {
      series = 'Welcome & Subscription Notices';
      category = 'feed-meta';
    } else if (/read\s+with\s+me/i.test(cleanTitle)) {
      series = 'Other Read With Me';
      category = 'read-along';
    } else if (item.seriesHint) {
      series = item.seriesHint;
      const matchedRule = SERIES_RULES.find((r) => r.canonical === item.seriesHint);
      category = matchedRule?.category ?? 'tv-film';
    } else if (origin === 'bonus') {
      series = 'Bonus Specials';
      category = 'bonus-editions';
    } else {
      series = 'Standalone Stories & Specials';
      category = 'non-fiction';
    }
  }

  const tags: string[] = [];
  if (vaultNumber) tags.push(`Vault #${vaultNumber}`);
  if (series === 'All-Night Marathons') {
    tags.push('All-Night');
  } else if (origin === 'all_night' && series === 'All Intros Compilations') {
    tags.push('All Intros');
  }
  for (const seg of segments.slice(1)) {
    for (const pat of SECONDARY_TAG_PATTERNS) {
      if (pat.test(seg)) {
        const cleanTag = seg.replace(/[()]/g, '').trim();
        if (
          cleanTag &&
          cleanTag.toLowerCase() !== series.toLowerCase() &&
          !tags.includes(cleanTag)
        ) {
          tags.push(cleanTag);
        }
      }
    }
  }

  const hierarchy = extractHierarchyMeta(cleanTitle, series, episodeNumber, vaultNumber);
  const displayTitle = cleanDisplayTitle(item.title, {
    episodeNumber,
    episodeOrder: hierarchy.episodeOrder,
    episodeOrderEnd: hierarchy.episodeOrderEnd,
    series,
  });

  return {
    category,
    categoryLabel: CATEGORY_META[category].label,
    series,
    subSeries: hierarchy.subSeries,
    subSeriesOrder: hierarchy.subSeriesOrder,
    season: hierarchy.season,
    seasonOrder: hierarchy.seasonOrder,
    episodeOrder: hierarchy.episodeOrder,
    episodeOrderEnd: hierarchy.episodeOrderEnd,
    displayTitle,
    tags: tags.slice(0, 3),
    episodeType,
    episodeNumber,
    vaultNumber,
  };
}

function toAudioCut(
  item: RawFeedItem,
  kind: 'full' | 'story',
  matchMethod?: MatchMethod
): AudioCut {
  return {
    kind,
    feed: item.feed,
    title: item.title,
    audioUrl: item.audioUrl,
    durationSec: item.durationSec,
    durationLabel: item.durationLabel,
    pubDate: item.pubDate,
    guid: item.guid,
    ...(matchMethod ? { matchMethod } : {}),
  };
}

function subSeriesOrderFor(
  series: string,
  subSeries: string | null,
  taxonomySeries?: Array<{ name: string; subSeries?: string[] }>
): number {
  if (!subSeries) return 99;
  const taxEntry = taxonomySeries?.find((s) => s.name === series);
  if (taxEntry?.subSeries) {
    const idx = taxEntry.subSeries.indexOf(subSeries);
    if (idx !== -1) return idx + 1;
  }
  if (series === 'Star Trek') {
    const orderMap: Record<string, number> = {
      'The Next Generation': 1,
      Discovery: 2,
      'The Wrath of Khan': 3,
      'Deep Space Nine': 4,
      Voyager: 5,
      'The Original Series': 6,
    };
    return orderMap[subSeries] ?? 50;
  }
  if (series === 'Tale of the Tape, Watchalongs & Silent Films') {
    const orderMap: Record<string, number> = {
      'Tale of the Tape': 1,
      'Silent Films Sleepers': 2,
      Watchalongs: 3,
    };
    return orderMap[subSeries] ?? 50;
  }
  if (series === 'Theme Parks & Parades With Ray') {
    const orderMap: Record<string, number> = {
      'Theme Parks & Rides With Ray': 1,
      Parades: 2,
    };
    return orderMap[subSeries] ?? 50;
  }
  if (series === 'Real Time (Recipes, Builds & Shopping)') {
    const orderMap: Record<string, number> = {
      'Real Time': 1,
      'Brick Builder': 2,
    };
    return orderMap[subSeries] ?? 50;
  }
  if (series === 'Posty Special Editions') {
    const orderMap: Record<string, number> = {
      'Super Deluxe': 1,
      Classic: 2,
    };
    return orderMap[subSeries] ?? 50;
  }
  return 50;
}

export function buildCatalogFromParsedFeeds(
  fullParsed: { channelArtwork: string; items: RawFeedItem[] },
  bonusParsed: { channelArtwork: string; items: RawFeedItem[] },
  storyParsed: { channelArtwork: string; items: RawFeedItem[] },
  mapping?: CatalogMappingFile | null,
  allNightParsed: { channelArtwork: string; items: RawFeedItem[] } = {
    channelArtwork: LOCAL_ARTWORK.all_night,
    items: [],
  }
): CatalogResponse {
  const mappedEpisodes = mapping?.episodes ?? {};
  const unmappedItems: UnmappedFeedItem[] = [];
  let mappedEpisodeCount = 0;

  // Secondary title/number lookup so public PRX feed items (which lack Supercast IDs)
  // still inherit curated displayTitle, series, season, and episodeOrder metadata.
  const mappedByExactNorm = new Map<string, EpisodeMappingEntry>();
  const mappedByEpNumPrim = new Map<string, EpisodeMappingEntry>();
  const mappedByUniquePrim = new Map<string, EpisodeMappingEntry | null>();
  for (const entry of Object.values(mappedEpisodes)) {
    if (entry.feed === 'story' && entry.linkedToFullId) continue;
    const rawT = entry.rawTitle || entry.displayTitle;
    const exact = normalizeExact(rawT);
    if (exact && !mappedByExactNorm.has(exact)) {
      mappedByExactNorm.set(exact, entry);
    }
    const prim = primaryTitleSegment(rawT);
    if (entry.episodeNumber && prim.length >= 4) {
      const key = `${entry.episodeNumber}::${prim}`;
      if (!mappedByEpNumPrim.has(key)) mappedByEpNumPrim.set(key, entry);
    }
    if (prim.length >= 8) {
      if (!mappedByUniquePrim.has(prim)) {
        mappedByUniquePrim.set(prim, entry);
      } else {
        const existing = mappedByUniquePrim.get(prim);
        if (existing && existing.series !== entry.series) {
          mappedByUniquePrim.set(prim, null); // ambiguous across series
        }
      }
    }
  }

  const findMappedForRaw = (
    raw: RawFeedItem
  ): { entry: EpisodeMappingEntry | undefined; matchedById: boolean } => {
    const byId = mappedEpisodes[raw.id];
    if (byId) return { entry: byId, matchedById: true };

    const exact = normalizeExact(raw.title);
    const byExactEntry = exact ? mappedByExactNorm.get(exact) : undefined;
    if (byExactEntry) return { entry: byExactEntry, matchedById: false };

    const epNum = extractLeadingEpisodeNumber(stripStoryPrefix(raw.title));
    const prim = primaryTitleSegment(raw.title);
    if (epNum && prim.length >= 4) {
      const byEpPrim = mappedByEpNumPrim.get(`${epNum}::${prim}`);
      if (byEpPrim) return { entry: byEpPrim, matchedById: false };
    }
    if (prim.length >= 8) {
      const byUnique = mappedByUniquePrim.get(prim);
      if (byUnique && (!epNum || !byUnique.episodeNumber || epNum === byUnique.episodeNumber)) {
        return { entry: byUnique, matchedById: false };
      }
    }
    return { entry: undefined, matchedById: false };
  };

  const unifiedList: UnifiedEpisode[] = [];
  const episodeById = new Map<string, UnifiedEpisode>();
  const targetItems: Array<{ episode: UnifiedEpisode; raw: RawFeedItem }> = [];

  for (const raw of [...fullParsed.items, ...bonusParsed.items, ...allNightParsed.items]) {
    const origin =
      raw.feed === 'bonus' ? 'bonus' : raw.feed === 'all_night' ? 'all_night' : 'full';
    const { entry: mapped } = findMappedForRaw(raw);
    const heuristicMeta = classifyEpisode(raw, origin);

    if (mapped) {
      mappedEpisodeCount++;
    } else {
      unmappedItems.push({
        id: raw.id,
        feed: raw.feed,
        title: raw.title,
        pubDate: raw.pubDate,
        durationSec: raw.durationSec,
        descriptionSnippet: raw.description.slice(0, 260),
      });
    }

    const category = mapped?.category ?? heuristicMeta.category;
    const categoryLabel = CATEGORY_META[category]?.label ?? heuristicMeta.categoryLabel;

    const episode: UnifiedEpisode = {
      id: raw.id,
      title: raw.title,
      displayTitle: mapped?.displayTitle || heuristicMeta.displayTitle,
      episodeNumber: mapped?.episodeNumber ?? heuristicMeta.episodeNumber,
      vaultNumber: mapped?.vaultNumber ?? heuristicMeta.vaultNumber,
      category,
      categoryLabel,
      series: mapped?.series ?? heuristicMeta.series,
      subSeries: mapped ? mapped.subSeries : heuristicMeta.subSeries,
      season: mapped ? mapped.season : heuristicMeta.season,
      seasonOrder: mapped ? mapped.seasonOrder : heuristicMeta.seasonOrder,
      episodeOrder: mapped ? mapped.episodeOrder : heuristicMeta.episodeOrder,
      episodeOrderEnd: mapped ? mapped.episodeOrderEnd ?? null : heuristicMeta.episodeOrderEnd,
      tags: heuristicMeta.tags,
      feedOrigin: origin,
      episodeType: mapped?.episodeType ?? heuristicMeta.episodeType,
      pubDate: raw.pubDate,
      timestamp: raw.timestamp,
      description: raw.description,
      artworkUrl: raw.imageUrl,
      fallbackArtwork: LOCAL_ARTWORK[raw.feed],
      fullCut: toAudioCut(raw, 'full'),
      storyCut: null,
      originalCut: null,
      mappingSource: mapped
        ? mapped.source === 'gemini'
          ? 'gemini'
          : 'mapped'
        : 'heuristic',
    };

    unifiedList.push(episode);
    episodeById.set(episode.id, episode);
    targetItems.push({ episode, raw });
  }

  const byExact = new Map<string, UnifiedEpisode>();
  const byEpNum = new Map<string, UnifiedEpisode[]>();
  const byPrimary = new Map<string, UnifiedEpisode[]>();
  const byVault = new Map<string, UnifiedEpisode[]>();

  for (const { episode } of targetItems) {
    const norm = normalizeExact(episode.title);
    if (!byExact.has(norm)) byExact.set(norm, episode);

    if (episode.episodeNumber) {
      const list = byEpNum.get(episode.episodeNumber) || [];
      list.push(episode);
      byEpNum.set(episode.episodeNumber, list);
    }

    const prim = primaryTitleSegment(episode.title);
    if (prim.length >= 4) {
      const list = byPrimary.get(prim) || [];
      list.push(episode);
      byPrimary.set(prim, list);
    }

    if (episode.vaultNumber) {
      const list = byVault.get(episode.vaultNumber) || [];
      list.push(episode);
      byVault.set(episode.vaultNumber, list);
    }
  }

  let linkedStoryCount = 0;
  let storyExclusiveCount = 0;

  for (const storyRaw of storyParsed.items) {
    const { entry: mapped, matchedById } = findMappedForRaw(storyRaw);
    let matchedTarget: UnifiedEpisode | null = null;
    let method: MatchMethod = 'standalone';

    if (mapped) {
      mappedEpisodeCount++;
      if (matchedById && mapped.linkedToFullId && episodeById.has(mapped.linkedToFullId)) {
        matchedTarget = episodeById.get(mapped.linkedToFullId)!;
        method = 'exact_title';
      }
    } else {
      unmappedItems.push({
        id: storyRaw.id,
        feed: 'story',
        title: storyRaw.title,
        pubDate: storyRaw.pubDate,
        durationSec: storyRaw.durationSec,
        descriptionSnippet: storyRaw.description.slice(0, 260),
      });
    }

    // Only skip heuristic matching if explicitly unlinked by exact Supercast ID in mapping
    const explicitlyUnlinked = matchedById && mapped && mapped.linkedToFullId === null;

    if (!matchedTarget && !explicitlyUnlinked) {
      const norm = normalizeExact(storyRaw.title);
      if (byExact.has(norm)) {
        matchedTarget = byExact.get(norm)!;
        method = 'exact_title';
      }

      if (!matchedTarget) {
        const epNum = extractLeadingEpisodeNumber(storyRaw.title);
        if (epNum && byEpNum.has(epNum)) {
          const candidates = byEpNum.get(epNum)!;
          if (candidates.length === 1) {
            matchedTarget = candidates[0];
            method = 'episode_number';
          } else {
            const stPrim = tokenize(primaryTitleSegment(storyRaw.title));
            let best: UnifiedEpisode | null = null;
            let bestScore = 0;
            for (const cand of candidates) {
              const sc = jaccardSimilarity(stPrim, tokenize(primaryTitleSegment(cand.title)));
              if (sc > bestScore) {
                bestScore = sc;
                best = cand;
              }
            }
            if (best && bestScore >= 0.35) {
              matchedTarget = best;
              method = 'episode_number';
            }
          }
        }
      }

      if (!matchedTarget) {
        const prim = primaryTitleSegment(storyRaw.title);
        if (prim.length >= 5 && byPrimary.has(prim)) {
          const storyMeta = classifyEpisode(storyRaw, 'story_exclusive');
          const storySeries = mapped?.series ?? storyMeta.series;
          const rawCandidates = byPrimary.get(prim)!;
          const candidates = rawCandidates.filter((c) => {
            if (c.series === storySeries) return true;
            // Allow unique exact primary-title match for public Bedtime Stories feed items
            if (prim.length >= 10 && rawCandidates.length === 1) return true;
            // Allow Vault/Listener Fav matches where series was unchanged or dates are within 7 days
            const days = Math.abs(c.timestamp - storyRaw.timestamp) / 86400000;
            return days <= 7 || Boolean(c.vaultNumber);
          });
          if (candidates.length === 1) {
            matchedTarget = candidates[0];
            method = 'primary_segment';
          } else if (candidates.length > 1) {
            const sorted = [...candidates].sort(
              (a, b) =>
                Math.abs(a.timestamp - storyRaw.timestamp) -
                Math.abs(b.timestamp - storyRaw.timestamp)
            );
            matchedTarget = sorted[0];
            method = 'primary_segment';
          }
        }
      }

      if (!matchedTarget) {
        const vault = extractVaultNumber(storyRaw.title);
        if (vault && byVault.has(vault)) {
          const candidates = byVault.get(vault)!;
          const stTokens = tokenize(stripStoryPrefix(storyRaw.title));
          const match = candidates.find(
            (c) => jaccardSimilarity(stTokens, tokenize(c.title)) >= 0.4
          );
          if (match) {
            matchedTarget = match;
            method = 'vault_number';
          }
        }
      }

      if (!matchedTarget && storyRaw.timestamp > 0) {
        const stTokens = tokenize(stripStoryPrefix(storyRaw.title));
        let best: UnifiedEpisode | null = null;
        let bestScore = 0;
        for (const { episode } of targetItems) {
          const days = Math.abs(episode.timestamp - storyRaw.timestamp) / 86400000;
          if (days <= 4) {
            const sc = jaccardSimilarity(stTokens, tokenize(episode.title));
            if (sc > bestScore) {
              bestScore = sc;
              best = episode;
            }
          }
        }
        if (best && bestScore >= 0.5) {
          matchedTarget = best;
          method = 'date_similarity';
        }
      }
    }

    if (matchedTarget) {
      const cut = toAudioCut(storyRaw, 'story', method);
      if (!matchedTarget.storyCut) {
        matchedTarget.storyCut = cut;
      } else {
        matchedTarget.secondaryStoryCuts = matchedTarget.secondaryStoryCuts || [];
        matchedTarget.secondaryStoryCuts.push(cut);
      }
      if (matchedTarget.episodeOrder === null) {
        const storyOrd = mapped?.episodeOrder ?? classifyEpisode(storyRaw, 'story_exclusive').episodeOrder;
        if (storyOrd !== null) {
          matchedTarget.episodeOrder = storyOrd;
          if (matchedTarget.episodeOrderEnd === null) {
            matchedTarget.episodeOrderEnd = mapped?.episodeOrderEnd ?? null;
          }
        }
      }
      linkedStoryCount++;
    } else {
      const meta = classifyEpisode(storyRaw, 'story_exclusive');
      const cleanTitle = stripStoryPrefix(storyRaw.title);
      const category = mapped?.category ?? meta.category;
      const episode: UnifiedEpisode = {
        id: storyRaw.id,
        title: cleanTitle || storyRaw.title,
        displayTitle: mapped?.displayTitle || meta.displayTitle,
        episodeNumber: mapped?.episodeNumber ?? meta.episodeNumber,
        vaultNumber: mapped?.vaultNumber ?? meta.vaultNumber,
        category,
        categoryLabel: CATEGORY_META[category]?.label ?? meta.categoryLabel,
        series: mapped?.series ?? meta.series,
        subSeries: mapped ? mapped.subSeries : meta.subSeries,
        season: mapped ? mapped.season : meta.season,
        seasonOrder: mapped ? mapped.seasonOrder : meta.seasonOrder,
        episodeOrder: mapped ? mapped.episodeOrder : meta.episodeOrder,
        episodeOrderEnd: mapped ? mapped.episodeOrderEnd ?? null : meta.episodeOrderEnd,
        tags: meta.tags,
        feedOrigin: 'story_exclusive',
        episodeType: mapped?.episodeType ?? meta.episodeType,
        pubDate: storyRaw.pubDate,
        timestamp: storyRaw.timestamp,
        description: storyRaw.description,
        artworkUrl: storyRaw.imageUrl,
        fallbackArtwork: LOCAL_ARTWORK.story,
        fullCut: null,
        storyCut: toAudioCut(storyRaw, 'story', 'standalone'),
        originalCut: null,
        mappingSource: mapped
          ? mapped.source === 'gemini'
            ? 'gemini'
            : 'mapped'
          : 'heuristic',
      };
      unifiedList.push(episode);
      episodeById.set(episode.id, episode);
      storyExclusiveCount++;
    }
  }

  // Fold Vault remasters under their original numbered episodes
  const originalsByEpNum = new Map<string, UnifiedEpisode[]>();
  for (const ep of unifiedList) {
    if (ep.episodeNumber && ep.vaultNumber === null && ep.fullCut) {
      const list = originalsByEpNum.get(ep.episodeNumber) || [];
      list.push(ep);
      originalsByEpNum.set(ep.episodeNumber, list);
    }
  }

  const mergedVaultIds = new Set<string>();
  let mergedRemasterCount = 0;

  for (const vaultEp of unifiedList) {
    if (!vaultEp.fullCut) continue;

    let match: UnifiedEpisode | undefined;
    const mappedEntry = mappedEpisodes[vaultEp.id];

    if (mappedEntry?.remasterOfId && episodeById.has(mappedEntry.remasterOfId)) {
      match = episodeById.get(mappedEntry.remasterOfId);
    } else if (vaultEp.vaultNumber && !(mappedEntry && mappedEntry.remasterOfId === null)) {
      const candidates = originalsByEpNum.get(vaultEp.vaultNumber);
      if (candidates && candidates.length > 0) {
        const vaultTokens = tokenize(stripStoryPrefix(vaultEp.title));
        match = candidates.find((orig) => {
          if (orig.series === vaultEp.series) return true;
          return jaccardSimilarity(vaultTokens, tokenize(stripStoryPrefix(orig.title))) >= 0.2;
        });
      }
    }

    if (!match || !match.fullCut || match.id === vaultEp.id) continue;

    if (!match.originalCut) {
      match.originalCut = {
        ...match.fullCut,
        kind: 'original',
        isRemaster: false,
      };
    }

    const existingRemasterTs = match.remasterInfo?.remasteredPubDate
      ? Date.parse(match.remasterInfo.remasteredPubDate) || 0
      : 0;
    const shouldPromoteFull = !match.remasterInfo || vaultEp.timestamp >= existingRemasterTs;

    if (shouldPromoteFull) {
      match.fullCut = {
        ...vaultEp.fullCut,
        kind: 'full',
        isRemaster: true,
      };
      match.remasterInfo = {
        vaultNumber: vaultEp.vaultNumber || match.episodeNumber || '',
        remasteredPubDate: vaultEp.pubDate,
        vaultTitle: vaultEp.title,
      };
    }

    if (vaultEp.storyCut) {
      if (match.storyCut) {
        match.secondaryStoryCuts = match.secondaryStoryCuts || [];
        match.secondaryStoryCuts.push(shouldPromoteFull ? match.storyCut : vaultEp.storyCut);
      }
      if (shouldPromoteFull || !match.storyCut) {
        match.storyCut = {
          ...vaultEp.storyCut,
          isRemaster: true,
        };
      }
    }

    if (vaultEp.description && vaultEp.description.length > 20) {
      match.description = vaultEp.description;
    }

    if (match.episodeOrder === null && vaultEp.episodeOrder !== null) {
      match.episodeOrder = vaultEp.episodeOrder;
      match.episodeOrderEnd = vaultEp.episodeOrderEnd;
    }
    if (match.season === null && vaultEp.season !== null) {
      match.season = vaultEp.season;
      match.seasonOrder = vaultEp.seasonOrder;
    }
    if (match.subSeries === null && vaultEp.subSeries !== null) {
      match.subSeries = vaultEp.subSeries;
    }

    const vaultTag = vaultEp.vaultNumber ? `Vault #${vaultEp.vaultNumber}` : 'Remaster';
    if (!match.tags.includes(vaultTag)) {
      match.tags = [vaultTag, ...match.tags].slice(0, 3);
    }

    mergedVaultIds.add(vaultEp.id);
    mergedRemasterCount++;
  }

  // Deduplicate identical same-episode uploads:
  // Pass 1: same series + same episodeNumber (e.g., Supercast duplicate story-only or full uploads)
  // Pass 2: cross-feed full/bonus, SWM+ Sneak Peek, and duplicate Vault uploads within the same series scope
  const dedupedIds = new Set<string>();

  const isMisfiledStoryInFull = (ep: UnifiedEpisode): boolean =>
    Boolean(ep.fullCut) && /^\(?\s*story\s*only\s*\)?/i.test(ep.title);

  const scoreEpisodeForSurvival = (ep: UnifiedEpisode): number => {
    let score = 0;
    if (ep.episodeNumber !== null) score += 120;
    if (ep.fullCut && !isMisfiledStoryInFull(ep)) score += 100;
    if (ep.feedOrigin === 'full') score += 60;
    if (ep.remasterInfo || ep.originalCut) score += 50;
    if (ep.episodeOrder !== null) score += 20;
    if (ep.storyCut) score += 15;
    if (ep.season !== null) score += 10;
    return score;
  };

  const foldClusterIntoSurvivor = (cluster: UnifiedEpisode[]) => {
    if (cluster.length < 2) return;
    cluster.sort(
      (a, b) =>
        scoreEpisodeForSurvival(b) - scoreEpisodeForSurvival(a) ||
        b.title.length - a.title.length ||
        a.id.localeCompare(b.id)
    );

    const survivor = cluster[0];
    for (let i = 1; i < cluster.length; i++) {
      const dup = cluster[i];
      if (dedupedIds.has(dup.id)) continue;
      dedupedIds.add(dup.id);
      if (dup.feedOrigin === 'story_exclusive') {
        storyExclusiveCount = Math.max(0, storyExclusiveCount - 1);
      }

      if (dup.fullCut && isMisfiledStoryInFull(dup)) {
        const asStoryCut: AudioCut = { ...dup.fullCut, kind: 'story' };
        if (!survivor.storyCut) {
          survivor.storyCut = asStoryCut;
        } else {
          survivor.secondaryStoryCuts = survivor.secondaryStoryCuts || [];
          survivor.secondaryStoryCuts.push(asStoryCut);
        }
      } else if (dup.fullCut && !survivor.fullCut) {
        survivor.fullCut = dup.fullCut;
        survivor.feedOrigin = dup.feedOrigin;
      }

      if (dup.storyCut) {
        if (!survivor.storyCut) {
          survivor.storyCut = dup.storyCut;
        } else {
          survivor.secondaryStoryCuts = survivor.secondaryStoryCuts || [];
          survivor.secondaryStoryCuts.push(dup.storyCut);
        }
      }
      if (dup.secondaryStoryCuts?.length) {
        survivor.secondaryStoryCuts = survivor.secondaryStoryCuts || [];
        survivor.secondaryStoryCuts.push(...dup.secondaryStoryCuts);
      }

      if (survivor.episodeOrder === null && dup.episodeOrder !== null) {
        survivor.episodeOrder = dup.episodeOrder;
        survivor.episodeOrderEnd = dup.episodeOrderEnd;
      }
      if (survivor.season === null && dup.season !== null) {
        survivor.season = dup.season;
        survivor.seasonOrder = dup.seasonOrder;
      }
      if (survivor.subSeries === null && dup.subSeries !== null) {
        survivor.subSeries = dup.subSeries;
      }
    }
  };

  // Pass 1: same series + same episodeNumber
  const dedupeBuckets = new Map<string, UnifiedEpisode[]>();
  for (const ep of unifiedList) {
    if (mergedVaultIds.has(ep.id)) continue;
    if (!ep.episodeNumber || ep.vaultNumber !== null) continue;
    const key = `${ep.series}::${ep.episodeNumber}`;
    const list = dedupeBuckets.get(key) || [];
    list.push(ep);
    dedupeBuckets.set(key, list);
  }

  for (const group of dedupeBuckets.values()) {
    if (group.length < 2) continue;

    const clusters: UnifiedEpisode[][] = [];
    for (const ep of group) {
      const epPrim = primaryTitleSegment(stripStoryPrefix(ep.title));
      const epTokens = tokenize(epPrim);
      let placed = false;

      for (const cluster of clusters) {
        const rep = cluster[0];
        if (ep.subSeries && rep.subSeries && ep.subSeries !== rep.subSeries) continue;
        if (ep.season && rep.season && ep.season !== rep.season) continue;

        const repPrim = primaryTitleSegment(stripStoryPrefix(rep.title));
        const sameTitle =
          (epPrim.length >= 4 && epPrim === repPrim) ||
          jaccardSimilarity(epTokens, tokenize(repPrim)) >= 0.7;

        if (sameTitle) {
          cluster.push(ep);
          placed = true;
          break;
        }
      }

      if (!placed) {
        clusters.push([ep]);
      }
    }

    for (const cluster of clusters) {
      foldClusterIntoSurvivor(cluster);
    }
  }

  // Pass 2: cross-feed full/bonus, SWM+ Sneak Peek, and duplicate Vault uploads within the same series/subSeries/season
  const normDisp = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const scopeBuckets = new Map<string, UnifiedEpisode[]>();
  for (const ep of unifiedList) {
    if (mergedVaultIds.has(ep.id) || dedupedIds.has(ep.id)) continue;
    const key = `${ep.series}::${ep.subSeries ?? ''}::${ep.season ?? ''}`;
    const list = scopeBuckets.get(key) || [];
    list.push(ep);
    scopeBuckets.set(key, list);
  }

  for (const group of scopeBuckets.values()) {
    if (group.length < 2) continue;

    const clusters: UnifiedEpisode[][] = [];
    for (const ep of group) {
      const epNorm = normDisp(ep.displayTitle);
      const epTokens = tokenize(epNorm);
      let placed = false;

      for (const cluster of clusters) {
        const rep = cluster[0];
        // Never merge two distinct numbered main episodes
        if (ep.episodeNumber && rep.episodeNumber && ep.episodeNumber !== rep.episodeNumber) continue;
        // Never merge two distinct episode orders
        if (ep.episodeOrder !== null && rep.episodeOrder !== null && ep.episodeOrder !== rep.episodeOrder) continue;

        const repNorm = normDisp(rep.displayTitle);
        const exactDisplayMatch = epNorm.length >= 5 && epNorm === repNorm;
        const sameVaultDup =
          Boolean(ep.vaultNumber) &&
          ep.vaultNumber === rep.vaultNumber &&
          jaccardSimilarity(epTokens, tokenize(repNorm)) >= 0.65;

        if (exactDisplayMatch || sameVaultDup) {
          cluster.push(ep);
          placed = true;
          break;
        }
      }

      if (!placed) {
        clusters.push([ep]);
      }
    }

    for (const cluster of clusters) {
      foldClusterIntoSurvivor(cluster);
    }
  }

  const finalEpisodes = unifiedList.filter(
    (ep) => !mergedVaultIds.has(ep.id) && !dedupedIds.has(ep.id)
  );

  const seenEpisodeIds = new Set<string>();
  for (const ep of finalEpisodes) {
    if (seenEpisodeIds.has(ep.id)) {
      let suffix = 2;
      while (seenEpisodeIds.has(`${ep.id}-${suffix}`)) suffix++;
      ep.id = `${ep.id}-${suffix}`;
    }
    seenEpisodeIds.add(ep.id);
  }

  // Chronological order (oldest to newest)
  finalEpisodes.sort((a, b) => a.timestamp - b.timestamp);

  const channelArtworks = [
    fullParsed.channelArtwork,
    bonusParsed.channelArtwork,
    storyParsed.channelArtwork,
    allNightParsed.channelArtwork,
  ].filter(Boolean);

  // Preserve any non-generic episode artwork from live RSS feeds before normalizing
  const liveArtworkBySeries = new Map<string, string>();
  const liveArtworkBySubSeries = new Map<string, string>();

  for (const ep of finalEpisodes) {
    const rawArt = ep.artworkUrl;
    if (rawArt && !isGenericArtworkUrl(rawArt, channelArtworks)) {
      const sSlug = slugify(ep.series);
      if (!liveArtworkBySeries.has(sSlug)) liveArtworkBySeries.set(sSlug, rawArt);
      if (ep.subSeries) {
        const subKey = `${sSlug}::${slugify(ep.subSeries)}`;
        if (!liveArtworkBySubSeries.has(subKey)) liveArtworkBySubSeries.set(subKey, rawArt);
      }
    }
  }

  for (const ep of finalEpisodes) {
    ep.artworkUrl = resolveSeriesArtwork(
      ep.series,
      ep.subSeries,
      ep.artworkUrl,
      ep.fallbackArtwork,
      channelArtworks
    );
  }

  const seriesMap = new Map<
    string,
    SeriesSummary & {
      _subMap: Map<
        string,
        SubSeriesSummary & { _seasonMap: Map<string, SeasonSummary> }
      >;
      _seasonMap: Map<string, SeasonSummary>;
    }
  >();

  const updateSeasonMap = (
    map: Map<string, SeasonSummary>,
    ep: UnifiedEpisode
  ) => {
    if (!ep.season) return;
    const sSlug = slugify(ep.season);
    const existing = map.get(sSlug);
    if (!existing) {
      map.set(sSlug, {
        name: ep.season,
        slug: sSlug,
        order: ep.seasonOrder ?? 99,
        count: 1,
        withStoryCutCount: ep.storyCut ? 1 : 0,
        latestTimestamp: ep.timestamp,
        sampleArtwork: ep.artworkUrl,
      });
    } else {
      existing.count++;
      if (ep.storyCut) existing.withStoryCutCount++;
      if (ep.timestamp > existing.latestTimestamp) existing.latestTimestamp = ep.timestamp;
      if (ep.seasonOrder !== null && ep.seasonOrder < existing.order) {
        existing.order = ep.seasonOrder;
      }
    }
  };

  for (const ep of finalEpisodes) {
    const slug = slugify(ep.series);
    let entry = seriesMap.get(slug);
    if (!entry) {
      entry = {
        name: ep.series,
        slug,
        category: ep.category,
        categoryLabel: ep.categoryLabel,
        count: 1,
        withStoryCutCount: ep.storyCut ? 1 : 0,
        latestTimestamp: ep.timestamp,
        types: [ep.episodeType],
        sampleArtwork: resolveSeriesArtwork(
          ep.series,
          null,
          liveArtworkBySeries.get(slug),
          ep.fallbackArtwork,
          channelArtworks
        ),
        subSeries: [],
        seasons: [],
        _subMap: new Map(),
        _seasonMap: new Map(),
      };
      seriesMap.set(slug, entry);
    } else {
      ep.series = entry.name;
      entry.count++;
      if (ep.storyCut) entry.withStoryCutCount++;
      if (ep.timestamp > entry.latestTimestamp) entry.latestTimestamp = ep.timestamp;
      if (!entry.types.includes(ep.episodeType)) entry.types.push(ep.episodeType);
    }

    if (ep.subSeries) {
      const subSlug = slugify(ep.subSeries);
      let subEntry = entry._subMap.get(subSlug);
      if (!subEntry) {
        subEntry = {
          name: ep.subSeries,
          slug: subSlug,
          order: subSeriesOrderFor(ep.series, ep.subSeries, mapping?.taxonomy?.series),
          count: 1,
          withStoryCutCount: ep.storyCut ? 1 : 0,
          latestTimestamp: ep.timestamp,
          sampleArtwork: resolveSeriesArtwork(
            ep.series,
            ep.subSeries,
            liveArtworkBySubSeries.get(`${slug}::${subSlug}`) ?? liveArtworkBySeries.get(slug),
            ep.fallbackArtwork,
            channelArtworks
          ),
          seasons: [],
          _seasonMap: new Map(),
        };
        entry._subMap.set(subSlug, subEntry);
      } else {
        subEntry.count++;
        if (ep.storyCut) subEntry.withStoryCutCount++;
        if (ep.timestamp > subEntry.latestTimestamp) subEntry.latestTimestamp = ep.timestamp;
      }
      updateSeasonMap(subEntry._seasonMap, ep);
    } else {
      updateSeasonMap(entry._seasonMap, ep);
    }
  }

  const series: SeriesSummary[] = Array.from(seriesMap.values())
    .map(({ _subMap, _seasonMap, ...base }) => {
      const subSeries: SubSeriesSummary[] = Array.from(_subMap.values())
        .map(({ _seasonMap: subSeasonMap, ...subBase }) => ({
          ...subBase,
          seasons: Array.from(subSeasonMap.values()).sort(
            (a, b) => a.order - b.order || a.name.localeCompare(b.name)
          ),
        }))
        .sort((a, b) => a.order - b.order || b.count - a.count);

      const seasons: SeasonSummary[] = Array.from(_seasonMap.values()).sort(
        (a, b) => a.order - b.order || a.name.localeCompare(b.name)
      );

      return {
        ...base,
        subSeries,
        seasons,
      };
    })
    .sort((a, b) => b.count - a.count);

  const categories: SeriesCategorySummary[] = (
    Object.keys(CATEGORY_META) as SeriesCategoryId[]
  )
    .sort((a, b) => CATEGORY_META[a].order - CATEGORY_META[b].order)
    .map((id) => {
      const catEpisodes = finalEpisodes.filter((e) => e.category === id);
      const catSeries = series.filter((s) => s.category === id);
      return {
        id,
        label: CATEGORY_META[id].label,
        description: CATEGORY_META[id].description,
        episodeCount: catEpisodes.length,
        storyCutCount: catEpisodes.filter((e) => Boolean(e.storyCut)).length,
        seriesCount: catSeries.length,
      };
    })
    .filter((c) => c.episodeCount > 0);

  const storyFeedCount = storyParsed.items.length;
  const matchRatePercent = storyFeedCount
    ? Math.round((linkedStoryCount / storyFeedCount) * 1000) / 10
    : 0;

  return {
    episodes: finalEpisodes,
    series,
    categories,
    stats: {
      totalUnified: finalEpisodes.length,
      fullFeedCount: fullParsed.items.length,
      bonusFeedCount: bonusParsed.items.length,
      storyFeedCount,
      allNightFeedCount: allNightParsed.items.length,
      linkedStoryCount,
      storyExclusiveCount,
      mergedRemasterCount,
      mappedEpisodeCount,
      unmappedItemCount: unmappedItems.length,
      matchRatePercent,
      fetchedAt: new Date().toISOString(),
      ...(mapping?.updatedAt ? { mappingUpdatedAt: mapping.updatedAt } : {}),
    },
    artwork: {
      full: fullParsed.channelArtwork,
      bonus: bonusParsed.channelArtwork,
      story: storyParsed.channelArtwork,
      all_night: allNightParsed.channelArtwork,
    },
    unmappedItems,
  };
}

export function mergeCuratedSeriesFeed(
  curatedItems: RawFeedItem[],
  defaultSeries: string,
  targets: {
    full: RawFeedItem[];
    bonus: RawFeedItem[];
    story: RawFeedItem[];
    allNight: RawFeedItem[];
  }
): void {
  if (curatedItems.length === 0) return;

  const seenSupercastIds = new Set<string>();
  const seenFullNorm = new Set<string>();
  const seenStoryNorm = new Set<string>();
  const seenAllNightNorm = new Set<string>();

  for (const it of [...targets.full, ...targets.bonus]) {
    if (it.supercastId) seenSupercastIds.add(it.supercastId);
    const n = normalizeExact(it.title);
    if (n) {
      seenFullNorm.add(n);
      seenAllNightNorm.add(n);
    }
  }
  for (const it of targets.story) {
    if (it.supercastId) seenSupercastIds.add(it.supercastId);
    const n = normalizeExact(it.title);
    if (n) seenStoryNorm.add(n);
  }
  for (const it of targets.allNight) {
    if (it.supercastId) seenSupercastIds.add(it.supercastId);
    const n = normalizeExact(it.title);
    if (n) seenAllNightNorm.add(n);
  }

  for (const item of curatedItems) {
    if (item.supercastId && seenSupercastIds.has(item.supercastId)) continue;

    const trimmedTitle = item.title.trim();
    const isStory =
      /^\(\s*story\s+only(?:\s+from)?\s*\)|^story\s+only\s*[:\-–—]/i.test(trimmedTitle);
    const isAllNightOrIntro =
      !isStory && /\ball[-\s]+(?:nights?|nighters?|intros?)\b/i.test(trimmedTitle);
    const norm = normalizeExact(trimmedTitle);

    if (isStory) {
      if (norm && seenStoryNorm.has(norm)) continue;
      if (norm) seenStoryNorm.add(norm);
      if (item.supercastId) seenSupercastIds.add(item.supercastId);
      targets.story.push({
        ...item,
        feed: 'story',
        id: item.id.replace(/^(?:full|bonus|all_night)-/, 'story-'),
        seriesHint: defaultSeries,
      });
    } else if (isAllNightOrIntro) {
      if (norm && seenAllNightNorm.has(norm)) continue;
      if (norm) seenAllNightNorm.add(norm);
      if (item.supercastId) seenSupercastIds.add(item.supercastId);
      targets.allNight.push({
        ...item,
        feed: 'all_night',
        id: item.id.replace(/^(?:full|bonus|story)-/, 'all_night-'),
        seriesHint: defaultSeries,
      });
    } else {
      if (norm && seenFullNorm.has(norm)) continue;
      if (norm) seenFullNorm.add(norm);
      if (item.supercastId) seenSupercastIds.add(item.supercastId);
      targets.full.push({
        ...item,
        feed: 'full',
        id: item.id.replace(/^(?:bonus|story|all_night)-/, 'full-'),
        seriesHint: defaultSeries,
      });
    }
  }
}

async function fetchFeedOrEmpty(
  url: string,
  feed: 'full' | 'bonus' | 'story' | 'all_night'
): Promise<{ channelArtwork: string; items: RawFeedItem[] }> {
  const trimmed = url.trim();
  if (!trimmed) {
    return { channelArtwork: LOCAL_ARTWORK[feed], items: [] };
  }

  const proxyPath = getPublicFeedProxyPath(trimmed);
  if (proxyPath) {
    try {
      const proxyRes = await fetch(proxyPath);
      if (proxyRes.ok) {
        const xml = await proxyRes.text();
        if (xml.includes('<item')) {
          return parseRssFeed(xml, feed);
        }
      }
    } catch {
      // Fall through to direct fetch if running without backend
    }
  }

  const res = await fetch(trimmed);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${feed} feed (HTTP ${res.status})`);
  }
  const xml = await res.text();
  return parseRssFeed(xml, feed);
}

export async function fetchServerMapping(): Promise<CatalogMappingFile | null> {
  try {
    const res = await fetch('/api/mapping', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as CatalogMappingFile;
  } catch {
    return null;
  }
}

export async function fetchServerMappingMeta(): Promise<{ updatedAt: string } | null> {
  try {
    const res = await fetch('/api/mapping/meta', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as { updatedAt: string };
  } catch {
    return null;
  }
}

export async function updateMappingViaGemini(
  items: UnmappedFeedItem[]
): Promise<{
  updatedCount: number;
  entries: Record<string, EpisodeMappingEntry>;
} | null> {
  if (items.length === 0) return null;
  const res = await fetch('/api/mapping/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: items.slice(0, 25) }),
  });
  const payload = await res.json();
  if (!res.ok) {
    throw new Error(payload?.error || `Auto-mapping failed (HTTP ${res.status})`);
  }
  return payload as {
    updatedCount: number;
    entries: Record<string, EpisodeMappingEntry>;
  };
}

const CACHE_TTL_MS = 15 * 60 * 1000;

export async function loadClientCatalog(
  config: FeedConfig,
  options?: {
    forceRefresh?: boolean;
    onStatus?: (msg: string) => void;
    mappingOverride?: CatalogMappingFile | null;
  }
): Promise<CatalogResponse> {
  const signature = getFeedSignature(config);

  if (!options?.forceRefresh && !options?.mappingOverride) {
    const [cached, meta] = await Promise.all([
      readCachedCatalog(signature),
      fetchServerMappingMeta(),
    ]);
    if (
      cached &&
      Date.now() - cached.cachedAt < CACHE_TTL_MS &&
      (!meta?.updatedAt || cached.catalog.stats.mappingUpdatedAt === meta.updatedAt)
    ) {
      return cached.catalog;
    }
  }

  options?.onStatus?.('Downloading RSS feeds and episode mapping...');

  let fullParsed: { channelArtwork: string; items: RawFeedItem[] };
  let bonusParsed: { channelArtwork: string; items: RawFeedItem[] };
  let storyParsed: { channelArtwork: string; items: RawFeedItem[] };
  let allNightParsed: { channelArtwork: string; items: RawFeedItem[] };
  let serverMapping: CatalogMappingFile | null = options?.mappingOverride ?? null;

  try {
    const [fullRes, bonusRes, storyRes, allNightRes, snoreTrekRes, gbboRes, mapRes] =
      await Promise.all([
        fetchFeedOrEmpty(config.fullUrl, 'full'),
        fetchFeedOrEmpty(config.bonusUrl, 'bonus'),
        fetchFeedOrEmpty(config.storyUrl, 'story'),
        fetchFeedOrEmpty(config.allIntroAllNightUrl, 'all_night'),
        fetchFeedOrEmpty(config.snoreTrekUrl, 'full'),
        fetchFeedOrEmpty(config.gbboUrl, 'full'),
        serverMapping ? Promise.resolve(serverMapping) : fetchServerMapping(),
      ]);

    fullParsed = { channelArtwork: fullRes.channelArtwork, items: [...fullRes.items] };
    bonusParsed = { channelArtwork: bonusRes.channelArtwork, items: [...bonusRes.items] };
    storyParsed = { channelArtwork: storyRes.channelArtwork, items: [...storyRes.items] };
    allNightParsed = {
      channelArtwork: allNightRes.channelArtwork,
      items: [...allNightRes.items],
    };

    const mergeTargets = {
      full: fullParsed.items,
      bonus: bonusParsed.items,
      story: storyParsed.items,
      allNight: allNightParsed.items,
    };
    mergeCuratedSeriesFeed(snoreTrekRes.items, 'Star Trek', mergeTargets);
    mergeCuratedSeriesFeed(gbboRes.items, 'Great British Bake Off to Sleep', mergeTargets);

    serverMapping = mapRes;
  } catch (err) {
    const fallback = await readCachedCatalog(signature);
    if (fallback) return fallback.catalog;
    throw err;
  }

  options?.onStatus?.('Linking Story-Only cuts and grouping series...');

  const catalog = buildCatalogFromParsedFeeds(
    fullParsed,
    bonusParsed,
    storyParsed,
    serverMapping,
    allNightParsed
  );

  await writeCachedCatalog(signature, catalog);
  return catalog;
}
