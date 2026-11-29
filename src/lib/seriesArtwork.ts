/**
 * Curated local WebP artwork registry for Sleep With Me series & sub-series.
 *
 * Sources combine official Sleep With Me RSS/PRX series illustrations (Ken Ackerman /
 * Emily Tat), official Sleep With Me archive covers, TV show posters, public-domain
 * classic book illustrations, and cohesive twilight-storybook illustrations for
 * Sleep With Me original series without dedicated feed artwork.
 */

function normalizeKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const SUB_SERIES_ARTWORK: Record<string, string> = {
  // Star Trek shows
  'star-trek::the-next-generation': '/artwork/series/star-trek-tng.webp',
  'star-trek::discovery': '/artwork/series/star-trek-discovery.webp',
  'star-trek::the-wrath-of-khan': '/artwork/series/star-trek-wrath-of-khan.webp',
  'star-trek::voyager': '/artwork/series/star-trek-voyager.webp',
  'star-trek::deep-space-nine': '/artwork/series/star-trek-ds9.webp',
  'star-trek::the-original-series': '/artwork/series/star-trek-tos.webp',

  // Theme Parks, Parades & Brick Builder
  'theme-parks-parades-and-brick-builder-incl-ray::theme-parks-and-rides-with-ray':
    '/artwork/series/theme-parks-ray.webp',
  'theme-parks-parades-and-brick-builder-incl-ray::parades':
    '/artwork/series/parades.webp',
  'theme-parks-parades-and-brick-builder-incl-ray::brick-builder':
    '/artwork/series/brick-builder.webp',

  // On Location, Walk With Me & Scoots on a Balcony
  'on-location-walk-with-me-and-scoots-on-a-balcony::on-location':
    '/artwork/series/on-location-balcony.webp',
  'on-location-walk-with-me-and-scoots-on-a-balcony::walk-and-hike-with-me':
    '/artwork/series/walk-with-me.webp',
  'on-location-walk-with-me-and-scoots-on-a-balcony::scoots-on-a-balcony':
    '/artwork/series/on-location-balcony.webp',

  // Read With Me books
  'read-with-me-frankenstein-pickwick-and-carol::frankenstein':
    '/artwork/series/frankenstein.webp',
  'read-with-me-frankenstein-pickwick-and-carol::the-pickwick-papers':
    '/artwork/series/pickwick-papers.webp',
  'read-with-me-frankenstein-pickwick-and-carol::a-christmas-carol':
    '/artwork/series/christmas-carol.webp',

  // Tale of the Tape, Watchalongs & Silent Films
  'tale-of-the-tape-watchalongs-and-silent-films::tale-of-the-tape':
    '/artwork/series/tale-of-the-tape.webp',
  'tale-of-the-tape-watchalongs-and-silent-films::watchalongs':
    '/artwork/series/tale-of-the-tape.webp',
  'tale-of-the-tape-watchalongs-and-silent-films::silent-films-sleepers':
    '/artwork/series/tale-of-the-tape.webp',
};

const SERIES_ARTWORK: Record<string, string> = {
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

  // Original Series (Fiction)
  'nuns-in-space-the-stan-chronicles': '/artwork/series/nuns-in-space.webp',
  'get-besos': '/artwork/series/get-besos.webp',
  'big-farm-in-the-sky-p-i': '/artwork/series/big-farm-pi.webp',
  'girl-from-the-themepark': '/artwork/series/girl-from-themepark.webp',
  'get-besos-in-the-sky-p-i': '/artwork/series/get-besos-sky-pi.webp',
  'content-multiplex': '/artwork/series/content-multiplex.webp',
  'otter-things': '/artwork/series/otter-things.webp',
  'journey-into-the-world-of-friends': '/artwork/series/journey-world-of-friends.webp',
  'tales-of-lady-witchbeard': '/artwork/series/lady-witchbeard.webp',
  'after-the-glass-slipper': '/artwork/series/after-glass-slipper.webp',
  'superdull-stories': '/artwork/series/superdull-stories.webp',
  'make-great-pets': '/artwork/series/make-great-pets.webp',
  'spice-friends': '/artwork/series/spice-friends.webp',
  'journey-into-the-land-of-tomorrow': '/artwork/series/land-of-tomorrow.webp',
  'the-adventures-of-dr-triangle-and-isosceles': '/artwork/series/dr-triangle.webp',
  'nothing-works-everything-happens': '/artwork/series/nothing-works.webp',
  'as-the-north-pole-turns': '/artwork/series/north-pole-turns.webp',
  'checking-into-boredom': '/artwork/series/checking-into-boredom.webp',
  'happiest-holiday-shop': '/artwork/series/happiest-holiday-shop.webp',
  'the-great-holiday-cookie-adventure': '/artwork/series/holiday-cookie.webp',
  dreamquilt: '/artwork/series/dreamquilt.webp',

  // Read-Alongs
  'read-with-me-frankenstein-pickwick-and-carol': '/artwork/series/read-with-me.webp',
  'alba-salix-table-read': '/artwork/series/alba-salix.webp',

  // Non-Fiction & Ramble
  'trending-tuesday-and-improv-stories': '/artwork/series/trending-tuesday.webp',
  'all-intros-compilations': '/artwork/series/all-intros.webp',
  'all-night-marathons': '/artwork/series/all-night-marathons.webp',
  napcasts: '/artwork/series/napcasts.webp',
  'on-location-walk-with-me-and-scoots-on-a-balcony': '/artwork/series/on-location-balcony.webp',
  'theme-parks-parades-and-brick-builder-incl-ray': '/artwork/series/theme-parks-ray.webp',
  crossovers: '/artwork/series/crossovers.webp',
  'retrospectives-milestones-and-behind-the-scenes': '/artwork/series/retrospectives-bts.webp',
  'seasonal-holiday-and-state-fair-specials': '/artwork/series/seasonal-fair.webp',
  'catalogs-and-flyers': '/artwork/series/catalogs-flyers.webp',
  'real-time-recipes-builds-and-shopping': '/artwork/series/real-time.webp',
  'bored-game-and-magic-unboxing': '/artwork/series/bored-game-unboxing.webp',
  'nature-talks-back-bernie-the-butterfly': '/artwork/series/bernie-butterfly.webp',
  'live-shows': '/artwork/series/live-shows.webp',
  'may-the-fourth-specials': '/artwork/series/may-the-fourth.webp',

  // Bonus & Posty Editions
  'posty-super-deluxe': '/artwork/series/swm-plus-posty.webp',
  'posty-special-editions': '/artwork/series/swm-plus-posty.webp',
  'subscriber-summer': '/artwork/series/subscriber-summer.webp',
  'bonus-specials': '/artwork/series/bonus-specials.webp',
  'borefriends-and-borebesties': '/artwork/series/borefriends.webp',

  // Feed Updates & Notices
  'audio-news': '/artwork/series/audio-news.webp',
  'welcome-and-subscription-notices': '/artwork/series/welcome-notices.webp',
  'content-warning-on-archives': '/artwork/series/swm-classic-archive.webp',
};

const GENERIC_FEED_ARTWORK_PATTERNS = [
  /SWM_Square_Logov2_emily/i,
  /Untitled_design\.png/i,
  /sleep_with_me_artwork3000x3000/i,
  /\/artwork\/art_(?:full|bonus|story)\./i,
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
  if (channelArtworks.some((ch) => ch && ch.trim() === trimmed)) return true;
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
    if (SUB_SERIES_ARTWORK[subKey]) {
      return SUB_SERIES_ARTWORK[subKey];
    }
  }
  return SERIES_ARTWORK[sKey] ?? null;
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
