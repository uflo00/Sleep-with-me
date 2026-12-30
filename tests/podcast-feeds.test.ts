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

  it('prevents $ replacement-pattern injection and canonicalizes canonicalSelfUrl to allowlisted params (P0-2)', () => {
    const plusCatalog = buildCatalogFromParsedFeeds(
      parseRssFeed(SAMPLE_PLUS_FULL_XML, 'full'),
      parseRssFeed(SAMPLE_PLUS_BONUS_XML, 'bonus'),
      { channelArtwork: '', items: [] },
      null,
      { channelArtwork: '', items: [] },
      { enableSyntheticStoryCuts: false }
    );
    const built = buildSeriesFeeds({
      plusCatalog,
      plusSlotTokens: { full: BUILD_SECRET_FULL, bonus: BUILD_SECRET_BONUS },
      mappingUpdatedAt: '2026-12-30T00:00:00.000Z',
    });
    const frankTemplate = built.plusTemplates.get('frankenstein.xml')!;

    // 1. Unknown params, $ patterns in query, userinfo, and hash are all stripped
    const queryWithNoise =
      "f=ListenerFull777&b=ListenerBonus666&pb=altPref9&evil=$`$`$`$&$$$'$1&utm=foo";
    const res1 = hydratePlusFeedTemplate(
      frankTemplate,
      new URLSearchParams(queryWithNoise),
      `https://user:pass@sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?${queryWithNoise}#frag`
    );
    assert.equal(res1.ok, true);
    if (res1.ok) {
      assert.ok(
        res1.xml.includes(
          '<atom:link href="https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=ListenerFull777&amp;b=ListenerBonus666&amp;pb=altPref9" rel="self" type="application/rss+xml" />'
        )
      );
      assert.equal(res1.xml.includes('evil'), false);
      assert.equal(res1.xml.includes('utm'), false);
      assert.equal(res1.xml.includes('frag'), false);
      assert.equal(res1.xml.includes('user:pass'), false);
      assert.equal(res1.xml.includes('{{SELF_URL}}'), false);
      assert.equal(res1.xml.split('<?xml').length, 2);
    }

    // 2. $ patterns inside the pathname itself are emitted literally (XML-escaped), never expanded
    const res2 = hydratePlusFeedTemplate(
      frankTemplate,
      new URLSearchParams('f=ListenerFull777'),
      "https://sleep-with-me-player.pages.dev/feeds/plus/$&$'$$$1.xml?f=ListenerFull777"
    );
    assert.equal(res2.ok, true);
    if (res2.ok) {
      assert.ok(
        res2.xml.includes(
          '<atom:link href="https://sleep-with-me-player.pages.dev/feeds/plus/$&amp;$&apos;$$$1.xml?f=ListenerFull777"'
        )
      );
      assert.equal(res2.xml.includes('{{SELF_URL}}'), false);
      assert.equal(res2.xml.split('<?xml').length, 2);
    }

    // 3. Disallowed schemes, protocol-relative URLs, and malformed URLs yield empty href safely
    for (const badSelfUrl of ['javascript:alert(1)', '//evil.example/a.xml', '/\\evil.example/a.xml', 'not-a-url']) {
      const resBad = hydratePlusFeedTemplate(
        frankTemplate,
        new URLSearchParams('f=ListenerFull777'),
        badSelfUrl
      );
      assert.equal(resBad.ok, true);
      if (resBad.ok) {
        assert.ok(resBad.xml.includes('<atom:link href=""'));
        assert.equal(resBad.xml.includes('javascript:'), false);
        assert.equal(resBad.xml.includes('evil.example'), false);
      }
    }
  });

  it('scopes token/prefix/self-url substitutions strictly to enclosure url and atom:link href (P3-2)', () => {
    const templateWithPlaceholdersInText = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <!--swm:meta hash=abc123456789 prefixes=full=feedAAA1-->
    <title>Test Series</title>
    <atom:link href="{{SELF_URL}}" rel="self" type="application/rss+xml" />
    <!--swm:slot=full-->
    <item>
      <title>Episode {{TOKEN_FULL}} {{PREFIX_FULL}}</title>
      <description>Text {{TOKEN_FULL}} {{PREFIX_FULL}} {{SELF_URL}} &lt;enclosure url=&quot;{{TOKEN_FULL}}&quot; /&gt;</description>
      <enclosure url="https://feeds.supercast.com/{{PREFIX_FULL}}/ep9001.mp3?key={{TOKEN_FULL}}&amp;v=2" length="1000" type="audio/mpeg" />
    </item>
    <!--/swm-->
  </channel>
</rss>`;

    const result = hydratePlusFeedTemplate(
      templateWithPlaceholdersInText,
      new URLSearchParams('f=SubscriberSecret777&pf=customPfx1'),
      'https://sleep-with-me-player.pages.dev/feeds/plus/test.xml?f=SubscriberSecret777&pf=customPfx1'
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.ok(
        result.xml.includes(
          '<enclosure url="https://feeds.supercast.com/customPfx1/ep9001.mp3?key=SubscriberSecret777&amp;v=2"'
        )
      );
      assert.ok(
        result.xml.includes(
          '<atom:link href="https://sleep-with-me-player.pages.dev/feeds/plus/test.xml?f=SubscriberSecret777&amp;pf=customPfx1"'
        )
      );
      const titleMatch = result.xml.match(/<title>Episode[^<]*<\/title>/);
      assert.equal(titleMatch?.[0], '<title>Episode {{TOKEN_FULL}} {{PREFIX_FULL}}</title>');

      const descMatch = result.xml.match(/<description>([\s\S]*?)<\/description>/);
      assert.ok(descMatch);
      assert.ok(descMatch[1].includes('{{TOKEN_FULL}}'));
      assert.ok(descMatch[1].includes('{{PREFIX_FULL}}'));
      assert.ok(descMatch[1].includes('{{SELF_URL}}'));
      assert.ok(descMatch[1].includes('&lt;enclosure url=&quot;{{TOKEN_FULL}}&quot; /&gt;'));
      assert.equal(descMatch[1].includes('SubscriberSecret777'), false);
      assert.equal(descMatch[1].includes('customPfx1'), false);
    }
  });

  it('Cloudflare Pages Function returns 404 on SPA HTML 200 fallback for missing templates (P2-10)', async () => {
    const spaAssets = {
      async fetch(): Promise<Response> {
        return new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    };

    const expectedSecurityHeaders: ReadonlyArray<[string, string]> = [
      ['referrer-policy', 'no-referrer'],
      ['x-content-type-options', 'nosniff'],
      ['x-frame-options', 'DENY'],
      ['permissions-policy', 'camera=(), microphone=(), geolocation=()'],
    ];

    for (const query of ['', '?f=SubscriberTok123']) {
      const res = await plusFeedPagesFunction({
        request: new Request(
          `https://sleep-with-me-player.pages.dev/feeds/plus/missing-series.xml${query}`
        ),
        env: { ASSETS: spaAssets },
        params: { path: ['missing-series.xml'] },
      });
      assert.equal(res.status, 404);
      assert.equal(await res.text(), 'Series feed not found.');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
      for (const [header, expected] of expectedSecurityHeaders) {
        assert.equal(res.headers.get(header), expected);
      }
    }
  });

  it('Cloudflare Pages Function emits security headers across 200, 304, 400, 404, 405, and 503 (P1-2/F-03)', async () => {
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
        const u = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        );
        if (u.pathname === '/feeds/plus/_templates/frankenstein.xml') {
          return new Response(frankTemplate, { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      },
    };

    const assertSecurityHeaders = (res: Response, label: string) => {
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer', `${label}: Referrer-Policy`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', `${label}: X-Content-Type-Options`);
      assert.equal(res.headers.get('x-frame-options'), 'DENY', `${label}: X-Frame-Options`);
      assert.equal(
        res.headers.get('permissions-policy'),
        'camera=(), microphone=(), geolocation=()',
        `${label}: Permissions-Policy`
      );
    };

    // 200 OK (also verifies unknown query params are stripped from <atom:link>)
    const res200 = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123&extra=evil'
      ),
      env: { ASSETS: mockAssets },
      params: { path: ['frankenstein.xml'] },
    });
    assert.equal(res200.status, 200);
    assertSecurityHeaders(res200, '200');
    assert.equal(res200.headers.get('cache-control'), 'private, max-age=1800');
    assert.equal(res200.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(res200.headers.get('content-type'), 'application/rss+xml; charset=utf-8');
    const etag = res200.headers.get('etag');
    assert.ok(etag);
    const xml200 = await res200.text();
    assert.equal(xml200.includes('extra=evil'), false);
    assert.ok(
      xml200.includes(
        '<atom:link href="https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123"'
      )
    );

    // 304 Not Modified
    const res304 = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123',
        { headers: { 'If-None-Match': etag } }
      ),
      env: { ASSETS: mockAssets },
      params: { path: ['frankenstein.xml'] },
    });
    assert.equal(res304.status, 304);
    assertSecurityHeaders(res304, '304');
    assert.equal(res304.headers.get('cache-control'), 'private, max-age=1800');
    assert.equal(res304.headers.get('etag'), etag);
    assert.equal(res304.headers.get('x-robots-tag'), 'noindex, nofollow');

    // 400 Bad Request (missing token & invalid token)
    for (const q of ['', '?f=bad!']) {
      const res400 = await plusFeedPagesFunction({
        request: new Request(
          `https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml${q}`
        ),
        env: { ASSETS: mockAssets },
        params: { path: ['frankenstein.xml'] },
      });
      assert.equal(res400.status, 400);
      assertSecurityHeaders(res400, `400(${q})`);
      assert.equal(res400.headers.get('cache-control'), 'no-store');
      assert.equal(res400.headers.get('x-robots-tag'), 'noindex, nofollow');
    }

    // 404 Not Found (_templates, invalid filename, missing template)
    const cases404: Array<{ path: string[]; url: string }> = [
      {
        path: ['_templates', 'frankenstein.xml'],
        url: 'https://sleep-with-me-player.pages.dev/feeds/plus/_templates/frankenstein.xml',
      },
      {
        path: ['../secret.xml'],
        url: 'https://sleep-with-me-player.pages.dev/feeds/plus/secret.xml',
      },
      {
        path: ['unknown-series.xml'],
        url: 'https://sleep-with-me-player.pages.dev/feeds/plus/unknown-series.xml?f=SubscriberTok123',
      },
    ];
    for (const c of cases404) {
      const res404 = await plusFeedPagesFunction({
        request: new Request(c.url),
        env: { ASSETS: mockAssets },
        params: { path: c.path },
      });
      assert.equal(res404.status, 404);
      assertSecurityHeaders(res404, `404(${c.path.join('/')})`);
      assert.equal(res404.headers.get('cache-control'), 'no-store');
    }

    // 405 Method Not Allowed
    const res405 = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123',
        { method: 'POST' }
      ),
      env: { ASSETS: mockAssets },
      params: { path: ['frankenstein.xml'] },
    });
    assert.equal(res405.status, 405);
    assertSecurityHeaders(res405, '405');
    assert.equal(res405.headers.get('allow'), 'GET, HEAD');

    // 503 Service Unavailable (missing ASSETS binding)
    const res503 = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123'
      ),
      env: {},
      params: { path: ['frankenstein.xml'] },
    });
    assert.equal(res503.status, 503);
    assertSecurityHeaders(res503, '503');
    assert.equal(res503.headers.get('cache-control'), 'no-store');
  });

  it('Cloudflare Pages Function returns sanitized 500 with security headers when ASSETS.fetch throws', async () => {
    const throwingAssets = {
      async fetch(): Promise<Response> {
        throw new Error('ASSETS internal storage failure /internal/path/secret.xml');
      },
    };

    const res500 = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123'
      ),
      env: { ASSETS: throwingAssets },
      params: { path: ['frankenstein.xml'] },
    });

    assert.equal(res500.status, 500);
    const body = await res500.text();
    assert.equal(body, 'Unable to generate series feed.');
    assert.equal(body.includes('/internal/path'), false);
    assert.equal(body.includes('ASSETS internal storage failure'), false);
    assert.equal(res500.headers.get('cache-control'), 'no-store');
    assert.equal(res500.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(res500.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res500.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res500.headers.get('x-frame-options'), 'DENY');
    assert.equal(
      res500.headers.get('permissions-policy'),
      'camera=(), microphone=(), geolocation=()'
    );

    const headRes500 = await plusFeedPagesFunction({
      request: new Request(
        'https://sleep-with-me-player.pages.dev/feeds/plus/frankenstein.xml?f=SubscriberTok123',
        { method: 'HEAD' }
      ),
      env: { ASSETS: throwingAssets },
      params: { path: ['frankenstein.xml'] },
    });
    assert.equal(headRes500.status, 500);
    assert.equal(await headRes500.text(), '');
    assert.equal(headRes500.headers.get('cache-control'), 'no-store');
    assert.equal(headRes500.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(headRes500.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(headRes500.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headRes500.headers.get('x-frame-options'), 'DENY');
    assert.equal(
      headRes500.headers.get('permissions-policy'),
      'camera=(), microphone=(), geolocation=()'
    );
  });

  it('Cloudflare Pages Function returns 400 with security headers on non-http(s) request.url (origin null)', async () => {
    const mockAssets = {
      async fetch(): Promise<Response> {
        throw new Error('ASSETS.fetch should not be called for non-http(s) URL');
      },
    };

    const res400 = await plusFeedPagesFunction({
      request: {
        method: 'GET',
        url: 'javascript:alert(1)',
        headers: new Headers(),
      } as unknown as Request,
      env: { ASSETS: mockAssets },
      params: { path: ['frankenstein.xml'] },
    });

    assert.equal(res400.status, 400);
    assert.equal(await res400.text(), 'Bad Request');
    assert.equal(res400.headers.get('cache-control'), 'no-store');
    assert.equal(res400.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(res400.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res400.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res400.headers.get('x-frame-options'), 'DENY');
    assert.equal(
      res400.headers.get('permissions-policy'),
      'camera=(), microphone=(), geolocation=()'
    );

    const headRes400 = await plusFeedPagesFunction({
      request: {
        method: 'HEAD',
        url: 'javascript:alert(1)',
        headers: new Headers(),
      } as unknown as Request,
      env: { ASSETS: mockAssets },
      params: { path: ['frankenstein.xml'] },
    });

    assert.equal(headRes400.status, 400);
    assert.equal(await headRes400.text(), '');
    assert.equal(headRes400.headers.get('cache-control'), 'no-store');
    assert.equal(headRes400.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(headRes400.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(headRes400.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headRes400.headers.get('x-frame-options'), 'DENY');
    assert.equal(
      headRes400.headers.get('permissions-policy'),
      'camera=(), microphone=(), geolocation=()'
    );
  });

  it('hydratePlusFeedTemplate resists ReDoS on unclosed tags and resists attribute-value smuggling', () => {
    // 1. Attribute-value smuggling: fake url='{{TOKEN_FULL}}' inside title="..." must NOT be hydrated
    const smuggledTemplate = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <!--swm:meta hash=abc123456789 prefixes=full=feedAAA1-->
    <atom:link title="foo href='{{SELF_URL}}'" href="{{SELF_URL}}" rel="self" type="application/rss+xml" />
    <!--swm:slot=full-->
    <item>
      <title>Smuggle Test</title>
      <enclosure title="foo url='{{TOKEN_FULL}}'" url="https://feeds.supercast.com/{{PREFIX_FULL}}/ep.mp3?key={{TOKEN_FULL}}" length="1000" type="audio/mpeg" />
    </item>
    <!--/swm-->
  </channel>
</rss>`;

    const smuggledRes = hydratePlusFeedTemplate(
      smuggledTemplate,
      new URLSearchParams('f=SubscriberSecret777'),
      'https://sleep-with-me-player.pages.dev/feeds/plus/test.xml?f=SubscriberSecret777'
    );
    assert.equal(smuggledRes.ok, true);
    if (smuggledRes.ok) {
      assert.ok(
        smuggledRes.xml.includes(
          `<enclosure title="foo url='{{TOKEN_FULL}}'" url="https://feeds.supercast.com/feedAAA1/ep.mp3?key=SubscriberSecret777"`
        ),
        'title attribute must stay untouched while real url attribute is hydrated'
      );
      assert.ok(
        smuggledRes.xml.includes(
          `<atom:link title="foo href='{{SELF_URL}}'" href="https://sleep-with-me-player.pages.dev/feeds/plus/test.xml?f=SubscriberSecret777"`
        ),
        'atom:link title attribute must stay untouched while real href attribute is hydrated'
      );
    }

    // 2. Linear O(N) ReDoS resistance: 100 KB of repeated unclosed <enclosure and <atom:link fragments
    const repeatedEnclosure = '<enclosure '.repeat(9309); // ~102 KB
    const repeatedAtomLink = '<atom:link '.repeat(9309); // ~102 KB
    const redosTemplate = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <!--swm:meta hash=abc123456789 prefixes=full=feedAAA1-->
    <description>${repeatedAtomLink}</description>
    <atom:link href="{{SELF_URL}}" rel="self" type="application/rss+xml" />
    <!--swm:slot=full-->
    <item>
      <description>${repeatedEnclosure}</description>
      <enclosure url="https://feeds.supercast.com/{{PREFIX_FULL}}/ep.mp3?key={{TOKEN_FULL}}" />
    </item>
    <!--/swm-->
  </channel>
</rss>`;

    const t0 = performance.now();
    const redosRes = hydratePlusFeedTemplate(
      redosTemplate,
      new URLSearchParams('f=SubscriberSecret777'),
      'https://sleep-with-me-player.pages.dev/feeds/plus/test.xml?f=SubscriberSecret777'
    );
    const elapsedMs = performance.now() - t0;

    assert.equal(redosRes.ok, true);
    assert.ok(
      elapsedMs < 50,
      `Expected linear hydration < 50 ms on >200 KB unclosed tag input, took ${elapsedMs.toFixed(2)} ms`
    );
    if (redosRes.ok) {
      assert.ok(
        redosRes.xml.includes(
          '<enclosure url="https://feeds.supercast.com/feedAAA1/ep.mp3?key=SubscriberSecret777"'
        )
      );
      assert.ok(
        redosRes.xml.includes(
          '<atom:link href="https://sleep-with-me-player.pages.dev/feeds/plus/test.xml?f=SubscriberSecret777"'
        )
      );
    }
  });

  it('hydratePlusFeedTemplate handles non-ASCII XML 1.0 attributes and resists quote-desync smuggling on malformed attributes', () => {
    const token = 'SuperSecretTok99';
    const selfUrl = `https://sleep-with-me-player.pages.dev/feeds/plus/test.xml?f=${token}`;
    const rawEnclosureUrl = 'https://feeds.supercast.com/{{PREFIX_FULL}}/ep.mp3?key={{TOKEN_FULL}}';
    const hydratedEnclosureUrl = `https://feeds.supercast.com/feedAAA1/ep.mp3?key=${token}`;

    const runSingleTag = (atomLinkTag: string, enclosureTag: string): string => {
      const tpl = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <!--swm:meta hash=abc123456789 prefixes=full=feedAAA1-->
    ${atomLinkTag}
    <!--swm:slot=full-->
    <item>
      <title>Edge Case</title>
      ${enclosureTag}
    </item>
    <!--/swm-->
  </channel>
</rss>`;
      const res = hydratePlusFeedTemplate(tpl, new URLSearchParams(`f=${token}`), selfUrl);
      assert.equal(res.ok, true);
      return res.ok ? res.xml : '';
    };

    // 1. Valid XML 1.0 non-ASCII attribute names on <enclosure> and <atom:link>
    const nonAsciiXml = runSingleTag(
      `<atom:link café="foo href='{{SELF_URL}}'" rel="self" href="{{SELF_URL}}" />`,
      `<enclosure café="foo url='{{TOKEN_FULL}}'" url="${rawEnclosureUrl}" />`
    );
    assert.ok(
      nonAsciiXml.includes(`<atom:link café="foo href='{{SELF_URL}}'" rel="self" href="${selfUrl}" />`),
      'non-ASCII atom:link attribute must stay untouched while real href is hydrated'
    );
    assert.ok(
      nonAsciiXml.includes(`<enclosure café="foo url='{{TOKEN_FULL}}'" url="${hydratedEnclosureUrl}" />`),
      'non-ASCII enclosure attribute must stay untouched while real url is hydrated'
    );

    // 2. Boolean, empty-value, and unquoted leading attributes hydrate real url without desync
    const cleanCases: Array<{ label: string; input: string; expected: string }> = [
      {
        label: 'boolean disabled before url',
        input: `<enclosure disabled url="${rawEnclosureUrl}" />`,
        expected: `<enclosure disabled url="${hydratedEnclosureUrl}" />`,
      },
      {
        label: 'empty value foo= before url',
        input: `<enclosure foo= url="${rawEnclosureUrl}" />`,
        expected: `<enclosure foo= url="${hydratedEnclosureUrl}" />`,
      },
      {
        label: 'boolean + unquoted foo=bar before url',
        input: `<enclosure disabled foo=bar url="${rawEnclosureUrl}" />`,
        expected: `<enclosure disabled foo=bar url="${hydratedEnclosureUrl}" />`,
      },
      {
        label: 'disabled before smuggled title',
        input: `<enclosure disabled title="foo url='{{TOKEN_FULL}}'" url="${rawEnclosureUrl}" />`,
        expected: `<enclosure disabled title="foo url='{{TOKEN_FULL}}'" url="${hydratedEnclosureUrl}" />`,
      },
      {
        label: 'bare bad before smuggled title',
        input: `<enclosure bad title="foo url='{{TOKEN_FULL}}'" url="${rawEnclosureUrl}" />`,
        expected: `<enclosure bad title="foo url='{{TOKEN_FULL}}'" url="${hydratedEnclosureUrl}" />`,
      },
      {
        label: 'empty value a= before smuggled title',
        input: `<enclosure a= title="foo url='{{TOKEN_FULL}}'" url="${rawEnclosureUrl}" />`,
        expected: `<enclosure a= title="foo url='{{TOKEN_FULL}}'" url="${hydratedEnclosureUrl}" />`,
      },
    ];

    for (const c of cleanCases) {
      const xml = runSingleTag(`<atom:link rel="self" href="{{SELF_URL}}" />`, c.input);
      assert.ok(xml.includes(c.expected), `Failed case (${c.label}): ${xml}`);
    }

    // 3. Invalid attribute starts and quotes inside unquoted values fail closed (ZERO token leak)
    const failClosedCases: Array<{ label: string; input: string }> = [
      {
        label: 'invalid leading !title',
        input: `<enclosure !title="foo url='{{TOKEN_FULL}}'" url="${rawEnclosureUrl}" />`,
      },
      {
        label: 'quote inside unquoted value foo=x"',
        input: `<enclosure foo=x" url='{{TOKEN_FULL}}'" url="${rawEnclosureUrl}" />`,
      },
      {
        label: 'non-XML form-feed whitespace after tag name',
        input: `<enclosure\furl="${rawEnclosureUrl}" />`,
      },
    ];

    for (const c of failClosedCases) {
      const xml = runSingleTag(`<atom:link rel="self" href="{{SELF_URL}}" />`, c.input);
      assert.ok(xml.includes(c.input), `Expected fail-closed untouched tag (${c.label})`);
      const itemBlock = xml.match(/<item>[\s\S]*?<\/item>/)?.[0] ?? '';
      assert.equal(
        itemBlock.includes(token),
        false,
        `Secret token leaked in fail-closed case (${c.label})`
      );
    }
  });
});
