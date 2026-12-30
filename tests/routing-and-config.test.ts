import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeUnmappedItems } from '../server/mappingStore.ts';
import { sanitizeFeedConfigUrls, isUsingFreeFeeds, FREE_PUBLIC_FEEDS } from '../src/lib/feedConfig.ts';
import {
  buildUrlForState,
  parseRouteFromLocation,
  resolveSeriesPathFromSegments,
} from '../src/lib/routing.ts';
import { getCuratedSeriesArtwork, isGenericArtworkUrl } from '../src/lib/seriesArtwork.ts';
import type { CatalogResponse } from '../src/types/podcast.ts';

describe('Routing', () => {
  it('handles malformed percent-encoding without throwing URIError', () => {
    const route = parseRouteFromLocation({ pathname: '/episode/100%ZZ', search: '' });
    assert.equal(route.episodeLookupId, '100%ZZ');
  });

  it('accepts /series alias and builds canonical /catalog URLs', () => {
    const route = parseRouteFromLocation({ pathname: '/series/tv-film/star-trek', search: '' });
    assert.equal(route.tab, 'series');
    assert.equal(route.seriesPath.categoryId, 'tv-film');
    assert.deepEqual(route.rawSeriesSegments, ['tv-film', 'star-trek']);

    const url = buildUrlForState({
      tab: 'series',
      seriesPath: {
        categoryId: 'tv-film',
        seriesName: 'Star Trek',
        subSeriesName: null,
        seasonName: null,
        showAllEpisodes: false,
      },
      searchQuery: '',
      selectedCategory: 'all',
      selectedSeries: null,
      typeFilter: 'all',
      cutFilter: 'all',
    });
    assert.equal(url, '/catalog/tv-film/star-trek');
  });

  it('rejects mismatched category/series pairs on deep links', () => {
    const fakeCatalog = {
      series: [
        {
          name: 'Frankenstein',
          slug: 'frankenstein',
          category: 'read-along',
          categoryLabel: 'Read With Me',
          count: 10,
          withStoryCutCount: 5,
          latestTimestamp: 0,
          types: ['main'],
          sampleArtwork: '/artwork/series/frankenstein.webp',
          subSeries: [],
          seasons: [],
        },
      ],
    } as unknown as CatalogResponse;

    const mismatched = resolveSeriesPathFromSegments(['tv-film', 'frankenstein'], false, fakeCatalog);
    assert.equal(mismatched.seriesName, null);

    const valid = resolveSeriesPathFromSegments(['read-along', 'frankenstein'], false, fakeCatalog);
    assert.equal(valid.seriesName, 'Frankenstein');
  });
});

describe('Feed config, artwork & server validation', () => {
  it('sanitizes non-HTTP URLs out of feed configs', () => {
    const cleaned = sanitizeFeedConfigUrls({
      fullUrl: 'https://feeds.supercast.com/feeds/abc',
      bonusUrl: 'javascript:alert(1)',
    });
    assert.equal(cleaned.fullUrl, 'https://feeds.supercast.com/feeds/abc');
    assert.equal(cleaned.bonusUrl, '');
    assert.equal(isUsingFreeFeeds(FREE_PUBLIC_FEEDS), true);
  });

  it('does not leak Object.prototype properties from artwork lookup and ignores query strings', () => {
    assert.equal(getCuratedSeriesArtwork('constructor'), null);
    assert.equal(getCuratedSeriesArtwork('toString'), null);
    assert.equal(
      getCuratedSeriesArtwork('Trending Tuesday'),
      'https://www.sleepwithmepodcast.com/wp-content/uploads/2016/08/SWM_Trending_Tuesdays_300px.jpg'
    );
    assert.equal(getCuratedSeriesArtwork('Posty Total Request'), null);
    assert.equal(
      isGenericArtworkUrl('https://cdn.example.com/cover.jpg?w=1400', [
        'https://cdn.example.com/cover.jpg',
      ]),
      true
    );
  });

  it('validates all_night feed items and drops invalid IDs in server mapping sanitizer', () => {
    const items = sanitizeUnmappedItems([
      { id: 'all_night-12345', feed: 'all_night', title: 'All Night TNG Vol 1', durationSec: 28000 },
      { id: '../escape', feed: 'full', title: 'Bad ID' },
    ]);
    assert.equal(items.length, 1);
    assert.equal(items[0].feed, 'all_night');
    assert.equal(items[0].id, 'all_night-12345');
  });
});
