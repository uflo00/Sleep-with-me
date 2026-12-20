import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseClassifierResponse } from '../server/geminiClassifier.ts';
import { getGitHubMappingSyncConfig } from '../server/githubMappingSync.ts';
import { validateCatalogFiles } from '../server/validateCatalog.ts';
import { FEED_CONFIG_KEYS, FEED_DEFINITIONS } from '../src/lib/feedConfig.ts';
import type { CatalogMappingFile, UnmappedFeedItem } from '../src/types/podcast.ts';

const EMPTY_MAPPING: CatalogMappingFile = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  taxonomy: { categories: [], series: [] },
  episodes: {
    'full-100': {
      id: 'full-100',
      feed: 'full',
      rawTitle: '100 - Original Episode',
      displayTitle: 'Original Episode',
      category: 'non-fiction',
      series: 'Standalone Stories & Specials',
      subSeries: null,
      season: null,
      seasonOrder: null,
      episodeOrder: null,
      episodeNumber: '100',
      vaultNumber: null,
      episodeType: 'main',
      source: 'seed',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  },
};

describe('Classifier response parser & sanitizer', () => {
  it('sanitizes invalid categories, rejects self-links, and breaks mutual duplicateOfId 2-cycles', () => {
    const items: UnmappedFeedItem[] = [
      {
        id: 'full-200',
        feed: 'full',
        title: '200 - Episode A',
        pubDate: '2026-01-01',
        durationSec: 3600,
        descriptionSnippet: '',
      },
      {
        id: 'bonus-200',
        feed: 'bonus',
        title: 'Episode A (Sneak Peek)',
        pubDate: '2026-01-01',
        durationSec: 3600,
        descriptionSnippet: '',
      },
      {
        id: 'story-200',
        feed: 'story',
        title: '(Story Only from) 200 - Episode A',
        pubDate: '2026-01-01',
        durationSec: 2400,
        descriptionSnippet: '',
      },
    ];

    const parsed = [
      {
        id: 'full-200',
        displayTitle: 'Episode A',
        category: 'not-a-real-category',
        series: 'Standalone Stories & Specials',
        episodeType: 'main',
        duplicateOfId: 'bonus-200',
      },
      {
        id: 'bonus-200',
        displayTitle: 'Episode A',
        category: 'bonus-editions',
        series: 'Bonus Specials',
        episodeType: 'bonus',
        duplicateOfId: 'full-200',
      },
      {
        id: 'story-200',
        displayTitle: 'Episode A',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'story_exclusive',
        linkedToFullId: 'story-200', // self-link must be rejected
      },
      {
        id: 'unknown-999', // unknown ID must be ignored
        displayTitle: 'Ghost',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'main',
      },
    ];

    const result = parseClassifierResponse(parsed, items, EMPTY_MAPPING);

    assert.equal(Object.keys(result).length, 3);
    assert.equal(result['full-200'].category, 'non-fiction');
    assert.equal(
      result['full-200'].duplicateOfId,
      null,
      'Full feed entry should win 2-cycle resolution'
    );
    assert.equal(result['bonus-200'].duplicateOfId, 'full-200');
    assert.equal(result['story-200'].linkedToFullId, null);
  });

  it('throws on non-array classifier responses', () => {
    assert.throws(() => parseClassifierResponse({ bad: true }, [], EMPTY_MAPPING));
  });
});

describe('Feed registry, GitHub sync config & catalog validator', () => {
  it('keeps FEED_DEFINITIONS aligned with FEED_CONFIG_KEYS', () => {
    assert.deepEqual(
      FEED_DEFINITIONS.map((d) => d.key),
      FEED_CONFIG_KEYS
    );
    assert.equal(new Set(FEED_DEFINITIONS.map((d) => d.envVar)).size, FEED_DEFINITIONS.length);
  });

  it('keeps remote GitHub mapping sync disabled unless flag and repo are explicitly configured', () => {
    const prevFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    const prevRepo = process.env.GITHUB_MAPPING_REPO;
    const prevGhRepo = process.env.GITHUB_REPOSITORY;
    try {
      delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      delete process.env.GITHUB_MAPPING_REPO;
      delete process.env.GITHUB_REPOSITORY;
      assert.equal(getGitHubMappingSyncConfig().readEnabled, false);

      process.env.GITHUB_MAPPING_SYNC_ENABLED = 'true';
      assert.equal(getGitHubMappingSyncConfig().readEnabled, false);

      process.env.GITHUB_MAPPING_REPO = 'someone/fork';
      const cfg = getGitHubMappingSyncConfig();
      assert.equal(cfg.readEnabled, true);
      assert.equal(cfg.repo, 'someone/fork');
    } finally {
      if (prevFlag === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevFlag;
      if (prevRepo === undefined) delete process.env.GITHUB_MAPPING_REPO;
      else process.env.GITHUB_MAPPING_REPO = prevRepo;
      if (prevGhRepo === undefined) delete process.env.GITHUB_REPOSITORY;
      else process.env.GITHUB_REPOSITORY = prevGhRepo;
    }
  });

  it('validates the repository data/ catalog files with zero errors', async () => {
    const report = await validateCatalogFiles();
    assert.deepEqual(report.errors, []);
    assert.ok(report.uniqueEpisodeCount > 2000);
  });
});
