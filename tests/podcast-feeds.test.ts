import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onRequest as plusFeedPagesFunction } from '../functions/feeds/plus/[[path]].ts';
import {
  assertNoSecretTokensInStrings,
  buildSeriesFeeds,
  templatizeSupercastEnclosureUrl,
} from '../server/seriesFeedsBuilder.ts';
import { buildCatalogFromParsedFeeds } from '../src/lib/catalog/builder.ts';
import { parseRssFeed } from '../src/lib/catalog/rssParser.ts';
import { EMPTY_FEED_CONFIG } from '../src/lib/feedRegistry.ts';
import {
  analyzeMissingPlusSlots,
  buildOpmlDocument,
  buildPodcastAppDeepLink,
  buildSeriesFeedUrl,
  extractSupercastEnclosurePrefix,
  extractSupercastToken,
  getDefaultPodcastApp,
  hydratePlusFeedTemplate,
  makeFeedFileName,
  makeSeriesFeedSlug,
  normalizeSupercastInputToFeedUrl,
  parseFeedFileName,
  type SeriesFeedManifestEntry,
} from '../src/lib/podcastFeeds.ts';
import { buildUrlForState, parseRouteFromLocation } from '../src/lib/routing.ts';
import { EMPTY_SERIES_PATH } from '../src/types/podcast.ts';

const SAMPLE_FREE_FULL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Sleep With Me</title>
    <itunes:image href="https://f.prxu.org/137/images/show-cover.jpg" />
    <item>
      <title>The Snowplow | The Good Place to Sleep S3 E4</title>
      <guid>prx-good-place-s3e4</guid>
      <pubDate>Mon, 02 Jan 2023 08:00:00 GMT</pubDate>
      <itunes:duration>4120</itunes:duration>
      <enclosure url="https://dts.podtrac.com/redirect.mp3/prx/gp-s3e4.mp3" length="65000000" type="audio/mpeg" />
      <description>A cozy recap of The Good Place.</description>
    </item>
    <item>
      <title>Jeremy Bearimy | The Good Place to Sleep S3 E5</title>
      <guid>prx-good-place-s3e5</guid>
      <pubDate>Thu, 05 Jan 2023 08:00:00 GMT</pubDate>
      <itunes:duration>4300</itunes:duration>
      <enclosure url="https://dts.podtrac.com/redirect.mp3/prx/gp-s3e5.mp3" length="68000000" type="audio/mpeg" />
      <description>Time folds into a dot.</description>
    </item>
  </channel>
</rss>`;

const SAMPLE_FREE_STORY_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Sleep With Me Story Only</title>
    <itunes:image href="https://f.prxu.org/137/images/story-cover.jpg" />
    <item>
      <title>The Snowplow | The Good Place to Sleep S3 E4 (Story Only)</title>
      <guid>prx-good-place-s3e4-story</guid>
      <pubDate>Mon, 02 Jan 2023 08:00:00 GMT</pubDate>
      <itunes:duration>2900</itunes:duration>
      <enclosure url="https://dts.podtrac.com/redirect.mp3/prx/gp-s3e4-story.mp3" length="45000000" type="audio/mpeg" />
      <description>Story-only version of The Snowplow.</description>
    </item>
  </channel>
</rss>`;

const BUILD_SECRET_FULL = 'BuildFullSecretToken999';
const BUILD_SECRET_BONUS = 'BuildBonusSecretToken888';

const SAMPLE_PLUS_FULL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:supercast="https://supercast.com/ns">
  <channel>
    <title>Sleep With Me Plus - Full</title>
    <itunes:image href="https://cdn.supercast.com/swm-plus-cover.jpg" />
    <item>
      <title>1499 - Frankenstein, Part 1 | Read With Me</title>
      <supercast:episode_id>9001</supercast:episode_id>
      <guid>https://feeds.supercast.com/item/9001?key=${BUILD_SECRET_FULL}</guid>
      <pubDate>Mon, 01 Jan 2024 08:00:00 GMT</pubDate>
      <itunes:duration>3600</itunes:duration>
      <enclosure url="https://feeds.supercast.com/feedAAA1/ep9001.mp3?key=${BUILD_SECRET_FULL}&amp;v=2" length="55000000" type="audio/mpeg" />
      <description><![CDATA[<p>Chapter one of Frankenstein.</p><p><strong><a href="https://feeds.supercast.com/manage/${BUILD_SECRET_FULL}">Manage Subscription</a></strong></p>]]></description>
    </item>
  </channel>
</rss>`;

const SAMPLE_PLUS_BONUS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:supercast="https://supercast.com/ns">
  <channel>
    <title>Sleep With Me Plus - Bonus</title>
    <itunes:image href="https://cdn.supercast.com/swm-plus-bonus.jpg" />
    <item>
      <title>Frankenstein, Part 2 | Bonus Read With Me</title>
      <supercast:episode_id>9002</supercast:episode_id>
      <guid>https://feeds.supercast.com/item/9002?key=${BUILD_SECRET_BONUS}</guid>
      <pubDate>Thu, 04 Jan 2024 08:00:00 GMT</pubDate>
      <itunes:duration>3900</itunes:duration>
      <enclosure url="https://feeds.supercast.com/feedBBB2/ep9002.mp3?key=${BUILD_SECRET_BONUS}&amp;v=1" length="59000000" type="audio/mpeg" />
      <description>Chapter two bonus edition.</description>
    </item>
  </channel>
</rss>`;

describe('podcastFeeds slugging, parsing & deep links', () => {
  it('builds and parses series and sub-series feed filenames safely', () => {
    const slug = makeSeriesFeedSlug('Star Trek', 'The Next Generation');
    assert.equal(slug, 'star-trek--the-next-generation');
    assert.equal(makeFeedFileName(slug, 'full'), 'star-trek--the-next-generation.xml');
    assert.equal(makeFeedFileName(slug, 'story'), 'star-trek--the-next-generation-story.xml');

    assert.deepEqual(parseFeedFileName('star-trek--the-next-generation.xml'), {
      slug: 'star-trek--the-next-generation',
      cut: 'full',
    });
    assert.deepEqual(parseFeedFileName('star-trek--the-next-generation-story.xml'), {
      slug: 'star-trek--the-next-generation',
      cut: 'story',
    });

    // Reject path traversal and internal template names
    assert.equal(parseFeedFileName('../secret.xml'), null);
    assert.equal(parseFeedFileName('_templates/star-trek.xml'), null);
    assert.equal(parseFeedFileName('_hidden.xml'), null);
    assert.equal(parseFeedFileName('star-trek.json'), null);
  });

  it('extracts Supercast feed tokens and enclosure prefixes', () => {
    assert.equal(
      extractSupercastToken('https://feeds.supercast.com/feeds/AbCdEf123456'),
      'AbCdEf123456'
    );
    assert.equal(extractSupercastToken('https://example.com/feeds/AbCdEf123456'), null);
    assert.equal(extractSupercastToken('https://feeds.supercast.com/feeds/short'), null);

    assert.equal(
      extractSupercastEnclosurePrefix(
        'https://feeds.supercast.com/feedAAA1/ep123.mp3?key=AbCdEf123456&v=1'
      ),
      'feedAAA1'
    );
    assert.equal(
      extractSupercastEnclosurePrefix('https://feeds.supercast.com/feeds/AbCdEf123456'),
      null
    );
  });

  it('picks safe OS defaults and builds valid podcast app deep links', () => {
    assert.equal(getDefaultPodcastApp('ios'), 'apple');
    assert.equal(getDefaultPodcastApp('macos'), 'apple');
    assert.equal(getDefaultPodcastApp('android'), 'copy');
    assert.equal(getDefaultPodcastApp('desktop'), 'copy');

    const rssUrl = 'https://sleep-with-me-player.pages.dev/feeds/frankenstein.xml';
    assert.equal(
      buildPodcastAppDeepLink('apple', rssUrl),
      'podcast://sleep-with-me-player.pages.dev/feeds/frankenstein.xml'
    );
    assert.equal(
      buildPodcastAppDeepLink('pocketcasts', rssUrl),
      'pktc://subscribe/sleep-with-me-player.pages.dev/feeds/frankenstein.xml'
    );
    assert.equal(
      buildPodcastAppDeepLink('overcast', rssUrl),
      `overcast://x-callback-url/add?url=${encodeURIComponent(rssUrl)}`
    );
    assert.equal(
      buildPodcastAppDeepLink('antennapod', rssUrl),
      'antennapod-subscribe://sleep-with-me-player.pages.dev/feeds/frankenstein.xml'
    );
    assert.equal(buildPodcastAppDeepLink('copy', rssUrl), null);
  });

  it('builds free and SWM+ feed URLs including optional prefix overrides', () => {
    const freeUrl = buildSeriesFeedUrl({
      origin: 'https://sleep-with-me-player.pages.dev/',
      slug: 'frankenstein',
      cut: 'story',
      source: 'free',
    });
    assert.equal(freeUrl, 'https://sleep-with-me-player.pages.dev/feeds/frankenstein-story.xml');

    const plusUrl = buildSeriesFeedUrl({
      origin: 'https://sleep-with-me-player.pages.dev',
      slug: 'frankenstein',
      cut: 'full',
      source: 'plus',
      paidFeeds: {
        ...EMPTY_FEED_CONFIG,
        fullUrl: 'https://feeds.supercast.com/feeds/UserFullTok111',
        bonusUrl: 'https://feeds.supercast.com/feeds/UserBonusTok222',
      },
      plusSlots: ['full', 'bonus'],
      detectedPrefixes: { full: 'feedAAA1', bonus: 'altPref9' },
      defaultPrefixes: { full: 'feedAAA1', bonus: 'feedBBB2' },
    });

    assert.equal(
      plusUrl,
      'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=UserFullTok111&b=UserBonusTok222&pb=altPref9'
    );
  });

  it('generates valid OPML 2.0 grouped by category with XML escaping', () => {
    const opml = buildOpmlDocument(
      [
        {
          title: 'Sleep With Me — Star Trek: TNG & More',
          xmlUrl: 'https://example.com/feeds/plus/star-trek.xml?f=tok123&b=tok456',
          categoryLabel: 'TV & Film',
        },
      ],
      'Sleep With Me (SWM+)'
    );

    assert.match(opml, /<opml version="2\.0">/);
    assert.match(opml, /Sleep With Me — TV &amp; Film/);
    assert.match(opml, /xmlUrl="https:\/\/example\.com\/feeds\/plus\/star-trek\.xml\?f=tok123&amp;b=tok456"/);
  });

  it('parses and serializes the /feeds SPA route cleanly', () => {
    const parsed = parseRouteFromLocation({ pathname: '/feeds', search: '' });
    assert.equal(parsed.tab, 'feeds');

    const built = buildUrlForState({
      tab: 'feeds',
      seriesPath: EMPTY_SERIES_PATH,
      searchQuery: '',
      selectedCategory: 'all',
      selectedSeries: null,
      typeFilter: 'all',
      cutFilter: 'all',
    });
    assert.equal(built, '/feeds');
  });

  it('normalizes Supercast URLs or bare tokens and identifies only missing slots for export', () => {
    assert.equal(
      normalizeSupercastInputToFeedUrl('https://feeds.supercast.com/feeds/AbCdEf123456'),
      'https://feeds.supercast.com/feeds/AbCdEf123456'
    );
    assert.equal(
      normalizeSupercastInputToFeedUrl('AbCdEf123456'),
      'https://feeds.supercast.com/feeds/AbCdEf123456'
    );
    assert.equal(normalizeSupercastInputToFeedUrl('https://example.com/feeds/AbCdEf123456'), null);
    assert.equal(normalizeSupercastInputToFeedUrl('bad!'), null);

    const entries: SeriesFeedManifestEntry[] = [
      {
        slug: 'frankenstein',
        series: 'Frankenstein',
        subSeries: null,
        category: 'read-along',
        categoryLabel: 'Read With Me',
        title: 'Frankenstein',
        isSerial: true,
        freeFullCount: 22,
        freeStoryCount: 10,
        plusFullCount: 35,
        plusStoryCount: 10,
        plusFullSlots: ['full', 'bonus'],
        plusStorySlots: ['story'],
        artworkUrl: '',
      },
      {
        slug: 'posty-special-editions',
        series: 'Posty Special Editions',
        subSeries: null,
        category: 'bonus-editions',
        categoryLabel: 'Posty & Bonus',
        title: 'Posty Special Editions',
        isSerial: false,
        freeFullCount: 0,
        freeStoryCount: 0,
        plusFullCount: 224,
        plusStoryCount: 0,
        plusFullSlots: ['bonus'],
        plusStorySlots: [],
        artworkUrl: '',
      },
    ];

    // No tokens saved: needs full & bonus (bonus strictly required by Posty)
    const noneSaved = analyzeMissingPlusSlots(entries, 'full', EMPTY_FEED_CONFIG);
    assert.deepEqual(noneSaved.missingSlots, ['full', 'bonus']);
    assert.deepEqual(noneSaved.requiredSlots, ['bonus']);
    assert.equal(noneSaved.unexportableCount, 2);
    assert.equal(noneSaved.exportableCount, 0);

    // Full saved only: Frankenstein is exportable, Posty still needs bonus
    const fullSaved = analyzeMissingPlusSlots(entries, 'full', {
      ...EMPTY_FEED_CONFIG,
      fullUrl: 'https://feeds.supercast.com/feeds/UserFullTok111',
    });
    assert.deepEqual(fullSaved.missingSlots, ['bonus']);
    assert.deepEqual(fullSaved.requiredSlots, ['bonus']);
    assert.equal(fullSaved.unexportableCount, 1);
    assert.equal(fullSaved.exportableCount, 1);

    // Full + Bonus saved: nothing missing
    const bothSaved = analyzeMissingPlusSlots(entries, 'full', {
      ...EMPTY_FEED_CONFIG,
      fullUrl: 'https://feeds.supercast.com/feeds/UserFullTok111',
      bonusUrl: 'https://feeds.supercast.com/feeds/UserBonusTok222',
    });
    assert.deepEqual(bothSaved.missingSlots, []);
    assert.equal(bothSaved.unexportableCount, 0);
    assert.equal(bothSaved.exportableCount, 2);
  });
});

describe('seriesFeedsBuilder & stateless SWM+ hydration', () => {
  it('generates serial free RSS feeds with JPEG artwork and scrubs SWM+ templates with zero leaks', () => {
    const freeCatalog = buildCatalogFromParsedFeeds(
      parseRssFeed(SAMPLE_FREE_FULL_XML, 'full'),
      { channelArtwork: '', items: [] },
      parseRssFeed(SAMPLE_FREE_STORY_XML, 'story'),
      null,
      { channelArtwork: '', items: [] },
      { enableSyntheticStoryCuts: false }
    );

    const plusCatalog = buildCatalogFromParsedFeeds(
      parseRssFeed(SAMPLE_PLUS_FULL_XML, 'full'),
      parseRssFeed(SAMPLE_PLUS_BONUS_XML, 'bonus'),
      { channelArtwork: '', items: [] },
      null,
      { channelArtwork: '', items: [] },
      { enableSyntheticStoryCuts: false }
    );

    const built = buildSeriesFeeds({
      freeCatalog,
      plusCatalog,
      plusSlotTokens: {
        full: BUILD_SECRET_FULL,
        bonus: BUILD_SECRET_BONUS,
      },
      mappingUpdatedAt: '2026-12-30T00:00:00.000Z',
      siteOrigin: 'https://sleep-with-me-player.pages.dev',
    });

    // Free Good Place serial feed + story feed
    const gpFull = built.freeFiles.get('the-good-place-to-sleep.xml');
    const gpStory = built.freeFiles.get('the-good-place-to-sleep-story.xml');
    assert.ok(gpFull, 'expected free full feed for The Good Place');
    assert.ok(gpStory, 'expected free story feed for The Good Place');
    assert.match(gpFull, /<itunes:type>serial<\/itunes:type>/);
    assert.match(gpFull, /<itunes:season>3<\/itunes:season>/);
    assert.match(gpFull, /<itunes:episode>4<\/itunes:episode>/);
    assert.match(gpFull, /<itunes:block>yes<\/itunes:block>/);
    assert.match(gpFull, /<podcast:locked>yes<\/podcast:locked>/);
    assert.match(gpFull, /<itunes:image href="https:\/\/f\.prxu\.org\/137\/images\/show-cover\.jpg" \/>/);
    assert.doesNotMatch(gpFull, /\.webp/i);

    // SWM+ multi-slot template (Full + Bonus) for Frankenstein must contain ZERO build secrets
    const frankTemplate = built.plusTemplates.get('frankenstein.xml');
    assert.ok(frankTemplate, 'expected SWM+ template for Frankenstein');
    assert.equal(frankTemplate.includes(BUILD_SECRET_FULL), false);
    assert.equal(frankTemplate.includes(BUILD_SECRET_BONUS), false);
    assert.match(frankTemplate, /\{\{TOKEN_FULL\}\}/);
    assert.match(frankTemplate, /\{\{TOKEN_BONUS\}\}/);

    // Leak detector should reject leaked secrets
    assert.throws(() =>
      assertNoSecretTokensInStrings([['bad.xml', `oops ${BUILD_SECRET_FULL}`]], [BUILD_SECRET_FULL])
    );

    // Hydrate with BOTH user tokens -> keeps both Full & Bonus items
    const bothHydrated = hydratePlusFeedTemplate(
      frankTemplate,
      new URLSearchParams('f=ListenerFull777&b=ListenerBonus666'),
      'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=ListenerFull777&b=ListenerBonus666'
    );
    assert.equal(bothHydrated.ok, true);
    if (bothHydrated.ok) {
      assert.equal(bothHydrated.itemCount, 2);
      assert.match(
        bothHydrated.xml,
        /https:\/\/feeds\.supercast\.com\/feedAAA1\/ep9001\.mp3\?key=ListenerFull777&amp;v=2/
      );
      assert.match(
        bothHydrated.xml,
        /https:\/\/feeds\.supercast\.com\/feedBBB2\/ep9002\.mp3\?key=ListenerBonus666&amp;v=1/
      );
      assert.equal(bothHydrated.etag.includes('ListenerFull777'), false);
    }

    // Hydrate with ONLY Full token -> drops Bonus item cleanly instead of emitting broken links
    const fullOnlyHydrated = hydratePlusFeedTemplate(
      frankTemplate,
      new URLSearchParams('f=ListenerFull777'),
      'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=ListenerFull777'
    );
    assert.equal(fullOnlyHydrated.ok, true);
    if (fullOnlyHydrated.ok) {
      assert.equal(fullOnlyHydrated.itemCount, 1);
      assert.doesNotMatch(fullOnlyHydrated.xml, /ep9002\.mp3/);
      assert.doesNotMatch(fullOnlyHydrated.xml, /\{\{TOKEN_/);
    }

    // Invalid token rejected with 400
    const badToken = hydratePlusFeedTemplate(
      frankTemplate,
      new URLSearchParams('f=bad!'),
      'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=bad!'
    );
    assert.equal(badToken.ok, false);
    if (!badToken.ok) assert.equal(badToken.status, 400);
  });

  it('templatizeSupercastEnclosureUrl only matches expected Supercast token', () => {
    const ok = templatizeSupercastEnclosureUrl(
      'https://feeds.supercast.com/abc12345/ep1.mp3?key=SecretTok999&v=3',
      'full',
      'SecretTok999'
    );
    assert.deepEqual(ok, {
      templateUrl: 'https://feeds.supercast.com/{{PREFIX_FULL}}/ep1.mp3?key={{TOKEN_FULL}}&v=3',
      prefix: 'abc12345',
    });

    assert.equal(
      templatizeSupercastEnclosureUrl(
        'https://feeds.supercast.com/abc12345/ep1.mp3?key=WrongToken&v=3',
        'full',
        'SecretTok999'
      ),
      null
    );
  });

  it('Cloudflare Pages Function blocks _templates, hydrates valid requests, and returns 304 on ETag match', async () => {
    const plusCatalog = buildCatalogFromParsedFeeds(
      parseRssFeed(SAMPLE_PLUS_FULL_XML, 'full'),
      { channelArtwork: '', items: [] },
      { channelArtwork: '', items: [] },
      null,
      { channelArtwork: '', items: [] },
      { enableSyntheticStoryCuts: false }
    );
    const built = buildSeriesFeeds({
      plusCatalog,
      plusSlotTokens: { full: BUILD_SECRET_FULL },
      mappingUpdatedAt: '2026-12-30T00:00:00.000Z',
    });
    const frankTemplate = built.plusTemplates.get('frankenstein.xml')!;

    const mockAssets = {
      async fetch(input: RequestInfo | URL): Promise<Response> {
        const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        if (u.pathname === '/feeds/plus/_templates/frankenstein.xml') {
          return new Response(frankTemplate, { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      },
    };

    // 1. Direct request to _templates/* must 404
    const blockedRes = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/_templates/frankenstein.xml'
      ),
      env: { ASSETS: mockAssets },
      params: { path: ['_templates', 'frankenstein.xml'] },
    });
    assert.equal(blockedRes.status, 404);

    // 2. Valid subscriber request returns 200 with private cache & ETag
    const okRes = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123'
      ),
      env: { ASSETS: mockAssets },
      params: { path: ['frankenstein.xml'] },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'application/rss+xml; charset=utf-8');
    assert.equal(okRes.headers.get('cache-control'), 'private, max-age=1800');
    const etag = okRes.headers.get('etag');
    assert.ok(etag);
    const body = await okRes.text();
    assert.match(body, /key=SubscriberTok123/);

    // 3. Revalidation with matching If-None-Match returns 304 Not Modified
    const notModRes = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123',
        { headers: { 'If-None-Match': etag } }
      ),
      env: { ASSETS: mockAssets },
      params: { path: ['frankenstein.xml'] },
    });
    assert.equal(notModRes.status, 304);
    assert.equal(notModRes.headers.get('cache-control'), 'private, max-age=1800');
  });
});
