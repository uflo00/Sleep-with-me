import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatBytes } from '../src/lib/format.ts';
import {
  computeOfflineScopeStats,
  episodeHasBothFullAndStory,
  getEpisodeAvailableCuts,
  getFinishedDownloadKeys,
  groupOfflineDownloads,
  makeOfflineKey,
  planBulkDownload,
  resolveDownloadCut,
} from '../src/lib/offlinePlanner.ts';
import { buildUrlForState, parseRouteFromLocation } from '../src/lib/routing.ts';
import {
  EMPTY_SERIES_PATH,
  type AudioCut,
  type OfflineDownloadMeta,
  type ProgressEntry,
  type UnifiedEpisode,
} from '../src/types/podcast.ts';

function makeCut(kind: AudioCut['kind'], durationSec: number): AudioCut {
  return {
    kind,
    feed: kind === 'story' ? 'story' : 'full',
    title: `${kind} cut`,
    audioUrl: `https://cdn.example.com/${kind}-${durationSec}.mp3`,
    durationSec,
    durationLabel: `${Math.round(durationSec / 60)}m`,
    pubDate: '2025-01-01T00:00:00Z',
    guid: `${kind}-${durationSec}`,
  };
}

function makeEpisode(overrides: Partial<UnifiedEpisode> & { id: string }): UnifiedEpisode {
  return {
    title: `Episode ${overrides.id}`,
    displayTitle: `Episode ${overrides.id}`,
    episodeNumber: null,
    vaultNumber: null,
    category: 'tv-film',
    categoryLabel: 'TV & Film Recaps',
    series: 'Star Trek',
    subSeries: 'TNG',
    season: 'Season 1',
    seasonOrder: 1,
    episodeOrder: 1,
    tags: [],
    feedOrigin: 'full',
    episodeType: 'main',
    pubDate: '2025-01-01T00:00:00Z',
    timestamp: 1_700_000_000_000,
    description: '',
    artworkUrl: '/artwork/art_full.jpg',
    fallbackArtwork: '/artwork/art_full.jpg',
    fullCut: makeCut('full', 3600),
    storyCut: makeCut('story', 2400),
    originalCut: null,
    ...overrides,
  };
}

function makeMeta(ep: UnifiedEpisode, cutKind: AudioCut['kind'], sizeBytes: number, downloadedAt = 1000): OfflineDownloadMeta {
  return {
    key: makeOfflineKey(ep.id, cutKind),
    episodeId: ep.id,
    cutKind,
    audioUrl: `https://cdn.example.com/${ep.id}-${cutKind}.mp3`,
    mimeType: 'audio/mpeg',
    sizeBytes,
    durationSec: 3600,
    downloadedAt,
    storageBackend: 'idb',
    episodeSnapshot: ep,
  };
}

describe('Offline cut resolution & bulk planning', () => {
  it('resolves preferred cuts and honors fallbackToOtherCut', () => {
    const dualEp = makeEpisode({ id: 'dual' });
    const fullOnlyEp = makeEpisode({ id: 'full-only', storyCut: null });
    const storyOnlyEp = makeEpisode({ id: 'story-only', fullCut: null });

    assert.equal(resolveDownloadCut(dualEp, 'story', true)?.cut.kind, 'story');
    assert.equal(resolveDownloadCut(dualEp, 'story', true)?.isFallback, false);
    assert.equal(resolveDownloadCut(dualEp, 'full', true)?.cut.kind, 'full');

    const fallbackFull = resolveDownloadCut(fullOnlyEp, 'story', true);
    assert.equal(fallbackFull?.cut.kind, 'full');
    assert.equal(fallbackFull?.isFallback, true);
    assert.equal(resolveDownloadCut(fullOnlyEp, 'story', false), null);

    const fallbackStory = resolveDownloadCut(storyOnlyEp, 'full', true);
    assert.equal(fallbackStory?.cut.kind, 'story');
    assert.equal(fallbackStory?.isFallback, true);
    assert.equal(resolveDownloadCut(storyOnlyEp, 'full', false), null);
  });

  it('reuses Full MP3 download for synthetic Story ✨ cuts without duplicating downloads', () => {
    const fullCut = makeCut('full', 3582);
    const synthStoryCut: AudioCut = {
      ...fullCut,
      kind: 'story',
      durationSec: 2740,
      durationLabel: '46m',
      guid: `${fullCut.guid}#synthetic-story`,
      isSynthetic: true,
      clipStartSec: 620,
      clipEndSec: 3360,
    };
    const synthEp = makeEpisode({ id: 'nuns-3', fullCut, storyCut: synthStoryCut });

    assert.equal(episodeHasBothFullAndStory(synthEp), false);
    assert.deepEqual(
      getEpisodeAvailableCuts(synthEp).map((c) => c.kind),
      ['full']
    );

    const storyDownload = resolveDownloadCut(synthEp, 'story', false);
    assert.equal(storyDownload?.cut.kind, 'full');
    assert.equal(storyDownload?.isFallback, false);
  });

  it('plans bulk downloads with lap-aware unplayed scope, next_5, and deduplication', () => {
    const eps = [1, 2, 3, 4, 5, 6].map((n) =>
      makeEpisode({
        id: `ep-${n}`,
        episodeOrder: n,
        storyCut: n % 2 === 0 ? null : makeCut('story', 2000),
      })
    );

    const progressMap: Record<string, ProgressEntry> = {
      'ep-1::full': { positionSec: 3600, durationSec: 3600, updatedAt: 1, completed: true, playCount: 1 },
      'ep-2::full': { positionSec: 3600, durationSec: 3600, updatedAt: 2, completed: true, playCount: 1 },
    };

    const downloadedMap: Record<string, OfflineDownloadMeta> = {
      'ep-3::story': makeMeta(eps[2], 'story', 32_000_000),
    };

    // Unplayed -> ep-3, ep-4, ep-5, ep-6 (ep-3 story already downloaded; ep-4 & ep-6 fall back to full)
    const unplayedPlan = planBulkDownload({
      episodes: eps,
      preferredCut: 'story',
      fallbackToOtherCut: true,
      scope: 'unplayed',
      progressMap,
      downloadedMap,
    });
    assert.equal(unplayedPlan.unplayedCount, 4);
    assert.equal(unplayedPlan.alreadyDownloadedCount, 1);
    assert.equal(unplayedPlan.fallbackCount, 2);
    assert.deepEqual(
      unplayedPlan.targets.map((t) => `${t.episode.id}:${t.cut.kind}`),
      ['ep-4:full', 'ep-5:story', 'ep-6:full']
    );

    // Without fallback, ep-4 and ep-6 are skipped
    const strictStoryPlan = planBulkDownload({
      episodes: eps,
      preferredCut: 'story',
      fallbackToOtherCut: false,
      scope: 'unplayed',
      progressMap,
      downloadedMap,
    });
    assert.equal(strictStoryPlan.skippedUnavailableCount, 2);
    assert.deepEqual(
      strictStoryPlan.targets.map((t) => t.episode.id),
      ['ep-5']
    );

    // Next 5 when all episodes are listened falls back to the first 5 episodes
    const allListenedProgress = Object.fromEntries(
      eps.map((ep, idx) => [
        `${ep.id}::full`,
        { positionSec: 3600, durationSec: 3600, updatedAt: idx + 1, completed: true, playCount: 1 },
      ])
    );
    const next5Plan = planBulkDownload({
      episodes: eps,
      preferredCut: 'full',
      fallbackToOtherCut: true,
      scope: 'next_5',
      progressMap: allListenedProgress,
      downloadedMap: {},
    });
    assert.equal(next5Plan.scopeEpisodesCount, 5);
    assert.equal(next5Plan.targets.length, 5);
  });

  it('picks the next 5 Story episodes in Next 5 story mode without fallback and skips already-downloaded cuts', () => {
    // Only odd episodes have Story cuts (6 total Story episodes across 12 episodes)
    const eps = Array.from({ length: 12 }, (_, idx) => {
      const n = idx + 1;
      return makeEpisode({
        id: `nuns-${n}`,
        episodeOrder: n,
        storyCut: n % 2 === 1 ? makeCut('story', 2400) : null,
      });
    });

    const next5Story = planBulkDownload({
      episodes: eps,
      preferredCut: 'story',
      fallbackToOtherCut: false,
      scope: 'next_5',
      progressMap: {},
      downloadedMap: {},
    });

    assert.equal(next5Story.targets.length, 5);
    assert.deepEqual(
      next5Story.targets.map((t) => `${t.episode.id}:${t.cut.kind}`),
      ['nuns-1:story', 'nuns-3:story', 'nuns-5:story', 'nuns-7:story', 'nuns-9:story']
    );

    // If nuns-1 is already downloaded, Next 5 grabs the next 5 un-downloaded Story episodes (including nuns-11)
    const next5AfterFirst = planBulkDownload({
      episodes: eps,
      preferredCut: 'story',
      fallbackToOtherCut: false,
      scope: 'next_5',
      progressMap: {},
      downloadedMap: {
        'nuns-1::story': makeMeta(eps[0], 'story', 38_000_000),
      },
    });

    assert.equal(next5AfterFirst.targets.length, 5);
    assert.equal(next5AfterFirst.alreadyDownloadedCount, 1);
    assert.deepEqual(
      next5AfterFirst.targets.map((t) => t.episode.id),
      ['nuns-3', 'nuns-5', 'nuns-7', 'nuns-9', 'nuns-11']
    );
  });

  it('computes scope stats without double-counting dual-cut downloaded episodes', () => {
    const ep1 = makeEpisode({ id: 'ep-1', episodeOrder: 1 });
    const ep2 = makeEpisode({ id: 'ep-2', episodeOrder: 2 });
    const downloadedMap: Record<string, OfflineDownloadMeta> = {
      'ep-1::full': makeMeta(ep1, 'full', 50_000_000),
      'ep-1::story': makeMeta(ep1, 'story', 30_000_000),
    };

    const stats = computeOfflineScopeStats([ep1, ep2], downloadedMap, {});
    assert.equal(stats.totalEpisodes, 2);
    assert.equal(stats.downloadedEpisodes, 1);
    assert.equal(stats.downloadedKeys.length, 2);
    assert.equal(stats.totalBytes, 80_000_000);
    assert.equal(stats.allDownloaded, false);
  });

  it('groups offline downloads by Series -> Season chronologically and detects finished downloads', () => {
    const epS2 = makeEpisode({ id: 's2e1', season: 'Season 2', seasonOrder: 2, episodeOrder: 1 });
    const epS1E2 = makeEpisode({ id: 's1e2', season: 'Season 1', seasonOrder: 1, episodeOrder: 2 });
    const epS1E1 = makeEpisode({ id: 's1e1', season: 'Season 1', seasonOrder: 1, episodeOrder: 1 });

    const metaList = [
      makeMeta(epS2, 'full', 60_000_000, 300),
      makeMeta(epS1E2, 'story', 35_000_000, 200),
      makeMeta(epS1E1, 'full', 55_000_000, 100),
    ];

    const grouped = groupOfflineDownloads(metaList);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].episodeCount, 3);
    assert.equal(grouped[0].totalBytes, 150_000_000);
    assert.deepEqual(
      grouped[0].seasons.map((s) => s.seasonLabel),
      ['Season 1', 'Season 2']
    );
    assert.deepEqual(
      grouped[0].seasons[0].items.map((i) => i.episodeId),
      ['s1e1', 's1e2']
    );

    const progressMap: Record<string, ProgressEntry> = {
      's1e1::full': { positionSec: 3600, durationSec: 3600, updatedAt: 10, completed: true, playCount: 1 },
      's1e2::story': { positionSec: 900, durationSec: 2400, updatedAt: 20, completed: false, playCount: 1 },
    };
    const downloadedMap = Object.fromEntries(metaList.map((m) => [m.key, m]));
    const finishedKeys = getFinishedDownloadKeys(downloadedMap, progressMap);
    // s1e1 is finished; s1e2 is in progress on Lap 2 so it should NOT be cleared
    assert.deepEqual(finishedKeys, ['s1e1::full']);
  });
});

describe('Offline routing & byte formatting', () => {
  it('routes /downloads and /offline to downloads tab and formats byte sizes', () => {
    assert.equal(parseRouteFromLocation({ pathname: '/downloads', search: '' }).tab, 'downloads');
    assert.equal(parseRouteFromLocation({ pathname: '/offline', search: '' }).tab, 'downloads');
    assert.equal(
      buildUrlForState({
        tab: 'downloads',
        seriesPath: EMPTY_SERIES_PATH,
        searchQuery: '',
        selectedCategory: 'all',
        selectedSeries: null,
        typeFilter: 'all',
        cutFilter: 'all',
      }),
      '/downloads'
    );

    assert.equal(formatBytes(0), '0 MB');
    assert.equal(formatBytes(512 * 1024), '512 KB');
    assert.equal(formatBytes(45 * 1024 * 1024), '45 MB');
    assert.equal(formatBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB');
  });
});
