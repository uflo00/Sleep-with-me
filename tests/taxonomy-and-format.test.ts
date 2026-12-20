import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CATEGORY_META,
  extractHierarchyMeta,
  subSeriesOrderFor,
} from '../src/lib/catalog/taxonomy.ts';
import {
  feedTypeLabel,
  formatBytes,
  formatCompactSeasonEpisodeLabel,
  formatCompactSeasonLabel,
  formatDate,
  formatDurationLabel,
  formatEpisodeOrderLabel,
  formatTimecode,
  formatYearMonth,
  getCutDurationLabel,
  getCutLabel,
  getSpecialFeedBadge,
  slugify,
} from '../src/lib/format.ts';
import type { AudioCut, UnifiedEpisode } from '../src/types/podcast.ts';

function makeCut(overrides: Partial<AudioCut> = {}): AudioCut {
  return {
    kind: 'full',
    feed: 'full',
    title: 'Sample Episode',
    audioUrl: 'https://example.com/audio.mp3',
    durationSec: 3600,
    durationLabel: '1h 0m',
    pubDate: 'Sun, 01 Jan 2026 08:00:00 GMT',
    guid: 'guid-1',
    ...overrides,
  };
}

function makeEpisode(overrides: Partial<UnifiedEpisode> = {}): UnifiedEpisode {
  return {
    id: 'full-1',
    title: 'Sample Episode',
    displayTitle: 'Sample Episode',
    episodeNumber: '1500',
    vaultNumber: null,
    category: 'non-fiction',
    categoryLabel: 'Improv & More',
    series: 'Standalone Stories & Specials',
    subSeries: null,
    season: null,
    seasonOrder: null,
    episodeOrder: null,
    tags: [],
    feedOrigin: 'full',
    episodeType: 'main',
    pubDate: 'Sun, 01 Jan 2026 08:00:00 GMT',
    timestamp: Date.parse('Sun, 01 Jan 2026 08:00:00 GMT'),
    description: '',
    artworkUrl: '/artwork/art_full.jpg',
    fallbackArtwork: '/artwork/art_full.jpg',
    fullCut: makeCut(),
    storyCut: null,
    originalCut: null,
    ...overrides,
  };
}

describe('Taxonomy hierarchy extraction & ordering', () => {
  it('defines metadata and deterministic order for all 6 canonical categories', () => {
    const orders = Object.values(CATEGORY_META).map((c) => c.order);
    assert.deepEqual(orders.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
  });

  it('extracts Star Trek sub-series, seasons, episode orders, and special title overrides', () => {
    const tng = extractHierarchyMeta(
      'Sleep With Star Trek TNG S3 E15 Yesterday’s Enterprise',
      'Star Trek',
      '800'
    );
    assert.equal(tng.subSeries, 'The Next Generation');
    assert.equal(tng.season, 'Season 3');
    assert.equal(tng.seasonOrder, 3);
    assert.equal(tng.episodeOrder, 15);

    const dataFix = extractHierarchyMeta(
      'Elementary, Dear Data S6 E15',
      'Star Trek',
      '557'
    );
    assert.equal(dataFix.subSeries, 'The Next Generation');
    assert.equal(dataFix.seasonOrder, 2);
    assert.equal(dataFix.episodeOrder, 3);

    const discovery = extractHierarchyMeta(
      'Star Trek Discovery Context for Kings',
      'Star Trek',
      '601'
    );
    assert.equal(discovery.subSeries, 'Discovery');
    assert.equal(discovery.season, 'Season 1');
    assert.equal(discovery.episodeOrder, 3);

    const khan = extractHierarchyMeta('Grapes of Khan Part 4', 'Star Trek', '410');
    assert.equal(khan.subSeries, 'The Wrath of Khan');
    assert.equal(khan.episodeOrder, 4);
  });

  it('parses combined episode spans and enforces order caps for non-Breaking-Bad series', () => {
    const combined = extractHierarchyMeta(
      'The Good Place S1 E1/2 Everything is Fine',
      'The Good Place to Sleep',
      '900'
    );
    assert.equal(combined.episodeOrder, 1);
    assert.equal(combined.episodeOrderEnd, 2);

    const doctorFix = extractHierarchyMeta(
      'The Girl in the Franceplace S2 E35',
      'Sleeping With Doctor Who',
      '710'
    );
    assert.equal(doctorFix.season, 'Series 2');
    assert.equal(doctorFix.episodeOrder, 5);

    const bbHigh = extractHierarchyMeta(
      'Breaking Bad Metastasnooze #61',
      'Breaking Bad (Metastasnooze)',
      '1200'
    );
    assert.equal(bbHigh.episodeOrder, 61);

    const capped = extractHierarchyMeta(
      'Nuns in Space From the Vault #412',
      'Nuns in Space (The Stan Chronicles)',
      null,
      '412'
    );
    assert.equal(capped.episodeOrder, null);
  });

  it('orders sub-series via taxonomy list first and falls back to static table', () => {
    assert.equal(
      subSeriesOrderFor('Star Trek', 'Discovery', [
        { name: 'Star Trek', subSeries: ['The Next Generation', 'Discovery'] },
      ]),
      2
    );
    assert.equal(subSeriesOrderFor('Star Trek', 'The Next Generation'), 1);
    assert.equal(subSeriesOrderFor('Star Trek', null), 99);
    assert.equal(subSeriesOrderFor('Unknown Series', 'Unknown Sub'), 50);
  });
});

describe('Formatters & UI label helpers', () => {
  it('formats slugs, timecodes, durations, bytes, and season/episode badges', () => {
    assert.equal(slugify('Theme Parks & Rides!'), 'theme-parks-rides');
    assert.equal(slugify('   '), 'other');

    assert.equal(formatTimecode(-5), '0:00');
    assert.equal(formatTimecode(65), '1:05');
    assert.equal(formatTimecode(3661), '1:01:01');

    assert.equal(formatDurationLabel(0), '');
    assert.equal(formatDurationLabel(45), '45s');
    assert.equal(formatDurationLabel(125), '2m');
    assert.equal(formatDurationLabel(3720), '1h 2m');

    assert.equal(formatEpisodeOrderLabel(3), 'Ep 3');
    assert.equal(formatEpisodeOrderLabel(3, 5), 'Ep 3–5');
    assert.equal(formatEpisodeOrderLabel(null), null);

    assert.equal(formatCompactSeasonLabel('Season 4'), 'S4');
    assert.equal(formatCompactSeasonLabel('Collection 9 / Series 12'), 'C9');
    assert.equal(formatCompactSeasonEpisodeLabel('Series 2', 7, 8), 'S2 Ep 7–8');

    assert.equal(formatBytes(0), '0 MB');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(4096), '4 KB');
    assert.equal(formatBytes(5 * 1024 * 1024), '5 MB');
    assert.equal(formatBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB');

    assert.equal(formatDate(''), '');
    assert.equal(formatDate('not-a-date'), '');
    assert.match(formatDate('2026-01-15T12:00:00Z'), /Jan 15, 2026/);
    assert.match(formatYearMonth(Date.UTC(2026, 5, 15)), /Jun 2026/);
  });

  it('derives accurate feed badges and cut labels across normal, remaster, and synthetic cuts', () => {
    const main = makeEpisode();
    assert.equal(feedTypeLabel(main), 'Main Feed');
    assert.equal(getSpecialFeedBadge(main), null);
    assert.equal(getCutLabel(main, 'full', 'short'), 'Full');
    assert.equal(getCutLabel(main, 'full', 'full'), 'Full Episode');

    const remaster = makeEpisode({
      fullCut: makeCut({ isRemaster: true, durationLabel: '1h 12m' }),
      originalCut: makeCut({ kind: 'original', durationLabel: '58m' }),
      storyCut: makeCut({ kind: 'story', isSynthetic: true, durationLabel: '42m' }),
      remasterInfo: {
        vaultNumber: '100',
        remasteredPubDate: '2026-06-01',
        vaultTitle: 'Vault #100',
      },
    });
    assert.deepEqual(getSpecialFeedBadge(remaster), { label: 'Remaster', tone: 'gold' });
    assert.equal(getCutLabel(remaster, 'full', 'short'), 'Remastered');
    assert.equal(getCutLabel(remaster, 'original', 'full'), 'Original Release');
    assert.equal(getCutLabel(remaster, 'story', 'short'), 'Story ✨');
    assert.equal(getCutDurationLabel(remaster, 'story'), '42m');
    assert.equal(getCutDurationLabel(remaster, 'original'), '58m');
  });
});
