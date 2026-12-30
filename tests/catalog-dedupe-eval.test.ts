import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { CatalogMappingFile, EpisodeMappingEntry, UnmappedFeedItem } from '../src/types/podcast.ts';
import {
  buildCatalogFromParsedFeeds,
  hasConflictingTitleTokens,
  parseRssFeed,
  primaryTitleSegment,
} from '../src/lib/catalog/index.ts';
import { findPossibleDuplicateCandidates } from '../server/geminiClassifier.ts';
import { readMappingFile } from '../server/mappingStore.ts';

interface EvalCase {
  name: string;
  item: UnmappedFeedItem;
  holdOutIds: string[];
  expectedCandidateIds: string[];
  expectedSeries: string;
  expectedSubSeries: string | null;
  expectedDuplicateOfId: string | null;
  expectedRemasterOfId: string | null;
}

const FIXTURE_PATH = path.resolve(process.cwd(), 'tests/fixtures/catalog-dedupe-eval.json');
const EVAL_CASES: EvalCase[] = (
  JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')) as { cases: EvalCase[] }
).cases;

function cloneMappingWithout(mapping: CatalogMappingFile, omitIds: string[]): CatalogMappingFile {
  const omit = new Set(omitIds);
  const episodes: Record<string, EpisodeMappingEntry> = {};
  for (const [id, entry] of Object.entries(mapping.episodes)) {
    if (!omit.has(id)) episodes[id] = entry;
  }
  return {
    ...mapping,
    episodes,
  };
}

function makeRssItemXml(opts: {
  title: string;
  supercastId: string;
  pubDate: string;
  durationSec?: number;
  audioUrl?: string;
}): string {
  const dur = opts.durationSec ?? 3600;
  const audio = opts.audioUrl ?? `https://cdn.example.com/${opts.supercastId}.mp3`;
  return `
    <item>
      <title><![CDATA[${opts.title}]]></title>
      <pubDate>${opts.pubDate}</pubDate>
      <itunes:duration>${dur}</itunes:duration>
      <supercast:episode_id>${opts.supercastId}</supercast:episode_id>
      <guid>https://sleepwme.supercast.tech/episodes/${opts.supercastId}</guid>
      <enclosure url="${audio}" type="audio/mpeg"/>
    </item>
  `;
}

describe('Catalog & dedupe eval suite (calendar years, regex candidate recall, and Gemini directives)', () => {
  it('preserves leading calendar years in primaryTitleSegment and detects conflicting title tokens', () => {
    assert.equal(primaryTitleSegment('1988 Disney Parade'), '1988 disney parade');
    assert.equal(primaryTitleSegment('1992 Disney Parade'), '1992 disney parade');
    assert.equal(primaryTitleSegment('1505 - 1991 Disney Parade | SWM+ Sneak Peek'), '1991 disney parade');
    assert.equal(primaryTitleSegment('(Story Only from) 1988 Disney Parade'), '1988 disney parade');
    assert.equal(primaryTitleSegment('400 - The Cozy Train | Trending Tuesday'), 'the cozy train');

    assert.equal(hasConflictingTitleTokens('1988 Disney Parade', '1992 Disney Parade'), true);
    assert.equal(
      hasConflictingTitleTokens('1505 - 1991 Disney Parade | SWM+ Sneak Peek', '1991 Disney Parade'),
      false
    );
    assert.equal(
      hasConflictingTitleTokens(
        'Posty Voiced Super Deluxe Episode from Retrospective 500-600 #47',
        'Posty Voiced Super Deluxe Episode from Retrospective 500-600 #46'
      ),
      true
    );
    assert.equal(
      hasConflictingTitleTokens(
        'Borefriends Holiday Decoration Walk | On Location | Part 2',
        'Borefriends Holiday Decoration Walk | On Location Binaural Audio | Part One'
      ),
      true
    );
    assert.equal(hasConflictingTitleTokens('Audio News 3/10/24', 'Audio News 2/20/24'), true);
    assert.equal(hasConflictingTitleTokens('Audio News 3/10/24', 'Audio News 3/10/24'), false);
  });

  it('achieves 100% candidate recall on historical eval cases against the full checked-in mapping', async () => {
    const prevFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';
    try {
      const fullMapping = await readMappingFile();

      for (const tc of EVAL_CASES) {
        const heldOutMapping = cloneMappingWithout(fullMapping, tc.holdOutIds);
        const candidates = findPossibleDuplicateCandidates(tc.item, heldOutMapping, []);
        const candidateIds = new Set(candidates.map((c) => c.id));

        for (const expectedId of tc.expectedCandidateIds) {
          assert.ok(
            candidateIds.has(expectedId),
            `[${tc.name}] expected candidate "${expectedId}" to be flagged, got: ${JSON.stringify(
              candidates.map((c) => ({ id: c.id, reasons: c.reasons }))
            )}`
          );
        }
      }
    } finally {
      if (prevFlag === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevFlag;
    }
  });

  it('keeps 1988 Disney Parade, 1991 Disney Parade, and 1992 Disney Parade distinct pre-Gemini and links misfiled bonus Story-Only cut', async () => {
    const prevFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';
    try {
      const mapping = cloneMappingWithout(await readMappingFile(), ['bonus-6580757', 'bonus-6580758']);

      const fullXml = `<rss><channel>
        ${makeRssItemXml({
          title: '1505 - 1991 Disney Parade | SWM+ Sneak Peek',
          supercastId: '6580753',
          pubDate: 'Tue, 15 Dec 2026 21:00:00 GMT',
          durationSec: 4968,
        })}
      </channel></rss>`;

      const bonusXml = `<rss><channel>
        ${makeRssItemXml({
          title: '1992 Disney Parade',
          supercastId: '570159',
          pubDate: 'Mon, 16 Dec 2024 00:00:00 GMT',
          durationSec: 3631,
        })}
        ${makeRssItemXml({
          title: '1988 Disney Parade',
          supercastId: '6580757',
          pubDate: 'Tue, 15 Dec 2026 21:00:01 GMT',
          durationSec: 4004,
        })}
        ${makeRssItemXml({
          title: '(Story Only from) 1988 Disney Parade',
          supercastId: '6580758',
          pubDate: 'Tue, 15 Dec 2026 21:00:02 GMT',
          durationSec: 2618,
        })}
      </channel></rss>`;

      const storyXml = `<rss><channel>
        ${makeRssItemXml({
          title: '(Story Only from) 1505 - 1991 Disney Parade | SWM+ Sneak Peek',
          supercastId: '6580754',
          pubDate: 'Tue, 15 Dec 2026 21:00:00 GMT',
          durationSec: 3540,
        })}
      </channel></rss>`;

      const catalog = buildCatalogFromParsedFeeds(
        parseRssFeed(fullXml, 'full'),
        parseRssFeed(bonusXml, 'bonus'),
        parseRssFeed(storyXml, 'story'),
        mapping
      );

      // All 3 parade years must survive as separate episodes
      const titles = catalog.episodes.map((e) => e.displayTitle).sort();
      assert.deepEqual(titles, ['1988 Disney Parade', '1991 Disney Parade', '1992 Disney Parade']);

      // The misfiled Story-Only 1988 cut in Bonus attaches to 1988 Disney Parade (NOT 1992)
      const ep1988 = catalog.episodes.find((e) => e.id === 'bonus-6580757');
      const ep1992 = catalog.episodes.find((e) => e.id === 'bonus-570159');
      assert.ok(ep1988?.storyCut, '1988 Disney Parade should receive its misfiled bonus Story-Only cut');
      assert.equal(ep1992?.storyCut, null, '1992 Disney Parade must not absorb 1988 Story-Only cut');

      // Both new Supercast bonus items must be surfaced to unmappedItems so sync-mapping classifies them
      const unmappedIds = new Set(catalog.unmappedItems.map((u) => u.id));
      assert.ok(unmappedIds.has('bonus-6580757'));
      assert.ok(unmappedIds.has('bonus-6580758'));
    } finally {
      if (prevFlag === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevFlag;
    }
  });

  it('does not let shared-prefix mapped episodes hijack brand-new Supercast episodes', async () => {
    const prevFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    process.env.GITHUB_MAPPING_SYNC_ENABLED = 'false';
    try {
      const mapping = await readMappingFile();
      const fullXml = `<rss><channel>
        ${makeRssItemXml({
          title: 'Scoots on a Balcony | Hyatt I Drive Orlando Fireworks',
          supercastId: '1215794',
          pubDate: 'Sun, 15 Jun 2025 21:00:00 GMT',
        })}
        ${makeRssItemXml({
          title: 'Scoots on a Balcony | Beach Club Resort 2026 | On Location',
          supercastId: '9999001',
          pubDate: 'Fri, 18 Dec 2026 21:00:00 GMT',
        })}
      </channel></rss>`;

      const catalog = buildCatalogFromParsedFeeds(
        parseRssFeed(fullXml, 'full'),
        { channelArtwork: '/artwork/art_bonus.png', items: [] },
        { channelArtwork: '/artwork/art_story.png', items: [] },
        mapping
      );

      assert.equal(catalog.episodes.length, 2);
      const newest = catalog.episodes.find((e) => e.id === 'full-9999001');
      assert.ok(newest);
      assert.notEqual(newest.displayTitle, 'Hyatt I Drive Orlando Fireworks');
      assert.ok(catalog.unmappedItems.some((u) => u.id === 'full-9999001'));
    } finally {
      if (prevFlag === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevFlag;
    }
  });

  it('honors explicit duplicateOfId folding and explicit duplicateOfId: null protection', () => {
    const fullXml = `<rss><channel>
      ${makeRssItemXml({
        title: '1505 - 1991 Disney Parade | SWM+ Sneak Peek',
        supercastId: '6580753',
        pubDate: 'Tue, 15 Dec 2026 21:00:00 GMT',
      })}
      ${makeRssItemXml({
        title: 'Episode A',
        supercastId: '1001',
        pubDate: 'Mon, 01 Jan 2024 21:00:00 GMT',
      })}
    </channel></rss>`;

    const bonusXml = `<rss><channel>
      ${makeRssItemXml({
        title: '1991 Disney Parade (Supporter Preview)',
        supercastId: '599999',
        pubDate: 'Sun, 15 Dec 2025 21:00:00 GMT',
      })}
      ${makeRssItemXml({
        title: 'Episode A',
        supercastId: '1002',
        pubDate: 'Tue, 02 Jan 2024 21:00:00 GMT',
      })}
    </channel></rss>`;

    const mapping: CatalogMappingFile = {
      version: 1,
      updatedAt: '2026-12-19T00:00:00Z',
      taxonomy: { categories: [], series: [] },
      episodes: {
        'full-6580753': {
          id: 'full-6580753',
          feed: 'full',
          rawTitle: '1505 - 1991 Disney Parade | SWM+ Sneak Peek',
          displayTitle: '1991 Disney Parade',
          category: 'non-fiction',
          series: 'Theme Parks & Parades With Ray',
          subSeries: 'Parades',
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeNumber: '1505',
          vaultNumber: null,
          episodeType: 'main',
          duplicateOfId: null,
        },
        'bonus-599999': {
          id: 'bonus-599999',
          feed: 'bonus',
          rawTitle: '1991 Disney Parade (Supporter Preview)',
          displayTitle: '1991 Disney Parade Supporter Preview',
          category: 'non-fiction',
          series: 'Theme Parks & Parades With Ray',
          subSeries: 'Parades',
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeNumber: null,
          vaultNumber: null,
          episodeType: 'bonus',
          duplicateOfId: 'full-6580753',
        },
        'full-1001': {
          id: 'full-1001',
          feed: 'full',
          rawTitle: 'Episode A',
          displayTitle: 'Episode A',
          category: 'non-fiction',
          series: 'Trending Tuesday',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeNumber: null,
          vaultNumber: null,
          episodeType: 'main',
          duplicateOfId: null,
        },
        'bonus-1002': {
          id: 'bonus-1002',
          feed: 'bonus',
          rawTitle: 'Episode A',
          displayTitle: 'Episode A',
          category: 'non-fiction',
          series: 'Trending Tuesday',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: null,
          episodeNumber: null,
          vaultNumber: null,
          episodeType: 'bonus',
          duplicateOfId: null,
        },
      },
    };

    const catalog = buildCatalogFromParsedFeeds(
      parseRssFeed(fullXml, 'full'),
      parseRssFeed(bonusXml, 'bonus'),
      { channelArtwork: '/artwork/art_story.png', items: [] },
      mapping
    );

    // bonus-599999 folded into full-6580753 via explicit duplicateOfId
    assert.ok(catalog.episodes.some((e) => e.id === 'full-6580753'));
    assert.ok(!catalog.episodes.some((e) => e.id === 'bonus-599999'));

    // full-1001 and bonus-1002 BOTH survived despite identical displayTitle because duplicateOfId: null locked them distinct
    assert.ok(catalog.episodes.some((e) => e.id === 'full-1001'));
    assert.ok(catalog.episodes.some((e) => e.id === 'bonus-1002'));
  });
});
