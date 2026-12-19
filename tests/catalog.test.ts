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
