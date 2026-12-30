import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EpisodeMappingEntry } from '../src/types/podcast.ts';
import {
  appendEpisodeJsonlText,
  buildCatalogMapping,
  compactEpisodeEntries,
  parseEpisodeJsonl,
  serializeEpisodeJsonl,
  type CatalogTaxonomyFile,
} from '../server/mappingFormat.ts';
import { readMappingFile } from '../server/mappingStore.ts';

function makeEntry(overrides: Partial<EpisodeMappingEntry> & { id: string }): EpisodeMappingEntry {
  return {
    id: overrides.id,
    feed: overrides.feed ?? 'full',
    rawTitle: overrides.rawTitle ?? '1501 - Sample Episode',
    displayTitle: overrides.displayTitle ?? 'Sample Episode',
    category: overrides.category ?? 'non-fiction',
    series: overrides.series ?? 'Trending Tuesday',
    subSeries: overrides.subSeries ?? null,
    season: overrides.season ?? null,
    seasonOrder: overrides.seasonOrder ?? null,
    episodeOrder: overrides.episodeOrder ?? null,
    episodeOrderEnd: overrides.episodeOrderEnd ?? null,
    episodeNumber: overrides.episodeNumber ?? '1501',
    vaultNumber: overrides.vaultNumber ?? null,
    episodeType: overrides.episodeType ?? 'main',
    source: overrides.source ?? 'gemini',
    updatedAt: overrides.updatedAt ?? '2026-11-29T10:00:00.000Z',
  };
}

const SAMPLE_TAXONOMY: CatalogTaxonomyFile = {
  version: 1,
  updatedAt: '2026-11-29T08:00:00.000Z',
  taxonomy: {
    categories: [
      { id: 'tv-film', label: 'TV & Film' },
      { id: 'non-fiction', label: 'Improv & More' },
    ],
    series: [
      { name: 'Trending Tuesday', category: 'non-fiction' },
      { name: 'Star Trek', category: 'tv-film', subSeries: ['The Next Generation'] },
    ],
  },
};

describe('Append-only JSONL catalog mapping', () => {
  it('round-trips JSONL lines and ignores blank or malformed lines', () => {
    const e1 = makeEntry({ id: 'full-101', displayTitle: 'One' });
    const e2 = makeEntry({ id: 'story-102', feed: 'story', displayTitle: 'Two' });
    const serialized = serializeEpisodeJsonl([e1, e2]);
    assert.equal(serialized.trim().split('\n').length, 2);

    const parsed = parseEpisodeJsonl(`\n${serialized}\nnot valid json\n{"bad":true}\n`);
    assert.deepEqual(parsed, [e1, e2]);
  });

  it('appends only unseen entries while preserving existing lines verbatim', () => {
    const existingEntry = makeEntry({ id: 'full-1', displayTitle: 'Existing' });
    const existingText = serializeEpisodeJsonl([existingEntry]);

    const dupExisting = makeEntry({ id: 'full-1', displayTitle: 'Duplicate' });
    const dupBase = makeEntry({ id: 'full-base', displayTitle: 'In Base' });
    const fresh = makeEntry({ id: 'full-2', displayTitle: 'Fresh' });

    const { nextText, addedEntries } = appendEpisodeJsonlText(
      existingText,
      [dupExisting, dupBase, fresh],
      new Set(['full-base'])
    );

    assert.equal(addedEntries.length, 1);
    assert.equal(addedEntries[0].id, 'full-2');
    assert.ok(nextText.startsWith(existingText));
    assert.deepEqual(
      parseEpisodeJsonl(nextText).map((e) => e.id),
      ['full-1', 'full-2']
    );
  });

  it('derives latest updatedAt and folds new series/subSeries into taxonomy automatically', () => {
    const baseEntry = makeEntry({
      id: 'full-10',
      series: 'Star Trek',
      category: 'tv-film',
      subSeries: 'The Next Generation',
      updatedAt: '2026-11-29T08:10:00.000Z',
    });
    const updateEntry1 = makeEntry({
      id: 'full-11',
      series: 'Star Trek',
      category: 'tv-film',
      subSeries: 'Lower Decks',
      updatedAt: '2026-11-30T12:00:00.000Z',
    });
    const updateEntry2 = makeEntry({
      id: 'full-12',
      series: 'Brand New Sleepy Series',
      category: 'non-fiction',
      subSeries: 'Pilot Arc',
      updatedAt: '2026-11-29T09:00:00.000Z',
    });

    const assembled = buildCatalogMapping(SAMPLE_TAXONOMY, [baseEntry], [updateEntry1, updateEntry2]);
    assert.equal(assembled.updatedAt, '2026-11-30T12:00:00.000Z');
    assert.equal(Object.keys(assembled.episodes).length, 3);

    const starTrek = assembled.taxonomy.series.find((s) => s.name === 'Star Trek');
    assert.deepEqual(starTrek?.subSeries, ['The Next Generation', 'Lower Decks']);

    const newSeries = assembled.taxonomy.series.find((s) => s.name === 'Brand New Sleepy Series');
    assert.deepEqual(newSeries, {
      name: 'Brand New Sleepy Series',
      category: 'non-fiction',
      subSeries: ['Pilot Arc'],
    });
  });

  it('compacts base and update JSONL entries with last-write-wins deduplication', () => {
    const base = [
      makeEntry({ id: 'full-1', displayTitle: 'Old Title' }),
      makeEntry({ id: 'full-2', displayTitle: 'Second' }),
    ];
    const updates = [
      makeEntry({ id: 'full-1', displayTitle: 'Corrected Title' }),
      makeEntry({ id: 'full-3', displayTitle: 'Third' }),
    ];
    const compacted = compactEpisodeEntries(base, updates);
    assert.deepEqual(
      compacted.map((e) => [e.id, e.displayTitle]),
      [
        ['full-1', 'Corrected Title'],
        ['full-2', 'Second'],
        ['full-3', 'Third'],
      ]
    );
  });

  it('loads the repository JSONL catalog cleanly via readMappingFile', async () => {
    const prevFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';
    try {
      const mapping = await readMappingFile();
      assert.equal(mapping.version, 1);
      assert.ok(Object.keys(mapping.episodes).length >= 2956);
      assert.ok(mapping.taxonomy.categories.length >= 6);
      assert.ok(mapping.taxonomy.series.length >= 10);
    } finally {
      if (prevFlag === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevFlag;
    }
  });
});
