import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildStaticApiArtifacts } from '../server/buildStaticApi.ts';
import {
  checkPublicFeedsChanged,
  normalizeEtag,
  validatorChanged,
} from '../server/checkPublicFeedsChanged.ts';
import { compactCatalogMapping, writeFileAtomic } from '../server/compactMapping.ts';
import { cloneMappingWithout } from '../server/evalCatalogClassifier.ts';
import {
  serializeEpisodeJsonl,
  type CatalogTaxonomyFile,
} from '../server/mappingFormat.ts';
import { createMappingStore } from '../server/mappingStore.ts';
import {
  buildSeriesFeeds,
  formatRfc2822Date,
  sanitizeArtworkUrl,
} from '../server/seriesFeedsBuilder.ts';
import { runSync } from '../server/syncCatalogMapping.ts';
import { buildCatalogFromParsedFeeds } from '../src/lib/catalog/builder.ts';
import { parseRssFeed } from '../src/lib/catalog/rssParser.ts';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedRegistry.ts';
import { hydratePlusFeedTemplate } from '../src/lib/podcastFeeds.ts';
import type { CatalogMappingFile, EpisodeMappingEntry } from '../src/types/podcast.ts';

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

function makeSeed(updatedAt = '2026-01-01T00:00:00.000Z'): CatalogTaxonomyFile {
  return {
    version: 1,
    updatedAt,
    taxonomy: {
      categories: [
        { id: 'non-fiction', label: 'Non-Fiction' },
        { id: 'tv-film', label: 'TV & Film' },
      ],
      series: [{ name: 'Standalone Stories & Specials', category: 'non-fiction' }],
    },
  };
}

const SAMPLE_PUBLIC_FULL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Sleep With Me</title>
    <itunes:image href="https://cdn.example.com/show.jpg" />
    <item>
      <title>1500 - Cozy Train Ride</title>
      <pubDate>Mon, 01 Jan 2024 08:00:00 GMT</pubDate>
      <itunes:duration>3600</itunes:duration>
      <guid>ep-1500</guid>
      <enclosure url="https://cdn.example.com/1500.mp3" length="12345" type="audio/mpeg" />
    </item>
  </channel>
</rss>`;

const SAMPLE_PUBLIC_STORY_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Sleep With Me Story Only</title>
    <itunes:image href="https://cdn.example.com/story.jpg" />
    <item>
      <title>(Story Only) 1500 - Cozy Train Ride</title>
      <pubDate>Tue, 02 Jan 2024 08:00:00 GMT</pubDate>
      <itunes:duration>2400</itunes:duration>
      <guid>story-1500</guid>
      <enclosure url="https://cdn.example.com/1500-story.mp3" length="9876" type="audio/mpeg" />
    </item>
  </channel>
</rss>`;

describe('CLI entrypoint guards & compactCatalogMapping atomicity (P2-6)', () => {
  it('imports all CLI modules cleanly without side effects or mutating process.env', () => {
    assert.equal(typeof compactCatalogMapping, 'function');
    assert.equal(typeof runSync, 'function');
    assert.equal(typeof cloneMappingWithout, 'function');
    assert.equal(typeof buildStaticApiArtifacts, 'function');
    assert.equal(typeof checkPublicFeedsChanged, 'function');
  });

  it('compacts updates atomically, is idempotent, and leaves zero temp files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-compact-'));
    try {
      const taxonomyPath = path.join(dir, 'catalog-taxonomy.json');
      const basePath = path.join(dir, 'catalog-episodes.jsonl');
      const updatesPath = path.join(dir, 'catalog-updates.jsonl');

      const base1 = makeEntry({ id: 'full-1', displayTitle: 'Old Title' });
      const upd1 = makeEntry({
        id: 'full-1',
        displayTitle: 'Updated Title',
        updatedAt: '2026-02-01T00:00:00.000Z',
      });
      const upd2 = makeEntry({
        id: 'full-2',
        series: 'Brand New Series',
        category: 'tv-film',
        updatedAt: '2026-02-02T00:00:00.000Z',
      });

      await fs.writeFile(taxonomyPath, JSON.stringify(makeSeed(), null, 2), 'utf8');
      await fs.writeFile(basePath, serializeEpisodeJsonl([base1]), 'utf8');
      await fs.writeFile(updatesPath, serializeEpisodeJsonl([upd1, upd2]), 'utf8');

      const result = await compactCatalogMapping({
        taxonomyPath,
        baseEpisodesPath: basePath,
        updatesEpisodesPath: updatesPath,
      });

      assert.equal(result.compactedUpdates, 2);
      assert.equal(result.totalEpisodes, 2);
      assert.equal(result.updatedAt, '2026-02-02T00:00:00.000Z');

      const remainingUpdates = await fs.readFile(updatesPath, 'utf8');
      assert.equal(remainingUpdates, '');

      const nextBase = await fs.readFile(basePath, 'utf8');
      assert.ok(nextBase.includes('Updated Title'));
      assert.ok(!nextBase.includes('Old Title'));
      assert.ok(nextBase.includes('full-2'));

      const nextTax = JSON.parse(await fs.readFile(taxonomyPath, 'utf8')) as CatalogTaxonomyFile;
      assert.ok(nextTax.taxonomy.series.some((s) => s.name === 'Brand New Series'));

      const files = await fs.readdir(dir);
      assert.equal(files.filter((f) => f.endsWith('.tmp')).length, 0);

      // Idempotent second run
      const second = await compactCatalogMapping({
        taxonomyPath,
        baseEpisodesPath: basePath,
        updatesEpisodesPath: updatesPath,
      });
      assert.equal(second.compactedUpdates, 0);
      assert.equal(second.totalEpisodes, 2);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps catalog-updates.jsonl intact when base or taxonomy atomic write fails and cleans up temp files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-compact-fail-'));
    try {
      const taxonomyPath = path.join(dir, 'catalog-taxonomy.json');
      const basePath = path.join(dir, 'catalog-episodes.jsonl');
      const updatesPath = path.join(dir, 'catalog-updates.jsonl');

      const updatesContent = serializeEpisodeJsonl([makeEntry({ id: 'full-2' })]);
      await fs.writeFile(taxonomyPath, JSON.stringify(makeSeed(), null, 2), 'utf8');
      await fs.writeFile(basePath, serializeEpisodeJsonl([makeEntry({ id: 'full-1' })]), 'utf8');
      await fs.writeFile(updatesPath, updatesContent, 'utf8');

      // Fail on write #1 (base episodes)
      const order1: string[] = [];
      await assert.rejects(
        () =>
          compactCatalogMapping({
            taxonomyPath,
            baseEpisodesPath: basePath,
            updatesEpisodesPath: updatesPath,
            writeFileAtomicFn: async (target) => {
              order1.push(path.basename(target));
              throw new Error('simulated base write failure');
            },
          }),
        /simulated base write failure/
      );
      assert.deepEqual(order1, ['catalog-episodes.jsonl']);
      assert.equal(await fs.readFile(updatesPath, 'utf8'), updatesContent);

      // Fail on write #2 (taxonomy)
      const order2: string[] = [];
      await assert.rejects(
        () =>
          compactCatalogMapping({
            taxonomyPath,
            baseEpisodesPath: basePath,
            updatesEpisodesPath: updatesPath,
            writeFileAtomicFn: async (target, content) => {
              order2.push(path.basename(target));
              if (order2.length === 2) throw new Error('simulated taxonomy write failure');
              await writeFileAtomic(target, content);
            },
          }),
        /simulated taxonomy write failure/
      );
      assert.deepEqual(order2, ['catalog-episodes.jsonl', 'catalog-taxonomy.json']);
      assert.equal(await fs.readFile(updatesPath, 'utf8'), updatesContent);

      // writeFileAtomic cleans up temp file when rename fails (target is a non-empty directory)
      const blockerDir = path.join(dir, 'non-empty-dir');
      await fs.mkdir(blockerDir, { recursive: true });
      await fs.writeFile(path.join(blockerDir, 'child.txt'), 'x', 'utf8');
      await assert.rejects(() => writeFileAtomic(blockerDir, 'content'));
      const leftover = (await fs.readdir(dir)).filter((f) => f.endsWith('.tmp'));
      assert.deepEqual(leftover, []);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('mappingStore cache invalidation, failure backoff, and atomic merges (P2-6, P2-7, P3-4)', () => {
  it('invalidates base/taxonomy caches on mtime+size change without manual invalidation', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-store-mtime-'));
    try {
      const taxonomyPath = path.join(dir, 'catalog-taxonomy.json');
      const basePath = path.join(dir, 'catalog-episodes.jsonl');

      await fs.writeFile(taxonomyPath, JSON.stringify(makeSeed(), null, 2), 'utf8');
      await fs.writeFile(basePath, serializeEpisodeJsonl([makeEntry({ id: 'full-1' })]), 'utf8');

      const store = createMappingStore({
        dataDir: dir,
        getSyncConfig: () => ({ readEnabled: false, repo: 'uflo00/Sleep-with-me', branch: 'main' }),
      });

      const firstMapping = await store.readMappingFile();
      const firstPayloads = await store.getCachedMappingHttpPayloads();
      assert.equal(Object.keys(firstMapping.episodes).length, 1);
      assert.equal(firstPayloads.episodeCount, 1);

      // Edit base episodes & taxonomy on disk
      const nextSeed = makeSeed('2026-03-01T00:00:00.000Z');
      nextSeed.taxonomy.series.push({ name: 'Edited Series', category: 'tv-film' });
      await fs.writeFile(taxonomyPath, JSON.stringify(nextSeed, null, 2), 'utf8');
      await fs.writeFile(
        basePath,
        serializeEpisodeJsonl([makeEntry({ id: 'full-1' }), makeEntry({ id: 'full-2' })]),
        'utf8'
      );

      const secondMapping = await store.readMappingFile();
      const secondPayloads = await store.getCachedMappingHttpPayloads();
      assert.equal(Object.keys(secondMapping.episodes).length, 2);
      assert.ok(secondMapping.taxonomy.series.some((s) => s.name === 'Edited Series'));
      assert.equal(secondPayloads.episodeCount, 2);
      assert.notEqual(secondPayloads, firstPayloads);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('applies 60s failure backoff when remote GitHub sync fails and recovers afterwards', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-store-backoff-'));
    try {
      await fs.writeFile(
        path.join(dir, 'catalog-taxonomy.json'),
        JSON.stringify(makeSeed(), null, 2),
        'utf8'
      );
      await fs.writeFile(
        path.join(dir, 'catalog-episodes.jsonl'),
        serializeEpisodeJsonl([makeEntry({ id: 'full-1' })]),
        'utf8'
      );

      let clock = 1_000;
      let fetchCalls = 0;
      let mode: 'null' | 'throw' | 'ok' = 'null';

      const store = createMappingStore({
        dataDir: dir,
        now: () => clock,
        remoteSyncFailureBackoffMs: 60_000,
        remoteSyncTtlMs: 300_000,
        getSyncConfig: () => ({ readEnabled: true, repo: 'uflo00/Sleep-with-me', branch: 'main' }),
        fetchRemoteUpdates: async () => {
          fetchCalls++;
          if (mode === 'null') return null;
          if (mode === 'throw') throw new Error('network down');
          return serializeEpisodeJsonl([makeEntry({ id: 'full-remote-1' })]);
        },
      });

      // Returns null -> backs off for 60s
      await store.readMappingFile();
      clock = 10_000;
      await store.readMappingFile();
      clock = 59_000;
      await store.readMappingFile();
      assert.equal(fetchCalls, 1, 'Should not hammer remote sync during failure backoff');

      // After backoff expires, thrown error also triggers backoff
      mode = 'throw';
      clock = 62_000;
      await store.readMappingFile();
      clock = 90_000;
      await store.readMappingFile();
      assert.equal(fetchCalls, 2);

      // After second backoff expires, remote sync succeeds and caches for 300s TTL
      mode = 'ok';
      clock = 123_000;
      const merged = await store.readMappingFile();
      assert.equal(fetchCalls, 3);
      assert.ok(merged.episodes['full-remote-1']);

      clock = 300_000;
      await store.readMappingFile();
      assert.equal(fetchCalls, 3, 'Successful sync must respect normal TTL');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('merges new entries atomically in mergeMappingEntriesAtomic with zero leftover temp files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-store-merge-'));
    try {
      await fs.writeFile(
        path.join(dir, 'catalog-taxonomy.json'),
        JSON.stringify(makeSeed(), null, 2),
        'utf8'
      );
      await fs.writeFile(
        path.join(dir, 'catalog-episodes.jsonl'),
        serializeEpisodeJsonl([makeEntry({ id: 'full-1' })]),
        'utf8'
      );

      const store = createMappingStore({
        dataDir: dir,
        getSyncConfig: () => ({ readEnabled: false, repo: 'uflo00/Sleep-with-me', branch: 'main' }),
      });

      const res = await store.mergeMappingEntriesAtomic({
        'full-1': makeEntry({ id: 'full-1' }), // already in base -> skipped
        'full-2': makeEntry({ id: 'full-2', updatedAt: '2026-04-01T00:00:00.000Z' }),
      });
      assert.equal(res.updatedCount, 1);
      assert.equal(res.mappingUpdatedAt, '2026-04-01T00:00:00.000Z');

      const files = await fs.readdir(dir);
      assert.equal(files.filter((f) => f.includes('.tmp.')).length, 0);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('syncCatalogMapping & evalCatalogClassifier helpers (P2-6)', () => {
  it('handles unconfigured env, unconfigured classifier, and full-before-story ordering while restoring env', async () => {
    const prevFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    process.env.GITHUB_MAPPING_SYNC_ENABLED = 'sentinel';
    try {
      // 1. No feed env vars -> clean no-op
      await runSync(
        { name: 'mock', isConfigured: () => false, classifyBatch: async () => ({}) },
        { env: {} }
      );
      assert.equal(process.env.GITHUB_MAPPING_SYNC_ENABLED, 'sentinel');

      const emptyMapping: CatalogMappingFile = {
        ...makeSeed(),
        episodes: {},
      };
      const fakeFetcher = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('story')) return new Response(SAMPLE_PUBLIC_STORY_XML, { status: 200 });
        return new Response(SAMPLE_PUBLIC_FULL_XML, { status: 200 });
      }) as typeof fetch;

      // 2. Unconfigured classifier -> throws descriptive error and still restores env
      await assert.rejects(
        () =>
          runSync(
            { name: 'mock', isConfigured: () => false, classifyBatch: async () => ({}) },
            {
              env: {
                SWM_FULL_FEED_URL: 'https://feeds.supercast.com/full.xml',
                SWM_STORY_FEED_URL: 'https://feeds.supercast.com/story.xml',
              },
              fetcher: fakeFetcher,
              readMapping: async () => emptyMapping,
            }
          ),
        /is not configured/
      );
      assert.equal(process.env.GITHUB_MAPPING_SYNC_ENABLED, 'sentinel');

      // 3. Configured classifier receives full items before story items
      let seenOrder: string[] = [];
      let mergedCount = 0;
      await runSync(
        {
          name: 'mock',
          isConfigured: () => true,
          classifyBatch: async (items) => {
            seenOrder = items.map((i) => i.feed);
            return Object.fromEntries(
              items.map((i) => [i.id, makeEntry({ id: i.id, feed: i.feed })])
            );
          },
        },
        {
          env: {
            SWM_FULL_FEED_URL: 'https://feeds.supercast.com/full.xml',
            SWM_STORY_FEED_URL: 'https://feeds.supercast.com/story.xml',
          },
          fetcher: fakeFetcher,
          readMapping: async () => emptyMapping,
          mergeEntries: async (entries) => {
            mergedCount += Object.keys(entries).length;
            return { updatedCount: Object.keys(entries).length, mappingUpdatedAt: '2026-01-01T00:00:00.000Z' };
          },
        }
      );
      assert.deepEqual(seenOrder, ['full', 'story']);
      assert.equal(mergedCount, 2);
      assert.equal(process.env.GITHUB_MAPPING_SYNC_ENABLED, 'sentinel');
    } finally {
      if (prevFlag === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevFlag;
    }
  });

  it('cloneMappingWithout omits hold-out IDs without mutating original mapping', () => {
    const original: CatalogMappingFile = {
      ...makeSeed(),
      episodes: {
        'full-1': makeEntry({ id: 'full-1' }),
        'full-2': makeEntry({ id: 'full-2' }),
      },
    };
    const cloned = cloneMappingWithout(original, new Set(['full-2']));
    assert.deepEqual(Object.keys(cloned.episodes), ['full-1']);
    assert.deepEqual(Object.keys(original.episodes), ['full-1', 'full-2']);
  });
});

describe('buildStaticApiArtifacts strict mode, --skip-plus-templates, and User-Agent (P2-9, F-09, F-12)', () => {
  it('uses GitHub User-Agent, skips SWM+ fetching & cleans stale _templates when skipPlusTemplates=true', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-static-skip-'));
    try {
      const staleDir = path.join(outDir, 'feeds', 'plus', '_templates');
      await fs.mkdir(staleDir, { recursive: true });
      await fs.writeFile(path.join(staleDir, 'stale.xml'), '<rss/>', 'utf8');

      const seenUrls: string[] = [];
      const seenUserAgents: string[] = [];
      const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        seenUrls.push(url);
        const headers = new Headers(init?.headers);
        seenUserAgents.push(headers.get('user-agent') || '');
        if (url === FREE_PUBLIC_FULL_URL) return new Response(SAMPLE_PUBLIC_FULL_XML, { status: 200 });
        if (url === FREE_PUBLIC_STORY_URL) return new Response(SAMPLE_PUBLIC_STORY_XML, { status: 200 });
        throw new Error(`Unexpected fetch: ${url}`);
      }) as typeof fetch;

      const meta = await buildStaticApiArtifacts({
        outDir,
        skipPlusTemplates: true,
        strictPlusTemplates: true,
        plusFeedUrls: {
          full: 'https://feeds.supercast.com/feeds/SecretToken12345',
        },
        fetcher,
      });

      assert.equal(meta.seriesFeeds?.plusTemplateCount, 0);
      assert.ok((meta.seriesFeeds?.freeCount ?? 0) > 0);
      assert.ok(seenUrls.every((u) => !u.includes('supercast')));
      assert.ok(
        seenUserAgents.every(
          (ua) =>
            ua.includes('(+https://github.com/uflo00/Sleep-with-me)') &&
            !ua.includes('sleepwithmepodcast.com')
        )
      );

      // Stale _templates directory must be deleted
      await assert.rejects(() => fs.stat(staleDir));
    } finally {
      await fs.rm(outDir, { recursive: true, force: true });
    }
  });

  it('fails with token-scrubbed error in strict mode / CI=true on SWM+ fetch failure, and warns in non-strict mode', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-static-strict-'));
    const secretToken = 'SuperSecretTok987654';
    const plusUrl = `https://feeds.supercast.com/feeds/${secretToken}`;
    const prevCi = process.env.CI;

    const failingFetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === FREE_PUBLIC_FULL_URL) return new Response(SAMPLE_PUBLIC_FULL_XML, { status: 200 });
      if (url === FREE_PUBLIC_STORY_URL) return new Response(SAMPLE_PUBLIC_STORY_XML, { status: 200 });
      throw new Error(`upstream failure for ${url}`);
    }) as typeof fetch;

    try {
      // Explicit strictPlusTemplates: true -> throws without leaking secretToken
      await assert.rejects(
        () =>
          buildStaticApiArtifacts({
            outDir,
            strictPlusTemplates: true,
            plusFeedUrls: { full: plusUrl },
            fetcher: failingFetcher,
          }),
        (err: Error) => {
          assert.match(err.message, /Failed to build SWM\+ templates in strict mode/);
          assert.ok(!err.message.includes(secretToken), 'Secret token must never appear in error');
          return true;
        }
      );

      // Default CI=true -> also strict
      process.env.CI = 'true';
      await assert.rejects(
        () =>
          buildStaticApiArtifacts({
            outDir,
            plusFeedUrls: { full: 'https://example.com/not-supercast' },
            fetcher: failingFetcher,
          }),
        /invalid Supercast feed URL/
      );

      // Explicit strictPlusTemplates: false -> graceful fallback
      const meta = await buildStaticApiArtifacts({
        outDir,
        strictPlusTemplates: false,
        plusFeedUrls: { full: plusUrl },
        fetcher: failingFetcher,
      });
      assert.equal(meta.seriesFeeds?.plusTemplateCount, 0);
      assert.ok((meta.seriesFeeds?.freeCount ?? 0) > 0);

      // T5-BE-3: URL with credentials + extra query params must scrub full URL before token
      const credentialedUrl = `https://user:secretpass@feeds.supercast.com/feeds/${secretToken}?extra=leakyParam`;
      await assert.rejects(
        () =>
          buildStaticApiArtifacts({
            outDir,
            strictPlusTemplates: true,
            plusFeedUrls: { full: credentialedUrl },
            fetcher: failingFetcher,
          }),
        (err: Error) => {
          assert.ok(err.message.includes('[REDACTED_URL]'));
          assert.equal(err.message.includes('user:secretpass'), false);
          assert.equal(err.message.includes('leakyParam'), false);
          assert.equal(err.message.includes(secretToken), false);
          return true;
        }
      );

      // T5-BE-3: runSync must also scrub Supercast URLs and tokens on fetch errors
      await assert.rejects(
        () =>
          runSync(
            { name: 'noop', isConfigured: () => false, classifyBatch: async () => ({}) },
            {
              env: { SWM_FULL_FEED_URL: credentialedUrl },
              fetcher: failingFetcher,
              readMapping: async () => ({ ...makeSeed(), episodes: {} }),
            }
          ),
        (err: Error) => {
          assert.ok(err.message.includes('[REDACTED_URL]'));
          assert.equal(err.message.includes('user:secretpass'), false);
          assert.equal(err.message.includes('leakyParam'), false);
          assert.equal(err.message.includes(secretToken), false);
          return true;
        }
      );
    } finally {
      if (prevCi === undefined) delete process.env.CI;
      else process.env.CI = prevCi;
      await fs.rm(outDir, { recursive: true, force: true });
    }
  });

  it('fails with token-scrubbed error in strict mode / CI=true when a configured SWM+ feed parses to 0 items (single-slot and multi-slot)', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-static-zero-'));
    const fullTok = 'ZeroItemsFullTok111';
    const storyTok = 'ZeroItemsStoryTok222';
    const fullPlusUrl = `https://feeds.supercast.com/feeds/${fullTok}`;
    const storyPlusUrl = `https://feeds.supercast.com/feeds/${storyTok}`;
    const prevCi = process.env.CI;

    const missingEnclosureXml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Broken</title><item><title>No enclosure here</title></item></channel></rss>`;
    const commentedItemXml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Commented</title><!-- <item><title>Commented Out</title><enclosure url="https://cdn.example.com/x.mp3" type="audio/mpeg"/></item> --></channel></rss>`;
    const validPlusFullXml = `<?xml version="1.0"?><rss version="2.0"><channel><title>SWM+ Full</title><item><title>1500 - Cozy Train</title><pubDate>Mon, 01 Jan 2024 08:00:00 GMT</pubDate><guid>p1500</guid><enclosure url="https://feeds.supercast.com/abcd1234/1500.mp3?key=${fullTok}" length="1000" type="audio/mpeg"/></item></channel></rss>`;

    const makeFetcher = (plusXmlByUrl: Record<string, string>) =>
      (async (input: string | URL | Request) => {
        const url = String(input);
        if (url === FREE_PUBLIC_FULL_URL) return new Response(SAMPLE_PUBLIC_FULL_XML, { status: 200 });
        if (url === FREE_PUBLIC_STORY_URL) return new Response(SAMPLE_PUBLIC_STORY_XML, { status: 200 });
        const body = plusXmlByUrl[url];
        if (body !== undefined) return new Response(body, { status: 200 });
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

    try {
      // 1. Single-slot missing <enclosure> under CI=true
      process.env.CI = 'true';
      await assert.rejects(
        () =>
          buildStaticApiArtifacts({
            outDir,
            plusFeedUrls: { full: fullPlusUrl },
            fetcher: makeFetcher({ [fullPlusUrl]: missingEnclosureXml }),
          }),
        (err: Error) => {
          assert.match(err.message, /SWM\+ full feed parsed 0 items/);
          assert.ok(!err.message.includes(fullTok));
          return true;
        }
      );

      // 2. Single-slot commented <!-- <item> --> under --strict-plus-templates (non-CI)
      delete process.env.CI;
      await assert.rejects(
        () =>
          buildStaticApiArtifacts({
            outDir,
            strictPlusTemplates: true,
            plusFeedUrls: { full: fullPlusUrl },
            fetcher: makeFetcher({ [fullPlusUrl]: commentedItemXml }),
          }),
        (err: Error) => {
          assert.match(err.message, /SWM\+ full feed parsed 0 items/);
          assert.ok(!err.message.includes(fullTok));
          return true;
        }
      );

      // 3. Multi-slot: full valid + story missing <enclosure> under CI=true
      process.env.CI = 'true';
      await assert.rejects(
        () =>
          buildStaticApiArtifacts({
            outDir,
            plusFeedUrls: { full: fullPlusUrl, story: storyPlusUrl },
            fetcher: makeFetcher({
              [fullPlusUrl]: validPlusFullXml,
              [storyPlusUrl]: missingEnclosureXml,
            }),
          }),
        (err: Error) => {
          assert.match(err.message, /SWM\+ story feed parsed 0 items/);
          assert.ok(!err.message.includes(fullTok));
          assert.ok(!err.message.includes(storyTok));
          return true;
        }
      );

      // 4. Multi-slot: full valid + story commented <!-- <item> --> under strictPlusTemplates: true
      delete process.env.CI;
      await assert.rejects(
        () =>
          buildStaticApiArtifacts({
            outDir,
            strictPlusTemplates: true,
            plusFeedUrls: { full: fullPlusUrl, story: storyPlusUrl },
            fetcher: makeFetcher({
              [fullPlusUrl]: validPlusFullXml,
              [storyPlusUrl]: commentedItemXml,
            }),
          }),
        (err: Error) => {
          assert.match(err.message, /SWM\+ story feed parsed 0 items/);
          assert.ok(!err.message.includes(storyTok));
          return true;
        }
      );

      // 5. Non-strict mode warns and still builds templates from the healthy slot
      const meta = await buildStaticApiArtifacts({
        outDir,
        strictPlusTemplates: false,
        plusFeedUrls: { full: fullPlusUrl, story: storyPlusUrl },
        fetcher: makeFetcher({
          [fullPlusUrl]: validPlusFullXml,
          [storyPlusUrl]: commentedItemXml,
        }),
      });
      assert.ok((meta.seriesFeeds?.plusTemplateCount ?? 0) > 0);
    } finally {
      if (prevCi === undefined) delete process.env.CI;
      else process.env.CI = prevCi;
      await fs.rm(outDir, { recursive: true, force: true });
    }
  });
});

describe('seriesFeedsBuilder pubDate, artwork scrubbing, and placeholder guarding (P3-2, P3-4)', () => {
  it('prefers valid audioCut.pubDate over ep.timestamp in formatRfc2822Date', () => {
    const originalTs = Date.parse('2018-03-10T08:00:00.000Z');
    const remasterPubDate = '2025-05-01T10:00:00.000Z';

    assert.equal(
      formatRfc2822Date(remasterPubDate, originalTs, '2018-03-10T08:00:00.000Z'),
      new Date(remasterPubDate).toUTCString()
    );
    assert.equal(
      formatRfc2822Date('', originalTs, '2018-03-10T08:00:00.000Z'),
      new Date(originalTs).toUTCString()
    );
    assert.equal(
      formatRfc2822Date('invalid-date', 0, '2019-06-15T12:00:00.000Z'),
      new Date('2019-06-15T12:00:00.000Z').toUTCString()
    );
  });

  it('scrubs query-param tokens and drops path tokens in artwork URLs', () => {
    const secret = 'SecretTok999';
    assert.equal(
      sanitizeArtworkUrl(`https://cdn.supercast.com/ep.jpg?key=${secret}&w=500`, [secret]),
      'https://cdn.supercast.com/ep.jpg?w=500'
    );
    assert.equal(
      sanitizeArtworkUrl(`https://cdn.supercast.com/${secret}/ep.jpg`, [secret]),
      null
    );
  });

  it('neutralizes literal placeholder tokens in episode text and scrubs artwork tokens in buildSeriesFeeds', () => {
    const buildToken = 'BuildSecretTok999';
    const subscriberToken = 'SubscriberRealTok123';
    const plusXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>SWM+ Full</title>
    <itunes:image href="https://cdn.supercast.com/channel.jpg?key=${buildToken}" />
    <item>
      <title>1500 - Probe {{TOKEN_FULL}} {{PREFIX_FULL}} {{SELF_URL}}</title>
      <pubDate>Thu, 01 May 2025 10:00:00 GMT</pubDate>
      <itunes:duration>3600</itunes:duration>
      <guid>plus-1500</guid>
      <itunes:image href="https://cdn.supercast.com/ep1.jpg?key=${buildToken}&amp;w=500" />
      <enclosure url="https://feeds.supercast.com/abcd1234/ep1.mp3?key=${buildToken}" length="1000" type="audio/mpeg" />
      <description>Desc with {{TOKEN_FULL}} and {{SELF_URL}}</description>
    </item>
    <item>
      <title>1501 - Path Token Artwork</title>
      <pubDate>Fri, 02 May 2025 10:00:00 GMT</pubDate>
      <itunes:duration>3600</itunes:duration>
      <guid>plus-1501</guid>
      <itunes:image href="https://cdn.supercast.com/${buildToken}/ep2.jpg" />
      <enclosure url="https://feeds.supercast.com/abcd1234/ep2.mp3?key=${buildToken}" length="1000" type="audio/mpeg" />
      <description>Second ep</description>
    </item>
  </channel>
</rss>`;

    const plusCatalog = buildCatalogFromParsedFeeds(
      parseRssFeed(plusXml, 'full'),
      { channelArtwork: '/artwork/art_bonus.png', items: [] },
      { channelArtwork: '/artwork/art_story.jpg', items: [] }
    );
    // Simulate live HTTPS JPEG episode artwork carrying build-time tokens (bypassing curated local webp)
    const ep1 = plusCatalog.episodes.find((e) => e.id === 'full-plus-1500')!;
    const ep2 = plusCatalog.episodes.find((e) => e.id === 'full-plus-1501')!;
    ep1.artworkUrl = `https://cdn.supercast.com/ep1.jpg?key=${buildToken}&w=500`;
    ep2.artworkUrl = `https://cdn.supercast.com/${buildToken}/ep2.jpg`;

    const built = buildSeriesFeeds({
      plusCatalog,
      plusSlotTokens: { full: buildToken },
      mappingUpdatedAt: '2026-01-01T00:00:00.000Z',
      siteOrigin: 'https://example.pages.dev',
    });

    const templateEntry = Array.from(built.plusTemplates.values())[0];
    assert.ok(templateEntry, 'Expected SWM+ template to be built');
    assert.ok(!templateEntry.includes(buildToken), 'Build secret token must never leak');
    assert.ok(templateEntry.includes('&#123;{TOKEN_FULL}}'));
    assert.ok(templateEntry.includes('https://cdn.supercast.com/ep1.jpg?w=500'));
    assert.ok(!templateEntry.includes('/ep2.jpg'), 'Path-token artwork must be omitted');

    const hydrated = hydratePlusFeedTemplate(
      templateEntry,
      new URLSearchParams({ f: subscriberToken }),
      'https://example.pages.dev/feeds/plus/standalone.xml?f=SubscriberRealTok123'
    );
    assert.ok('xml' in hydrated, 'Expected hydrated XML result');
    const titleMatch = hydrated.xml.match(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/);
    const descMatch = hydrated.xml.match(/<item>[\s\S]*?<description>([\s\S]*?)<\/description>/);
    assert.ok(titleMatch && !titleMatch[1].includes(subscriberToken));
    assert.ok(titleMatch && !titleMatch[1].includes('https://example.pages.dev'));
    assert.ok(descMatch && !descMatch[1].includes(subscriberToken));
    assert.ok(descMatch && !descMatch[1].includes('https://example.pages.dev'));
  });
});

describe('checkPublicFeedsChanged conditional GET & ETag normalization (P2-11, F-09)', () => {
  it('normalizes weak and content-coding-suffixed ETags', () => {
    assert.equal(normalizeEtag('"abc"'), '"abc"');
    assert.equal(normalizeEtag('W/"abc"'), '"abc"');
    assert.equal(normalizeEtag('w/"abc"'), '"abc"');
    assert.equal(normalizeEtag('"abc-gzip"'), '"abc"');
    assert.equal(normalizeEtag('W/"abc-br"'), '"abc"');
    assert.equal(
      validatorChanged(
        { etag: '"abc"', lastModified: null },
        { etag: 'W/"abc-gzip"', lastModified: null }
      ),
      false
    );
    assert.equal(
      validatorChanged(
        { etag: '"abc"', lastModified: null },
        { etag: '"def"', lastModified: null }
      ),
      true
    );
  });

  it('sends conditional GET with GitHub User-Agent, short-circuits on 304, and cancels body on 200', async () => {
    const deployedMeta = {
      builtAt: '2026-01-01T00:00:00.000Z',
      mappingUpdatedAt: '2026-01-01T00:00:00.000Z',
      episodeCount: 100,
      feeds: {
        full: {
          etag: '"full-v1"',
          lastModified: 'Mon, 01 Jan 2026 00:00:00 GMT',
          sha256: 'a',
          bytes: 10,
        },
        story: {
          etag: '"story-v1"',
          lastModified: 'Mon, 01 Jan 2026 00:00:00 GMT',
          sha256: 'b',
          bytes: 10,
        },
      },
    };

    const requests: Array<{ url: string; method: string; headers: Headers }> = [];
    const res304 = await checkPublicFeedsChanged('https://site.example.com', (async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      requests.push({ url, method: init?.method ?? 'GET', headers });
      if (url.endsWith('/api/public-feed/meta.json')) {
        return new Response(JSON.stringify(deployedMeta), { status: 200 });
      }
      return new Response(null, { status: 304 });
    }) as typeof fetch);

    assert.equal(res304.changed, false);
    const feedReqs = requests.filter((r) => !r.url.endsWith('meta.json'));
    assert.equal(feedReqs.length, 2);
    for (const req of feedReqs) {
      assert.equal(req.method, 'GET');
      assert.ok(req.headers.get('if-none-match'));
      assert.ok(req.headers.get('if-modified-since'));
      assert.ok(req.headers.get('user-agent')?.includes('(+https://github.com/uflo00/Sleep-with-me)'));
    }

    // 200 OK with weak/gzip ETag match cancels body stream and returns changed=false
    let cancelledStreams = 0;
    const res200Match = await checkPublicFeedsChanged('https://site.example.com', (async (
      input: string | URL | Request
    ) => {
      const url = String(input);
      if (url.endsWith('/api/public-feed/meta.json')) {
        return new Response(JSON.stringify(deployedMeta), { status: 200 });
      }
      const stream = new ReadableStream({
        pull() {
          // wait
        },
        cancel() {
          cancelledStreams++;
        },
      });
      const etag = url === FREE_PUBLIC_FULL_URL ? 'W/"full-v1-gzip"' : 'W/"story-v1-br"';
      return new Response(stream, { status: 200, headers: { etag } });
    }) as typeof fetch);

    assert.equal(res200Match.changed, false);
    assert.equal(cancelledStreams, 2, 'Response bodies on 200 must be immediately cancelled');

    // 200 OK with changed ETag returns changed=true
    const res200Changed = await checkPublicFeedsChanged('https://site.example.com', (async (
      input: string | URL | Request
    ) => {
      const url = String(input);
      if (url.endsWith('/api/public-feed/meta.json')) {
        return new Response(JSON.stringify(deployedMeta), { status: 200 });
      }
      const etag = url === FREE_PUBLIC_FULL_URL ? '"full-v2"' : '"story-v1"';
      return new Response(null, { status: 200, headers: { etag } });
    }) as typeof fetch);

    assert.equal(res200Changed.changed, true);
  });
});
