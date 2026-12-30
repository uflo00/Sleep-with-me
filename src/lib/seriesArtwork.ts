/**
 * Curated local WebP artwork registry for Sleep With Me series & sub-series.
 *
 * - Local files (`public/artwork/series/*.webp`) are original indie-comic editorial
 *   illustrations plus 19th-century public-domain classic book engravings.
 * - Modern PRX / Supercast episode and channel covers resolve dynamically from each
 *   user's live RSS feeds (`<itunes:image>`), with `/artwork/default-cover.svg` as
 *   offline fallback.
 * - Legacy pre-PRX series without RSS episode artwork link to a single official host
 *   (`www.sleepwithmepodcast.com`).
 */

export const DEFAULT_FALLBACK_ARTWORK = '/artwork/default-cover.svg';

function normalizeKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function stripUrlQueryAndHash(url: string): string {
  const trimmed = url.trim().toLowerCase();
  const cutIdx = trimmed.search(/[?#]/);
  return cutIdx >= 0 ? trimmed.slice(0, cutIdx) : trimmed;
}

const SWM_WORDPRESS_ARTWORK = {
  ladyWitchbeard:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2015/07/SWM-Witchbeard-purp-v01-2000px.png',
  superdullStories:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2014/09/SWM_Superdull_300px.jpg',
  trendingTuesday:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2016/08/SWM_Trending_Tuesdays_300px.jpg',
  retrospectivesBts:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2016/09/sleep-to-strange-v01-600px.png',
  bernieButterfly:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2018/05/swm-bernie-tote.jpg',
  swmClassicArchive:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2016/09/SWM_Avatar_1400px.jpg',
} as const;

const SUB_SERIES_ARTWORK: Readonly<Record<string, string>> = {
  // Star Trek shows
  'star-trek::the-next-generation': '/artwork/series/star-trek-tng.webp',
  'star-trek::discovery': '/artwork/series/star-trek-discovery.webp',
  'star-trek::the-wrath-of-khan': '/artwork/series/star-trek-wrath-of-khan.webp',
  'star-trek::voyager': '/artwork/series/star-trek-voyager.webp',
  'star-trek::deep-space-nine': '/artwork/series/star-trek-ds9.webp',
  'star-trek::the-original-series': '/artwork/series/star-trek-tos.webp',

  // Real Time (Recipes, Builds & Shopping)
  'real-time-recipes-builds-and-shopping::real-time': '/artwork/series/real-time.webp',
  'real-time-recipes-builds-and-shopping::brick-builder': '/artwork/series/brick-builder.webp',

  // On Location, Walk With Me & Scoots on a Balcony
  'on-location-walk-with-me-and-scoots-on-a-balcony::on-location':
    '/artwork/series/on-location-balcony.webp',
  'on-location-walk-with-me-and-scoots-on-a-balcony::walk-and-hike-with-me':
    '/artwork/series/walk-with-me.webp',
  'on-location-walk-with-me-and-scoots-on-a-balcony::scoots-on-a-balcony':
    '/artwork/series/on-location-balcony.webp',

  // Tale of the Tape, Watchalongs & Silent Films
  'tale-of-the-tape-watchalongs-and-silent-films::tale-of-the-tape':
    '/artwork/series/tale-of-the-tape.webp',
  'tale-of-the-tape-watchalongs-and-silent-films::watchalongs':
    '/artwork/series/tale-of-the-tape.webp',
  'tale-of-the-tape-watchalongs-and-silent-films::silent-films-sleepers':
    '/artwork/series/tale-of-the-tape.webp',
};

const SERIES_ARTWORK: Readonly<Record<string, string>> = {
  // TV & Film Recaps
  'star-trek': '/artwork/series/star-trek-tng.webp',
  'sleeping-with-doctor-who': '/artwork/series/doctor-who.webp',
  'great-british-bake-off-to-sleep': '/artwork/series/great-british-bake-off.webp',
  'the-good-place-to-sleep': '/artwork/series/the-good-place.webp',
  'tale-of-the-tape-watchalongs-and-silent-films': '/artwork/series/tale-of-the-tape.webp',
  'breaking-bad-metastasnooze': '/artwork/series/breaking-bad.webp',
  'the-mandaborian': '/artwork/series/mandaborian.webp',
  'game-of-thrones-drones': '/artwork/series/game-of-drones.webp',
  'dreaming-of-newhart': '/artwork/series/dreaming-of-newhart.webp',
  'lulling-with-lasso': '/artwork/series/lulling-with-lasso.webp',
  'a-succession-of-restful-developments': '/artwork/series/succession.webp',
  'the-guild-webseries-watch': '/artwork/series/the-guild.webp',

  // Original Series (Fiction) — Nuns in Space, Journey Into the World of Friends,
  // Make Great Pets, and Spice Friends resolve dynamically from live RSS <itunes:image>
  'get-besos': '/artwork/series/get-besos.webp',
  'big-farm-in-the-sky-p-i': '/artwork/series/big-farm-pi.webp',
  'girl-from-the-themepark': '/artwork/series/girl-from-themepark.webp',
  'get-besos-in-the-sky-p-i': '/artwork/series/get-besos-sky-pi.webp',
  'content-multiplex': '/artwork/series/content-multiplex.webp',
  'otter-things': '/artwork/series/otter-things.webp',
  'tales-of-lady-witchbeard': SWM_WORDPRESS_ARTWORK.ladyWitchbeard,
  'after-the-glass-slipper': '/artwork/series/after-glass-slipper.webp',
  'superdull-stories': SWM_WORDPRESS_ARTWORK.superdullStories,
  'journey-into-the-land-of-tomorrow': '/artwork/series/land-of-tomorrow.webp',
  'the-adventures-of-dr-triangle-and-isosceles': '/artwork/series/dr-triangle.webp',
  'nothing-works-everything-happens': '/artwork/series/nothing-works.webp',
  'as-the-north-pole-turns': '/artwork/series/north-pole-turns.webp',
  'checking-into-boredom': '/artwork/series/checking-into-boredom.webp',
  'happiest-holiday-shop': '/artwork/series/happiest-holiday-shop.webp',
  'the-great-holiday-cookie-adventure': '/artwork/series/holiday-cookie.webp',
  dreamquilt: '/artwork/series/dreamquilt.webp',

  // Read With Me
  frankenstein: '/artwork/series/frankenstein.webp',
  'the-pickwick-papers': '/artwork/series/pickwick-papers.webp',
  'a-christmas-carol': '/artwork/series/christmas-carol.webp',
  'alba-salix-table-read': '/artwork/series/alba-salix.webp',
  'other-read-with-me': '/artwork/series/read-with-me.webp',

  // Non-Fiction & Ramble — Theme Parks & Parades, Crossovers, and Bored Game Unboxing
  // resolve dynamically from live RSS <itunes:image>
  'trending-tuesday': SWM_WORDPRESS_ARTWORK.trendingTuesday,
  'standalone-stories-and-specials': '/artwork/series/standalone-stories.webp',
  'all-intros-compilations': '/artwork/series/all-intros.webp',
  'all-night-marathons': '/artwork/series/all-night-marathons.webp',
  napcasts: '/artwork/series/napcasts.webp',
  'on-location-walk-with-me-and-scoots-on-a-balcony': '/artwork/series/on-location-balcony.webp',
  'retrospectives-milestones-and-behind-the-scenes': SWM_WORDPRESS_ARTWORK.retrospectivesBts,
  'seasonal-holiday-and-state-fair-specials': '/artwork/series/seasonal-fair.webp',
  'catalogs-and-flyers': '/artwork/series/catalogs-flyers.webp',
  'real-time-recipes-builds-and-shopping': '/artwork/series/real-time.webp',
  'nature-talks-back-bernie-the-butterfly': SWM_WORDPRESS_ARTWORK.bernieButterfly,
  'live-shows': '/artwork/series/live-shows.webp',

  // Bonus & Posty Editions — Posty & Bonus Specials resolve dynamically from live RSS
  'subscriber-summer': '/artwork/series/subscriber-summer.webp',

  // Feed Updates & Notices — Audio News & Welcome Notices use live RSS channel artwork
  'content-warning-on-archives': SWM_WORDPRESS_ARTWORK.swmClassicArchive,
};

const GENERIC_FEED_ARTWORK_PATTERNS = [
  /SWM_Square_Logov2_emily/i,
  /Untitled_design\.png/i,
  /sleep_with_me_artwork3000x3000/i,
  /\/artwork\/art_(?:full|bonus|story)\./i,
  /\/artwork\/default-cover\.svg$/i,
];

/**
 * Returns true if the URL is a generic channel-level Sleep With Me cover rather
 * than a series- or episode-specific illustration.
 */
export function isGenericArtworkUrl(
  url: string | null | undefined,
  channelArtworks: ReadonlyArray<string> = []
): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  const normalizedUrl = stripUrlQueryAndHash(trimmed);
  if (channelArtworks.some((ch) => ch && stripUrlQueryAndHash(ch) === normalizedUrl)) {
    return true;
  }
  return GENERIC_FEED_ARTWORK_PATTERNS.some((re) => re.test(trimmed));
}

/**
 * Resolves the curated local WebP artwork for a series or sub-series, if one exists.
 */
export function getCuratedSeriesArtwork(
  seriesName: string,
  subSeriesName?: string | null
): string | null {
  const sKey = normalizeKey(seriesName);
  if (subSeriesName) {
    const subKey = `${sKey}::${normalizeKey(subSeriesName)}`;
    if (Object.hasOwn(SUB_SERIES_ARTWORK, subKey)) {
      return SUB_SERIES_ARTWORK[subKey];
    }
  }
  return Object.hasOwn(SERIES_ARTWORK, sKey) ? SERIES_ARTWORK[sKey] : null;
}

/**
 * Chooses the richest available artwork URL for a series, sub-series, or episode:
 * 1. Curated local WebP (fast, guaranteed high-res, never 6 MB raw PNGs or dead links)
 * 2. Non-generic episode/feed artwork from the live RSS feed (great for brand-new series)
 * 3. Fallback artwork (channel cover)
 */
export function resolveSeriesArtwork(
  seriesName: string,
  subSeriesName: string | null | undefined,
  liveFeedArtwork: string | null | undefined,
  fallbackArtwork: string,
  channelArtworks: ReadonlyArray<string> = []
): string {
  const curated = getCuratedSeriesArtwork(seriesName, subSeriesName);
  if (curated) return curated;
  if (liveFeedArtwork && !isGenericArtworkUrl(liveFeedArtwork, channelArtworks)) {
    return liveFeedArtwork;
  }
  return fallbackArtwork;
}
