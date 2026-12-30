/**
 * Curated local WebP artwork registry for Sleep With Me series & sub-series.
 *
 * TV & film recap series and original shows use cohesive hand-inked indie-comic editorial
 * illustrations and public-domain classic book engravings, while channel-level covers
 * resolve directly from each live RSS feed's `<itunes:image>` with an original SVG fallback.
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

const SWM_OFFICIAL_ARTWORK = {
  themeParksRay:
    'https://f.prxu.org/7122/7994f738-aa48-4b01-9336-968314a06f8c/images/17267d6d-8d45-47b9-ac9c-76a70a9acf76/RaysDisneyHoliday_v01_3k.png',
  parades:
    'https://f.prxu.org/137/439c72f6-4038-43dc-be14-7976ecb76fc4/images/0129d3fd-da44-487d-9a48-e798bc73da6a/2019_MacyThanksgivingParadeRecap_v01_3k.png',
  swmPlusPosty:
    'https://supercast-storage-assets.b-cdn.net/network/240/artwork/small-b3aac1e1d6691991ca1aa353c6374564.jpg',
  nunsInSpace:
    'https://f.prxu.org/7122/075eeef3-0243-4375-9cb6-19f43538d88d/images/9de0eacd-091e-42a3-8b5d-5d15daea4a7b/Nuns_In_Space.jpg',
  journeyWorldOfFriends:
    'https://f.prxu.org/7122/149612e0-45d4-4501-a9f2-f42f1e8fb4ef/images/14d862ec-50cb-4e6f-9438-7c0fb0afb44c/Journey_Into_The_World_Of_Friends.jpg',
  ladyWitchbeard:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2015/07/SWM-Witchbeard-purp-v01-2000px.png',
  superdullStories:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2014/09/SWM_Superdull_300px.jpg',
  makeGreatPets:
    'https://f.prxu.org/7122/12e8cd2b-8f90-4b32-890f-e8810717bcc5/images/4d383dc9-7cd5-4087-9952-d013a2307561/Make_Great_Pets.jpg',
  spiceFriends:
    'https://f.prxu.org/7122/4527b267-6a24-4d56-b783-f7a1ef4bbca9/images/aa7ddf97-dc76-4964-bd41-361b12c2db48/Cinnamon_Stick_Spicefriends_logo.png',
  trendingTuesday:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2016/08/SWM_Trending_Tuesdays_300px.jpg',
  crossovers:
    'https://f.prxu.org/7122/6908deee-c2a1-4d68-94d6-e1f8c301fb36/images/3e94e033-d78a-4ff3-b59f-f04e6d9835b5/Cozy-Critters_FINAL.png',
  retrospectivesBts:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2016/09/sleep-to-strange-v01-600px.png',
  boredGameUnboxing:
    'https://f.prxu.org/137/a627e67f-26b5-42a7-8e88-7a0502e11272/images/5ab133e7-820c-45e0-8f86-f9f20766bcd4/BoredGame_Unboxing.png',
  bernieButterfly:
    'https://www.sleepwithmepodcast.com/wp-content/uploads/2018/05/swm-bernie-tote.jpg',
  bonusSpecials:
    'https://f.prxu.org/137/93350936-d696-497a-a2e1-38121df3cfc8/images/0c8cbc1b-724e-42b1-972e-8d8dfd0cb15a/SWM_Selection_Box_Episode_copy.jpg',
  audioNews:
    'https://supercast-storage-assets.b-cdn.net/channel/5355/artwork/small-291d84c9bb097c8c94ee965957884290.png',
  welcomeNotices:
    'https://supercast-storage-assets.b-cdn.net/channel/5333/artwork/small-9ef3ecffed722400d444c908f8494342.jpeg',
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

  // Theme Parks & Parades With Ray
  'theme-parks-and-parades-with-ray::theme-parks-and-rides-with-ray':
    SWM_OFFICIAL_ARTWORK.themeParksRay,
  'theme-parks-and-parades-with-ray::parades': SWM_OFFICIAL_ARTWORK.parades,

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

  // Posty Special Editions
  'posty-special-editions::super-deluxe': SWM_OFFICIAL_ARTWORK.swmPlusPosty,
  'posty-special-editions::classic': SWM_OFFICIAL_ARTWORK.swmPlusPosty,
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

  // Original Series (Fiction)
  'nuns-in-space-the-stan-chronicles': SWM_OFFICIAL_ARTWORK.nunsInSpace,
  'get-besos': '/artwork/series/get-besos.webp',
  'big-farm-in-the-sky-p-i': '/artwork/series/big-farm-pi.webp',
  'girl-from-the-themepark': '/artwork/series/girl-from-themepark.webp',
  'get-besos-in-the-sky-p-i': '/artwork/series/get-besos-sky-pi.webp',
  'content-multiplex': '/artwork/series/content-multiplex.webp',
  'otter-things': '/artwork/series/otter-things.webp',
  'journey-into-the-world-of-friends': SWM_OFFICIAL_ARTWORK.journeyWorldOfFriends,
  'tales-of-lady-witchbeard': SWM_OFFICIAL_ARTWORK.ladyWitchbeard,
  'after-the-glass-slipper': '/artwork/series/after-glass-slipper.webp',
  'superdull-stories': SWM_OFFICIAL_ARTWORK.superdullStories,
  'make-great-pets': SWM_OFFICIAL_ARTWORK.makeGreatPets,
  'spice-friends': SWM_OFFICIAL_ARTWORK.spiceFriends,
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

  // Non-Fiction & Ramble
  'trending-tuesday': SWM_OFFICIAL_ARTWORK.trendingTuesday,
  'standalone-stories-and-specials': '/artwork/series/standalone-stories.webp',
  'all-intros-compilations': '/artwork/series/all-intros.webp',
  'all-night-marathons': '/artwork/series/all-night-marathons.webp',
  napcasts: '/artwork/series/napcasts.webp',
  'on-location-walk-with-me-and-scoots-on-a-balcony': '/artwork/series/on-location-balcony.webp',
  'theme-parks-and-parades-with-ray': SWM_OFFICIAL_ARTWORK.themeParksRay,
  crossovers: SWM_OFFICIAL_ARTWORK.crossovers,
  'retrospectives-milestones-and-behind-the-scenes': SWM_OFFICIAL_ARTWORK.retrospectivesBts,
  'seasonal-holiday-and-state-fair-specials': '/artwork/series/seasonal-fair.webp',
  'catalogs-and-flyers': '/artwork/series/catalogs-flyers.webp',
  'real-time-recipes-builds-and-shopping': '/artwork/series/real-time.webp',
  'bored-game-and-magic-unboxing': SWM_OFFICIAL_ARTWORK.boredGameUnboxing,
  'nature-talks-back-bernie-the-butterfly': SWM_OFFICIAL_ARTWORK.bernieButterfly,
  'live-shows': '/artwork/series/live-shows.webp',

  // Bonus & Posty Editions
  'posty-special-editions': SWM_OFFICIAL_ARTWORK.swmPlusPosty,
  'posty-total-request': SWM_OFFICIAL_ARTWORK.swmPlusPosty,
  'subscriber-summer': '/artwork/series/subscriber-summer.webp',
  'bonus-specials': SWM_OFFICIAL_ARTWORK.bonusSpecials,

  // Feed Updates & Notices
  'audio-news': SWM_OFFICIAL_ARTWORK.audioNews,
  'welcome-and-subscription-notices': SWM_OFFICIAL_ARTWORK.welcomeNotices,
  'content-warning-on-archives': SWM_OFFICIAL_ARTWORK.swmClassicArchive,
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
