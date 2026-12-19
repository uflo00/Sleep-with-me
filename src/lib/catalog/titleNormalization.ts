import type { EpisodeType, FeedOrigin, SeriesCategoryId } from '../../types/podcast';
import type { RawFeedItem } from './rssParser';
import {
  CATEGORY_META,
  SECONDARY_TAG_PATTERNS,
  SERIES_RULES,
  extractHierarchyMeta,
} from './taxonomy';

const ANNOUNCEMENT_MAX_DURATION_SEC = 540;
const CALENDAR_YEAR_MIN = 1950;
const CALENDAR_YEAR_MAX = 2030;

const STORY_ONLY_PREFIX_RE =
  /^\(\s*story\s+only(?:\s+from)?\s*\)|^story\s+only\s*[:\-–—]/i;

export function isStoryOnlyTitle(title: string): boolean {
  return STORY_ONLY_PREFIX_RE.test(title.trim());
}

export function stripStoryPrefix(title: string): string {
  return title
    .replace(/^\(\s*Story\s+Only(?:\s+from)?\s*\)\s*(?:from\s+)?/i, '')
    .replace(/^Story\s+Only\s*[:\-–—]?\s*(?:from\s+)?/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeExact(title: string): string {
  return stripStoryPrefix(title)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s*\|\s*/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractLeadingEpisodeNumber(title: string): string | null {
  const cleaned = stripStoryPrefix(title);
  const match = cleaned.match(/^(\d{3,4}[a-z]?)(?:\s*[-–—:|]|\s+(?=[A-Za-z]))/i);
  if (!match) return null;
  // Avoid treating calendar years like "1989 Holiday Parade" or "1992 Disney" as episode numbers
  const num = parseInt(match[1], 10);
  if (
    num >= CALENDAR_YEAR_MIN &&
    num <= CALENDAR_YEAR_MAX &&
    !/^\d{4}\s*[-–—:|]/.test(cleaned)
  ) {
    return null;
  }
  return match[1].toLowerCase();
}

export function extractVaultNumber(title: string): string | null {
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

export function primaryTitleSegment(title: string): string {
  const stripped = stripStoryPrefix(title);
  const epNum = extractLeadingEpisodeNumber(stripped);
  const cleaned = epNum
    ? stripped.replace(/^(\d{3,4}[a-z]?)\s*(?:[-–—:|]\s*|\s+)/i, '')
    : stripped;
  const firstPipe = cleaned.split('|')[0] || cleaned;
  return firstPipe
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const WORD_PART_MAP: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};

export interface DistinguishingTitleTokens {
  years: Set<string>;
  dates: Set<string>;
  parts: Set<string>;
}

/**
 * Extracts distinguishing calendar years, explicit calendar dates, and part/issue/episode
 * markers from a raw episode title so deduplication never collapses distinct installments
 * (e.g. "1988 Disney Parade" vs "1992 Disney Parade", or "#46" vs "#47", or "Part 1" vs "Part 2").
 */
export function extractDistinguishingTokens(title: string): DistinguishingTitleTokens {
  const cleaned = stripStoryPrefix(title);
  const years = new Set<string>();
  const dates = new Set<string>();
  const parts = new Set<string>();

  for (const m of cleaned.matchAll(/\b(19[5-9]\d|20[0-3]\d)\b/g)) {
    years.add(m[1]);
  }

  for (const m of cleaned.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/g)) {
    const month = String(Number(m[1]));
    const day = String(Number(m[2]));
    const yr = m[3].length === 4 ? m[3].slice(-2) : m[3].padStart(2, '0');
    dates.add(`${month}/${day}/${yr}`);
  }

  for (const m of cleaned.matchAll(
    /\b(?:part|pt\.?)\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi
  )) {
    const raw = m[1].toLowerCase();
    parts.add(`part:${WORD_PART_MAP[raw] ?? String(Number(raw))}`);
  }

  for (const m of cleaned.matchAll(/\bvol(?:ume)?\.?\s*(\d+)\b/gi)) {
    parts.add(`vol:${Number(m[1])}`);
  }

  for (const m of cleaned.matchAll(/\bday\s*(\d+)\b/gi)) {
    parts.add(`day:${Number(m[1])}`);
  }

  // Match explicit installment hashes like "#46" / "#227" while ignoring Vault/SWM archive tags
  const withoutVaultHashes = cleaned
    .replace(/(?:from\s+the\s+vault|vault|sleep\s+with\s+me|listener\s+fav(?:orite)?s?)\s*#?\d+\b/gi, ' ');
  for (const m of withoutVaultHashes.matchAll(/#(\d{1,4})\b/g)) {
    parts.add(`hash:${Number(m[1])}`);
  }

  return { years, dates, parts };
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

/**
 * Returns true when two raw titles carry contradictory calendar years, dates, or
 * part/volume/issue numbers, indicating they are distinct installments rather than duplicates.
 */
export function hasConflictingTitleTokens(titleA: string, titleB: string): boolean {
  const a = extractDistinguishingTokens(titleA);
  const b = extractDistinguishingTokens(titleB);

  if (a.years.size > 0 && b.years.size > 0 && !setsEqual(a.years, b.years)) return true;
  if (a.dates.size > 0 && b.dates.size > 0 && !setsEqual(a.dates, b.dates)) return true;
  if (a.parts.size > 0 && b.parts.size > 0 && !setsEqual(a.parts, b.parts)) return true;

  return false;
}

export function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  return intersection / (a.size + b.size - intersection);
}

function unwrapSurroundingQuotes(text: string): string {
  const t = text.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('“') && t.endsWith('”'))) {
    const inner = t.slice(1, -1).trim();
    if (inner && !inner.includes('"')) return inner;
  }
  return t;
}

const REDUNDANT_SEGMENT_PATTERNS: readonly RegExp[] = [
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
    return /^(?:(?:#\d+!*\s*)?posty[’']?s?\s+(?:voiced\s+)?(?:special\s+)?(?:editions?|super\s*deluxe|deluxe|total\s+request)|super\s*deluxe(?:\s+(?:edition|version))?\s*#?\d*)$/i.test(
      trimmed
    );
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

  if (meta.episodeNumber) {
    const escaped = meta.episodeNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`^${escaped}\\s*(?:[-–—:|]\\s*|\\s+)`, 'i'), '').trim();
  }

  text = text.replace(/\(\s*(?:from\s+the\s+vault|vault)\s*#?\d*\s*\)/gi, '').trim();

  // For All-Night Marathons, the referenced series/volume IS the title—do not strip series names.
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
      ) &&
      meta.episodeOrder !== null &&
      meta.episodeOrderEnd &&
      meta.episodeOrderEnd > meta.episodeOrder
    ) {
      return `Episodes ${meta.episodeOrder}–${meta.episodeOrderEnd}`;
    }
    if (result.length >= 2) return result;
  }

  if (meta.series === 'The Guild Webseries Watch' && /S1E7\s*-\s*S2E5/i.test(text)) {
    return 'S1 E7 – S2 E5';
  }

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

export interface EpisodeClassification {
  category: SeriesCategoryId;
  categoryLabel: string;
  series: string;
  subSeries: string | null;
  season: string | null;
  seasonOrder: number | null;
  episodeOrder: number | null;
  episodeOrderEnd: number | null;
  displayTitle: string;
  tags: string[];
  episodeType: EpisodeType;
  episodeNumber: string | null;
  vaultNumber: string | null;
}

export function classifyEpisode(
  item: Pick<RawFeedItem, 'title' | 'durationSec' | 'seriesHint'>,
  origin: FeedOrigin
): EpisodeClassification {
  const cleanTitle = stripStoryPrefix(item.title);
  const episodeNumber = extractLeadingEpisodeNumber(cleanTitle);
  const vaultNumber = extractVaultNumber(cleanTitle);

  const isCrossPromo =
    /^you\s+might\s+also\s+like\b/i.test(cleanTitle) ||
    /^huge\s+deal\s+superlisteners\b/i.test(cleanTitle) ||
    /^superliste?n(?:er)?s\b/i.test(cleanTitle) ||
    /duerme\s+conmigo/i.test(cleanTitle) ||
    /^introducing:\s+chasing\s+sleep\b/i.test(cleanTitle) ||
    /^sleep\s+with\s+me\s+(?:podcast\s+trailer|plus\s+as\s+the\s+ultimate\s+gift)\b/i.test(
      cleanTitle
    ) ||
    /sale\s+to\s+upgrade.*bore\s*(?:friends|besties)|tng\s+feed\s+has\s+now\s+launched/i.test(
      cleanTitle
    ) ||
    /^(?:vote\s+now\s+on\s+the\s+future|were\s+you\s+one\s+of\s+the\s+\d+\s+superlisten|you[’']re\s+not\s+alone\s+in\s+the\s+deep|we[’']re\s+rooting\s+for\s+you|if\s+you\s+have\s+been\s+listening\s+longer|this\s+is\s+for\s+you\s+if\s+you\s+have\s+been\s+listening|let\s+one\s+person\s+know\s+about\s+the\s+show)/i.test(
      cleanTitle
    );

  const isAnnouncement =
    isCrossPromo ||
    (item.durationSec > 0 &&
      item.durationSec < ANNOUNCEMENT_MAX_DURATION_SEC &&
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

  // Keep All-Night marathons & All Intro compilations grouped separately from sequential seasons.
  if (!series && !isAnnouncement) {
    if (isAllNightTitle) {
      series = 'All-Night Marathons';
      category = 'non-fiction';
    } else if (origin === 'all_night') {
      series = isAllIntroTitle ? 'All Intros Compilations' : 'All-Night Marathons';
      category = 'non-fiction';
    }
  }

  // Match by canonical rule priority across pipe tags first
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
