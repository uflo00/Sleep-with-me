import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCatalogFromParsedFeeds,
  classifyEpisode,
  cleanDescriptionHtml,
  cleanDisplayTitle,
  decodeHtmlEntities,
  parseDurationToSec,
  parseRssFeed,
} from '../src/lib/catalog/index.ts';

describe('RSS parser & HTML utilities', () => {
  it('decodes astral Unicode code points and common named HTML entities', () => {
    assert.equal(decodeHtmlEntities('Sleepy &#128564; &mdash; &ldquo;Goodnight&rdquo; &amp; rest'), 'Sleepy 😴 — “Goodnight” & rest');
    assert.equal(decodeHtmlEntities('&#x1F319; Moon &hellip;'), '🌙 Moon …');
  });

  it('strips scripts, styles, comments, and Supercast footers from descriptions', () => {
    const html =
      '<!-- comment --><style>body{color:red}</style><script>alert(1)</script><p>Hello<br/>world</p><p><strong><a href="https://supercast.com">Manage</a></strong></p>';
    assert.equal(cleanDescriptionHtml(html), 'Hello\nworld');
  });

  it('parses HH:MM:SS, MM:SS, integer, and decimal durations', () => {
    assert.equal(parseDurationToSec('1:05:30'), 3930);
    assert.equal(parseDurationToSec('45:12.8'), 2712);
    assert.equal(parseDurationToSec('1234.9'), 1234);
    assert.equal(parseDurationToSec('invalid'), 0);
  });

  it('parses valid RSS items and rejects non-HTTP audio URLs', () => {
    const xml = `
      <rss><channel>
        <itunes:image href="https://example.com/cover.jpg"/>
        <item>
          <title><![CDATA[1493 - The Big Nap | Star Trek TNG S1 E1]]></title>
          <pubDate>Mon, 01 Jan 2024 08:00:00 GMT</pubDate>
          <itunes:duration>1:02:00</itunes:duration>
          <guid>ep-1493</guid>
          <enclosure url="https://cdn.example.com/1493.mp3" type="audio/mpeg"/>
          <description>
            <![CDATA[
              <p>A gentle trek.</p>
              <p><strong><a href="https://sleepwme.supercast.com/subscriber_v2/referrals/new">Share</a></strong></p>
            ]]>
          </description>
        </item>
        <item>
          <title>Unsafe Item</title>
          <enclosure url="javascript:alert(1)" type="audio/mpeg"/>
        </item>
      </channel></rss>
    `;
    const parsed = parseRssFeed(xml, 'full');
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].id, 'full-ep-1493');
    assert.equal(parsed.items[0].durationSec, 3720);
    assert.equal(parsed.items[0].durationLabel, '1h 02m');
    assert.equal(parsed.items[0].description, 'A gentle trek.');
  });
});

describe('Catalog classification & assembly', () => {
  it('classifies Star Trek TNG episodes and cleans display titles', () => {
    const meta = classifyEpisode(
      {
        title: '557 - Elementary, Dear Data | Sleep With Star Trek TNG S6 E15',
        durationSec: 4200,
      },
      'full'
    );
    assert.equal(meta.series, 'Star Trek');
    assert.equal(meta.subSeries, 'The Next Generation');
    assert.equal(meta.season, 'Season 2');
    assert.equal(meta.episodeOrder, 3);
    assert.equal(meta.displayTitle, 'Elementary, Dear Data');
  });

  it('preserves All-Night Marathon titles when cleaning display titles', () => {
    assert.equal(
      cleanDisplayTitle('Sleep With TNG - All Night Vol. 2', {
        episodeNumber: null,
        episodeOrder: null,
        series: 'All-Night Marathons',
      }),
      'Sleep With TNG - All Night Vol. 2'
    );
  });

  it('links Story-Only cuts and folds Vault remasters under their original episode', () => {
    const fullXml = `
      <rss><channel>
        <item>
          <title>400 - The Cozy Train | Trending Tuesday</title>
          <pubDate>Tue, 01 Jan 2019 08:00:00 GMT</pubDate>
          <itunes:duration>3600</itunes:duration>
          <guid>orig-400</guid>
          <enclosure url="https://cdn.example.com/400-orig.mp3" type="audio/mpeg"/>
          <description>Original release description that is plenty long.</description>
        </item>
        <item>
          <title>From the Vault #400 - The Cozy Train | Trending Tuesday</title>
          <pubDate>Sat, 01 Jan 2025 08:00:00 GMT</pubDate>
          <itunes:duration>3900</itunes:duration>
          <guid>vault-400</guid>
          <enclosure url="https://cdn.example.com/400-remaster.mp3" type="audio/mpeg"/>
          <description>Remastered vault description with refreshed audio notes.</description>
        </item>
      </channel></rss>
    `;
    const storyXml = `
      <rss><channel>
        <item>
          <title>(Story Only) 400 - The Cozy Train</title>
          <pubDate>Tue, 01 Jan 2019 08:05:00 GMT</pubDate>
          <itunes:duration>2400</itunes:duration>
          <guid>story-400</guid>
          <enclosure url="https://cdn.example.com/400-story.mp3" type="audio/mpeg"/>
        </item>
      </channel></rss>
    `;

    const catalog = buildCatalogFromParsedFeeds(
      parseRssFeed(fullXml, 'full'),
      { channelArtwork: '/artwork/art_bonus.png', items: [] },
      parseRssFeed(storyXml, 'story')
    );

    assert.equal(catalog.episodes.length, 1);
    const ep = catalog.episodes[0];
    assert.equal(ep.fullCut?.isRemaster, true);
    assert.equal(ep.fullCut?.audioUrl, 'https://cdn.example.com/400-remaster.mp3');
    assert.equal(ep.originalCut?.audioUrl, 'https://cdn.example.com/400-orig.mp3');
    assert.equal(ep.storyCut?.audioUrl, 'https://cdn.example.com/400-story.mp3');
    assert.equal(catalog.stats.mergedRemasterCount, 1);
    assert.equal(catalog.stats.linkedStoryCount, 1);
  });

  it('synthesizes SWM+ Story ✨ cuts only when enabled and automatically replaces them if a real story cut exists', async () => {
    const { getCutLabel } = await import('../src/lib/format.ts');

    const fullXml = `
      <rss><channel>
        <item>
          <title>431 - Cup of Chaos | Nuns in Space #3</title>
          <pubDate>Tue, 18 Oct 2016 08:00:00 GMT</pubDate>
          <itunes:duration>3582</itunes:duration>
          <guid>379635</guid>
          <enclosure url="https://cdn.example.com/431-full.mp3" type="audio/mpeg"/>
        </item>
      </channel></rss>
    `;
    const realStoryXml = `
      <rss><channel>
        <item>
          <title>(Story Only) 431 - Cup of Chaos | Nuns in Space #3</title>
          <pubDate>Tue, 18 Oct 2016 08:05:00 GMT</pubDate>
          <itunes:duration>2750</itunes:duration>
          <guid>story-431</guid>
          <enclosure url="https://cdn.example.com/431-real-story.mp3" type="audio/mpeg"/>
        </item>
      </channel></rss>
    `;
    const mapping = {
      version: 1,
      updatedAt: '2026-12-14T00:00:00Z',
      taxonomy: { categories: [], series: [] },
      episodes: {
        'full-379635': {
          id: 'full-379635',
          feed: 'full' as const,
          rawTitle: '431 - Cup of Chaos | Nuns in Space #3',
          displayTitle: 'Cup of Chaos',
          episodeNumber: '431',
          vaultNumber: null,
          category: 'original-fiction' as const,
          series: 'Nuns in Space',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 3,
          episodeType: 'main' as const,
          storyStartSec: 620,
          storyEndSec: 3360,
        },
      },
    };
    const emptyBonus = { channelArtwork: '/artwork/art_bonus.png', items: [] };
    const emptyStory = { channelArtwork: '/artwork/art_story.jpg', items: [] };

    // 1) Disabled (free public feed) -> no synthetic Story cut
    const freeCatalog = buildCatalogFromParsedFeeds(
      parseRssFeed(fullXml, 'full'),
      emptyBonus,
      emptyStory,
      mapping,
      undefined,
      { enableSyntheticStoryCuts: false }
    );
    assert.equal(freeCatalog.episodes[0].storyCut, null);

    // 2) Enabled (SWM+ paid feeds) with no official story cut -> synthetic Story ✨ cut
    const swmPlusCatalog = buildCatalogFromParsedFeeds(
      parseRssFeed(fullXml, 'full'),
      emptyBonus,
      emptyStory,
      mapping,
      undefined,
      { enableSyntheticStoryCuts: true }
    );
    const synthEp = swmPlusCatalog.episodes[0];
    assert.equal(synthEp.storyCut?.isSynthetic, true);
    assert.equal(synthEp.storyCut?.clipStartSec, 620);
    assert.equal(synthEp.storyCut?.clipEndSec, 3360);
    assert.equal(synthEp.storyCut?.durationSec, 2740);
    assert.equal(synthEp.storyCut?.audioUrl, 'https://cdn.example.com/431-full.mp3');
    assert.equal(getCutLabel(synthEp, 'story'), 'Story ✨');

    // 3) Enabled (SWM+ paid feeds) when a real Story-Only cut exists/arrives -> real cut wins automatically
    const realStoryCatalog = buildCatalogFromParsedFeeds(
      parseRssFeed(fullXml, 'full'),
      emptyBonus,
      parseRssFeed(realStoryXml, 'story'),
      mapping,
      undefined,
      { enableSyntheticStoryCuts: true }
    );
    const realEp = realStoryCatalog.episodes[0];
    assert.equal(realEp.storyCut?.isSynthetic, undefined);
    assert.equal(realEp.storyCut?.audioUrl, 'https://cdn.example.com/431-real-story.mp3');
    assert.equal(realEp.storyCut?.durationSec, 2750);
    assert.equal(getCutLabel(realEp, 'story'), 'Story Only');
  });
});

describe('RSS parser hardening (P1-3 & P3-8)', () => {
  it('decodes HTML entities in a single pass with safe code-point bounds', () => {
    // Must NOT double-decode
    assert.equal(decodeHtmlEntities('&#38;lt;script&#38;gt;'), '&lt;script&gt;');
    assert.equal(decodeHtmlEntities('&#x26;lt;'), '&lt;');
    assert.equal(decodeHtmlEntities('&#38;#x3c;'), '&#x3c;');
    assert.equal(decodeHtmlEntities('&amp;lt;'), '&lt;');
    assert.equal(decodeHtmlEntities('&amp;amp;'), '&amp;');

    // Uppercase hex prefix supported
    assert.equal(decodeHtmlEntities('&#X1F319;'), '🌙');

    // Out-of-range, NUL, surrogate, and unknown entities preserved verbatim
    assert.equal(
      decodeHtmlEntities('&#99999999; &#x110000; &#0; &#xD800; &#xDFFF; &unknown;'),
      '&#99999999; &#x110000; &#0; &#xD800; &#xDFFF; &unknown;'
    );
  });

  it('sanitizes entity-encoded HTML, whitespace closing tags, and Supercast footers without double-decoding plain text', () => {
    assert.equal(
      cleanDescriptionHtml(
        '&lt;p&gt;Hello &lt;strong&gt;world&lt;/strong&gt;&lt;script&gt;alert(1)&lt;/script &gt;&lt;style&gt;a{}&lt;/style\n&gt;&lt;/p&gt;'
      ),
      'Hello world'
    );

    assert.equal(
      cleanDescriptionHtml(
        '&lt;p&gt;Cozy tale.&lt;/p&gt;&lt;p class=&quot;footer&quot;&gt;&lt;strong&gt;&lt;a href=&quot;https://sleepwme.supercast.com/x&quot;&gt;Manage&lt;/a&gt;&lt;/strong&gt;&lt;/p &gt;'
      ),
      'Cozy tale.'
    );

    assert.equal(
      cleanDescriptionHtml('&lt;p&gt;A &amp;amp; B &amp;mdash; C&lt;/p&gt;'),
      'A & B — C'
    );

    assert.equal(
      cleanDescriptionHtml('&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;'),
      '&lt;script&gt;alert(1)&lt;/script&gt;'
    );

    assert.equal(
      cleanDescriptionHtml('<p>5 &lt; 10 &gt; 3 &amp; &amp;lt;b&amp;gt;</p>'),
      '5 < 10 > 3 & &lt;b&gt;'
    );

    assert.equal(cleanDescriptionHtml('A &lt; B'), 'A < B');
  });

  it('strips XML comments safely outside CDATA, skips self-closing tags, and rejects protocol-relative URLs', () => {
    const xml = `
      <rss><channel>
        <!-- <item><title>Commented Out Fake</title><enclosure url="https://cdn.example.com/fake.mp3"/></item> -->
        <itunes:image href="//evil.example.com/channel.jpg"/>
        <item />
        <item>
          <!-- multi-line
            <title>Commented Title</title>
            <enclosure url="https://cdn.example.com/commented.mp3"/>
          -->
          <title />
          <title attr="x"/>
          <title lang="en">1500 - Real Episode</title >
          <pubDate>Mon, 01 Jan 2024 08:00:00 GMT</pubDate>
          <guid>ep-real</guid>
          <description />
          <content:encoded><![CDATA[<!-- wp:paragraph --><p>Safe CDATA with unclosed <!-- marker</p>]]></content:encoded>
          <itunes:image href="/\\evil.example.com/bad.jpg"/>
          <enclosure url="https://cdn.example.com/real.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>Protocol Relative Audio</title>
          <enclosure url="//evil.example.com/bad.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>Backslash Protocol Relative Audio</title>
          <enclosure url="/\\evil.example.com/bad2.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>Local Single Slash Path</title>
          <guid>local-1</guid>
          <itunes:image href="/artwork/custom.jpg"/>
          <enclosure url="/audio/local.mp3" type="audio/mpeg"/>
        </item>
      </channel></rss>
    `;

    const parsed = parseRssFeed(xml, 'full');
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.items[0].id, 'full-ep-real');
    assert.equal(parsed.items[0].title, '1500 - Real Episode');
    assert.equal(parsed.items[0].audioUrl, 'https://cdn.example.com/real.mp3');
    assert.ok(parsed.items[0].description.includes('Safe CDATA'));
    // Protocol-relative channel & item artwork rejected -> falls back to LOCAL_ARTWORK.full
    assert.ok(parsed.channelArtwork.startsWith('/artwork/'));
    assert.equal(parsed.items[0].imageUrl, parsed.channelArtwork);

    // Valid single-slash local path preserved
    assert.equal(parsed.items[1].audioUrl, '/audio/local.mp3');
    assert.equal(parsed.items[1].imageUrl, '/artwork/custom.jpg');
  });

  it('handles CDATA containing <item>, </item>, </description>, and <enclosure> without truncating or spawning phantom episodes', () => {
    const xml = `
      <rss><channel>
        <item>
          <description><![CDATA[Intro <!-- <item><title>Inside CDATA</title><enclosure url="https://evil.example.com/fake.mp3" type="audio/mpeg"/></item> --> </description> </item> Outro]]></description>
          <title>Outer Episode</title>
          <enclosure url="https://cdn.example.com/outer.mp3" type="audio/mpeg"/>
          <itunes:duration>45:00</itunes:duration>
          <supercast:episode_id>77777</supercast:episode_id>
        </item>
      </channel></rss>
    `;

    const parsed = parseRssFeed(xml, 'full');
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].id, 'full-77777');
    assert.equal(parsed.items[0].supercastId, '77777');
    assert.equal(parsed.items[0].title, 'Outer Episode');
    assert.equal(parsed.items[0].audioUrl, 'https://cdn.example.com/outer.mp3');
    assert.equal(parsed.items[0].durationSec, 2700);
    assert.ok(parsed.items[0].description.includes('Intro'));
    assert.ok(parsed.items[0].description.includes('Outro'));
  });

  it('rejects ASCII control-character protocol-relative URL bypasses and strips nested script/style payloads to fixpoint', () => {
    const xml = `
      <rss><channel>
        <item>
          <title>Tab Bypass</title>
          <enclosure url="/\t/evil.example.com/x.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>Newline Bypass</title>
          <enclosure url="/\n/evil.example.com/x.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>CR Bypass</title>
          <enclosure url="/\r/evil.example.com/x.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>Entity Tab Bypass</title>
          <enclosure url="/&#9;/evil.example.com/x.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>Valid Local Path</title>
          <guid>valid-local</guid>
          <itunes:image href="/artwork/x.webp"/>
          <enclosure url="https://cdn.example.com/valid.mp3" type="audio/mpeg"/>
        </item>
      </channel></rss>
    `;

    const parsed = parseRssFeed(xml, 'full');
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].id, 'full-valid-local');
    assert.equal(parsed.items[0].imageUrl, '/artwork/x.webp');

    assert.equal(cleanDescriptionHtml('<scr<script></script>ipt>evil()</script>safe'), 'safe');
    assert.equal(cleanDescriptionHtml('<scr<!--x-->ipt>evil()</script>safe'), 'safe');
    assert.equal(cleanDescriptionHtml('<st<style></style>yle>body{color:red}</style>safe'), 'safe');
  });
});

describe('Builder duplicate raw ID disambiguation & stage edge cases (P2-3 & P3-4)', () => {
  const emptyFeed = (art = '/artwork/art_bonus.png') => ({ channelArtwork: art, items: [] });

  it('disambiguates colliding raw IDs before episodeById/dedupe without mutating caller items or hijacking mappings', () => {
    const originalItemA = {
      id: 'full-dup',
      feed: 'full' as const,
      title: '502 - Star Trek TNG S1 E1',
      pubDate: '2020-01-01T00:00:00.000Z',
      timestamp: Date.parse('2020-01-01T00:00:00.000Z'),
      durationSec: 3600,
      durationLabel: '1h 00m',
      guid: 'dup',
      supercastId: 'dup',
      audioUrl: 'https://cdn.example.com/a.mp3',
      imageUrl: 'https://cdn.example.com/a.jpg',
      description: 'Episode A',
    };
    const originalItemB = {
      id: 'full-dup',
      feed: 'full' as const,
      title: '503 - Unrelated Cozy Walk',
      pubDate: '2020-02-01T00:00:00.000Z',
      timestamp: Date.parse('2020-02-01T00:00:00.000Z'),
      durationSec: 3500,
      durationLabel: '58m',
      guid: 'dup',
      supercastId: 'dup',
      audioUrl: 'https://cdn.example.com/b.mp3',
      imageUrl: 'https://cdn.example.com/b.jpg',
      description: 'Episode B',
    };
    const existingSuffixed = {
      id: 'full-dup-2',
      feed: 'full' as const,
      title: '504 - Already Suffixed',
      pubDate: '2020-03-01T00:00:00.000Z',
      timestamp: Date.parse('2020-03-01T00:00:00.000Z'),
      durationSec: 3400,
      durationLabel: '56m',
      guid: 'dup-2',
      supercastId: 'dup-2',
      audioUrl: 'https://cdn.example.com/c.mp3',
      imageUrl: 'https://cdn.example.com/c.jpg',
      description: 'Episode C',
    };
    const vaultRemasterOfA = {
      id: 'full-vault-502',
      feed: 'full' as const,
      title: 'From the Vault #502 - Star Trek TNG S1 E1',
      pubDate: '2025-01-01T00:00:00.000Z',
      timestamp: Date.parse('2025-01-01T00:00:00.000Z'),
      durationSec: 3800,
      durationLabel: '1h 03m',
      guid: 'vault-502',
      supercastId: 'vault-502',
      audioUrl: 'https://cdn.example.com/a-remaster.mp3',
      imageUrl: 'https://cdn.example.com/a.jpg',
      description: 'Remaster of A',
    };

    const mapping = {
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      taxonomy: { categories: [], series: [] },
      episodes: {
        'full-dup': {
          id: 'full-dup',
          feed: 'full' as const,
          rawTitle: '502 - Star Trek TNG S1 E1',
          displayTitle: 'Mapped Episode A',
          episodeNumber: '502',
          vaultNumber: null,
          category: 'tv-film' as const,
          series: 'Star Trek',
          subSeries: 'The Next Generation',
          season: 'Season 1',
          seasonOrder: 1,
          episodeOrder: 1,
          episodeType: 'main' as const,
        },
        'full-vault-502': {
          id: 'full-vault-502',
          feed: 'full' as const,
          rawTitle: 'From the Vault #502 - Star Trek TNG S1 E1',
          displayTitle: 'Mapped Episode A',
          episodeNumber: null,
          vaultNumber: '502',
          category: 'tv-film' as const,
          series: 'Star Trek',
          subSeries: 'The Next Generation',
          season: 'Season 1',
          seasonOrder: 1,
          episodeOrder: 1,
          episodeType: 'main' as const,
          remasterOfId: 'full-dup',
        },
      },
    };

    // Put B BEFORE A to prove exact rawTitle match still gives 'full-dup' to A
    const catalog = buildCatalogFromParsedFeeds(
      {
        channelArtwork: '/artwork/art_full.jpg',
        items: [originalItemB, originalItemA, existingSuffixed, vaultRemasterOfA],
      },
      emptyFeed(),
      emptyFeed('/artwork/art_story.jpg'),
      mapping
    );

    // Caller items must NOT be mutated
    assert.equal(originalItemA.id, 'full-dup');
    assert.equal(originalItemB.id, 'full-dup');

    // Vault remaster folds into A; B and existingSuffixed both survive with unique IDs
    assert.equal(catalog.episodes.length, 3);
    const ids = new Set(catalog.episodes.map((e) => e.id));
    assert.equal(ids.size, 3);
    assert.ok(ids.has('full-dup'));
    assert.ok(ids.has('full-dup-2'));
    assert.ok(ids.has('full-dup-3'));

    const epA = catalog.episodes.find((e) => e.id === 'full-dup')!;
    const epB = catalog.episodes.find((e) => e.id === 'full-dup-3')!;
    assert.equal(epA.displayTitle, 'Mapped Episode A');
    assert.equal(epA.fullCut?.isRemaster, true);
    assert.notEqual(epB.displayTitle, 'Mapped Episode A');
    assert.equal(epB.title, '503 - Unrelated Cozy Walk');
  });

  it('reserves historical mappedEpisodes IDs during disambiguation so colliding items never hijack unrelated mappings', () => {
    const itemA = {
      id: 'full-x',
      feed: 'full' as const,
      title: 'Alpha Episode',
      pubDate: '2020-01-01T00:00:00.000Z',
      timestamp: Date.parse('2020-01-01T00:00:00.000Z'),
      durationSec: 3600,
      durationLabel: '1h 00m',
      guid: 'x',
      supercastId: 'x',
      audioUrl: 'https://cdn.example.com/alpha.mp3',
      imageUrl: 'https://cdn.example.com/alpha.jpg',
      description: 'Alpha',
    };
    const itemB = {
      ...itemA,
      title: 'Beta Episode',
      pubDate: '2020-02-01T00:00:00.000Z',
      timestamp: Date.parse('2020-02-01T00:00:00.000Z'),
      audioUrl: 'https://cdn.example.com/beta.mp3',
      description: 'Beta',
    };
    const mapping = {
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      taxonomy: { categories: [], series: [] },
      episodes: {
        'full-x-2': {
          id: 'full-x-2',
          feed: 'full' as const,
          rawTitle: 'Historical Unrelated Episode',
          displayTitle: 'WRONG HIJACKED TITLE',
          episodeNumber: '999',
          vaultNumber: null,
          category: 'tv-film' as const,
          series: 'Star Trek',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'main' as const,
        },
      },
    };

    const catalog = buildCatalogFromParsedFeeds(
      { channelArtwork: '/artwork/art_full.jpg', items: [itemA, itemB] },
      emptyFeed(),
      emptyFeed('/artwork/art_story.jpg'),
      mapping
    );

    assert.equal(catalog.episodes.length, 2);
    const epBeta = catalog.episodes.find((e) => e.title === 'Beta Episode')!;
    assert.equal(epBeta.id, 'full-x-3');
    assert.notEqual(epBeta.displayTitle, 'WRONG HIJACKED TITLE');
  });

  it('folds two genuine duplicate items sharing the same raw ID into a single surviving episode', () => {
    const dup1 = {
      id: 'full-same',
      feed: 'full' as const,
      title: '600 - Identical Sleepy Tale',
      pubDate: '2021-01-01T00:00:00.000Z',
      timestamp: Date.parse('2021-01-01T00:00:00.000Z'),
      durationSec: 3600,
      durationLabel: '1h 00m',
      guid: 'same',
      supercastId: 'same',
      audioUrl: 'https://cdn.example.com/600-1.mp3',
      imageUrl: 'https://cdn.example.com/600.jpg',
      description: 'First copy',
    };
    const dup2 = {
      ...dup1,
      pubDate: '2021-01-02T00:00:00.000Z',
      timestamp: Date.parse('2021-01-02T00:00:00.000Z'),
      audioUrl: 'https://cdn.example.com/600-2.mp3',
    };

    const catalog = buildCatalogFromParsedFeeds(
      { channelArtwork: '/artwork/art_full.jpg', items: [dup1, dup2] },
      emptyFeed(),
      emptyFeed('/artwork/art_story.jpg')
    );

    assert.equal(catalog.episodes.length, 1);
    assert.equal(catalog.episodes[0].id, 'full-same');
  });

  it('preserves vaultEp.secondaryStoryCuts without duplicates during foldVaultRemasters', () => {
    const fullXml = `
      <rss><channel>
        <item>
          <title>410 - Starlight Train</title>
          <pubDate>Tue, 01 Jan 2019 08:00:00 GMT</pubDate>
          <itunes:duration>3600</itunes:duration>
          <guid>orig-410</guid>
          <enclosure url="https://cdn.example.com/410-orig.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>From the Vault #410 - Starlight Train</title>
          <pubDate>Sat, 01 Jan 2025 08:00:00 GMT</pubDate>
          <itunes:duration>3800</itunes:duration>
          <guid>vault-410</guid>
          <enclosure url="https://cdn.example.com/410-vault.mp3" type="audio/mpeg"/>
        </item>
      </channel></rss>
    `;
    const storyXml = `
      <rss><channel>
        <item>
          <title>(Story Only) 410 - Starlight Train</title>
          <pubDate>Tue, 01 Jan 2019 08:05:00 GMT</pubDate>
          <itunes:duration>2400</itunes:duration>
          <guid>story-orig-410</guid>
          <enclosure url="https://cdn.example.com/410-story-orig.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>(Story Only) From the Vault #410 - Starlight Train</title>
          <pubDate>Sat, 01 Jan 2025 08:05:00 GMT</pubDate>
          <itunes:duration>2500</itunes:duration>
          <guid>story-vault-410-a</guid>
          <enclosure url="https://cdn.example.com/410-story-vault-a.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>(Story Only) From the Vault #410 - Starlight Train</title>
          <pubDate>Sun, 02 Jan 2025 08:05:00 GMT</pubDate>
          <itunes:duration>2510</itunes:duration>
          <guid>story-vault-410-b</guid>
          <enclosure url="https://cdn.example.com/410-story-vault-b.mp3" type="audio/mpeg"/>
        </item>
        <item>
          <title>(Story Only) From the Vault #410 - Starlight Train</title>
          <pubDate>Mon, 03 Jan 2025 08:05:00 GMT</pubDate>
          <itunes:duration>2400</itunes:duration>
          <guid>story-vault-410-dup</guid>
          <enclosure url="https://cdn.example.com/410-story-orig.mp3" type="audio/mpeg"/>
        </item>
      </channel></rss>
    `;

    const mapping = {
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      taxonomy: { categories: [], series: [] },
      episodes: {
        'story-story-orig-410': {
          id: 'story-story-orig-410',
          feed: 'story' as const,
          rawTitle: '(Story Only) 410 - Starlight Train',
          displayTitle: 'Starlight Train',
          episodeNumber: '410',
          vaultNumber: null,
          category: 'non-fiction' as const,
          series: 'Standalone Stories & Specials',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'story_exclusive' as const,
          linkedToFullId: 'full-orig-410',
        },
        'story-story-vault-410-a': {
          id: 'story-story-vault-410-a',
          feed: 'story' as const,
          rawTitle: '(Story Only) From the Vault #410 - Starlight Train',
          displayTitle: 'Starlight Train',
          episodeNumber: null,
          vaultNumber: '410',
          category: 'non-fiction' as const,
          series: 'Standalone Stories & Specials',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'story_exclusive' as const,
          linkedToFullId: 'full-vault-410',
        },
        'story-story-vault-410-b': {
          id: 'story-story-vault-410-b',
          feed: 'story' as const,
          rawTitle: '(Story Only) From the Vault #410 - Starlight Train',
          displayTitle: 'Starlight Train',
          episodeNumber: null,
          vaultNumber: '410',
          category: 'non-fiction' as const,
          series: 'Standalone Stories & Specials',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'story_exclusive' as const,
          linkedToFullId: 'full-vault-410',
        },
        'story-story-vault-410-dup': {
          id: 'story-story-vault-410-dup',
          feed: 'story' as const,
          rawTitle: '(Story Only) From the Vault #410 - Starlight Train',
          displayTitle: 'Starlight Train',
          episodeNumber: null,
          vaultNumber: '410',
          category: 'non-fiction' as const,
          series: 'Standalone Stories & Specials',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'story_exclusive' as const,
          linkedToFullId: 'full-vault-410',
        },
      },
    };

    const catalog = buildCatalogFromParsedFeeds(
      parseRssFeed(fullXml, 'full'),
      emptyFeed(),
      parseRssFeed(storyXml, 'story'),
      mapping
    );

    assert.equal(catalog.episodes.length, 1);
    const ep = catalog.episodes[0];
    assert.equal(ep.storyCut?.audioUrl, 'https://cdn.example.com/410-story-vault-a.mp3');
    const secUrls = (ep.secondaryStoryCuts ?? []).map((c) => c.audioUrl);
    assert.deepEqual(secUrls.sort(), [
      'https://cdn.example.com/410-story-orig.mp3',
      'https://cdn.example.com/410-story-vault-b.mp3',
    ]);
  });

  it('decrements storyExclusiveCount and increments linkedStoryCount when a bonus dup upgrades a story_exclusive survivor', () => {
    const bonusItem = {
      id: 'bonus-900',
      feed: 'bonus' as const,
      title: 'Sleepy Parade Special',
      pubDate: '2024-01-01T00:00:00.000Z',
      timestamp: Date.parse('2024-01-01T00:00:00.000Z'),
      durationSec: 3600,
      durationLabel: '1h 00m',
      guid: 'b900',
      supercastId: 'b900',
      audioUrl: 'https://cdn.example.com/b900.mp3',
      imageUrl: 'https://cdn.example.com/b900.jpg',
      description: 'Bonus full cut',
    };
    const storyItem = {
      id: 'story-900',
      feed: 'story' as const,
      title: '(Story Only) 900 - Sleepy Parade Special',
      pubDate: '2024-01-01T01:00:00.000Z',
      timestamp: Date.parse('2024-01-01T01:00:00.000Z'),
      durationSec: 2400,
      durationLabel: '40m',
      guid: 's900',
      supercastId: 's900',
      audioUrl: 'https://cdn.example.com/s900.mp3',
      imageUrl: 'https://cdn.example.com/s900.jpg',
      description: 'Story cut',
    };

    // story-900 is unmatched in linkStoryCuts (explicit linkedToFullId: null) and has higher survival score
    // because it has episodeNumber '900' (+120) vs bonus-900 (+100). Explicit duplicateOfId folds bonus into story survivor.
    const mapping = {
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      taxonomy: { categories: [], series: [] },
      episodes: {
        'story-900': {
          id: 'story-900',
          feed: 'story' as const,
          rawTitle: '(Story Only) 900 - Sleepy Parade Special',
          displayTitle: 'Sleepy Parade Special',
          episodeNumber: '900',
          vaultNumber: null,
          category: 'non-fiction' as const,
          series: 'Standalone Stories & Specials',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'story_exclusive' as const,
          linkedToFullId: null,
        },
        'bonus-900': {
          id: 'bonus-900',
          feed: 'bonus' as const,
          rawTitle: 'Sleepy Parade Special',
          displayTitle: 'Sleepy Parade Special',
          episodeNumber: null,
          vaultNumber: null,
          category: 'non-fiction' as const,
          series: 'Standalone Stories & Specials',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'bonus' as const,
          duplicateOfId: 'story-900',
        },
      },
    };

    const catalog = buildCatalogFromParsedFeeds(
      emptyFeed('/artwork/art_full.jpg'),
      { channelArtwork: '/artwork/art_bonus.png', items: [bonusItem] },
      { channelArtwork: '/artwork/art_story.jpg', items: [storyItem] },
      mapping
    );

    assert.equal(catalog.episodes.length, 1);
    assert.equal(catalog.episodes[0].feedOrigin, 'bonus');
    assert.ok(catalog.episodes[0].fullCut);
    assert.ok(catalog.episodes[0].storyCut);
    const actualStoryExclusives = catalog.episodes.filter(
      (e) => e.feedOrigin === 'story_exclusive'
    ).length;
    assert.equal(actualStoryExclusives, 0);
    assert.equal(catalog.stats.storyExclusiveCount, 0);
    assert.equal(catalog.stats.linkedStoryCount, 1);
  });

  it('normalizes ep.category and ep.categoryLabel on series slug match with zero phantom categories', () => {
    const ep1 = {
      id: 'full-cat-1',
      feed: 'full' as const,
      title: '701 - Winter Castle',
      pubDate: '2024-01-01T00:00:00.000Z',
      timestamp: Date.parse('2024-01-01T00:00:00.000Z'),
      durationSec: 3600,
      durationLabel: '1h 00m',
      guid: 'cat-1',
      supercastId: 'cat-1',
      audioUrl: 'https://cdn.example.com/cat-1.mp3',
      imageUrl: 'https://cdn.example.com/cat-1.jpg',
      description: 'Ep 1',
    };
    const ep2 = {
      ...ep1,
      id: 'full-cat-2',
      title: '702 - Summer Castle',
      pubDate: '2024-01-02T00:00:00.000Z',
      timestamp: Date.parse('2024-01-02T00:00:00.000Z'),
      guid: 'cat-2',
      supercastId: 'cat-2',
      audioUrl: 'https://cdn.example.com/cat-2.mp3',
    };

    const mapping = {
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      taxonomy: {
        categories: [],
        series: [{ name: 'Game of Drones', category: 'tv-film' as const }],
      },
      episodes: {
        'full-cat-1': {
          id: 'full-cat-1',
          feed: 'full' as const,
          rawTitle: '701 - Winter Castle',
          displayTitle: 'Winter Castle',
          episodeNumber: '701',
          vaultNumber: null,
          category: 'non-fiction' as const, // deliberately drifted vs taxonomy tv-film
          series: 'Game Of Drones',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'main' as const,
        },
        'full-cat-2': {
          id: 'full-cat-2',
          feed: 'full' as const,
          rawTitle: '702 - Summer Castle',
          displayTitle: 'Summer Castle',
          episodeNumber: '702',
          vaultNumber: null,
          category: 'read-along' as const, // deliberately drifted
          series: 'Game of Drones',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeType: 'main' as const,
        },
      },
    };

    const catalog = buildCatalogFromParsedFeeds(
      { channelArtwork: '/artwork/art_full.jpg', items: [ep1, ep2] },
      emptyFeed(),
      emptyFeed('/artwork/art_story.jpg'),
      mapping
    );

    assert.equal(catalog.series.length, 1);
    assert.equal(catalog.series[0].name, 'Game of Drones');
    assert.equal(catalog.series[0].category, 'tv-film');
    assert.equal(catalog.series[0].count, 2);

    for (const ep of catalog.episodes) {
      assert.equal(ep.series, 'Game of Drones');
      assert.equal(ep.category, 'tv-film');
      assert.equal(ep.categoryLabel, catalog.series[0].categoryLabel);
    }

    // Zero phantom categories with seriesCount === 0, and counts align
    assert.equal(catalog.categories.length, 1);
    assert.equal(catalog.categories[0].id, 'tv-film');
    assert.equal(catalog.categories[0].seriesCount, 1);
    assert.equal(catalog.categories[0].episodeCount, 2);
  });

  it('preserves cyclic remasterOfId episodes and folds 2-hop remaster chains deterministically (T5-BE-2)', () => {
    const mkItem = (id: string, title: string, pubDate: string, audioUrl: string) => ({
      id,
      feed: 'full' as const,
      title,
      pubDate,
      timestamp: Date.parse(pubDate),
      durationSec: 3600,
      durationLabel: '1h 00m',
      guid: id,
      supercastId: id,
      audioUrl,
      imageUrl: 'https://cdn.example.com/art.jpg',
      description: title,
    });

    const a = mkItem('full-a', '100 - Original', '2018-01-01T00:00:00.000Z', 'https://cdn.example.com/a.mp3');
    const b = mkItem('full-b', '100 - Vault 1', '2021-01-01T00:00:00.000Z', 'https://cdn.example.com/b.mp3');
    const c = mkItem('full-c', '100 - Vault 2', '2025-01-01T00:00:00.000Z', 'https://cdn.example.com/c.mp3');

    const cycleMapping = {
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      taxonomy: { categories: [], series: [{ name: 'Test Series', category: 'original-fiction' as const }] },
      episodes: {
        'full-a': {
          id: 'full-a',
          feed: 'full' as const,
          rawTitle: a.title,
          displayTitle: 'A',
          episodeNumber: '100',
          vaultNumber: null,
          category: 'original-fiction' as const,
          series: 'Test Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 1,
          episodeType: 'main' as const,
          remasterOfId: 'full-b',
        },
        'full-b': {
          id: 'full-b',
          feed: 'full' as const,
          rawTitle: b.title,
          displayTitle: 'B',
          episodeNumber: '101',
          vaultNumber: null,
          category: 'original-fiction' as const,
          series: 'Test Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 2,
          episodeType: 'main' as const,
          remasterOfId: 'full-a',
        },
      },
    };
    const cycleCat = buildCatalogFromParsedFeeds(
      { channelArtwork: '/artwork/art_full.jpg', items: [a, b] },
      emptyFeed(),
      emptyFeed('/artwork/art_story.jpg'),
      cycleMapping
    );
    assert.equal(cycleCat.episodes.length, 2);
    assert.equal(cycleCat.stats.mergedRemasterCount, 0);

    const chainMapping = {
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      taxonomy: { categories: [], series: [{ name: 'Test Series', category: 'original-fiction' as const }] },
      episodes: {
        'full-a': { ...cycleMapping.episodes['full-a'], remasterOfId: undefined },
        'full-b': { ...cycleMapping.episodes['full-b'], vaultNumber: '100', remasterOfId: 'full-a' },
        'full-c': {
          ...cycleMapping.episodes['full-b'],
          id: 'full-c',
          rawTitle: c.title,
          displayTitle: 'C',
          vaultNumber: '100',
          remasterOfId: 'full-b',
        },
      },
    };
    for (const items of [[a, b, c], [c, b, a]]) {
      const cat = buildCatalogFromParsedFeeds(
        { channelArtwork: '/artwork/art_full.jpg', items },
        emptyFeed(),
        emptyFeed('/artwork/art_story.jpg'),
        chainMapping
      );
      assert.equal(cat.episodes.length, 1);
      assert.equal(cat.episodes[0].id, 'full-a');
      assert.equal(cat.episodes[0].fullCut?.audioUrl, 'https://cdn.example.com/c.mp3');
      assert.equal(cat.episodes[0].originalCut?.audioUrl, 'https://cdn.example.com/a.mp3');
    }
  });
});
