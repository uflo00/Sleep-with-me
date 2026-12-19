import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ProgressEntry, UnifiedEpisode } from '../src/types/podcast.ts';
import { resolveNextAutoPlayTrack, resolveNextSameTypeTrack } from '../src/lib/autoPlay.ts';
import {
  computeContinueSeriesItems,
  makeContinueDismissToken,
} from '../src/lib/continueSeries.ts';
import {
  computeScopeLapStats,
  computeUpdatedProgressEntry,
  getCutClipBounds,
  getProgressKey,
  makeSeriesScopeKey,
  sortSeriesEpisodesChronologically,
  toRawAudioTime,
  toRelativeClipTime,
} from '../src/lib/episodeProgress.ts';

function makeEpisode(overrides: Partial<UnifiedEpisode> & { id: string }): UnifiedEpisode {
  return {
    title: overrides.displayTitle ?? overrides.id,
    displayTitle: overrides.id,
    episodeNumber: null,
    vaultNumber: null,
    category: 'original-fiction',
    categoryLabel: 'Originals',
    series: 'Test Saga',
    subSeries: null,
    season: 'Season 1',
    seasonOrder: 1,
    episodeOrder: 1,
    episodeOrderEnd: null,
    tags: [],
    feedOrigin: 'full',
    episodeType: 'main',
    pubDate: '2024-01-01T00:00:00.000Z',
    timestamp: 1_704_067_200_000,
    description: '',
    artworkUrl: '/artwork/art_full.jpg',
    fallbackArtwork: '/artwork/art_full.jpg',
    fullCut: {
      kind: 'full',
      feed: 'full',
      title: overrides.id,
      audioUrl: `https://cdn.example.com/${overrides.id}.mp3`,
      durationSec: 3600,
      durationLabel: '1h 00m',
      pubDate: '2024-01-01T00:00:00.000Z',
      guid: overrides.id,
    },
    storyCut: null,
    originalCut: null,
    ...overrides,
  };
}

describe('Episode progress, laps & chronological sorting', () => {
  it('increments playCount on completion and preserves completed state on flush', () => {
    const first = computeUpdatedProgressEntry(undefined, 3590, 3600, { now: 1000 });
    assert.equal(first.completed, true);
    assert.equal(first.playCount, 1);
    assert.equal(first.lastCompletedAt, 1000);

    // Flushing an already-completed short episode near the end should keep completed=true
    const shortCompleted: ProgressEntry = {
      positionSec: 45,
      durationSec: 45,
      updatedAt: 1000,
      completed: true,
      playCount: 1,
      lastCompletedAt: 1000,
    };
    const flushed = computeUpdatedProgressEntry(shortCompleted, 45, 45, {
      preserveExistingCompleted: true,
      now: 2000,
    });
    assert.equal(flushed.completed, true);
    assert.equal(flushed.playCount, 1);
  });

  it('keeps season laps aligned with series-wide parentTargetLap instead of lapping independently per season', () => {
    const ep1 = makeEpisode({ id: 'ep-1', season: 'Season 1', seasonOrder: 1, episodeOrder: 1 });
    const ep2 = makeEpisode({ id: 'ep-2', season: 'Season 1', seasonOrder: 1, episodeOrder: 2 });
    const progressMap: Record<string, ProgressEntry> = {
      [getProgressKey('ep-1', 'full')]: {
        positionSec: 600,
        durationSec: 3600,
        updatedAt: 2000,
        completed: false,
        playCount: 1,
        lastCompletedAt: 1000,
      },
      [getProgressKey('ep-2', 'full')]: {
        positionSec: 3600,
        durationSec: 3600,
        updatedAt: 1500,
        completed: true,
        playCount: 1,
        lastCompletedAt: 1500,
      },
    };

    // Standalone/series-wide scope advances to Lap 2 once all episodes are finished and replay starts
    const seriesStats = computeScopeLapStats([ep1, ep2], progressMap, null, 'full');
    assert.equal(seriesStats.completedLaps, 1);
    assert.equal(seriesStats.currentLap, 2);
    assert.equal(seriesStats.doneThisLap, 0);
    assert.equal(seriesStats.inProgressCount, 1);

    // A single season inside a multi-season series still on Lap 1 stays aligned at Lap 1
    const seasonOnSeriesLap1 = computeScopeLapStats([ep1, ep2], progressMap, null, 'full', 1);
    assert.equal(seasonOnSeriesLap1.completedLaps, 1);
    assert.equal(seasonOnSeriesLap1.currentLap, 1);
    assert.equal(seasonOnSeriesLap1.doneThisLap, 2);
    assert.equal(seasonOnSeriesLap1.inProgressCount, 1);

    // Once the whole series moves to Lap 2, the season tracks Lap 2 progress
    const seasonOnSeriesLap2 = computeScopeLapStats([ep1, ep2], progressMap, null, 'full', 2);
    assert.equal(seasonOnSeriesLap2.currentLap, 2);
    assert.equal(seasonOnSeriesLap2.doneThisLap, 0);
  });

  it('advances Continue chronologically across seasons without lap skipping and wraps only after the final season', () => {
    const s1e1 = makeEpisode({ id: 'nis-s1e1', series: 'Nuns in Space / The Stan Chronicles', season: 'Season 1: Nuns in Space', seasonOrder: 1, episodeOrder: 1, timestamp: 1000 });
    const s1e2 = makeEpisode({ id: 'nis-s1e2', series: 'Nuns in Space / The Stan Chronicles', season: 'Season 1: Nuns in Space', seasonOrder: 1, episodeOrder: 2, timestamp: 2000 });
    const s2e1 = makeEpisode({ id: 'nis-s2e1', series: 'Nuns in Space / The Stan Chronicles', season: 'Season 2: The Stan Chronicles', seasonOrder: 2, episodeOrder: 1, timestamp: 3000 });
    const s2e2 = makeEpisode({ id: 'nis-s2e2', series: 'Nuns in Space / The Stan Chronicles', season: 'Season 2: The Stan Chronicles', seasonOrder: 2, episodeOrder: 2, timestamp: 4000 });
    const s3e1 = makeEpisode({ id: 'nis-s3e1', series: 'Nuns in Space / The Stan Chronicles', season: 'Season 3: Nuns in Space', seasonOrder: 3, episodeOrder: 1, timestamp: 5000 });
    const all = [s1e1, s1e2, s2e1, s2e2, s3e1];

    // Even when S2 E1 already has a prior listen (e.g. remaster), finishing S1 E2 advances straight to S2 E1
    const afterS1End = computeContinueSeriesItems(
      all,
      {
        [getProgressKey('nis-s1e1', 'full')]: { positionSec: 3600, durationSec: 3600, updatedAt: 1000, completed: true, playCount: 1 },
        [getProgressKey('nis-s2e1', 'full')]: { positionSec: 3600, durationSec: 3600, updatedAt: 1500, completed: true, playCount: 1 },
        [getProgressKey('nis-s1e2', 'full')]: { positionSec: 3600, durationSec: 3600, updatedAt: 2000, completed: true, playCount: 1 },
      },
      {}
    );
    assert.equal(afterS1End.length, 1);
    assert.equal(afterS1End[0].nextEpisode?.id, 'nis-s2e1');
    assert.equal(afterS1End[0].nextLabel, 'Next · Season 2: The Stan Chronicles');

    // Finishing the final episode of Season 3 wraps back to Season 1 Ep 1
    const afterS3End = computeContinueSeriesItems(
      all,
      {
        [getProgressKey('nis-s3e1', 'full')]: { positionSec: 3600, durationSec: 3600, updatedAt: 9000, completed: true, playCount: 1 },
      },
      {}
    );
    assert.equal(afterS3End.length, 1);
    assert.equal(afterS3End[0].nextEpisode?.id, 'nis-s1e1');
    assert.equal(afterS3End[0].nextLabel, 'Start over · Season 1: Nuns in Space');
  });

  it('produces deterministic antisymmetric chronological sorting across seasons with null seasonOrder', () => {
    const a = makeEpisode({ id: 'a', season: 'Alpha', seasonOrder: null, episodeOrder: 2, timestamp: 100 });
    const b = makeEpisode({ id: 'b', season: 'Beta', seasonOrder: null, episodeOrder: 1, timestamp: 50 });
    const forward = sortSeriesEpisodesChronologically([a, b]).map((e) => e.id);
    const reverse = sortSeriesEpisodesChronologically([b, a]).map((e) => e.id);
    assert.deepEqual(forward, reverse);
  });
});

describe('Continue series & Auto Play resolution', () => {
  it('ranks live-playing series first with valid timestamps and advances to next episode', () => {
    const ep1 = makeEpisode({ id: 'ep-1', episodeOrder: 1, timestamp: 1000 });
    const ep2 = makeEpisode({ id: 'ep-2', episodeOrder: 2, timestamp: 2000 });
    const likedEp = makeEpisode({ id: 'liked-1', series: 'Liked Saga', episodeOrder: 1, timestamp: 3000 });

    const items = computeContinueSeriesItems(
      [ep1, ep2, likedEp],
      {},
      {},
      {
        activeEpisodeId: 'ep-1',
        activeCutKind: 'full',
        isPlaying: true,
        currentTime: 300,
        duration: 3600,
      },
      { [makeSeriesScopeKey('Liked Saga', null)]: Date.now() + 60_000 }
    );

    assert.equal(items.length, 2);
    assert.equal(items[0].series, 'Test Saga');
    assert.equal(items[0].isLivePlaying, true);
    assert.equal(items[0].nextEpisode?.id, 'ep-2');
    assert.equal(Number.isNaN(new Date(items[0].lastPlayedAt).getTime()), false);
  });

  it('resolves next chronological episode in series Auto Play mode', () => {
    const ep1 = makeEpisode({ id: 'ep-1', episodeOrder: 1, timestamp: 1000 });
    const ep2 = makeEpisode({ id: 'ep-2', episodeOrder: 2, timestamp: 2000 });
    const next = resolveNextAutoPlayTrack(ep1, 'full', 'series', [ep2, ep1]);
    assert.equal(next?.episode.id, 'ep-2');
    assert.equal(next?.cutKind, 'full');
  });

  it('resolves nextStoryEpisode when nextEpisode has no Story-Only cut and omits it when nextEpisode has one', () => {
    const storyCut = (id: string) => ({
      kind: 'story' as const,
      feed: 'story' as const,
      title: `${id} story`,
      audioUrl: `https://cdn.example.com/${id}-story.mp3`,
      durationSec: 2400,
      durationLabel: '40m',
      pubDate: '2024-01-01T00:00:00.000Z',
      guid: `${id}-story`,
    });

    const ep1 = makeEpisode({ id: 'ep-1', episodeOrder: 1, timestamp: 1000, storyCut: storyCut('ep-1') });
    const ep2 = makeEpisode({ id: 'ep-2', episodeOrder: 2, timestamp: 2000, storyCut: null });
    const ep3 = makeEpisode({ id: 'ep-3', episodeOrder: 3, timestamp: 3000, storyCut: storyCut('ep-3') });

    // After finishing ep-1, nextEpisode is ep-2 (Full only), so nextStoryEpisode should be ep-3
    const progressAfterEp1: Record<string, ProgressEntry> = {
      [getProgressKey('ep-1', 'story')]: {
        positionSec: 2400,
        durationSec: 2400,
        updatedAt: 5000,
        completed: true,
        playCount: 1,
      },
    };
    const itemsAfterEp1 = computeContinueSeriesItems([ep1, ep2, ep3], progressAfterEp1, {});
    assert.equal(itemsAfterEp1.length, 1);
    assert.equal(itemsAfterEp1[0].nextEpisode?.id, 'ep-2');
    assert.equal(itemsAfterEp1[0].nextStoryEpisode?.id, 'ep-3');

    // After finishing ep-2, nextEpisode is ep-3 (which HAS a Story cut), so nextStoryEpisode should be null
    const progressAfterEp2: Record<string, ProgressEntry> = {
      ...progressAfterEp1,
      [getProgressKey('ep-2', 'full')]: {
        positionSec: 3600,
        durationSec: 3600,
        updatedAt: 6000,
        completed: true,
        playCount: 1,
      },
    };
    const itemsAfterEp2 = computeContinueSeriesItems([ep1, ep2, ep3], progressAfterEp2, {});
    assert.equal(itemsAfterEp2.length, 1);
    assert.equal(itemsAfterEp2[0].nextEpisode?.id, 'ep-3');
    assert.equal(itemsAfterEp2[0].nextStoryEpisode, null);
    assert.equal(itemsAfterEp2[0].nextFullEpisode, null);

    // Symmetrically: if nextEpisode is Story-only (e.g. Breaking Bad Ep 19), nextFullEpisode points to the next Full episode
    const storyEp1 = makeEpisode({
      id: 'bb-18',
      series: 'Breaking Bad',
      episodeOrder: 18,
      timestamp: 1000,
      fullCut: null,
      storyCut: storyCut('bb-18'),
    });
    const storyEp2 = makeEpisode({
      id: 'bb-19',
      series: 'Breaking Bad',
      episodeOrder: 19,
      timestamp: 2000,
      fullCut: null,
      storyCut: storyCut('bb-19'),
    });
    const fullEp3 = makeEpisode({
      id: 'bb-23',
      series: 'Breaking Bad',
      episodeOrder: 23,
      timestamp: 3000,
      storyCut: null,
    });

    const bbItems = computeContinueSeriesItems(
      [storyEp1, storyEp2, fullEp3],
      {
        [getProgressKey('bb-18', 'story')]: {
          positionSec: 1000,
          durationSec: 2400,
          updatedAt: 7000,
          completed: false,
        },
      },
      {}
    );
    assert.equal(bbItems.length, 1);
    assert.equal(bbItems[0].nextEpisode?.id, 'bb-19');
    assert.equal(bbItems[0].nextStoryEpisode, null);
    assert.equal(bbItems[0].nextFullEpisode?.id, 'bb-23');
  });

  it('resolves next episode strictly matching the same cut type in series and recent modes', () => {
    const storyCut = (id: string) => ({
      kind: 'story' as const,
      feed: 'story' as const,
      title: `${id} story`,
      audioUrl: `https://cdn.example.com/${id}-story.mp3`,
      durationSec: 2400,
      durationLabel: '40m',
      pubDate: '2024-01-01T00:00:00.000Z',
      guid: `${id}-story`,
    });
    const originalCut = (id: string) => ({
      kind: 'original' as const,
      feed: 'full' as const,
      title: `${id} original`,
      audioUrl: `https://cdn.example.com/${id}-orig.mp3`,
      durationSec: 3600,
      durationLabel: '1h 00m',
      pubDate: '2024-01-01T00:00:00.000Z',
      guid: `${id}-orig`,
    });

    const ep1 = makeEpisode({
      id: 'ep-1',
      episodeOrder: 1,
      timestamp: 1000,
      storyCut: storyCut('ep-1'),
      originalCut: originalCut('ep-1'),
    });
    const ep2FullOnly = makeEpisode({
      id: 'ep-2',
      episodeOrder: 2,
      timestamp: 2000,
      storyCut: null,
    });
    const ep3StoryOnly = makeEpisode({
      id: 'ep-3',
      episodeOrder: 3,
      timestamp: 3000,
      fullCut: null,
      storyCut: storyCut('ep-3'),
    });
    const ep4Both = makeEpisode({
      id: 'ep-4',
      episodeOrder: 4,
      timestamp: 4000,
      storyCut: storyCut('ep-4'),
    });
    const all = [ep4Both, ep2FullOnly, ep1, ep3StoryOnly];

    // Story Only skips Full-only ep-2 and advances to ep-3 (Story Only)
    const nextStory = resolveNextSameTypeTrack(ep1, 'story', 'series', all);
    assert.equal(nextStory?.episode.id, 'ep-3');
    assert.equal(nextStory?.cutKind, 'story');

    // Full skips Story-only ep-3 and advances to ep-4 (Full)
    const nextFull = resolveNextSameTypeTrack(ep2FullOnly, 'full', 'series', all);
    assert.equal(nextFull?.episode.id, 'ep-4');
    assert.equal(nextFull?.cutKind, 'full');

    // Original advances to Full when next episode has no Original cut, never to Story-only
    const nextOrig = resolveNextSameTypeTrack(ep1, 'original', 'series', all);
    assert.equal(nextOrig?.episode.id, 'ep-2');
    assert.equal(nextOrig?.cutKind, 'full');

    // No later episode with Story Only returns null instead of falling back to Full
    const noMoreStory = resolveNextSameTypeTrack(ep1, 'story', 'series', [ep1, ep2FullOnly]);
    assert.equal(noMoreStory, null);

    // Recent mode walks newest-to-oldest, skipping announcements and mismatched cuts
    const announcement = makeEpisode({
      id: 'ann-1',
      series: 'Audio News',
      episodeType: 'announcement',
      timestamp: 3500,
      storyCut: storyCut('ann-1'),
    });
    const recentNextStory = resolveNextSameTypeTrack(ep4Both, 'story', 'recent', [
      ep4Both,
      announcement,
      ep3StoryOnly,
      ep2FullOnly,
      ep1,
    ]);
    assert.equal(recentNextStory?.episode.id, 'ep-3');
    assert.equal(recentNextStory?.cutKind, 'story');

    const recentNextFull = resolveNextSameTypeTrack(ep4Both, 'full', 'recent', [
      ep4Both,
      announcement,
      ep3StoryOnly,
      ep2FullOnly,
      ep1,
    ]);
    assert.equal(recentNextFull?.episode.id, 'ep-2');
    assert.equal(recentNextFull?.cutKind, 'full');
  });

  it('hides removed in-progress series from Continue while keeping progress and restores on newer play', () => {
    const ep1 = makeEpisode({ id: 'ep-1', episodeOrder: 1, timestamp: 1000 });
    const ep2 = makeEpisode({ id: 'ep-2', episodeOrder: 2, timestamp: 2000 });
    const scopeKey = makeSeriesScopeKey('Test Saga', null);

    const inProgressMap: Record<string, ProgressEntry> = {
      [getProgressKey('ep-1', 'full')]: {
        positionSec: 900,
        durationSec: 3600,
        updatedAt: 5000,
        completed: false,
      },
    };

    // Visible before removal
    const before = computeContinueSeriesItems([ep1, ep2], inProgressMap, {});
    assert.equal(before.length, 1);

    // Hidden after removing from Continue at timestamp >= updatedAt
    const dismissed = { [scopeKey]: makeContinueDismissToken(5000) };
    const afterRemove = computeContinueSeriesItems([ep1, ep2], inProgressMap, dismissed);
    assert.equal(afterRemove.length, 0);

    // Reappears automatically once newer playback activity occurs
    const newerProgressMap: Record<string, ProgressEntry> = {
      [getProgressKey('ep-1', 'full')]: {
        positionSec: 960,
        durationSec: 3600,
        updatedAt: 6000,
        completed: false,
      },
    };
    const afterResume = computeContinueSeriesItems([ep1, ep2], newerProgressMap, dismissed);
    assert.equal(afterResume.length, 1);
  });

  it('converts between raw MP3 seconds and relative clip seconds for synthetic Story ✨ cuts', () => {
    const syntheticStory = {
      kind: 'story' as const,
      feed: 'full' as const,
      title: 'Cup of Chaos',
      audioUrl: 'https://cdn.example.com/431.mp3',
      durationSec: 2740,
      durationLabel: '46m',
      pubDate: '2016-10-18T08:00:00Z',
      guid: '431#synthetic-story',
      isSynthetic: true,
      clipStartSec: 620,
      clipEndSec: 3360,
    };

    const bounds = getCutClipBounds(syntheticStory, 3582);
    assert.deepEqual(bounds, {
      startSec: 620,
      endSec: 3360,
      durationSec: 2740,
      hasClipEnd: true,
    });

    assert.equal(toRelativeClipTime(0, syntheticStory, 3582), 0);
    assert.equal(toRelativeClipTime(620, syntheticStory, 3582), 0);
    assert.equal(toRelativeClipTime(920, syntheticStory, 3582), 300);
    assert.equal(toRelativeClipTime(3500, syntheticStory, 3582), 2740);

    assert.equal(toRawAudioTime(0, syntheticStory, 3582), 620);
    assert.equal(toRawAudioTime(300, syntheticStory, 3582), 920);
    assert.equal(toRawAudioTime(9999, syntheticStory, 3582), 3360);

    // Normal full cut has 0 start and full duration
    const fullCut = makeEpisode({ id: 'full-normal' }).fullCut!;
    assert.deepEqual(getCutClipBounds(fullCut, 3600), {
      startSec: 0,
      endSec: 3600,
      durationSec: 3600,
      hasClipEnd: false,
    });
    assert.equal(toRelativeClipTime(123, fullCut, 3600), 123);
    assert.equal(toRawAudioTime(123, fullCut, 3600), 123);
  });
});
