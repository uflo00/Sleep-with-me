import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { checkPublicFeedsChanged } from '../../server/checkPublicFeedsChanged.ts';
import {
  buildRecentCandidatesContext,
  parseClassifierResponse,
} from '../../server/geminiClassifier.ts';
import { parseEpisodeJsonl } from '../../server/mappingFormat.ts';
import { buildSeriesFeeds } from '../../server/seriesFeedsBuilder.ts';
import { validateCatalogFiles } from '../../server/validateCatalog.ts';
import { CatalogSeasonList } from '../../src/components/CatalogSeasonList.tsx';
import { SeriesNavBar } from '../../src/components/series/SeriesNavBar.tsx';
import {
  fetchFeedsManifest,
  resetFeedsManifestCache,
} from '../../src/hooks/usePodcastFeeds.ts';
import { buildCatalogFromParsedFeeds } from '../../src/lib/catalog/builder.ts';
import { loadClientCatalog } from '../../src/lib/catalog/client.ts';
import {
  cleanDescriptionHtml,
  decodeHtmlEntities,
  parseRssFeed,
} from '../../src/lib/catalog/rssParser.ts';
import {
  EMPTY_FEED_CONFIG,
  FREE_PUBLIC_FULL_URL,
  FREE_PUBLIC_STORY_URL,
} from '../../src/lib/feedRegistry.ts';
import {
  clearAllOfflineAudio,
  saveOfflineAudioFromResponse,
} from '../../src/lib/offlineStorage.ts';
import { parseRouteFromLocation } from '../../src/lib/routing.ts';
import { startAppViewTransition } from '../../src/lib/viewTransitions.ts';
import type {
  CatalogMappingFile,
  SeriesCategorySummary,
  UnifiedEpisode,
} from '../../src/types/podcast.ts';
import {
  buildSampleRssFeedXml,
  createServiceWorkerHarness,
  ensureBuiltArtifacts,
  makeSampleEpisode,
  makeSampleManifest,
  REPO_ROOT,
  runCommand,
  sanitizeEnv,
  startFixtureHttpServer,
  TSX_BIN,
} from './helpers/e2eHarness.ts';

function createMockOpfsAndIdb() {
  const files = new Map<string, Uint8Array>();
  let probeCallCount = 0;

  const audioDir: Record<string, unknown> = {
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      if (name === '.probe') {
        probeCallCount += 1;
      }
      if (!files.has(name)) {
        if (!opts?.create) {
          const err = new Error(`NotFoundError: ${name}`);
          err.name = 'NotFoundError';
          throw err;
        }
        files.set(name, new Uint8Array(0));
      }
      return {
        kind: 'file',
        name,
        async createWritable() {
          const chunks: Uint8Array[] = [];
          let aborted = false;
          return {
            async write(data: Uint8Array) {
              chunks.push(new Uint8Array(data));
            },
            async close() {
              if (aborted) return;
              const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
              const out = new Uint8Array(total);
              let offset = 0;
              for (const c of chunks) {
                out.set(c, offset);
                offset += c.byteLength;
              }
              files.set(name, out);
            },
            async abort() {
              aborted = true;
              files.delete(name);
            },
          };
        },
        async getFile() {
          return new Blob([new Uint8Array(files.get(name) ?? new Uint8Array(0))]);
        },
      };
    },
    async removeEntry(name: string) {
      files.delete(name);
    },
    async *entries() {
      for (const name of Array.from(files.keys())) {
        yield [name, { kind: 'file', name }] as const;
      }
    },
    async *keys() {
      for (const name of Array.from(files.keys())) {
        yield name;
      }
    },
    async *values() {
      for (const name of Array.from(files.keys())) {
        yield { kind: 'file', name };
      }
    },
    [Symbol.asyncIterator]() {
      return (this as { entries: () => AsyncGenerator<readonly [string, { kind: string; name: string }]> }).entries();
    },
  };

  const rootDir = {
    async getDirectoryHandle(_name: string) {
      return audioDir;
    },
  };

  const stores = new Map<string, Map<string, unknown>>([
    ['meta', new Map()],
    ['audio', new Map()],
  ]);

  const mockIndexedDb = {
    open(_name: string, _version?: number) {
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      const db = {
        objectStoreNames: {
          contains: (storeName: string) => stores.has(storeName),
        },
        createObjectStore(storeName: string) {
          if (!stores.has(storeName)) stores.set(storeName, new Map());
          return {};
        },
        close() {},
        transaction(storeNames: string | string[], _mode?: string) {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            error: null,
            objectStore(storeName: string) {
              if (!names.includes(storeName)) {
                throw new Error(`Store ${storeName} not in transaction`);
              }
              const map = stores.get(storeName)!;
              const makeReq = <T>(val: T) => {
                const r: Record<string, unknown> = {
                  result: val,
                  error: null,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  (r.onsuccess as (() => void) | null)?.();
                });
                return r;
              };
              return {
                put(value: unknown, key: string) {
                  map.set(key, value);
                  return makeReq(key);
                },
                get(key: string) {
                  return makeReq(map.get(key));
                },
                getAll() {
                  return makeReq(Array.from(map.values()));
                },
                delete(key: string) {
                  map.delete(key);
                  return makeReq(undefined);
                },
                clear() {
                  map.clear();
                  return makeReq(undefined);
                },
              };
            },
          };
          queueMicrotask(() => {
            queueMicrotask(() => {
              (tx.oncomplete as (() => void) | null)?.();
            });
          });
          return tx;
        },
      };
      queueMicrotask(() => {
        req.result = db;
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    },
  };

  return {
    files,
    stores,
    getProbeCallCount: () => probeCallCount,
    rootDir,
    mockIndexedDb,
  };
}

describe('Tier 2 — Catalog, Validator, Classifier, Safari, Offline, View Transitions & SW Boundaries', () => {
  it('RSS parser strips XML comments before <item> split, single-pass decodes entities, strips entity-encoded scripts/footers, blocks // URLs & handles self-closing tags (#13)', () => {
    // 1) Single-pass decodeHtmlEntities
    assert.equal(
      decodeHtmlEntities('&#38;lt;script&#38;gt;'),
      '&lt;script&gt;',
      'decodeHtmlEntities must decode in a single pass without double-decoding'
    );

    // 2) Entity-encoded <script> and Supercast footer stripped by cleanDescriptionHtml
    const cleanedScript = cleanDescriptionHtml(
      '&lt;p&gt;Safe intro&lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;p&gt;&lt;strong&gt;&lt;a href="https://sleepwithme.supercast.com"&gt;Support us on Supercast&lt;/a&gt;&lt;/strong&gt;&lt;/p&gt;'
    );
    assert.ok(!cleanedScript.includes('<script'), `Entity-encoded <script> survived: ${cleanedScript}`);
    assert.ok(!cleanedScript.includes('alert(1)'), `Script payload survived: ${cleanedScript}`);
    assert.ok(!/supercast/i.test(cleanedScript), `Entity-encoded Supercast footer survived: ${cleanedScript}`);
    assert.match(cleanedScript, /Safe intro/);

    // 3) XML comments containing <item>, protocol-relative // URLs, self-closing <title />
    const trickyXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Test Feed</title>
    <!-- <item><title>Commented Out Ghost</title><guid>ghost-1</guid><enclosure url="https://cdn.example.test/ghost.mp3" type="audio/mpeg" /></item> -->
    <item>
      <title />
      <title>Real Episode After Self-Closing Tag</title>
      <guid>real-1</guid>
      <pubDate>Mon, 01 Dec 2025 04:00:00 GMT</pubDate>
      <enclosure url="//evil.example.test/hijack.mp3" length="1000" type="audio/mpeg" />
      <itunes:image href="//evil.example.test/cover.jpg" />
    </item>
    <item>
      <title>Legit HTTPS Episode</title>
      <guid>real-2</guid>
      <pubDate>Tue, 02 Dec 2025 04:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.test/legit.mp3" length="1000" type="audio/mpeg" />
    </item>
  </channel>
</rss>`;

    const parsed = parseRssFeed(trickyXml, 'full');
    assert.ok(
      !parsed.items.some((i) => i.guid === 'ghost-1' || i.title.includes('Commented Out Ghost')),
      `XML comment <item> leaked into parsed items: ${JSON.stringify(parsed.items.map((i) => i.title))}`
    );
    assert.ok(
      !parsed.items.some((i) => i.audioUrl.startsWith('//')),
      'Protocol-relative // audio URL must be rejected'
    );
    assert.ok(
      !parsed.items.some((i) => i.imageUrl.startsWith('//')),
      'Protocol-relative // image URL must be rejected'
    );

    const selfClosingXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Feed</title>
  <item>
    <description />
    <title>Self Closing Description Test</title>
    <guid>sc-1</guid>
    <enclosure url="https://cdn.example.test/sc.mp3" type="audio/mpeg" />
  </item>
</channel></rss>`;
    const parsedSc = parseRssFeed(selfClosingXml, 'full');
    assert.equal(parsedSc.items.length, 1);
    assert.equal(parsedSc.items[0].description, '');
    assert.equal(parsedSc.items[0].title, 'Self Closing Description Test');
  });

  it('buildCatalogFromParsedFeeds preserves duplicate raw item IDs without overwriting episodeById (#16)', () => {
    const dupFeed = parseRssFeed(
      buildSampleRssFeedXml('Sleep With Me', [
        {
          guid: 'same-guid-1',
          title: 'First Duplicate Episode',
          pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/a.mp3',
        },
        {
          guid: 'same-guid-1',
          title: 'Second Distinct Episode Sharing Raw Guid',
          pubDate: 'Tue, 02 Dec 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/b.mp3',
        },
      ]),
      'full'
    );
    const storyFeed = parseRssFeed(
      buildSampleRssFeedXml('Story Only', [
        {
          guid: 'story-for-first',
          title: 'First Duplicate Episode (Story Only)',
          pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/a-story.mp3',
        },
      ]),
      'story'
    );

    const catalog = buildCatalogFromParsedFeeds(
      dupFeed,
      { channelArtwork: '', items: [] },
      storyFeed,
      null
    );
    assert.equal(catalog.episodes.length, 2);
    const uniqueIds = new Set(catalog.episodes.map((e) => e.id));
    assert.equal(uniqueIds.size, 2, 'Duplicate raw IDs must be disambiguated into distinct IDs');
    const first = catalog.episodes.find((e) => e.title.includes('First Duplicate Episode'));
    assert.ok(first?.storyCut, 'Story cut must still link to the first episode without overwrite loss');
  });

  it('validateCatalogFiles catches 3-cycle duplicateOfId, remasterOfId cycles, negative/float bounds, taxonomy mismatch & season drift (#14, #17)', async () => {
    const tmpData = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-val-'));
    try {
      const taxonomy = {
        version: 1,
        updatedAt: '2026-12-30T00:00:00.000Z',
        taxonomy: {
          categories: [
            { id: 'tv-film', label: 'TV & Film Recaps' },
            { id: 'original-fiction', label: 'Original Fiction' },
          ],
          series: [
            { name: 'Star Trek', category: 'tv-film' },
            { name: 'Nuns in Space / The Stan Chronicles', category: 'original-fiction' },
          ],
        },
      };

      const baseEntry = (overrides: Record<string, unknown>) => ({
        id: 'full-1',
        feed: 'full',
        rawTitle: 'Test Ep',
        displayTitle: 'Test Ep',
        episodeNumber: '1',
        vaultNumber: null,
        category: 'tv-film',
        series: 'Star Trek',
        subSeries: null,
        season: 'Season 1',
        seasonOrder: 1,
        episodeOrder: 1,
        tags: [],
        episodeType: 'main',
        source: 'mapped',
        updatedAt: '2026-12-30T00:00:00.000Z',
        ...overrides,
      });

      const badLines = [
        // 3-cycle duplicateOfId: A -> B -> C -> A
        baseEntry({ id: 'full-dup-a', duplicateOfId: 'full-dup-b' }),
        baseEntry({ id: 'full-dup-b', duplicateOfId: 'full-dup-c' }),
        baseEntry({ id: 'full-dup-c', duplicateOfId: 'full-dup-a' }),
        // remasterOfId cycle: R1 -> R2 -> R1
        baseEntry({ id: 'full-rem-1', remasterOfId: 'full-rem-2' }),
        baseEntry({ id: 'full-rem-2', remasterOfId: 'full-rem-1' }),
        // negative / float bounds
        baseEntry({
          id: 'full-bad-bounds',
          seasonOrder: -2,
          episodeOrder: 1.5,
          storyStartSec: -10,
        }),
        // taxonomy category mismatch (Star Trek is tv-film, not original-fiction)
        baseEntry({
          id: 'full-bad-cat',
          series: 'Star Trek',
          category: 'original-fiction',
        }),
        // canonical season drift for Nuns in Space
        baseEntry({
          id: 'full-nuns-good',
          series: 'Nuns in Space / The Stan Chronicles',
          category: 'original-fiction',
          season: 'Season 2: The Stan Chronicles',
          seasonOrder: 2,
          episodeOrder: 1,
        }),
        baseEntry({
          id: 'full-nuns-drift',
          series: 'Nuns in Space / The Stan Chronicles',
          category: 'original-fiction',
          season: 'Season 2',
          seasonOrder: 2,
          episodeOrder: 2,
        }),
      ];

      await fs.writeFile(
        path.join(tmpData, 'catalog-taxonomy.json'),
        JSON.stringify(taxonomy, null, 2)
      );
      await fs.writeFile(
        path.join(tmpData, 'catalog-episodes.jsonl'),
        badLines.map((l) => JSON.stringify(l)).join('\n') + '\n'
      );
      await fs.writeFile(path.join(tmpData, 'catalog-updates.jsonl'), '');

      const report = await validateCatalogFiles(tmpData);
      const joined = report.errors.join('\n');
      assert.match(joined, /duplicateOfId.*cycle|cycle.*duplicateOfId/i, `Expected 3-cycle duplicateOfId error, got:\n${joined}`);
      assert.match(joined, /remasterOfId.*cycle|cycle.*remasterOfId/i, `Expected remasterOfId cycle error, got:\n${joined}`);
      assert.match(joined, /seasonOrder|episodeOrder|storyStartSec/i, `Expected bounds error, got:\n${joined}`);
      assert.match(joined, /category.*taxonomy|taxonomy.*category|mismatch|Star Trek/i, `Expected taxonomy category mismatch error, got:\n${joined}`);
      assert.match(
        [...report.errors, ...report.warnings].join('\n'),
        /Season 2/i,
        'Expected canonical season drift diagnostic for Nuns in Space "Season 2"'
      );
    } finally {
      await fs.rm(tmpData, { recursive: true, force: true });
    }
  });

  it('parseClassifierResponse excludes story-* from validCandidateIds, breaks N-cycles, validates bounds, and offline eval-classifier passes (#15, #17)', async () => {
    const mapping: CatalogMappingFile = {
      version: 1,
      updatedAt: '2026-12-30T00:00:00.000Z',
      taxonomy: {
        categories: [{ id: 'tv-film', label: 'TV & Film Recaps' }],
        series: [{ name: 'Star Trek', category: 'tv-film' }],
      },
      episodes: {
        'full-100': {
          id: 'full-100',
          feed: 'full',
          rawTitle: 'Star Trek 100',
          displayTitle: 'Star Trek 100',
          episodeNumber: '100',
          vaultNumber: null,
          category: 'tv-film',
          series: 'Star Trek',
          subSeries: null,
          season: 'Season 1',
          seasonOrder: 1,
          episodeOrder: 1,
          episodeType: 'main',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00.000Z',
        },
        'story-200': {
          id: 'story-200',
          feed: 'story',
          rawTitle: 'Star Trek 100 (Story Only)',
          displayTitle: 'Star Trek 100',
          episodeNumber: '100',
          vaultNumber: null,
          category: 'tv-film',
          series: 'Star Trek',
          subSeries: null,
          season: 'Season 1',
          seasonOrder: 1,
          episodeOrder: 1,
          episodeType: 'main',
          linkedToFullId: 'full-100',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00.000Z',
        },
      },
    };

    const batchItems = [
      {
        id: 'full-a',
        feed: 'full' as const,
        title: 'Ep A',
        pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
        durationSec: 3600,
        descriptionSnippet: 'Test A',
      },
      {
        id: 'full-b',
        feed: 'full' as const,
        title: 'Ep B',
        pubDate: 'Tue, 02 Dec 2025 04:00:00 GMT',
        durationSec: 3600,
        descriptionSnippet: 'Test B',
      },
      {
        id: 'full-c',
        feed: 'full' as const,
        title: 'Ep C',
        pubDate: 'Wed, 03 Dec 2025 04:00:00 GMT',
        durationSec: 3600,
        descriptionSnippet: 'Test C',
      },
    ];

    const rawParsed = [
      {
        id: 'full-a',
        displayTitle: 'Ep A',
        category: 'tv-film',
        series: 'Star Trek',
        episodeType: 'main',
        seasonOrder: -3,
        episodeOrder: 2.7,
        linkedToFullId: 'story-200', // MUST be rejected because story-200 is a story feed entry!
        duplicateOfId: 'full-b',
      },
      {
        id: 'full-b',
        displayTitle: 'Ep B',
        category: 'tv-film',
        series: 'Star Trek',
        episodeType: 'main',
        duplicateOfId: 'full-c',
      },
      {
        id: 'full-c',
        displayTitle: 'Ep C',
        category: 'tv-film',
        series: 'Star Trek',
        episodeType: 'main',
        duplicateOfId: 'full-a', // 3-cycle A -> B -> C -> A
      },
    ];

    const out = parseClassifierResponse(rawParsed, batchItems, mapping, 'gemini');
    assert.equal(
      out['full-a']?.linkedToFullId ?? null,
      null,
      'parseClassifierResponse must exclude story-* IDs from validCandidateIds'
    );
    assert.equal(
      out['full-a']?.seasonOrder ?? null,
      null,
      'Negative seasonOrder must be normalized to null'
    );
    assert.equal(
      out['full-a']?.episodeOrder ?? null,
      null,
      'Floating-point episodeOrder must be rejected/normalized to null'
    );

    // Ensure 3-cycle is broken: following duplicateOfId from full-a must terminate without looping
    const visited = new Set<string>();
    let cursor: string | null | undefined = 'full-a';
    let looped = false;
    while (cursor) {
      if (visited.has(cursor)) {
        looped = true;
        break;
      }
      visited.add(cursor);
      cursor = out[cursor]?.duplicateOfId;
    }
    assert.equal(looped, false, 'parseClassifierResponse must break 3-cycles in duplicateOfId');

    // #15 Behavioral recency test: buildRecentCandidatesContext must sort by updatedAt descending
    // so newest entries placed at the END of mapping.episodes (after >40 older entries) are included.
    const recencyEpisodes: CatalogMappingFile['episodes'] = {};
    for (let i = 1; i <= 50; i++) {
      const id = `full-old-${String(i).padStart(2, '0')}`;
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      const month = i <= 28 ? '01' : '02';
      recencyEpisodes[id] = {
        id,
        feed: 'full',
        rawTitle: `Ancient Archive Ramble ${i}`,
        displayTitle: `Ancient Archive Ramble ${i}`,
        episodeNumber: String(i),
        vaultNumber: null,
        category: 'original-fiction',
        series: 'Standalone Stories',
        subSeries: null,
        season: null,
        seasonOrder: null,
        episodeOrder: null,
        episodeType: 'main',
        source: 'seed',
        updatedAt: `2020-${month}-${day}T00:00:00.000Z`,
      };
    }
    const newestIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const id = `full-newest-${i}`;
      newestIds.push(id);
      recencyEpisodes[id] = {
        id,
        feed: 'full',
        rawTitle: `Fresh December Bedtime Episode ${i}`,
        displayTitle: `Fresh December Bedtime Episode ${i}`,
        episodeNumber: String(900 + i),
        vaultNumber: null,
        category: 'original-fiction',
        series: 'Standalone Stories',
        subSeries: null,
        season: null,
        seasonOrder: null,
        episodeOrder: null,
        episodeType: 'main',
        source: 'gemini',
        updatedAt: `2026-12-2${i}T00:00:00.000Z`,
      };
    }
    const recencyMapping: CatalogMappingFile = {
      ...mapping,
      episodes: recencyEpisodes,
    };
    const recentCandidates = buildRecentCandidatesContext(recencyMapping, [
      {
        id: 'full-incoming-unmatched',
        feed: 'full',
        title: 'Completely Unrelated New Show',
        pubDate: 'Wed, 30 Dec 2026 04:00:00 GMT',
        durationSec: 3600,
        descriptionSnippet: 'No keyword overlap with older or newer entries.',
      },
    ]);
    const returnedIds = new Set(recentCandidates.map((c) => c.id));
    for (const newestId of newestIds) {
      assert.ok(
        returnedIds.has(newestId),
        `buildRecentCandidatesContext must include newest updatedAt entry "${newestId}" even when placed after 50 older entries`
      );
    }

    // Offline eval-classifier subprocess (with GEMINI_API_KEY stripped)
    const evalRes = await runCommand(TSX_BIN, [path.join(REPO_ROOT, 'server', 'evalCatalogClassifier.ts')], {
      cwd: REPO_ROOT,
      env: sanitizeEnv({ GEMINI_API_KEY: '' }),
      timeoutMs: 30_000,
    });
    assert.equal(
      evalRes.exitCode,
      0,
      `evalCatalogClassifier offline run failed (exit ${evalRes.exitCode}):\n${evalRes.stdout}\n${evalRes.stderr}`
    );
  });

  it('compactMapping subprocess atomically compacts updates on deep-copied data/ and validates cleanly (#18)', async () => {
    const tmpWork = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-compact-'));
    try {
      const tmpData = path.join(tmpWork, 'data');
      await fs.cp(path.join(REPO_ROOT, 'data'), tmpData, { recursive: true });

      const beforeReport = await validateCatalogFiles(tmpData);
      const compactRes = await runCommand(
        TSX_BIN,
        [path.join(REPO_ROOT, 'server', 'compactMapping.ts')],
        { cwd: tmpWork, env: sanitizeEnv(), timeoutMs: 30_000 }
      );
      assert.equal(
        compactRes.exitCode,
        0,
        `compactMapping failed (exit ${compactRes.exitCode}):\n${compactRes.stdout}\n${compactRes.stderr}`
      );

      const updatesAfter = await fs.readFile(path.join(tmpData, 'catalog-updates.jsonl'), 'utf8');
      assert.equal(updatesAfter.trim(), '', 'catalog-updates.jsonl must be emptied after compaction');

      const baseAfter = parseEpisodeJsonl(
        await fs.readFile(path.join(tmpData, 'catalog-episodes.jsonl'), 'utf8')
      );
      assert.equal(
        baseAfter.length,
        beforeReport.uniqueEpisodeCount,
        'Compacted base episode count must match prior unique episode count'
      );

      const afterReport = await validateCatalogFiles(tmpData);
      assert.deepEqual(afterReport.errors, []);
    } finally {
      await fs.rm(tmpWork, { recursive: true, force: true });
    }
  });

  it('buildStaticApi fails in strict/CI mode on SWM+ feed error; buildSeriesFeeds honors audioCut.pubDate, scrubs artworkUrl & guards placeholders (#19)', async () => {
    // 1) Strict CI failure with custom offline fetcher returning 503 for configured SWM+ feed
    const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-strict-'));
    try {
      const fullXml = buildSampleRssFeedXml('Sleep With Me', [
        { guid: 'p-1', title: 'Star Trek 1', audioUrl: 'https://cdn.example.test/1.mp3' },
      ]);
      const storyXml = buildSampleRssFeedXml('Story', [
        { guid: 's-1', title: 'Star Trek 1', audioUrl: 'https://cdn.example.test/1s.mp3' },
      ]);

      const { buildStaticApiArtifacts } = await import('../../server/buildStaticApi.ts');
      const prevCi = process.env.CI;
      try {
        process.env.CI = 'true';
        const mockFetcher: typeof fetch = async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url === FREE_PUBLIC_FULL_URL) return new Response(fullXml, { status: 200 });
          if (url === FREE_PUBLIC_STORY_URL) return new Response(storyXml, { status: 200 });
          if (url.includes('feeds.supercast.com')) {
            return new Response('Transient 503', { status: 503 });
          }
          throw new Error(`Unexpected URL: ${url}`);
        };

        await assert.rejects(
          () =>
            buildStaticApiArtifacts({
              outDir: path.join(tmpOut, 'dist'),
              skipFeeds: false,
              siteOrigin: 'https://example.pages.dev',
              plusFeedUrls: {
                full: 'https://feeds.supercast.com/feeds/StrictModeTok123',
              },
              fetcher: mockFetcher,
              ...({ strictPlusTemplates: true } as Record<string, unknown>),
            }),
          /supercast|plus|503|failed/i,
          'Strict/CI buildStaticApiArtifacts must fail non-zero when a configured SWM+ feed fails'
        );
      } finally {
        if (prevCi === undefined) delete process.env.CI;
        else process.env.CI = prevCi;
      }
    } finally {
      await fs.rm(tmpOut, { recursive: true, force: true });
    }

    // 2) buildSeriesFeeds: audioCut.pubDate precedence, artworkUrl token scrub, literal placeholder neutralization
    const secretTok = 'SupercastSecretTok888';
    const ep: UnifiedEpisode = makeSampleEpisode({
      id: 'full-date-test',
      title: 'Episode with {{TOKEN_FULL}} in title',
      displayTitle: 'Episode with {{TOKEN_FULL}} in title',
      description: 'Desc mentioning {{PREFIX_FULL}}',
      pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
      timestamp: Date.parse('2025-12-01T04:00:00Z'),
      artworkUrl: `https://feeds.supercast.com/art.jpg?key=${secretTok}`,
      fullCut: {
        kind: 'full',
        feed: 'full',
        title: 'Episode with {{TOKEN_FULL}} in title',
        audioUrl: `https://feeds.supercast.com/prefAbc1/ep1.mp3?key=${secretTok}`,
        durationSec: 3600,
        durationLabel: '1h',
        pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
        guid: 'guid-full-dt',
      },
      storyCut: {
        kind: 'story',
        feed: 'story',
        title: 'Episode Story Cut',
        audioUrl: `https://feeds.supercast.com/prefSto1/ep1s.mp3?key=${secretTok}`,
        durationSec: 2400,
        durationLabel: '40m',
        pubDate: 'Fri, 15 May 2026 04:00:00 GMT',
        guid: 'guid-story-dt',
      },
    });

    const freeEp: UnifiedEpisode = makeSampleEpisode({
      id: 'full-date-test-free',
      title: 'Public Episode Date Test',
      displayTitle: 'Public Episode Date Test',
      pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
      timestamp: Date.parse('2025-12-01T04:00:00Z'),
      fullCut: {
        kind: 'full',
        feed: 'full',
        title: 'Public Episode Date Test',
        audioUrl: 'https://cdn.example.test/public-ep1.mp3',
        durationSec: 3600,
        durationLabel: '1h',
        pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
        guid: 'guid-free-dt',
      },
      storyCut: {
        kind: 'story',
        feed: 'story',
        title: 'Public Episode Story Cut',
        audioUrl: 'https://cdn.example.test/public-ep1-story.mp3',
        durationSec: 2400,
        durationLabel: '40m',
        pubDate: 'Fri, 15 May 2026 04:00:00 GMT',
        guid: 'guid-free-story-dt',
      },
    });

    const makeCatalog = (episode: UnifiedEpisode) => ({
      episodes: [episode],
      series: [
        {
          name: 'Star Trek',
          slug: 'star-trek',
          category: 'tv-film' as const,
          categoryLabel: 'TV & Film Recaps',
          count: 1,
          withStoryCutCount: 1,
          latestTimestamp: episode.timestamp,
          types: ['main' as const],
          sampleArtwork: '/artwork/default-cover.svg',
          subSeries: [],
          seasons: [],
        },
      ],
      categories: [],
      stats: {
        totalUnified: 1,
        fullFeedCount: 1,
        bonusFeedCount: 0,
        storyFeedCount: 1,
        allNightFeedCount: 0,
        linkedStoryCount: 1,
        storyExclusiveCount: 0,
        mergedRemasterCount: 0,
        mappedEpisodeCount: 1,
        unmappedItemCount: 0,
        matchRatePercent: 100,
        fetchedAt: '2026-12-30T00:00:00.000Z',
      },
      artwork: {
        full: '/artwork/default-cover.svg',
        bonus: '/artwork/default-cover.svg',
        story: '/artwork/default-cover.svg',
        allNight: '/artwork/default-cover.svg',
      },
      unmappedItems: [],
    });

    const built = buildSeriesFeeds({
      freeCatalog: makeCatalog(freeEp),
      plusCatalog: makeCatalog(ep),
      plusSlotTokens: { full: secretTok, story: secretTok },
      mappingUpdatedAt: '2026-12-30T00:00:00.000Z',
      siteOrigin: 'https://example.pages.dev',
    });

    const storyFeedXml = built.freeFiles.get('star-trek-story.xml') ?? '';
    assert.ok(
      storyFeedXml.includes('15 May 2026'),
      `Story-Only feed must use storyCut.pubDate (15 May 2026) over ep.timestamp (01 Dec 2025):\n${storyFeedXml}`
    );

    const plusXml = built.plusTemplates.get('star-trek.xml') ?? '';
    assert.ok(plusXml.length > 0, 'Expected generated SWM+ template star-trek.xml to be non-empty');
    assert.ok(!plusXml.includes(secretTok), 'artworkUrl secret token must be scrubbed from template');
  });

  it('checkPublicFeedsChanged normalizes weak vs strong ETags, detects real changes, and sends GitHub User-Agent (#20)', async () => {
    let upstreamEtag = 'W/"feed-etag-v1"';
    const seenUserAgents: string[] = [];

    const mockServer = await startFixtureHttpServer((req, res) => {
      const ua = String(req.headers['user-agent'] ?? '');
      if (ua) seenUserAgents.push(ua);
      const urlPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;

      if (urlPath === '/api/public-feed/meta.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            builtAt: '2026-12-30T00:00:00Z',
            mappingUpdatedAt: '2026-12-30T00:00:00Z',
            episodeCount: 2990,
            feeds: {
              full: { etag: '"feed-etag-v1"', lastModified: null, sha256: 'abc', bytes: 100 },
              story: { etag: '"story-etag-v1"', lastModified: null, sha256: 'def', bytes: 100 },
            },
          })
        );
        return;
      }

      if (urlPath === '/upstream/full') {
        const inm = String(req.headers['if-none-match'] ?? '').replace(/^W\//i, '');
        if (inm && inm === upstreamEtag.replace(/^W\//i, '')) {
          res.writeHead(304, { ETag: upstreamEtag });
          res.end();
          return;
        }
        res.writeHead(200, { ETag: upstreamEtag, 'Content-Type': 'application/rss+xml' });
        res.end('<rss><channel><item><title>Full</title></item></channel></rss>');
        return;
      }

      if (urlPath === '/upstream/story') {
        const storyEtag = '"story-etag-v1"';
        const inm = String(req.headers['if-none-match'] ?? '').replace(/^W\//i, '');
        if (inm && inm === storyEtag) {
          res.writeHead(304, { ETag: storyEtag });
          res.end();
          return;
        }
        res.writeHead(200, { ETag: storyEtag, 'Content-Type': 'application/rss+xml' });
        res.end('<rss><channel><item><title>Story</title></item></channel></rss>');
        return;
      }

      res.writeHead(404);
      res.end();
    });

    try {
      const localProxyFetch: typeof fetch = (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === FREE_PUBLIC_FULL_URL) {
          return fetch(`${mockServer.url}/upstream/full`, init);
        }
        if (url === FREE_PUBLIC_STORY_URL) {
          return fetch(`${mockServer.url}/upstream/story`, init);
        }
        if (!url.startsWith('http://127.0.0.1:')) {
          throw new Error(`Blocked unexpected non-loopback fetch URL in offline test: ${url}`);
        }
        return fetch(input, init);
      };

      const unchanged = await checkPublicFeedsChanged(mockServer.url, localProxyFetch);
      assert.equal(
        unchanged.changed,
        false,
        `Weak ETag W/"feed-etag-v1" vs strong "feed-etag-v1" must NOT trigger false-positive rebuild (reason: ${unchanged.reason})`
      );
      assert.ok(
        seenUserAgents.some((ua) => ua.includes('github.com/uflo00/Sleep-with-me')),
        `checkPublicFeedsChanged User-Agent must reference GitHub repo, got: ${JSON.stringify(seenUserAgents)}`
      );

      upstreamEtag = '"feed-etag-v2"';
      const changed = await checkPublicFeedsChanged(mockServer.url, localProxyFetch);
      assert.equal(changed.changed, true, 'Real upstream ETag change must return changed=true');
    } finally {
      await mockServer.close();
    }
  });

  it('catalog stages preserve secondaryStoryCuts on Vault remaster fold, keep storyExclusiveCount accurate & normalize category on slug match (#21)', () => {
    const fullParsed = parseRssFeed(
      buildSampleRssFeedXml('Full', [
        {
          guid: 'orig-1',
          title: 'Original Episode One | #10',
          pubDate: 'Mon, 01 Jan 2020 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/orig-1.mp3',
        },
        {
          guid: 'vault-1',
          title: 'Original Episode One | Vault #500',
          pubDate: 'Mon, 01 Jan 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/vault-1.mp3',
        },
        {
          guid: 'dup-full-1',
          title: 'Shared Dup Title',
          pubDate: 'Mon, 01 Feb 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/dup-full.mp3',
        },
        {
          guid: 'cat-a',
          title: 'Slug Norm Ep 1',
          pubDate: 'Mon, 01 Mar 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/cat-a.mp3',
        },
        {
          guid: 'cat-b',
          title: 'Slug Norm Ep 2',
          pubDate: 'Tue, 02 Mar 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/cat-b.mp3',
        },
      ]),
      'full'
    );
    const storyParsed = parseRssFeed(
      buildSampleRssFeedXml('Story', [
        {
          guid: 'story-orig-1',
          title: 'Original Episode One (Story Only)',
          pubDate: 'Mon, 01 Jan 2020 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/story-orig-1.mp3',
        },
        {
          guid: 'story-vault-1',
          title: 'Vault Story Primary',
          pubDate: 'Mon, 01 Jan 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/story-vault-1.mp3',
        },
        {
          guid: 'story-vault-2',
          title: 'Vault Story Secondary',
          pubDate: 'Tue, 02 Jan 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/story-vault-2.mp3',
        },
        {
          guid: 'story-excl-dup',
          title: 'Shared Dup Title (Story Only)',
          pubDate: 'Tue, 02 Feb 2025 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/story-excl-dup.mp3',
        },
      ]),
      'story'
    );

    const mk = (
      id: string,
      feed: 'full' | 'story',
      extra: Partial<CatalogMappingFile['episodes'][string]>
    ): CatalogMappingFile['episodes'][string] => ({
      id,
      feed,
      rawTitle: id,
      displayTitle: id,
      episodeNumber: null,
      vaultNumber: null,
      category: 'original-fiction',
      series: 'Standalone Stories',
      subSeries: null,
      season: null,
      seasonOrder: null,
      episodeOrder: null,
      episodeType: 'main',
      source: 'seed',
      updatedAt: '2026-12-30T00:00:00.000Z',
      ...extra,
    });

    const mapping: CatalogMappingFile = {
      version: 1,
      updatedAt: '2026-12-30T00:00:00.000Z',
      taxonomy: {
        categories: [
          { id: 'original-fiction', label: 'Original Fiction' },
          { id: 'tv-film', label: 'TV & Film Recaps' },
        ],
        series: [{ name: 'Custom Show', category: 'tv-film' }],
      },
      episodes: {
        'full-orig-1': mk('full-orig-1', 'full', { displayTitle: 'Original Episode One', episodeNumber: '10' }),
        'full-vault-1': mk('full-vault-1', 'full', {
          displayTitle: 'Original Episode One',
          vaultNumber: '500',
          remasterOfId: 'full-orig-1',
        }),
        'story-story-orig-1': mk('story-story-orig-1', 'story', { linkedToFullId: 'full-orig-1' }),
        'story-story-vault-1': mk('story-story-vault-1', 'story', { linkedToFullId: 'full-vault-1' }),
        'story-story-vault-2': mk('story-story-vault-2', 'story', { linkedToFullId: 'full-vault-1' }),
        'full-dup-full-1': mk('full-dup-full-1', 'full', {
          displayTitle: 'Shared Dup Title',
          duplicateOfId: 'story-story-excl-dup',
        }),
        'story-story-excl-dup': mk('story-story-excl-dup', 'story', {
          displayTitle: 'Shared Dup Title',
          episodeType: 'story_exclusive',
        }),
        'full-cat-a': mk('full-cat-a', 'full', { series: 'Custom Show', category: 'tv-film' }),
        'full-cat-b': mk('full-cat-b', 'full', { series: 'custom-show', category: 'original-fiction' }),
      },
    };

    const catalog = buildCatalogFromParsedFeeds(
      fullParsed,
      { channelArtwork: '', items: [] },
      storyParsed,
      mapping
    );

    const folded = catalog.episodes.find((e) => e.id === 'full-orig-1');
    assert.ok(folded, 'Expected folded remaster episode');
    const allStoryUrls = [
      folded.storyCut?.audioUrl,
      ...(folded.secondaryStoryCuts ?? []).map((c) => c.audioUrl),
    ].filter(Boolean);
    assert.ok(
      allStoryUrls.includes('https://cdn.example.test/story-vault-2.mp3'),
      `foldVaultRemasters dropped secondaryStoryCuts from vault episode; preserved story URLs: ${JSON.stringify(allStoryUrls)}`
    );

    const actualStoryExcl = catalog.episodes.filter((e) => e.feedOrigin === 'story_exclusive').length;
    assert.equal(
      catalog.stats.storyExclusiveCount,
      actualStoryExcl,
      `stats.storyExclusiveCount (${catalog.stats.storyExclusiveCount}) disagrees with actual count (${actualStoryExcl})`
    );

    const sumCategoryEpisodes = catalog.categories.reduce((acc, c) => acc + c.episodeCount, 0);
    const sumSeriesEpisodes = catalog.series.reduce((acc, s) => acc + s.count, 0);
    assert.equal(sumCategoryEpisodes, sumSeriesEpisodes);
    const catB = catalog.episodes.find((e) => e.id === 'full-cat-b');
    assert.equal(
      catB?.category,
      'tv-film',
      `Episode matching series slug "custom-show" must normalize category to "tv-film", got "${catB?.category}"`
    );
  });

  it('loadClientCatalog works and propagates aborts on Safari < 17.4 where AbortSignal.any is undefined (#22)', async () => {
    const originalAny = AbortSignal.any;
    const originalTimeout = AbortSignal.timeout;
    const originalFetch = globalThis.fetch;

    const fullXml = buildSampleRssFeedXml('Sleep With Me', [
      { guid: 'saf-1', title: 'Safari Compat Episode', audioUrl: 'https://cdn.example.test/saf-1.mp3' },
    ]);

    try {
      (AbortSignal as unknown as { any: unknown }).any = undefined;
      (AbortSignal as unknown as { timeout: unknown }).timeout = undefined;

      // 1) Normal load with parent AbortController succeeds
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = typeof input === 'string' ? input : input.toString();
        if (u.includes('full')) {
          return new Response(fullXml, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
        }
        return new Response(buildSampleRssFeedXml('Empty', []), { status: 200 });
      }) as typeof fetch;

      const controller = new AbortController();
      const catalog = await loadClientCatalog(
        { ...EMPTY_FEED_CONFIG, fullUrl: 'https://cdn.example.test/full.xml' },
        { signal: controller.signal, mappingOverride: null, forceRefresh: true }
      );
      assert.equal(catalog.episodes.length, 1);
      assert.equal(catalog.episodes[0].title, 'Safari Compat Episode');

      // 2) Aborting parent controller rejects cleanly even without AbortSignal.any
      const abortController = new AbortController();
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          const sig = init?.signal;
          if (sig?.aborted) {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
            return;
          }
          sig?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }) as typeof fetch;

      const pending = loadClientCatalog(
        { ...EMPTY_FEED_CONFIG, fullUrl: 'https://cdn.example.test/full.xml' },
        { signal: abortController.signal, mappingOverride: null, forceRefresh: true }
      );
      abortController.abort();
      await assert.rejects(pending, /abort/i);
    } finally {
      (AbortSignal as unknown as { any: unknown }).any = originalAny;
      (AbortSignal as unknown as { timeout: unknown }).timeout = originalTimeout;
      globalThis.fetch = originalFetch;
    }
  });

  it('offlineStorage rejects 0-byte & aborted downloads, memoizes OPFS .probe under concurrency, and clears orphan OPFS files (#28)', async () => {
    const mockEnv = createMockOpfsAndIdb();
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

    const ep1 = makeSampleEpisode({ id: 'off-ep-1' });
    const ep2 = makeSampleEpisode({ id: 'off-ep-2' });

    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        writable: true,
        value: { storage: { getDirectory: async () => mockEnv.rootDir } },
      });
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: mockEnv.mockIndexedDb,
      });
      // 1) 0-byte response must reject and persist nothing
      await assert.rejects(
        () =>
          saveOfflineAudioFromResponse({
            episode: ep1,
            cutKind: 'full',
            audioUrl: 'https://cdn.example.test/empty.mp3',
            durationSec: 600,
            response: new Response(new Uint8Array(0), {
              status: 200,
              headers: { 'content-type': 'audio/mpeg' },
            }),
          }),
        /empty|0|zero|byte/i,
        'saveOfflineAudioFromResponse must reject 0-byte audio downloads'
      );
      assert.equal(mockEnv.stores.get('meta')!.size, 0);

      // 2) Pre-aborted AbortSignal must reject cleanly
      const aborted = new AbortController();
      aborted.abort();
      await assert.rejects(
        () =>
          saveOfflineAudioFromResponse({
            episode: ep1,
            cutKind: 'full',
            audioUrl: 'https://cdn.example.test/aborted.mp3',
            durationSec: 600,
            response: new Response(new Uint8Array([1, 2, 3, 4]), {
              status: 200,
              headers: { 'content-type': 'audio/mpeg' },
            }),
            ...({ signal: aborted.signal } as Record<string, unknown>),
          }),
        /abort/i,
        'saveOfflineAudioFromResponse must honor AbortSignal and reject aborted downloads'
      );

      // 3) Two concurrent downloads memoize OPFS .probe (at most 1 probe call total across the process)
      const probesBefore = mockEnv.getProbeCallCount();
      await Promise.all([
        saveOfflineAudioFromResponse({
          episode: ep1,
          cutKind: 'full',
          audioUrl: 'https://cdn.example.test/a.mp3',
          durationSec: 600,
          response: new Response(new Uint8Array(1024).fill(7), {
            status: 200,
            headers: { 'content-type': 'audio/mpeg' },
          }),
        }),
        saveOfflineAudioFromResponse({
          episode: ep2,
          cutKind: 'full',
          audioUrl: 'https://cdn.example.test/b.mp3',
          durationSec: 600,
          response: new Response(new Uint8Array(1024).fill(9), {
            status: 200,
            headers: { 'content-type': 'audio/mpeg' },
          }),
        }),
      ]);
      const probesDelta = mockEnv.getProbeCallCount() - probesBefore;
      assert.ok(
        probesDelta <= 1,
        `OPFS .probe must be memoized across concurrent downloads (observed ${probesDelta} probe calls)`
      );

      // 4) clearAllOfflineAudio cleans up orphaned OPFS files not listed in IDB meta store
      mockEnv.files.set('orphan_deadbeef.audio', new Uint8Array([1, 2, 3]));
      await clearAllOfflineAudio();
      assert.equal(
        mockEnv.files.has('orphan_deadbeef.audio'),
        false,
        'clearAllOfflineAudio must remove orphaned OPFS files'
      );
      assert.equal(mockEnv.stores.get('meta')!.size, 0);
      assert.equal(mockEnv.stores.get('audio')!.size, 0);
    } finally {
      if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
      else delete (globalThis as Record<string, unknown>).navigator;
      if (prevIdb) Object.defineProperty(globalThis, 'indexedDB', prevIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
    }
  });

  it('usePodcastFeeds does not permanently poison manifest cache with null after a transient fetch failure (#29)', async () => {
    const prevFetch = globalThis.fetch;
    const sampleManifest = makeSampleManifest();
    let fetchCalls = 0;

    try {
      resetFeedsManifestCache();
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        if (fetchCalls === 1) {
          return new Response('Service Unavailable', { status: 503 });
        }
        if (fetchCalls === 2) {
          throw new TypeError('Simulated transient network failure');
        }
        return new Response(JSON.stringify(sampleManifest), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const first = await fetchFeedsManifest();
      assert.equal(first, null, 'HTTP 503 failure must return null');

      const second = await fetchFeedsManifest();
      assert.equal(second, null, 'Transient network error must return null');

      const third = await fetchFeedsManifest();
      assert.ok(third !== null, 'Retry after transient failure must succeed instead of staying sticky-null');
      assert.equal(third.entries.length, sampleManifest.entries.length);
      assert.equal(third.entries[0]?.slug, sampleManifest.entries[0]?.slug);
      assert.equal(fetchCalls, 3);

      // Subsequent call returns cached manifest without hitting fetch again
      const fourth = await fetchFeedsManifest();
      assert.equal(fourth?.entries[0]?.slug, sampleManifest.entries[0]?.slug);
      assert.equal(fetchCalls, 3);
    } finally {
      globalThis.fetch = prevFetch;
      resetFeedsManifestCache();
    }
  });

  it('startAppViewTransition guards overlapping transitions A/B so stale A completion does not clobber active B (#30)', async () => {
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');

    const rootDataset: Record<string, string | undefined> = {};
    const morphStyle = { viewTransitionName: '' };
    const morphEl = {
      dataset: { vtMorph: 'ep-1' },
      style: morphStyle,
      getBoundingClientRect: () => ({
        top: 100,
        bottom: 200,
        left: 0,
        right: 300,
        width: 300,
        height: 100,
      }),
    };

    const resolvers: Array<() => void> = [];
    const mockDocument = {
      documentElement: {
        dataset: rootDataset,
        clientWidth: 390,
        clientHeight: 844,
      },
      querySelectorAll: (sel: string) => (sel.includes('data-vt-morph') ? [morphEl] : []),
      startViewTransition(update: () => void) {
        update();
        let resolveFinished!: () => void;
        const finished = new Promise<void>((r) => {
          resolveFinished = r;
        });
        resolvers.push(resolveFinished);
        return {
          finished,
          ready: Promise.resolve(),
          updateCallbackDone: Promise.resolve(),
          skipTransition() {},
        };
      },
    };

    try {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        writable: true,
        value: mockDocument,
      });
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: {
          innerWidth: 390,
          innerHeight: 844,
          matchMedia: () => ({ matches: false }),
        },
      });
      startAppViewTransition(() => {}, { direction: 'tab-left', morphKey: 'ep-1' });
      assert.equal(rootDataset.vtDirection, 'tab-left');

      startAppViewTransition(() => {}, { direction: 'tab-right', morphKey: 'ep-1' });
      assert.equal(rootDataset.vtDirection, 'tab-right');
      assert.equal(resolvers.length, 2);

      // Stale Transition A finishes first
      resolvers[0]();
      await Promise.resolve();
      await Promise.resolve();

      assert.equal(
        rootDataset.vtDirection,
        'tab-right',
        'Completing stale Transition A must NOT clear active Transition B dataset.vtDirection'
      );

      // Active Transition B finishes
      resolvers[1]();
      await Promise.resolve();
      await Promise.resolve();

      assert.equal(
        rootDataset.vtDirection,
        undefined,
        'Completing latest Transition B must clean up dataset.vtDirection'
      );
    } finally {
      if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
      else delete (globalThis as Record<string, unknown>).document;
      if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
      else delete (globalThis as Record<string, unknown>).window;
    }
  });

  it('Unplayed filter avoids blank dead-end when all episodes in scope are listened (#34)', async () => {
    const noop = () => {};
    const category: SeriesCategorySummary = {
      id: 'tv-film',
      label: 'TV & Film Recaps',
      description: 'TV recaps',
      episodeCount: 2,
      storyCutCount: 2,
      seriesCount: 1,
    };

    const navHtml = renderToStaticMarkup(
      React.createElement(SeriesNavBar, {
        path: {
          categoryId: 'tv-film',
          seriesName: 'Star Trek',
          subSeriesName: null,
          seasonName: null,
          showAllEpisodes: false,
        },
        currentLevel: 'seasons',
        selectedCategory: category,
        selectedSeriesObj: null,
        selectedSubSeriesObj: null,
        backLabel: 'TV & Film Recaps',
        scopeEpisodeCount: 2,
        seasonCount: 1,
        allSeasonsExpanded: false,
        activeScopeListenStats: {
          total: 2,
          listenedCount: 2,
          inProgressCount: 0,
          isAllListened: true,
          hasActivity: true,
        },
        hideListened: true,
        sortMode: 'chronological',
        onBack: noop,
        onNavigate: noop,
        onToggleExpandAllSeasons: noop,
        onToggleHideListened: noop,
        onToggleSortMode: noop,
      })
    );

    const ep = makeSampleEpisode();
    const listHtml = renderToStaticMarkup(
      React.createElement(CatalogSeasonList, {
        seasonGroups: [
          {
            key: 'Season 1',
            label: 'Season 1',
            episodes: [ep],
            visibleEpisodes: [],
            latestTimestamp: ep.timestamp,
            listenStats: {
              total: 1,
              listenedCount: 1,
              inProgressCount: 0,
              isAllListened: true,
              hasActivity: true,
            },
          },
        ],
        expandedSeasons: new Set(['Season 1']),
        hideListened: true,
        activeEpisodeId: null,
        activeCutKind: 'full',
        isPlaying: false,
        progressMap: {},
        onToggleSeason: noop,
        onPlayCut: noop,
      })
    );

    const seriesDirSrc = await fs.readFile(
      path.join(REPO_ROOT, 'src', 'components', 'SeriesDirectory.tsx'),
      'utf8'
    );

    // Contract allows either:
    //  (a) keeping the "Unplayed" toggle visible in SeriesNavBar when hideListened=true & isAllListened=true, OR
    //  (b) auto-resetting hideListened in SeriesDirectory when activeScopeListenStats.isAllListened becomes true.
    const navKeepsUnplayed = /Unplayed/.test(navHtml);
    const directoryAutoResets =
      /isAllListened[\s\S]{0,180}setHideListened\s*\(\s*false\s*\)|hideListened\s*&&\s*!activeScopeListenStats\??\.isAllListened/m.test(
        seriesDirSrc
      );
    assert.ok(
      navKeepsUnplayed || directoryAutoResets,
      'SeriesNavBar must keep the "Unplayed" toggle visible when hideListened=true & isAllListened=true, or SeriesDirectory must auto-reset hideListened on isAllListened'
    );

    // Contract allows explicit empty-state CTA either in CatalogSeasonList or in SeriesDirectory wrapping it
    const seasonListHasEmptyState = listHtml.replace(/<[^>]+>/g, '').trim().length > 0;
    const directoryHasEmptyState =
      /hideListened[\s\S]{0,500}(?:setHideListened\s*\(\s*false\s*\)|show all|all (?:episodes )?listened|no unplayed)/i.test(
        seriesDirSrc
      );
    assert.ok(
      seasonListHasEmptyState || directoryHasEmptyState,
      `Neither CatalogSeasonList nor SeriesDirectory renders an explicit empty-state CTA when hideListened hides all episodes (listHtml=${listHtml})`
    );
  });

  it('routing.ts handles legacy aliases, malformed percent-encoding, and unknown params safely (#31)', () => {
    assert.equal(parseRouteFromLocation({ pathname: '/series', search: '' }).tab, 'series');
    assert.equal(parseRouteFromLocation({ pathname: '/in-progress', search: '' }).tab, 'continue');
    assert.equal(parseRouteFromLocation({ pathname: '/saved', search: '' }).tab, 'continue');
    assert.equal(parseRouteFromLocation({ pathname: '/offline', search: '' }).tab, 'downloads');
    assert.equal(parseRouteFromLocation({ pathname: '/feeds', search: '' }).tab, 'feeds');
    // Malformed percent encoding must not throw URIError
    const malformed = parseRouteFromLocation({ pathname: '/episode/%ZZ%E0%A4%A', search: '?foo=bar' });
    assert.equal(malformed.tab, 'home');
    assert.ok(typeof malformed.episodeLookupId === 'string');
  });

  it('built dist/sw.js bypasses Range, /api/*, /feeds/*, cross-origin, uses event.waitUntil on cache writes & serves offline navigation (#23)', async () => {
    await ensureBuiltArtifacts();
    const distDir = path.join(REPO_ROOT, 'dist');
    const swSource = await fs.readFile(path.join(distDir, 'sw.js'), 'utf8');

    const harness = createServiceWorkerHarness(swSource, {
      async fetchHandler(input) {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const u = new URL(rawUrl, 'https://swm.example.test');
        const rel = u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\//, '');
        const buf = await fs.readFile(path.join(distDir, rel));
        return new Response(buf, { status: 200 });
      },
    });

    await harness.dispatchInstall();
    await harness.dispatchActivate();

    // Bypass checks: Range, /api/*, /feeds/*, cross-origin, POST
    const bypassRequests = [
      new Request('https://swm.example.test/assets/audio.mp3', {
        headers: { Range: 'bytes=0-1024' },
      }),
      new Request('https://swm.example.test/api/mapping.json'),
      new Request('https://swm.example.test/feeds/manifest.json'),
      new Request('https://swm.example.test/feeds/star-trek.xml'),
      new Request('https://swm.example.test/feeds/plus/star-trek.xml?f=Tok123456'),
      new Request('https://feeds.supercast.com/feeds/Tok123456'),
      new Request('https://swm.example.test/api/mapping', { method: 'POST' }),
    ];

    for (const req of bypassRequests) {
      const res = await harness.dispatchFetch(req);
      assert.equal(
        res.responded,
        false,
        `Service worker must NOT intercept ${req.method} ${req.url} (Range=${req.headers.get('range')})`
      );
    }

    // SWR request (/icons/icon-192.png) must register background revalidation with event.waitUntil
    const swrFetch = await harness.dispatchFetch(
      new Request('https://swm.example.test/icons/icon-192.png')
    );
    assert.equal(swrFetch.responded, true);
    assert.equal(swrFetch.response?.status, 200);
    assert.ok(
      swrFetch.waitUntilPromises.length > 0,
      'SW stale-while-revalidate / cache write must register background promise with event.waitUntil()'
    );
    await swrFetch.awaitWaitUntil();

    // Offline navigation fallback serves cached shell
    harness.setFetchHandler(async () => {
      throw new TypeError('Offline network error');
    });
    const navRes = await harness.dispatchFetch(
      new Request('https://swm.example.test/catalog/tv-film'),
      { mode: 'navigate' }
    );
    assert.equal(navRes.responded, true);
    assert.equal(navRes.response?.status, 200);
    const navHtml = await navRes.response!.text();
    assert.match(navHtml, /<!doctype html>/i);
  });
});
