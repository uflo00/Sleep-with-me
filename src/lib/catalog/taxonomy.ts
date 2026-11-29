import type { SeriesCategoryId } from '../../types/podcast';

const MAX_COMBINED_EPISODE_SPAN = 15;
const MAX_NON_BREAKING_BAD_EPISODE_ORDER = 30;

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
    description: 'Audio News, archive notices, welcome tracks, and feed housekeeping.',
    order: 6,
  },
};

export interface SeriesRule {
  pattern: RegExp;
  canonical: string;
  category: SeriesCategoryId;
}

export const SERIES_RULES: readonly SeriesRule[] = [
  // Feed Meta, News & Housekeeping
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

  // TV, Film & Webseries Recaps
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

  // Serialized Original Fiction & Story Arcs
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
    pattern:
      /dr\.?\s*triangle\s+(?:&|and)\s+isoc?e?l?c?e?s|isoc?e?l?c?e?s\s+(?:&|and)\s+dr\.?\s*triangle|dr\.?\s*triangle\s+and\s+isoscles/i,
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

  // Read With Me & Audio Drama Table Reads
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

  // Posty & Bonus Editions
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

  // Recurring Non-Fiction, Improv & Format Series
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

export const SECONDARY_TAG_PATTERNS: readonly RegExp[] = [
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

const SUB_SERIES_ORDER: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  'Star Trek': {
    'The Next Generation': 1,
    Discovery: 2,
    'The Wrath of Khan': 3,
    'Deep Space Nine': 4,
    Voyager: 5,
    'The Original Series': 6,
  },
  'Tale of the Tape, Watchalongs & Silent Films': {
    'Tale of the Tape': 1,
    'Silent Films Sleepers': 2,
    Watchalongs: 3,
  },
  'Theme Parks & Parades With Ray': {
    'Theme Parks & Rides With Ray': 1,
    Parades: 2,
  },
  'Real Time (Recipes, Builds & Shopping)': {
    'Real Time': 1,
    'Brick Builder': 2,
  },
  'Posty Special Editions': {
    'Super Deluxe': 1,
    Classic: 2,
  },
  'On Location, Walk With Me & Scoots on a Balcony': {
    'Walk & Hike With Me': 1,
    'Scoots on a Balcony': 2,
    'On Location': 3,
  },
};

export function subSeriesOrderFor(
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
  const orderMap = Object.hasOwn(SUB_SERIES_ORDER, series) ? SUB_SERIES_ORDER[series] : undefined;
  return orderMap && Object.hasOwn(orderMap, subSeries) ? orderMap[subSeries] : 50;
}

export interface HierarchyMeta {
  subSeries: string | null;
  season: string | null;
  seasonOrder: number | null;
  episodeOrder: number | null;
  episodeOrderEnd: number | null;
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
    const end =
      endRaw && endRaw > start && endRaw <= start + MAX_COMBINED_EPISODE_SPAN ? endRaw : null;
    return { episodeOrder: start, episodeOrderEnd: end };
  }
  const epMatch = title.match(
    /\b(?:Episodes?|Ep\.?|Chapter|Part|Pt\.?|Frank|Pickwick)\s*#?(\d+)(?:\s*(?:\/|&|and|-|–)\s*(\d+))?\b/i
  );
  if (epMatch) {
    const start = Number(epMatch[1]);
    const endRaw = epMatch[2] ? Number(epMatch[2]) : null;
    const end =
      endRaw && endRaw > start && endRaw <= start + MAX_COMBINED_EPISODE_SPAN ? endRaw : null;
    return { episodeOrder: start, episodeOrderEnd: end };
  }
  const bareEMatch = title.match(
    /\b(?:Finale\s+)?E(\d{1,2})(?:\s*(?:\/|&|and|-|–)\s*E?(\d{1,2}))?\b/i
  );
  if (bareEMatch) {
    const start = Number(bareEMatch[1]);
    const endRaw = bareEMatch[2] ? Number(bareEMatch[2]) : null;
    const end =
      endRaw && endRaw > start && endRaw <= start + MAX_COMBINED_EPISODE_SPAN ? endRaw : null;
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

export function extractHierarchyMeta(
  cleanTitle: string,
  series: string,
  episodeNumber: string | null,
  vaultNumber?: string | null
): HierarchyMeta {
  const epNum = episodeNumber ? parseInt(episodeNumber, 10) : null;
  let subSeries: string | null = null;
  let season: string | null = null;
  let seasonOrder: number | null = null;

  const parsedGeneric = EPISODIC_SERIES.has(series)
    ? parseGenericEpisodeOrder(cleanTitle)
    : { episodeOrder: null, episodeOrderEnd: null };
  let episodeOrder: number | null = parsedGeneric.episodeOrder;
  let episodeOrderEnd: number | null = parsedGeneric.episodeOrderEnd;

  // Never let "From the Vault #NNN" or "Listener Fav #NNN" become episodeOrder for non-Breaking-Bad / non-Posty series
  if (
    episodeOrder !== null &&
    episodeOrder > MAX_NON_BREAKING_BAD_EPISODE_ORDER &&
    series !== 'Breaking Bad (Metastasnooze)' &&
    !series.startsWith('Posty')
  ) {
    episodeOrder = null;
    episodeOrderEnd = null;
  }

  if (series === 'Star Trek') {
    if (/discovery/i.test(cleanTitle)) {
      subSeries = 'Discovery';
      season = 'Season 1';
      seasonOrder = 1;
      if (/context\s+for\s+kings/i.test(cleanTitle)) episodeOrder = 3;
      else if (/doves\s+and\s+lambs/i.test(cleanTitle)) episodeOrder = 4;
      else if (/choose\s+your\s+pun/i.test(cleanTitle)) episodeOrder = 5;
    } else if (/grapes\s+of\s+khan/i.test(cleanTitle)) {
      subSeries = 'The Wrath of Khan';
      const pt = cleanTitle.match(/part\s*(\d+)/i);
      if (pt) episodeOrder = Number(pt[1]);
    } else if (/deep\s+space\s+nine/i.test(cleanTitle)) {
      subSeries = 'Deep Space Nine';
      season = 'Season 6';
      seasonOrder = 6;
      episodeOrder = 18;
    } else if (/voyager/i.test(cleanTitle)) {
      subSeries = 'Voyager';
      season = 'Season 7';
      seasonOrder = 7;
      episodeOrder = 20;
    } else if (/\bTOS\b/i.test(cleanTitle)) {
      subSeries = 'The Original Series';
      season = 'Season 2';
      seasonOrder = 2;
      episodeOrder = 24;
    } else {
      subSeries = 'The Next Generation';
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
      const pairMatch = cleanTitle.match(
        /(?:Episodes?|Ep\.?|\s)(\d{1,2})\s*(?:\/|&|and)\s*(\d{1,2})\b/i
      );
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Breaking Bad (Metastasnooze)') {
    if (episodeOrder === null) {
      if (epNum === 349) episodeOrder = 34;
      else if (epNum === 352) episodeOrder = 35;
    }
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Journey Into the World of Friends') {
    if (episodeOrder === null && epNum === 1201) {
      episodeOrder = 6;
    }
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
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
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Alba Salix (Table Read)') {
    const m = cleanTitle.match(/\bS(\d+)\s*E(\d+)/i);
    if (m) {
      seasonOrder = Number(m[1]);
      season = `Season ${seasonOrder}`;
      episodeOrder = Number(m[2]);
    }
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Tale of the Tape, Watchalongs & Silent Films') {
    if (/silent\s+films|buster\s+keaton/i.test(cleanTitle)) {
      subSeries = 'Silent Films Sleepers';
    } else if (/watchalong/i.test(cleanTitle)) {
      subSeries = 'Watchalongs';
    } else {
      subSeries = 'Tale of the Tape';
    }
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Theme Parks & Parades With Ray') {
    subSeries = /parade/i.test(cleanTitle) ? 'Parades' : 'Theme Parks & Rides With Ray';
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Real Time (Recipes, Builds & Shopping)') {
    subSeries = /brick\s+builder/i.test(cleanTitle) ? 'Brick Builder' : 'Real Time';
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Posty Special Editions') {
    subSeries = /super\s+deluxe|voiced\s+special\s+edition|welcome\s+to\s+scooterville/i.test(
      cleanTitle
    )
      ? 'Super Deluxe'
      : 'Classic';
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'On Location, Walk With Me & Scoots on a Balcony') {
    if (/(?:walk|hike)\s+(?:with\s+me|in\s+)/i.test(cleanTitle)) {
      subSeries = 'Walk & Hike With Me';
    } else if (/balcony|with\s+a\s+view/i.test(cleanTitle)) {
      subSeries = 'Scoots on a Balcony';
    } else {
      subSeries = 'On Location';
    }
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'The Adventures of Dr. Triangle & Isosceles' && episodeOrder === null) {
    if (/bop-?it\s+in\s+bellowsville/i.test(cleanTitle)) episodeOrder = 4;
    else if (/steam\s+gal/i.test(cleanTitle)) episodeOrder = 8;
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'The Great Holiday Cookie Adventure' && episodeOrder === null && epNum === 829) {
    episodeOrder = 1;
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  if (series === 'Happiest Holiday Shop' && episodeOrder === null && epNum === 731) {
    episodeOrder = 4;
    return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
  }

  return { subSeries, season, seasonOrder, episodeOrder, episodeOrderEnd };
}
