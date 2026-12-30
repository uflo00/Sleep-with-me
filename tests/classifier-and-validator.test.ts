import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildRecentCandidatesContext,
  getCanonicalSeasonsBySeries,
  parseClassifierResponse,
} from '../server/geminiClassifier.ts';
import { getGitHubMappingSyncConfig } from '../server/githubMappingSync.ts';
import {
  isValidEpisodeMappingEntry,
  parseEpisodeJsonl,
  serializeEpisodeJsonl,
  type CatalogTaxonomyFile,
} from '../server/mappingFormat.ts';
import { validateCatalogFiles } from '../server/validateCatalog.ts';
import { FEED_CONFIG_KEYS, FEED_DEFINITIONS } from '../src/lib/feedConfig.ts';
import type {
  CatalogMappingFile,
  EpisodeMappingEntry,
  UnmappedFeedItem,
} from '../src/types/podcast.ts';

function makeEntry(overrides: Partial<EpisodeMappingEntry> & { id: string }): EpisodeMappingEntry {
  return {
    feed: 'full',
    rawTitle: `Raw ${overrides.id}`,
    displayTitle: `Display ${overrides.id}`,
    category: 'non-fiction',
    series: 'Standalone Stories & Specials',
    subSeries: null,
    season: null,
    seasonOrder: null,
    episodeOrder: null,
    episodeOrderEnd: null,
    episodeNumber: null,
    vaultNumber: null,
    episodeType: 'main',
    source: 'seed',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const EMPTY_MAPPING: CatalogMappingFile = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  taxonomy: { categories: [], series: [] },
  episodes: {
    'full-100': makeEntry({
      id: 'full-100',
      rawTitle: '100 - Original Episode',
      displayTitle: 'Original Episode',
      episodeNumber: '100',
    }),
  },
};

async function withTempCatalogDir(
  files: {
    taxonomy: unknown;
    baseLines: string[];
    updateLines?: string[];
  },
  fn: (dir: string) => Promise<void>
): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-validate-'));
  try {
    await fs.writeFile(
      path.join(dir, 'catalog-taxonomy.json'),
      typeof files.taxonomy === 'string'
        ? files.taxonomy
        : JSON.stringify(files.taxonomy, null, 2),
      'utf8'
    );
    await fs.writeFile(
      path.join(dir, 'catalog-episodes.jsonl'),
      files.baseLines.length > 0 ? `${files.baseLines.join('\n')}\n` : '',
      'utf8'
    );
    if (files.updateLines !== undefined) {
      await fs.writeFile(
        path.join(dir, 'catalog-updates.jsonl'),
        files.updateLines.length > 0 ? `${files.updateLines.join('\n')}\n` : '',
        'utf8'
      );
    }
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const BASE_TAXONOMY: CatalogTaxonomyFile = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  taxonomy: {
    categories: [
      { id: 'tv-film', label: 'TV & Film' },
      { id: 'original-fiction', label: 'Original Fiction' },
      { id: 'non-fiction', label: 'Non-Fiction' },
    ],
    series: [
      { name: 'Standalone Stories & Specials', category: 'non-fiction' },
      { name: 'Nuns in Space / The Stan Chronicles', category: 'original-fiction' },
      { name: 'Sleeping With Doctor Who', category: 'tv-film' },
      {
        name: 'Star Trek',
        category: 'tv-film',
        subSeries: ['The Next Generation', 'Discovery'],
      },
    ],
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

  it('sorts baseline candidates by updatedAt descending and excludes story_exclusive entries (P2-2)', () => {
    const episodes: Record<string, EpisodeMappingEntry> = {};
    for (let i = 1; i <= 50; i++) {
      const id = `full-old-${String(i).padStart(2, '0')}`;
      episodes[id] = makeEntry({
        id,
        rawTitle: `Old Episode ${i}`,
        updatedAt: '2026-11-28T06:52:55.504Z',
      });
    }
    // Append newer entries at the tail (just like catalog-updates.jsonl)
    for (let i = 1; i <= 5; i++) {
      const id = `full-new-${i}`;
      episodes[id] = makeEntry({
        id,
        rawTitle: `Brand New Update ${i}`,
        updatedAt: `2026-12-2${i}T12:00:00.000Z`,
      });
    }
    episodes['full-nodate'] = makeEntry({
      id: 'full-nodate',
      rawTitle: 'Undated Entry',
      updatedAt: undefined,
    });
    episodes['bonus-misfiled-story'] = makeEntry({
      id: 'bonus-misfiled-story',
      feed: 'bonus',
      rawTitle: '(Story Only from) Misfiled Parade',
      episodeType: 'story_exclusive',
      updatedAt: '2026-12-30T00:00:00.000Z',
    });

    const mapping: CatalogMappingFile = {
      ...EMPTY_MAPPING,
      episodes,
    };

    const candidates = buildRecentCandidatesContext(mapping, [
      {
        id: 'full-incoming',
        feed: 'full',
        title: 'Zzz Unmatched Title',
        pubDate: '2026-12-30',
        durationSec: 3600,
        descriptionSnippet: '',
      },
    ]);
    const ids = candidates.map((c) => c.id);

    // All 5 Dec 2026 updates must appear at the very front, newest first
    assert.deepEqual(ids.slice(0, 5), [
      'full-new-5',
      'full-new-4',
      'full-new-3',
      'full-new-2',
      'full-new-1',
    ]);
    assert.ok(!ids.includes('full-nodate'), 'Undated entry must sort behind dated entries');
    assert.ok(
      !ids.includes('bonus-misfiled-story'),
      'Misfiled story_exclusive item must be excluded from candidate targets'
    );
  });

  it('extracts canonical seasons per series and canonicalizes classifier season labels (P1-4)', () => {
    const mapping: CatalogMappingFile = {
      ...EMPTY_MAPPING,
      episodes: {
        'full-1': makeEntry({
          id: 'full-1',
          series: 'Nuns in Space / The Stan Chronicles',
          category: 'original-fiction',
          season: 'Season 1: Nuns in Space',
          seasonOrder: 1,
        }),
        'full-2': makeEntry({
          id: 'full-2',
          series: 'Nuns in Space / The Stan Chronicles',
          category: 'original-fiction',
          season: 'Season 2: The Stan Chronicles',
          seasonOrder: 2,
        }),
        'full-3': makeEntry({
          id: 'full-3',
          series: 'Nuns in Space / The Stan Chronicles',
          category: 'original-fiction',
          season: 'Season 2: The Stan Chronicles',
          seasonOrder: 2,
        }),
        'full-4': makeEntry({
          id: 'full-4',
          series: 'Nuns in Space / The Stan Chronicles',
          category: 'original-fiction',
          season: 'Season 2', // minority drifted entry
          seasonOrder: 2,
        }),
        'full-5': makeEntry({
          id: 'full-5',
          series: 'Nuns in Space / The Stan Chronicles',
          category: 'original-fiction',
          season: 'Season 3: Nuns in Space',
          seasonOrder: 3,
        }),
      },
    };

    const canonical = getCanonicalSeasonsBySeries(mapping);
    assert.deepEqual(canonical['Nuns in Space / The Stan Chronicles'], [
      'Season 1: Nuns in Space',
      'Season 2: The Stan Chronicles',
      'Season 3: Nuns in Space',
    ]);

    const items: UnmappedFeedItem[] = [
      {
        id: 'full-999',
        feed: 'full',
        title: 'New Nuns in Space Vault S2 E12',
        pubDate: '2026-12-20',
        durationSec: 3600,
        descriptionSnippet: '',
      },
    ];
    const parsed = [
      {
        id: 'full-999',
        displayTitle: 'Moving Cloudy Change',
        category: 'original-fiction',
        series: 'Nuns in Space / The Stan Chronicles',
        season: 'Season 2',
        seasonOrder: 2,
        episodeOrder: 12,
        episodeType: 'main',
      },
    ];

    const result = parseClassifierResponse(parsed, items, mapping);
    assert.equal(result['full-999'].season, 'Season 2: The Stan Chronicles');
    assert.equal(result['full-999'].seasonOrder, 2);
  });

  it('excludes story-* and misfiled (Story Only) items from validCandidateIds and enforces integer bounds (P2-4)', () => {
    const mapping: CatalogMappingFile = {
      ...EMPTY_MAPPING,
      episodes: {
        ...EMPTY_MAPPING.episodes,
        'story-100': makeEntry({
          id: 'story-100',
          feed: 'story',
          rawTitle: '(Story Only) 100 - Original Episode',
          episodeType: 'story_exclusive',
        }),
      },
    };

    const items: UnmappedFeedItem[] = [
      {
        id: 'story-201',
        feed: 'story',
        title: '(Story Only) 201 - Tale',
        pubDate: '2026-01-01',
        durationSec: 2000,
        descriptionSnippet: '',
      },
      {
        id: 'bonus-202',
        feed: 'bonus',
        title: '(Story Only from) 202 - Parade',
        pubDate: '2026-01-01',
        durationSec: 2000,
        descriptionSnippet: '',
      },
      {
        id: 'full-203',
        feed: 'full',
        title: '203 - Bounds & Target Test',
        pubDate: '2026-01-01',
        durationSec: 3600,
        descriptionSnippet: '',
      },
      {
        id: 'full-204',
        feed: 'full',
        title: '204 - Doctor Who Christmas Special',
        pubDate: '2026-01-01',
        durationSec: 3600,
        descriptionSnippet: '',
      },
      {
        id: 'full-205',
        feed: 'full',
        title: '205 - Invalid Remaster Target',
        pubDate: '2026-01-01',
        durationSec: 3600,
        descriptionSnippet: '',
      },
    ];

    const parsed = [
      {
        id: 'story-201',
        displayTitle: 'Tale',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'story_exclusive',
        linkedToFullId: 'story-100',
      },
      {
        id: 'bonus-202',
        displayTitle: 'Parade',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'story_exclusive',
        linkedToFullId: 'story-201',
      },
      {
        id: 'full-203',
        displayTitle: 'Bounds Test',
        category: 'tv-film',
        series: 'Sleeping With Doctor Who',
        season: 'Series 1',
        seasonOrder: 0, // invalid (< 1)
        episodeOrder: -1, // invalid (< 0)
        episodeOrderEnd: 3, // invalid (no valid episodeOrder)
        episodeType: 'main',
        duplicateOfId: 'bonus-202', // misfiled story target -> rejected
      },
      {
        id: 'full-204',
        displayTitle: 'Christmas Special',
        category: 'tv-film',
        series: 'Sleeping With Doctor Who',
        season: 'Series 2',
        seasonOrder: 2,
        episodeOrder: 0, // valid (Doctor Who S*E0 special)
        episodeOrderEnd: 2.5, // invalid float
        episodeType: 'main',
        duplicateOfId: 'story-201', // story target -> rejected
      },
      {
        id: 'full-205',
        displayTitle: 'Remaster Target',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        season: null,
        seasonOrder: 2, // cleared when season is null
        episodeOrder: 5,
        episodeOrderEnd: 5, // must be strictly > episodeOrder
        episodeType: 'main',
        remasterOfId: 'story-100', // story target -> rejected
      },
    ];

    const result = parseClassifierResponse(parsed, items, mapping);
    assert.equal(result['story-201'].linkedToFullId, null);
    assert.equal(result['bonus-202'].linkedToFullId, null);

    assert.equal(result['full-203'].season, null);
    assert.equal(result['full-203'].seasonOrder, null);
    assert.equal(result['full-203'].episodeOrder, null);
    assert.equal(result['full-203'].episodeOrderEnd, null);
    assert.equal(result['full-203'].duplicateOfId, null);

    assert.equal(result['full-204'].seasonOrder, 2);
    assert.equal(result['full-204'].episodeOrder, 0);
    assert.equal(result['full-204'].episodeOrderEnd, null);
    assert.equal(result['full-204'].duplicateOfId, null);

    assert.equal(result['full-205'].seasonOrder, null);
    assert.equal(result['full-205'].episodeOrder, 5);
    assert.equal(result['full-205'].episodeOrderEnd, null);
    assert.equal(result['full-205'].remasterOfId, undefined);
  });

  it('breaks 3-cycles, remasterOfId cycles, cross-mapping cycles, and mixed cycles without mutating existing mapping (P2-4)', () => {
    const existingEntry = makeEntry({
      id: 'full-existing',
      duplicateOfId: 'full-cross',
    });
    const mapping: CatalogMappingFile = {
      ...EMPTY_MAPPING,
      episodes: {
        'full-existing': existingEntry,
      },
    };

    const items: UnmappedFeedItem[] = [
      // 3-cycle in duplicateOfId: bonus-a -> full-b -> bonus-c -> bonus-a
      { id: 'bonus-a', feed: 'bonus', title: 'A', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'full-b', feed: 'full', title: 'B', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'bonus-c', feed: 'bonus', title: 'C', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      // Cross-mapping 2-cycle with full-existing
      { id: 'full-cross', feed: 'full', title: 'Cross', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      // 3-cycle in remasterOfId: full-r1 -> full-r2 -> full-r3 -> full-r1
      { id: 'full-r1', feed: 'full', title: 'R1', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'full-r2', feed: 'full', title: 'R2', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'full-r3', feed: 'full', title: 'R3', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      // Mixed duplicateOfId + remasterOfId 2-cycle: full-m1.duplicateOfId -> full-m2, full-m2.remasterOfId -> full-m1
      { id: 'full-m1', feed: 'full', title: 'M1', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'full-m2', feed: 'full', title: 'M2', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
    ];

    const parsed = [
      { id: 'bonus-a', displayTitle: 'A', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'bonus', duplicateOfId: 'full-b' },
      { id: 'full-b', displayTitle: 'B', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'main', duplicateOfId: 'bonus-c' },
      { id: 'bonus-c', displayTitle: 'C', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'bonus', duplicateOfId: 'bonus-a' },
      { id: 'full-cross', displayTitle: 'Cross', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'main', duplicateOfId: 'full-existing' },
      { id: 'full-r1', displayTitle: 'R1', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'main', remasterOfId: 'full-r2' },
      { id: 'full-r2', displayTitle: 'R2', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'main', remasterOfId: 'full-r3' },
      { id: 'full-r3', displayTitle: 'R3', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'main', remasterOfId: 'full-r1' },
      { id: 'full-m1', displayTitle: 'M1', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'main', duplicateOfId: 'full-m2' },
      { id: 'full-m2', displayTitle: 'M2', category: 'non-fiction', series: 'Standalone Stories & Specials', episodeType: 'main', remasterOfId: 'full-m1' },
    ];

    const result = parseClassifierResponse(parsed, items, mapping);

    // 3-cycle duplicateOfId: full-b is most canonical -> broken
    assert.equal(result['full-b'].duplicateOfId, null);
    assert.equal(result['bonus-a'].duplicateOfId, 'full-b');
    assert.equal(result['bonus-c'].duplicateOfId, 'bonus-a');

    // Cross-mapping cycle: full-cross cleared, existing entry untouched
    assert.equal(result['full-cross'].duplicateOfId, null);
    assert.equal(existingEntry.duplicateOfId, 'full-cross');

    // 3-cycle remasterOfId: full-r1 is lexicographically smallest -> broken
    assert.equal(result['full-r1'].remasterOfId, undefined);
    assert.equal(result['full-r2'].remasterOfId, 'full-r3');
    assert.equal(result['full-r3'].remasterOfId, 'full-r1');

    // Mixed cycle: full-m1 is lexicographically smallest -> duplicateOfId broken
    assert.equal(result['full-m1'].duplicateOfId, null);
    assert.equal(result['full-m2'].remasterOfId, 'full-m1');
  });

  it('enforces two-way (season, seasonOrder) pairing, strips same-batch story_exclusive targets, and snaps category to taxonomy', () => {
    const mapping: CatalogMappingFile = {
      ...EMPTY_MAPPING,
      taxonomy: BASE_TAXONOMY.taxonomy,
    };

    const items: UnmappedFeedItem[] = [
      { id: 'full-null-order', feed: 'full', title: 'Null Season Order', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'full-float-order', feed: 'full', title: 'Float Season Order', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'full-se-batch', feed: 'full', title: 'Ambiguous Title', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'bonus-dup-se', feed: 'bonus', title: 'Ambiguous Title Bonus', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'full-rem-se', feed: 'full', title: 'From the Vault Ambiguous', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'story-link-se', feed: 'story', title: '(Story Only) Ambiguous Title', pubDate: '2026-01-01', durationSec: 2000, descriptionSnippet: '' },
      { id: 'full-cat-drift', feed: 'full', title: 'Drifted Category Star Trek', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
    ];

    const parsed = [
      {
        id: 'full-null-order',
        displayTitle: 'Null Order',
        category: 'original-fiction',
        series: 'Nuns in Space / The Stan Chronicles',
        season: 'Season 2',
        seasonOrder: null,
        episodeType: 'main',
      },
      {
        id: 'full-float-order',
        displayTitle: 'Float Order',
        category: 'original-fiction',
        series: 'Nuns in Space / The Stan Chronicles',
        season: 'Season 2',
        seasonOrder: 1.5,
        episodeType: 'main',
      },
      {
        id: 'full-se-batch',
        displayTitle: 'Ambiguous',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'story_exclusive',
      },
      {
        id: 'bonus-dup-se',
        displayTitle: 'Ambiguous Bonus',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'bonus',
        duplicateOfId: 'full-se-batch',
      },
      {
        id: 'full-rem-se',
        displayTitle: 'Ambiguous Vault',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'main',
        remasterOfId: 'full-se-batch',
      },
      {
        id: 'story-link-se',
        displayTitle: 'Ambiguous Story',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'story_exclusive',
        linkedToFullId: 'full-se-batch',
      },
      {
        id: 'full-cat-drift',
        displayTitle: 'Star Trek Drift',
        category: 'non-fiction', // drifted vs taxonomy tv-film
        series: 'Star Trek',
        subSeries: 'The Next Generation',
        episodeType: 'main',
      },
    ];

    const result = parseClassifierResponse(parsed, items, mapping);

    assert.equal(result['full-null-order'].season, null);
    assert.equal(result['full-null-order'].seasonOrder, null);
    assert.equal(result['full-float-order'].season, null);
    assert.equal(result['full-float-order'].seasonOrder, null);

    assert.equal(result['bonus-dup-se'].duplicateOfId, null);
    assert.equal(result['full-rem-se'].remasterOfId, undefined);
    assert.equal(result['story-link-se'].linkedToFullId, null);

    assert.equal(result['full-cat-drift'].category, 'tv-film');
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

  it('validates the repository data/ catalog files with zero errors and zero warnings', async () => {
    const report = await validateCatalogFiles();
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.warnings, []);
    assert.ok(report.uniqueEpisodeCount > 2000);
  });

  it('detects taxonomy structural and alignment errors in validateCatalogFiles', async () => {
    await withTempCatalogDir(
      {
        taxonomy: {
          version: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
          taxonomy: { categories: [], series: [] },
        },
        baseLines: [JSON.stringify(makeEntry({ id: 'full-1' }))],
      },
      async (dir) => {
        const report = await validateCatalogFiles(dir);
        assert.ok(report.errors.some((e) => e.includes('taxonomy.categories must be a non-empty array')));
        assert.ok(report.errors.some((e) => e.includes('taxonomy.series must be a non-empty array')));
      }
    );

    await withTempCatalogDir(
      {
        taxonomy: BASE_TAXONOMY,
        baseLines: [
          JSON.stringify(makeEntry({ id: 'full-1', series: 'Undeclared Series' })),
          JSON.stringify(
            makeEntry({
              id: 'full-2',
              series: 'Star Trek',
              category: 'non-fiction', // mismatch vs tv-film
              subSeries: 'Unknown Sub',
            })
          ),
          JSON.stringify(makeEntry({ id: 'bonus-3', feed: 'full' })), // id prefix mismatch
        ],
      },
      async (dir) => {
        const report = await validateCatalogFiles(dir);
        assert.ok(report.errors.some((e) => e.includes('Undeclared Series')));
        assert.ok(report.errors.some((e) => e.includes('does not match taxonomy category')));
        assert.ok(report.errors.some((e) => e.includes('subSeries "Unknown Sub" is not declared')));
        assert.ok(report.errors.some((e) => e.includes('id prefix must match feed')));
      }
    );
  });

  it('enforces integer and clip bounds while permitting Doctor Who episodeOrder 0 and valid clips', async () => {
    await withTempCatalogDir(
      {
        taxonomy: BASE_TAXONOMY,
        baseLines: [
          JSON.stringify(
            makeEntry({
              id: 'full-ok-dw',
              series: 'Sleeping With Doctor Who',
              category: 'tv-film',
              season: 'Series 1',
              seasonOrder: 1,
              episodeOrder: 0,
              storyStartSec: 120,
              storyEndSec: 3200,
            })
          ),
        ],
      },
      async (dir) => {
        const report = await validateCatalogFiles(dir);
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.warnings, []);
      }
    );

    await withTempCatalogDir(
      {
        taxonomy: BASE_TAXONOMY,
        baseLines: [
          JSON.stringify(
            makeEntry({
              id: 'full-bad-season',
              series: 'Sleeping With Doctor Who',
              category: 'tv-film',
              season: 'Series 1',
              seasonOrder: 0,
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-unpaired-season',
              series: 'Sleeping With Doctor Who',
              category: 'tv-film',
              season: 'Series 2',
              seasonOrder: null,
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-bad-orders',
              episodeOrder: -1,
              episodeOrderEnd: 2.5,
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-bad-clips',
              storyStartSec: 0,
              storyEndSec: 100,
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-bad-clips2',
              storyStartSec: 500,
              storyEndSec: 400,
            })
          ),
        ],
      },
      async (dir) => {
        const report = await validateCatalogFiles(dir);
        assert.ok(report.errors.some((e) => e.includes('seasonOrder (0) must be an integer >= 1')));
        assert.ok(report.errors.some((e) => e.includes('season and seasonOrder must both be set')));
        assert.ok(report.errors.some((e) => e.includes('episodeOrder (-1) must be an integer >= 0')));
        assert.ok(report.errors.some((e) => e.includes('episodeOrderEnd (2.5) must be an integer')));
        assert.ok(report.errors.some((e) => e.includes('storyStartSec (0) must be a finite number > 0')));
        assert.ok(report.errors.some((e) => e.includes('storyEndSec (400) must be > storyStartSec (500)')));
      }
    );
  });

  it('detects story target violations, 3-cycles, remaster cycles, mixed cycles, and season-naming splits', async () => {
    await withTempCatalogDir(
      {
        taxonomy: BASE_TAXONOMY,
        baseLines: [
          JSON.stringify(
            makeEntry({
              id: 'story-1',
              feed: 'story',
              episodeType: 'story_exclusive',
              duplicateOfId: 'full-a',
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-story-target',
              remasterOfId: 'story-1',
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-both-links',
              remasterOfId: 'full-a',
              duplicateOfId: 'full-b',
            })
          ),
          // 3-cycle in duplicateOfId
          JSON.stringify(makeEntry({ id: 'full-a', duplicateOfId: 'full-b' })),
          JSON.stringify(makeEntry({ id: 'full-b', duplicateOfId: 'full-c' })),
          JSON.stringify(makeEntry({ id: 'full-c', duplicateOfId: 'full-a' })),
          // 2-cycle in remasterOfId
          JSON.stringify(makeEntry({ id: 'full-r1', remasterOfId: 'full-r2' })),
          JSON.stringify(makeEntry({ id: 'full-r2', remasterOfId: 'full-r1' })),
          // Mixed cycle
          JSON.stringify(makeEntry({ id: 'full-m1', duplicateOfId: 'full-m2' })),
          JSON.stringify(makeEntry({ id: 'full-m2', remasterOfId: 'full-m1' })),
          // Season-naming split for Nuns in Space
          JSON.stringify(
            makeEntry({
              id: 'full-nuns-1',
              series: 'Nuns in Space / The Stan Chronicles',
              category: 'original-fiction',
              season: 'Season 2: The Stan Chronicles',
              seasonOrder: 2,
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-nuns-2',
              series: 'Nuns in Space / The Stan Chronicles',
              category: 'original-fiction',
              season: 'Season 2',
              seasonOrder: 2,
            })
          ),
          // Casing/spacing drift & multiple seasonOrders for same slug
          JSON.stringify(
            makeEntry({
              id: 'full-dw-1',
              series: 'Sleeping With Doctor Who',
              category: 'tv-film',
              season: 'Series 1',
              seasonOrder: 1,
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-dw-2',
              series: 'Sleeping With Doctor Who',
              category: 'tv-film',
              season: 'series  1',
              seasonOrder: 2,
            })
          ),
          // Distinct subSeries sharing Season 1 -> MUST BE ALLOWED
          JSON.stringify(
            makeEntry({
              id: 'full-st-tng',
              series: 'Star Trek',
              category: 'tv-film',
              subSeries: 'The Next Generation',
              season: 'Season 1',
              seasonOrder: 1,
            })
          ),
          JSON.stringify(
            makeEntry({
              id: 'full-st-disc',
              series: 'Star Trek',
              category: 'tv-film',
              subSeries: 'Discovery',
              season: 'Season 1',
              seasonOrder: 1,
            })
          ),
        ],
      },
      async (dir) => {
        const report = await validateCatalogFiles(dir);
        assert.ok(report.errors.some((e) => e.includes('story feed entry cannot set remasterOfId or duplicateOfId')));
        assert.ok(report.errors.some((e) => e.includes('must not target a story entry')));
        assert.ok(report.errors.some((e) => e.includes('cannot set both remasterOfId and duplicateOfId')));
        assert.ok(report.errors.some((e) => e.includes('duplicateOfId cycle detected')));
        assert.ok(report.errors.some((e) => e.includes('remasterOfId cycle detected')));
        assert.ok(report.errors.some((e) => e.includes('mixed duplicateOfId/remasterOfId cycle detected')));
        assert.ok(report.errors.some((e) => e.includes('conflicting season labels')));
        assert.ok(report.errors.some((e) => e.includes('inconsistent season casing/spacing')));
        assert.ok(report.errors.some((e) => e.includes('maps to multiple seasonOrder values')));
        assert.ok(!report.errors.some((e) => e.includes('Star Trek')));
      }
    );
  });
});

describe('mappingFormat hardening (P2-4)', () => {
  it('validates EpisodeMappingEntry schema strictly in isValidEpisodeMappingEntry', () => {
    const valid = makeEntry({ id: 'full-1' });
    assert.equal(isValidEpisodeMappingEntry(valid), true);
    assert.equal(isValidEpisodeMappingEntry([valid]), false);
    assert.equal(isValidEpisodeMappingEntry({ ...valid, category: 'unknown' }), false);
    assert.equal(isValidEpisodeMappingEntry({ ...valid, episodeType: 'bogus' }), false);
    assert.equal(isValidEpisodeMappingEntry({ ...valid, rawTitle: '   ' }), false);
    assert.equal(isValidEpisodeMappingEntry({ ...valid, displayTitle: '' }), false);
    assert.equal(isValidEpisodeMappingEntry({ ...valid, series: '' }), false);
  });

  it('reports corrupt lines via onInvalidLine, throws in strict mode, and skips by default', () => {
    const e1 = makeEntry({ id: 'full-1' });
    const e2 = makeEntry({ id: 'full-2' });
    const mixed = `${serializeEpisodeJsonl([e1])}{bad json\n{"id":"full-3","feed":"full","category":"bogus"}\n${serializeEpisodeJsonl([e2])}`;

    const issues: Array<{ lineNumber: number; reason: string }> = [];
    const parsed = parseEpisodeJsonl(mixed, {
      sourceLabel: 'test.jsonl',
      onInvalidLine: ({ lineNumber, reason }) => issues.push({ lineNumber, reason }),
    });
    assert.deepEqual(parsed, [e1, e2]);
    assert.equal(issues.length, 2);
    assert.equal(issues[0].lineNumber, 2);
    assert.ok(issues[0].reason.includes('invalid JSON'));
    assert.equal(issues[1].lineNumber, 3);
    assert.ok(issues[1].reason.includes('invalid episode mapping entry'));

    assert.throws(
      () => parseEpisodeJsonl(mixed, { strict: true, sourceLabel: 'test.jsonl' }),
      /Corrupt episode JSONL at test\.jsonl:2/
    );

    // Default non-throwing mode still returns valid entries
    const defaultParsed = parseEpisodeJsonl(mixed);
    assert.deepEqual(defaultParsed, [e1, e2]);
  });

  it('clears dangling same-batch references when LLM omits a referenced batch item (T5-BE-4)', () => {
    const items: UnmappedFeedItem[] = [
      { id: 'full-omitted', feed: 'full', title: 'Omitted Full', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'story-dangling', feed: 'story', title: '(Story Only) Omitted Full', pubDate: '2026-01-01', durationSec: 2000, descriptionSnippet: '' },
      { id: 'bonus-dangling', feed: 'bonus', title: 'Bonus Omitted Full', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'full-vault-dangling', feed: 'full', title: 'Vault Omitted Full', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
    ];
    const parsed = [
      {
        id: 'story-dangling',
        displayTitle: 'Omitted Full',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'story_exclusive',
        linkedToFullId: 'full-omitted',
      },
      {
        id: 'bonus-dangling',
        displayTitle: 'Omitted Full',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'bonus',
        duplicateOfId: 'full-omitted',
      },
      {
        id: 'full-vault-dangling',
        displayTitle: 'Omitted Full',
        category: 'non-fiction',
        series: 'Standalone Stories & Specials',
        episodeType: 'main',
        remasterOfId: 'full-omitted',
      },
    ];
    const res = parseClassifierResponse(parsed, items, EMPTY_MAPPING);
    assert.equal(res['story-dangling']?.linkedToFullId, null);
    assert.equal(res['bonus-dangling']?.duplicateOfId, null);
    assert.equal(res['full-vault-dangling']?.remasterOfId, undefined);
  });
});
