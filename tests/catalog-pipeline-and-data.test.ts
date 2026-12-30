import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildCatalogFromParsedFeeds,
  mergeCuratedSeriesFeed,
} from '../src/lib/catalog/builder.ts';
import type { ParsedFeed, RawFeedItem } from '../src/lib/catalog/rssParser.ts';
import {
  EMPTY_FEED_CONFIG,
  FREE_PUBLIC_FEEDS,
  FREE_PUBLIC_FULL_URL,
  FREE_PUBLIC_STORY_URL,
  getFeedSignature,
  getPublicFeedProxyPath,
  hasAnyFeedConfigured,
  isUsingFreeFeeds,
} from '../src/lib/feedConfig.ts';
import { isSeriesCategoryId } from '../src/types/podcast.ts';
import { parseEpisodeJsonl, type CatalogTaxonomyFile } from '../server/mappingFormat.ts';

function makeRaw(overrides: Partial<RawFeedItem>): RawFeedItem {
  const id = overrides.id ?? 'full-1';
  return {
    id,
    supercastId: '',
    feed: 'full',
    title: 'Sample Episode',
    audioUrl: `https://example.com/${id}.mp3`,
    durationSec: 3600,
    durationLabel: '1h 0m',
    pubDate: 'Sun, 01 Jan 2026 08:00:00 GMT',
    timestamp: Date.parse('Sun, 01 Jan 2026 08:00:00 GMT'),
    guid: `guid-${id}`,
    description: 'Description text.',
    imageUrl: '/artwork/art_full.jpg',
    ...overrides,
  };
}

function emptyFeed(channelArtwork = '/artwork/art_full.jpg'): ParsedFeed {
  return { channelArtwork, items: [] };
}

describe('Catalog pipeline aggregation & curated feed merging', () => {
  it('routes curated feed items into story, all_night, and full targets while deduping existing items', () => {
    const targets = {
      full: [
        makeRaw({ id: 'full-100', supercastId: '100', title: '100 - Existing TNG Episode' }),
      ],
      bonus: [] as RawFeedItem[],
      story: [] as RawFeedItem[],
      allNight: [] as RawFeedItem[],
    };

    const curated: RawFeedItem[] = [
      makeRaw({ id: 'full-100', supercastId: '100', title: '100 - Existing TNG Episode' }),
      makeRaw({
        id: 'full-201',
        supercastId: '201',
        title: '(Story Only from) 201 - Encounter at Farpoint',
      }),
      makeRaw({
        id: 'full-202',
        supercastId: '202',
        title: 'All-Night TNG Marathon',
      }),
      makeRaw({
        id: 'full-203',
        supercastId: '203',
        title: '203 - The Measure of a Man S2 E9',
      }),
    ];

    mergeCuratedSeriesFeed(curated, 'Star Trek', targets);

    assert.equal(targets.full.length, 2);
    assert.equal(targets.full[1].seriesHint, 'Star Trek');
    assert.equal(targets.story.length, 1);
    assert.equal(targets.story[0].id, 'story-201');
    assert.equal(targets.story[0].feed, 'story');
    assert.equal(targets.allNight.length, 1);
    assert.equal(targets.allNight[0].id, 'all_night-202');
    assert.equal(targets.allNight[0].feed, 'all_night');
  });

  it('aggregates categories, series, sub-series, seasons, and disambiguates duplicate IDs', () => {
    const fullParsed: ParsedFeed = {
      channelArtwork: '/artwork/art_full.jpg',
      items: [
        makeRaw({
          id: 'full-tng-1',
          title: '501 - Star Trek TNG S2 E3 Elementary',
          timestamp: Date.parse('2025-01-01T00:00:00Z'),
        }),
        makeRaw({
          id: 'full-tng-2',
          title: '502 - Star Trek TNG S1 E1 Encounter at Farpoint',
          timestamp: Date.parse('2025-01-02T00:00:00Z'),
        }),
        makeRaw({
          id: 'full-tng-2',
          title: '503 - Star Trek Discovery Context for Kings',
          timestamp: Date.parse('2025-01-03T00:00:00Z'),
        }),
        makeRaw({
          id: 'full-news',
          title: 'Audio News March 2025',
          durationSec: 240,
          timestamp: Date.parse('2025-01-04T00:00:00Z'),
        }),
      ],
    };

    const catalog = buildCatalogFromParsedFeeds(fullParsed, emptyFeed(), emptyFeed());

    assert.equal(catalog.episodes.length, 4);
    const ids = new Set(catalog.episodes.map((e) => e.id));
    assert.equal(ids.size, 4, 'Duplicate raw IDs must be deterministically disambiguated');

    assert.deepEqual(
      catalog.categories.map((c) => c.id),
      ['tv-film', 'feed-meta']
    );

    const trek = catalog.series.find((s) => s.name === 'Star Trek');
    assert.ok(trek);
    assert.equal(trek.count, 3);
    assert.deepEqual(
      trek.subSeries.map((sub) => sub.name),
      ['The Next Generation', 'Discovery']
    );
    assert.deepEqual(
      trek.subSeries[0].seasons.map((s) => s.name),
      ['Season 1', 'Season 2']
    );
  });

  it('promotes Story-Only RSS artwork to paired Full episodes and shares it across sibling episodes', () => {
    const channelCover = 'https://cdn.example.com/swm-channel-cover.jpg';
    const nunsSeriesArt = 'https://cdn.example.com/Nuns_In_Space.jpg';

    const fullParsed: ParsedFeed = {
      channelArtwork: channelCover,
      items: [
        makeRaw({
          id: 'full-nuns-1',
          title: '900 - Nuns in Space Part 1',
          imageUrl: channelCover,
          timestamp: Date.parse('2025-02-01T00:00:00Z'),
        }),
        makeRaw({
          id: 'full-nuns-2',
          title: '901 - Nuns in Space Part 2',
          imageUrl: channelCover,
          timestamp: Date.parse('2025-02-08T00:00:00Z'),
        }),
        makeRaw({
          id: 'full-welcome',
          title: 'Welcome to Sleep With Me Plus',
          imageUrl: channelCover,
          timestamp: Date.parse('2025-02-10T00:00:00Z'),
        }),
      ],
    };

    const storyParsed: ParsedFeed = {
      channelArtwork: 'https://cdn.example.com/story-channel.jpg',
      items: [
        makeRaw({
          id: 'story-nuns-1',
          feed: 'story',
          title: 'Story Only: 900 - Nuns in Space Part 1',
          imageUrl: nunsSeriesArt,
          timestamp: Date.parse('2025-02-01T00:00:00Z'),
        }),
      ],
    };

    const catalog = buildCatalogFromParsedFeeds(fullParsed, emptyFeed(), storyParsed);
    const nuns1 = catalog.episodes.find((e) => e.id === 'full-nuns-1');
    const nuns2 = catalog.episodes.find((e) => e.id === 'full-nuns-2');
    const welcome = catalog.episodes.find((e) => e.id === 'full-welcome');

    assert.equal(nuns1?.artworkUrl, nunsSeriesArt);
    assert.equal(nuns2?.artworkUrl, nunsSeriesArt);
    assert.equal(welcome?.artworkUrl, channelCover);
  });
});

describe('Feed config helpers', () => {
  it('recognizes free public feeds, proxy paths, and signatures cleanly', () => {
    assert.equal(isUsingFreeFeeds(FREE_PUBLIC_FEEDS), true);
    assert.equal(
      isUsingFreeFeeds({ ...EMPTY_FEED_CONFIG, fullUrl: 'https://feeds.supercast.com/feeds/xyz' }),
      false
    );
    assert.equal(getPublicFeedProxyPath(FREE_PUBLIC_FULL_URL), '/api/public-feed/full.xml');
    assert.equal(getPublicFeedProxyPath(FREE_PUBLIC_STORY_URL), '/api/public-feed/story.xml');
    assert.equal(getPublicFeedProxyPath('https://feeds.supercast.com/feeds/xyz'), null);
    assert.equal(hasAnyFeedConfigured(EMPTY_FEED_CONFIG), false);
    assert.equal(hasAnyFeedConfigured(FREE_PUBLIC_FEEDS), true);
    assert.notEqual(getFeedSignature(EMPTY_FEED_CONFIG), getFeedSignature(FREE_PUBLIC_FEEDS));
  });
});

describe('Checked-in data/ catalog integrity', () => {
  it('ensures taxonomy and JSONL catalog files have valid schema, unique IDs, and no self-links', async () => {
    const dataDir = path.resolve(process.cwd(), 'data');
    const [rawTax, rawBase, rawUpdates] = await Promise.all([
      fs.readFile(path.join(dataDir, 'catalog-taxonomy.json'), 'utf8'),
      fs.readFile(path.join(dataDir, 'catalog-episodes.jsonl'), 'utf8'),
      fs.readFile(path.join(dataDir, 'catalog-updates.jsonl'), 'utf8'),
    ]);

    const taxonomy = JSON.parse(rawTax) as CatalogTaxonomyFile;
    assert.equal(taxonomy.version, 1);
    for (const cat of taxonomy.taxonomy.categories) {
      assert.equal(isSeriesCategoryId(cat.id), true, `Invalid taxonomy category: ${cat.id}`);
    }
    for (const s of taxonomy.taxonomy.series) {
      assert.equal(
        isSeriesCategoryId(s.category),
        true,
        `Invalid series category for ${s.name}: ${s.category}`
      );
    }

    const baseEntries = parseEpisodeJsonl(rawBase);
    const updateEntries = parseEpisodeJsonl(rawUpdates);
    assert.ok(baseEntries.length > 2000, 'Expected base catalog to contain >2000 entries');

    const baseIds = new Set<string>();
    for (const entry of baseEntries) {
      assert.equal(baseIds.has(entry.id), false, `Duplicate base episode ID: ${entry.id}`);
      baseIds.add(entry.id);
      assert.equal(isSeriesCategoryId(entry.category), true, `Invalid category on ${entry.id}`);
      assert.notEqual(entry.linkedToFullId, entry.id, `Self-link on ${entry.id}`);
      assert.notEqual(entry.remasterOfId, entry.id, `Self-remaster on ${entry.id}`);
      assert.notEqual(entry.duplicateOfId, entry.id, `Self-duplicate on ${entry.id}`);
    }

    for (const entry of updateEntries) {
      assert.equal(isSeriesCategoryId(entry.category), true, `Invalid category on ${entry.id}`);
      assert.notEqual(entry.linkedToFullId, entry.id, `Self-link on ${entry.id}`);
      assert.notEqual(entry.remasterOfId, entry.id, `Self-remaster on ${entry.id}`);
      assert.notEqual(entry.duplicateOfId, entry.id, `Self-duplicate on ${entry.id}`);
    }
  });
});
