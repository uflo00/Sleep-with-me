import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import express from 'express';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { buildStaticApiArtifacts } from '../../server/buildStaticApi.ts';
import { parseClassifierResponse } from '../../server/geminiClassifier.ts';
import {
  createPublicFeedProxy,
  PUBLIC_FEED_COLD_FAILURE_THRESHOLD,
} from '../../server/publicFeedProxy.ts';
import { runSync } from '../../server/syncCatalogMapping.ts';
import { useBedtimePlayer } from '../../src/hooks/useBedtimePlayer.ts';
import { buildCatalogFromParsedFeeds } from '../../src/lib/catalog/builder.ts';
import { loadClientCatalog } from '../../src/lib/catalog/client.ts';
import { LOCAL_ARTWORK, parseRssFeed, type ParsedFeed } from '../../src/lib/catalog/rssParser.ts';
import { readCachedCatalog, writeCachedCatalog } from '../../src/lib/catalogCache.ts';
import { getFeedSignature, type FeedConfig } from '../../src/lib/feedConfig.ts';
import {
  FREE_PUBLIC_FULL_URL,
  FREE_PUBLIC_STORY_URL,
} from '../../src/lib/feedRegistry.ts';
import {
  resetOfflineStorageForTests,
  saveOfflineAudioFromResponse,
} from '../../src/lib/offlineStorage.ts';
import {
  buildUrlForState,
  parseRouteFromLocation,
  resolveSeriesPathFromSegments,
} from '../../src/lib/routing.ts';
import type {
  CatalogMappingFile,
  CatalogResponse,
  OfflineDownloadMeta,
  UnmappedFeedItem,
} from '../../src/types/podcast.ts';
import {
  buildSamplePlusTemplateXml,
  buildSampleRssFeedXml,
  extractWorkflowSmokeScript,
  makeSampleEpisode,
  makeSampleManifest,
  rawHttpRequest,
  REPO_ROOT,
  runCommand,
  sanitizeEnv,
  startFixtureHttpServer,
  startProductionServer,
} from './helpers/e2eHarness.ts';

function emptyFeed(kind: 'full' | 'bonus' | 'story' | 'all_night'): ParsedFeed {
  return { channelArtwork: LOCAL_ARTWORK[kind], items: [] };
}

function createInMemoryIndexedDb(): {
  idb: IDBFactory;
  stores: Map<string, Map<string, unknown>>;
} {
  const stores = new Map<string, Map<string, unknown>>();

  function ensureStore(name: string): Map<string, unknown> {
    let s = stores.get(name);
    if (!s) {
      s = new Map<string, unknown>();
      stores.set(name, s);
    }
    return s;
  }

  function makeReq<T>(runner: () => T): IDBRequest<T> {
    const req: Record<string, unknown> = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = runner();
        (req.onsuccess as ((ev: unknown) => void) | null)?.({ target: req });
      } catch (err) {
        req.error = err;
        (req.onerror as ((ev: unknown) => void) | null)?.({ target: req });
      }
    });
    return req as unknown as IDBRequest<T>;
  }

  const db = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string) => {
      ensureStore(name);
      return {};
    },
    transaction: (storeNames: string | string[]) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const tx: Record<string, unknown> = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore: (name: string) => {
          const map = ensureStore(name);
          return {
            get: (key: string) => makeReq(() => map.get(key)),
            put: (value: unknown, key?: string) =>
              makeReq(() => {
                const k = key ?? String((value as { key?: string })?.key ?? '');
                map.set(k, structuredClone(value));
                return k;
              }),
            delete: (key: string) =>
              makeReq(() => {
                map.delete(key);
                return undefined;
              }),
            clear: () =>
              makeReq(() => {
                map.clear();
                return undefined;
              }),
            getAll: () => makeReq(() => Array.from(map.values()).map((v) => structuredClone(v))),
            getAllKeys: () => makeReq(() => Array.from(map.keys())),
          };
        },
      };
      for (const n of names) ensureStore(n);
      queueMicrotask(() => {
        queueMicrotask(() => {
          (tx.oncomplete as ((ev: unknown) => void) | null)?.({ target: tx });
        });
      });
      return tx;
    },
  };

  const idb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: db,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        (req.onupgradeneeded as ((ev: unknown) => void) | null)?.({ target: req });
        (req.onsuccess as ((ev: unknown) => void) | null)?.({ target: req });
      });
      return req;
    },
  } as unknown as IDBFactory;

  return { idb, stores };
}

describe('Tier 5 — Adversarial Regression Suite (M6 Phase 2)', () => {
  it('T5-BE-1: blocks dot-segment escapes from /feeds/plus/* and case-insensitive /API & /FEEDS/*.XML SPA leaks', async () => {
    const plusTemplate = buildSamplePlusTemplateXml({
      hash: 't5be1hash',
      prefixes: { full: 'prefFull1', bonus: 'prefBonus1', story: 'prefStory1' },
    });
    const freeFeedXml = buildSampleRssFeedXml('Star Trek (Free)', [
      { guid: 'st-1', title: 'Star Trek Ep 1', audioUrl: 'https://cdn.example.test/st1.mp3' },
    ]);

    const srv = await startProductionServer({
      extraDistFiles: {
        'feeds/manifest.json': JSON.stringify(makeSampleManifest()),
        'feeds/star-trek.xml': freeFeedXml,
        'feeds/plus/_templates/star-trek.xml': plusTemplate,
      },
    });

    try {
      const plusEscapePaths = [
        '/feeds/plus/%2e%2e/star-trek.xml?f=SubscriberTok123',
        '/feeds/plus/%2e%2e/manifest.json?f=SubscriberTok123',
        '/feeds/plus/%2e%2e/%2e%2e/index.html?f=SubscriberTok123',
        '/feeds/plus/%2e%2e/_templates/star-trek.xml?f=SubscriberTok123',
        '/FEEDS/PLUS/%2e%2e/star-trek.xml?f=SubscriberTok123',
      ];

      for (const reqPath of plusEscapePaths) {
        const res = await rawHttpRequest(srv.port, { path: reqPath });
        assert.equal(res.status, 404, `Expected 404 for ${reqPath}, got ${res.status}`);
        assert.match(
          String(res.headers['content-type'] ?? ''),
          /^text\/plain/i,
          `Expected text/plain for ${reqPath}`
        );
        assert.equal(
          res.headers['cache-control'],
          'no-store',
          `Expected Cache-Control: no-store for ${reqPath}, got ${String(res.headers['cache-control'])}`
        );
        assert.equal(
          res.headers['x-robots-tag'],
          'noindex, nofollow',
          `Expected X-Robots-Tag: noindex, nofollow for ${reqPath}`
        );
        assert.equal(res.headers['referrer-policy'], 'no-referrer');
        assert.equal(res.headers['x-content-type-options'], 'nosniff');
        assert.equal(res.headers['x-frame-options'], 'DENY');
        assert.ok(String(res.headers['permissions-policy'] ?? '').includes('camera=()'));
        assert.equal(res.text.includes('<!--swm:meta'), false);
        assert.equal(res.text.includes('Star Trek Ep 1'), false);
      }

      const caseInsensitiveNonSpa = [
        '/FEEDS/NONEXISTENT.XML',
        '/feeds/nonexistent.XML',
        '/API/nonexistent',
        '/api',
      ];
      for (const reqPath of caseInsensitiveNonSpa) {
        const res = await rawHttpRequest(srv.port, { path: reqPath });
        assert.equal(res.status, 404, `Expected 404 for ${reqPath}, got ${res.status}`);
        assert.match(String(res.headers['content-type'] ?? ''), /^text\/plain/i);
        assert.equal(res.headers['cache-control'], 'no-store');
        assert.equal(res.headers['x-robots-tag'], 'noindex, nofollow');
        assert.equal(/<!doctype html>/i.test(res.text), false, `${reqPath} must not serve SPA HTML`);
      }

      // Legitimate SPA /feeds route and hydrated /feeds/plus/star-trek.xml remain intact
      const feedsSpa = await rawHttpRequest(srv.port, { path: '/feeds' });
      assert.equal(feedsSpa.status, 200);
      assert.match(String(feedsSpa.headers['content-type'] ?? ''), /^text\/html/i);

      const validPlus = await rawHttpRequest(srv.port, {
        path: '/feeds/plus/star-trek.xml?f=SubscriberTok123',
      });
      assert.equal(validPlus.status, 200);
      assert.match(String(validPlus.headers['content-type'] ?? ''), /application\/rss\+xml/i);
      assert.equal(validPlus.headers['cache-control'], 'private, max-age=1800');
      assert.equal(validPlus.headers['x-robots-tag'], 'noindex, nofollow');
    } finally {
      await srv.close();
    }
  });

  it('T5-BE-2: foldVaultRemasters preserves cycles without deletion and folds 2-hop chains deterministically in both input orders', () => {
    // 1) 2-cycle full-a <-> full-b must not vanish
    const cycleFeed = parseRssFeed(
      buildSampleRssFeedXml('Sleep With Me', [
        {
          guid: 'a',
          title: 'Episode 100 - Cycle A',
          pubDate: 'Mon, 01 Jan 2018 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/a.mp3',
        },
        {
          guid: 'b',
          title: 'Episode 101 - Cycle B',
          pubDate: 'Mon, 01 Jan 2021 04:00:00 GMT',
          audioUrl: 'https://cdn.example.test/b.mp3',
        },
      ]),
      'full'
    );
    const cycleMapping: CatalogMappingFile = {
      version: 2,
      updatedAt: '2026-12-30T00:00:00Z',
      taxonomy: {
        categories: [{ id: 'original-fiction', label: 'Original Stories' }],
        series: [{ name: 'Cycle Series', category: 'original-fiction' }],
      },
      episodes: {
        'full-a': {
          id: 'full-a',
          feed: 'full',
          rawTitle: 'Episode 100 - Cycle A',
          displayTitle: 'Cycle A',
          category: 'original-fiction',
          series: 'Cycle Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 1,
          episodeNumber: '100',
          vaultNumber: null,
          episodeType: 'main',
          remasterOfId: 'full-b',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00Z',
        },
        'full-b': {
          id: 'full-b',
          feed: 'full',
          rawTitle: 'Episode 101 - Cycle B',
          displayTitle: 'Cycle B',
          category: 'original-fiction',
          series: 'Cycle Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 2,
          episodeNumber: '101',
          vaultNumber: null,
          episodeType: 'main',
          remasterOfId: 'full-a',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00Z',
        },
      },
    };

    const cycleCatalog = buildCatalogFromParsedFeeds(
      cycleFeed,
      emptyFeed('bonus'),
      emptyFeed('story'),
      cycleMapping,
      emptyFeed('all_night'),
      { enableSyntheticStoryCuts: false }
    );
    assert.equal(cycleCatalog.episodes.length, 2, 'Cyclic remasterOfId episodes must not be deleted');
    assert.equal(cycleCatalog.stats.mergedRemasterCount, 0);

    // 2) Valid 2-hop chain full-c (2025) -> full-b (2021) -> full-a (2018) in both [a, b, c] and [c, b, a] orders
    const itemsAsc = [
      {
        guid: 'a',
        title: 'Episode 200 - Original (2018)',
        pubDate: 'Mon, 01 Jan 2018 04:00:00 GMT',
        audioUrl: 'https://cdn.example.test/a.mp3',
      },
      {
        guid: 'b',
        title: 'Episode 200 - Vault Remaster 1 (2021)',
        pubDate: 'Fri, 01 Jan 2021 04:00:00 GMT',
        audioUrl: 'https://cdn.example.test/b.mp3',
      },
      {
        guid: 'c',
        title: 'Episode 200 - Vault Remaster 2 (2025)',
        pubDate: 'Wed, 01 Jan 2025 04:00:00 GMT',
        audioUrl: 'https://cdn.example.test/c.mp3',
      },
    ];
    const storyItems = [
      {
        guid: 'b-story',
        title: 'Story Only: Episode 200 - Vault Remaster 1',
        pubDate: 'Fri, 01 Jan 2021 04:00:00 GMT',
        audioUrl: 'https://cdn.example.test/b-story.mp3',
      },
      {
        guid: 'c-story',
        title: 'Story Only: Episode 200 - Vault Remaster 2',
        pubDate: 'Wed, 01 Jan 2025 04:00:00 GMT',
        audioUrl: 'https://cdn.example.test/c-story.mp3',
      },
    ];

    const chainMapping: CatalogMappingFile = {
      version: 2,
      updatedAt: '2026-12-30T00:00:00Z',
      taxonomy: {
        categories: [{ id: 'original-fiction', label: 'Original Stories' }],
        series: [{ name: 'Chain Series', category: 'original-fiction' }],
      },
      episodes: {
        'full-a': {
          id: 'full-a',
          feed: 'full',
          rawTitle: itemsAsc[0].title,
          displayTitle: 'Chain Episode',
          category: 'original-fiction',
          series: 'Chain Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 1,
          episodeNumber: '200',
          vaultNumber: null,
          episodeType: 'main',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00Z',
        },
        'full-b': {
          id: 'full-b',
          feed: 'full',
          rawTitle: itemsAsc[1].title,
          displayTitle: 'Chain Episode',
          category: 'original-fiction',
          series: 'Chain Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 1,
          episodeNumber: null,
          vaultNumber: '200',
          episodeType: 'main',
          remasterOfId: 'full-a',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00Z',
        },
        'full-c': {
          id: 'full-c',
          feed: 'full',
          rawTitle: itemsAsc[2].title,
          displayTitle: 'Chain Episode',
          category: 'original-fiction',
          series: 'Chain Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 1,
          episodeNumber: null,
          vaultNumber: '200',
          episodeType: 'main',
          remasterOfId: 'full-b',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00Z',
        },
        'story-b-story': {
          id: 'story-b-story',
          feed: 'story',
          rawTitle: storyItems[0].title,
          displayTitle: 'Chain Episode',
          category: 'original-fiction',
          series: 'Chain Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 1,
          episodeNumber: null,
          vaultNumber: '200',
          episodeType: 'story_exclusive',
          linkedToFullId: 'full-b',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00Z',
        },
        'story-c-story': {
          id: 'story-c-story',
          feed: 'story',
          rawTitle: storyItems[1].title,
          displayTitle: 'Chain Episode',
          category: 'original-fiction',
          series: 'Chain Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 1,
          episodeNumber: null,
          vaultNumber: '200',
          episodeType: 'story_exclusive',
          linkedToFullId: 'full-c',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00Z',
        },
      },
    };

    for (const [label, orderedItems] of [
      ['[a, b, c]', itemsAsc],
      ['[c, b, a]', [...itemsAsc].reverse()],
    ] as const) {
      const cat = buildCatalogFromParsedFeeds(
        parseRssFeed(buildSampleRssFeedXml('Sleep With Me', orderedItems), 'full'),
        emptyFeed('bonus'),
        parseRssFeed(buildSampleRssFeedXml('Story', storyItems), 'story'),
        chainMapping,
        emptyFeed('all_night'),
        { enableSyntheticStoryCuts: false }
      );

      assert.equal(cat.episodes.length, 1, `Expected 1 unified episode for order ${label}`);
      const ep = cat.episodes[0];
      assert.equal(ep.id, 'full-a', `Root episode ID must be full-a for order ${label}`);
      assert.equal(
        ep.fullCut?.audioUrl,
        'https://cdn.example.test/c.mp3',
        `Newest 2025 remaster fullCut must win for order ${label}`
      );
      assert.equal(
        ep.originalCut?.audioUrl,
        'https://cdn.example.test/a.mp3',
        `Original 2018 cut must be preserved for order ${label}`
      );
      assert.equal(
        ep.storyCut?.audioUrl,
        'https://cdn.example.test/c-story.mp3',
        `Newest remaster storyCut must be primary for order ${label}`
      );
      assert.ok(
        ep.secondaryStoryCuts?.some((c) => c.audioUrl === 'https://cdn.example.test/b-story.mp3'),
        `Intermediate remaster storyCut must be preserved in secondaryStoryCuts for order ${label}`
      );
    }
  });

  it('T5-BE-3: scrubs full URLs (credentials + query params) and Supercast tokens from buildStaticApi and syncCatalogMapping errors', async () => {
    const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-t5be3-'));
    try {
      const fullXml = buildSampleRssFeedXml('Sleep With Me', [
        { guid: 'p-1', title: 'Public 1', audioUrl: 'https://cdn.example.test/p1.mp3' },
      ]);
      const storyXml = buildSampleRssFeedXml('Story', [
        { guid: 's-1', title: 'Story 1', audioUrl: 'https://cdn.example.test/s1.mp3' },
      ]);
      const leakyPlusUrl =
        'https://user:secretpass@feeds.supercast.com/feeds/TokSecret123456?extra=leakyParam';

      const buildFetcher: typeof fetch = async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === FREE_PUBLIC_FULL_URL) return new Response(fullXml, { status: 200 });
        if (url === FREE_PUBLIC_STORY_URL) return new Response(storyXml, { status: 200 });
        throw new Error(`Fetch failed for ${url}`);
      };

      let buildErr = '';
      try {
        await buildStaticApiArtifacts({
          outDir: path.join(tmpOut, 'dist'),
          skipFeeds: false,
          strictPlusTemplates: true,
          siteOrigin: 'https://example.pages.dev',
          plusFeedUrls: { full: leakyPlusUrl },
          fetcher: buildFetcher,
        });
        assert.fail('Expected buildStaticApiArtifacts to throw in strict mode');
      } catch (err) {
        buildErr = err instanceof Error ? err.message : String(err);
      }
      assert.ok(buildErr.includes('[REDACTED_URL]'), `Expected [REDACTED_URL], got: ${buildErr}`);
      assert.equal(buildErr.includes('TokSecret123456'), false, `Leaked token: ${buildErr}`);
      assert.equal(buildErr.includes('user:secretpass'), false, `Leaked creds: ${buildErr}`);
      assert.equal(buildErr.includes('leakyParam'), false, `Leaked query: ${buildErr}`);

      // syncCatalogMapping.ts fetch error scrubbing
      const leakySyncUrl =
        'https://user:syncpass@feeds.supercast.com/feeds/SyncSecretToken999?extra=syncLeak';
      const syncFetcher: typeof fetch = async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        throw new Error(`ECONNRESET while fetching ${url} (token=SyncSecretToken999)`);
      };

      let syncErr = '';
      try {
        await runSync(
          {
            name: 'noop',
            isConfigured: () => false,
            classifyBatch: async () => ({}),
          },
          {
            fetcher: syncFetcher,
            env: { SWM_FULL_FEED_URL: leakySyncUrl },
            readMapping: async () => ({
              version: 2,
              updatedAt: '2026-12-30T00:00:00Z',
              taxonomy: { categories: [], series: [] },
              episodes: {},
            }),
          }
        );
        assert.fail('Expected runSync to throw on fetcher error');
      } catch (err) {
        syncErr = err instanceof Error ? err.message : String(err);
      }
      assert.ok(syncErr.includes('[REDACTED_URL]'), `Expected [REDACTED_URL], got: ${syncErr}`);
      assert.equal(syncErr.includes('SyncSecretToken999'), false, `Leaked sync token: ${syncErr}`);
      assert.equal(syncErr.includes('user:syncpass'), false, `Leaked sync creds: ${syncErr}`);
      assert.equal(syncErr.includes('syncLeak'), false, `Leaked sync query: ${syncErr}`);
    } finally {
      await fs.rm(tmpOut, { recursive: true, force: true });
    }
  });

  it('T5-BE-4: parseClassifierResponse clears dangling same-batch references when LLM omits a referenced batch item', () => {
    const mapping: CatalogMappingFile = {
      version: 2,
      updatedAt: '2026-12-30T00:00:00Z',
      taxonomy: {
        categories: [{ id: 'original-fiction', label: 'Original Stories' }],
        series: [{ name: 'Test Series', category: 'original-fiction' }],
      },
      episodes: {
        'full-existing': {
          id: 'full-existing',
          feed: 'full',
          rawTitle: 'Existing Episode',
          displayTitle: 'Existing Episode',
          category: 'original-fiction',
          series: 'Test Series',
          subSeries: null,
          season: null,
          seasonOrder: null,
          episodeOrder: 1,
          episodeNumber: '1',
          vaultNumber: null,
          episodeType: 'main',
          source: 'seed',
          updatedAt: '2026-12-30T00:00:00Z',
        },
      },
    };

    const items: UnmappedFeedItem[] = [
      { id: 'full-999', feed: 'full', title: 'Episode 999', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'story-999', feed: 'story', title: 'Story Only: Episode 999', pubDate: '2026-01-01', durationSec: 2400, descriptionSnippet: '' },
      { id: 'bonus-999', feed: 'bonus', title: 'Bonus Episode 999', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'vault-999', feed: 'full', title: 'Vault Episode 999', pubDate: '2026-01-01', durationSec: 3600, descriptionSnippet: '' },
      { id: 'story-existing', feed: 'story', title: 'Story Only: Existing', pubDate: '2026-01-01', durationSec: 2400, descriptionSnippet: '' },
    ];

    // LLM omits full-999 from parsed output while other items point to it
    const parsed = [
      {
        id: 'story-999',
        displayTitle: 'Episode 999',
        category: 'original-fiction',
        series: 'Test Series',
        episodeType: 'story_exclusive',
        linkedToFullId: 'full-999',
      },
      {
        id: 'bonus-999',
        displayTitle: 'Episode 999',
        category: 'original-fiction',
        series: 'Test Series',
        episodeType: 'bonus',
        duplicateOfId: 'full-999',
      },
      {
        id: 'vault-999',
        displayTitle: 'Episode 999',
        category: 'original-fiction',
        series: 'Test Series',
        episodeType: 'main',
        remasterOfId: 'full-999',
      },
      {
        id: 'story-existing',
        displayTitle: 'Existing Episode',
        category: 'original-fiction',
        series: 'Test Series',
        episodeType: 'story_exclusive',
        linkedToFullId: 'full-existing',
      },
    ];

    const out = parseClassifierResponse(parsed, items, mapping);
    assert.equal(out['full-999'], undefined);
    assert.equal(out['story-999']?.linkedToFullId, null);
    assert.equal(out['bonus-999']?.duplicateOfId, null);
    assert.equal(out['vault-999']?.remasterOfId, undefined);
    // Valid reference to existing mapping episode is preserved
    assert.equal(out['story-existing']?.linkedToFullId, 'full-existing');
  });

  it('T5-BE-5: publicFeedProxy throttles sustained cold-cache outages with thresholded circuit breaker and recovers cleanly', async () => {
    let clock = 10_000_000;
    let upstreamCalls = 0;
    let healthy = false;

    const fetcher: typeof fetch = async () => {
      upstreamCalls++;
      if (!healthy) {
        return new Response('Upstream 503 outage /internal/secret', { status: 503 });
      }
      return new Response(
        buildSampleRssFeedXml('Sleep With Me', [
          { guid: 'rec-1', title: 'Recovered Ep', audioUrl: 'https://cdn.example.test/rec.mp3' },
        ]),
        { status: 200 }
      );
    };

    const proxy = createPublicFeedProxy({
      fetcher,
      now: () => clock,
      failureBackoffMs: 60_000,
    });
    const app = express();
    app.get('/api/public-feed/:kind', proxy.handler);
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const port = addr.port;

    try {
      // 10 sequential cold requests during outage within backoff window -> at most threshold (3) upstream calls
      for (let i = 0; i < 10; i++) {
        clock += 100;
        const res = await rawHttpRequest(port, { path: '/api/public-feed/full' });
        assert.equal(res.status, 502);
        assert.equal(res.headers['cache-control'], 'no-store');
        assert.deepEqual(JSON.parse(res.text), { error: 'Unable to fetch public RSS feed.' });
        assert.equal(res.text.includes('/internal/secret'), false);
      }
      assert.equal(
        upstreamCalls,
        PUBLIC_FEED_COLD_FAILURE_THRESHOLD,
        `Expected ${PUBLIC_FEED_COLD_FAILURE_THRESHOLD} upstream calls during sustained cold outage, got ${upstreamCalls}`
      );

      // After backoff expires, healthy upstream recovers cleanly
      clock += 61_000;
      healthy = true;
      const recovered = await rawHttpRequest(port, { path: '/api/public-feed/full' });
      assert.equal(recovered.status, 200);
      assert.ok(recovered.text.includes('Recovered Ep'));
      assert.equal(upstreamCalls, PUBLIC_FEED_COLD_FAILURE_THRESHOLD + 1);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it('T5-FE-1: deploy workflow smoke scripts fail non-zero when JSON meta endpoints return HTTP 200 SPA HTML', async () => {
    type Mode = 'healthy' | 'html-mapping-meta' | 'html-public-feed-meta';
    let primaryMode: Mode = 'healthy';
    let customDomainHtml = false;
    const spaHtml = '<!doctype html><html><head><title>Sleep With Me</title></head><body><div id="root"></div></body></html>';

    const primaryServer = await startFixtureHttpServer((req, res) => {
      const urlPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (urlPath === '/' || urlPath === '/series' || urlPath === '/feeds') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(spaHtml);
        return;
      }
      if (urlPath === '/api/mapping-meta.json' || urlPath === '/api/mapping/meta') {
        if (primaryMode === 'html-mapping-meta') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(spaHtml);
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ updatedAt: '2026-12-30T00:00:00Z', episodeCount: 2990 }));
        }
        return;
      }
      if (urlPath === '/api/public-feed/meta.json') {
        if (primaryMode === 'html-public-feed-meta') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(spaHtml);
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ builtAt: '2026-12-30T00:00:00Z', feeds: {} }));
        }
        return;
      }
      if (
        urlPath === '/api/public-feed/full.xml' ||
        urlPath === '/api/public-feed/full' ||
        urlPath === '/api/public-feed/story.xml' ||
        urlPath === '/api/public-feed/story'
      ) {
        res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
        res.end('<rss><channel><item><title>OK</title></item></channel></rss>');
        return;
      }
      if (urlPath === '/feeds/manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(makeSampleManifest()));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    });

    const customDomainServer = await startFixtureHttpServer((req, res) => {
      const urlPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (urlPath === '/api/mapping/meta') {
        if (customDomainHtml) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(spaHtml);
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ updatedAt: '2026-12-30T00:00:00Z', episodeCount: 2990 }));
        }
        return;
      }
      res.writeHead(404);
      res.end('Not Found');
    });

    const runWorkflowSmoke = async (
      workflowFile: string,
      extraEnv: Record<string, string> = {}
    ) => {
      const yaml = await fs.readFile(path.join(REPO_ROOT, '.github', 'workflows', workflowFile), 'utf8');
      const { script } = extractWorkflowSmokeScript(yaml);
      return runCommand('bash', ['-c', script], {
        cwd: REPO_ROOT,
        env: sanitizeEnv({
          ALIAS_URL: primaryServer.url,
          DEPLOY_URL: primaryServer.url,
          SERVICE_URL: primaryServer.url,
          STATIC_SITE_URL: primaryServer.url,
          CF_PROJECT: 'test-project',
          PROD_PUBLIC_URL: '',
          ...extraEnv,
        }),
        timeoutMs: 15_000,
      });
    };

    try {
      // 1) All 3 must fail when /api/mapping-meta.json or /api/mapping/meta returns HTTP 200 SPA HTML
      primaryMode = 'html-mapping-meta';
      for (const wf of ['deploy-staging.yml', 'deploy-production.yml', 'deploy-static.yml']) {
        const res = await runWorkflowSmoke(wf);
        assert.notEqual(
          res.exitCode,
          0,
          `${wf} must exit non-zero when mapping meta returns SPA HTML (stdout=${res.stdout})`
        );
      }

      // 2) Staging and static workflows must fail when /api/public-feed/meta.json returns HTTP 200 SPA HTML
      primaryMode = 'html-public-feed-meta';
      for (const wf of ['deploy-staging.yml', 'deploy-static.yml']) {
        const res = await runWorkflowSmoke(wf);
        assert.notEqual(
          res.exitCode,
          0,
          `${wf} must exit non-zero when public-feed meta returns SPA HTML (stdout=${res.stdout})`
        );
      }

      // 3) Production custom domain check must fail when PROD_PUBLIC_URL/api/mapping/meta returns SPA HTML
      primaryMode = 'healthy';
      customDomainHtml = true;
      const customFail = await runWorkflowSmoke('deploy-production.yml', {
        PROD_PUBLIC_URL: customDomainServer.url,
      });
      assert.notEqual(
        customFail.exitCode,
        0,
        'deploy-production.yml must exit non-zero when custom domain /api/mapping/meta returns SPA HTML'
      );

      // 4) All 3 succeed when endpoints return valid JSON/RSS/404
      customDomainHtml = false;
      for (const wf of ['deploy-staging.yml', 'deploy-production.yml', 'deploy-static.yml']) {
        const res = await runWorkflowSmoke(
          wf,
          wf === 'deploy-production.yml' ? { PROD_PUBLIC_URL: customDomainServer.url } : {}
        );
        assert.equal(
          res.exitCode,
          0,
          `${wf} failed on healthy mock server:\n${res.stdout}\n${res.stderr}`
        );
      }
    } finally {
      await Promise.all([primaryServer.close(), customDomainServer.close()]);
    }
  });

  it('T5-FE-2: non-RSS HTTP 200 captive-portal HTML falls back to healthy IndexedDB cache and never poisons it', async () => {
    const portalServer = await startFixtureHttpServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><h1>Sign in to Hotel Wi-Fi</h1></body></html>');
    });

    const origIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const { idb, stores } = createInMemoryIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: idb,
      configurable: true,
      writable: true,
    });

    const config: FeedConfig = {
      fullUrl: `${portalServer.url}/supercast/full`,
      bonusUrl: '',
      storyUrl: '',
      allIntroAllNightUrl: '',
      snoreTrekUrl: '',
      gbboUrl: '',
    };
    const signature = getFeedSignature(config);

    const healthyCatalog: CatalogResponse = {
      episodes: [
        makeSampleEpisode({ id: 'ep-1', title: 'Healthy Ep 1' }),
        makeSampleEpisode({ id: 'ep-2', title: 'Healthy Ep 2' }),
      ],
      series: [],
      categories: [],
      stats: {
        totalUnified: 2,
        fullFeedCount: 2,
        bonusFeedCount: 0,
        storyFeedCount: 0,
        allNightFeedCount: 0,
        linkedStoryCount: 0,
        storyExclusiveCount: 0,
        mergedRemasterCount: 0,
        mappedEpisodeCount: 2,
        unmappedItemCount: 0,
        matchRatePercent: 100,
        fetchedAt: '2026-12-30T00:00:00.000Z',
        mappingUpdatedAt: '2026-12-30T00:00:00.000Z',
      },
      artwork: {
        full: '/artwork/default-cover.svg',
        bonus: '/artwork/default-cover.svg',
        story: '/artwork/default-cover.svg',
        all_night: '/artwork/default-cover.svg',
      },
      unmappedItems: [],
    };

    try {
      // 1) With healthy cached catalog -> captive-portal HTML 200 falls back to cached catalog without overwriting it
      await writeCachedCatalog(signature, healthyCatalog);
      const before = await readCachedCatalog(signature);
      assert.equal(before?.catalog.episodes.length, 2);

      const loaded = await loadClientCatalog(config, {
        forceRefresh: true,
        mappingOverride: {
          version: 2,
          updatedAt: '2026-12-30T00:00:00Z',
          taxonomy: { categories: [], series: [] },
          episodes: {},
        },
      });
      assert.equal(loaded.episodes.length, 2);
      const after = await readCachedCatalog(signature);
      assert.equal(after?.catalog.episodes.length, 2, 'Captive portal HTML must not wipe IndexedDB cache');

      // 2) With empty cache -> captive-portal HTML 200 rejects and writes nothing
      stores.get('catalog_cache')?.clear();
      await assert.rejects(
        () =>
          loadClientCatalog(config, {
            forceRefresh: true,
            mappingOverride: {
              version: 2,
              updatedAt: '2026-12-30T00:00:00Z',
              taxonomy: { categories: [], series: [] },
              episodes: {},
            },
          }),
        /Invalid RSS|<item>/i
      );
      const emptyAfter = await readCachedCatalog(signature);
      assert.equal(emptyAfter, null, 'Failed HTML response must not write an empty catalog to IndexedDB');
    } finally {
      await portalServer.close();
      if (origIdb) Object.defineProperty(globalThis, 'indexedDB', origIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
    }
  });

  it('T5-FE-3: useBedtimePlayer upgrades online-loaded paused track to offline blob after download and recovers cleanly after audio error', async () => {
    const audioListeners = new Map<string, Set<() => void>>();
    const storage = new Map<string, string>();
    const audioAttrs = new Map<string, string>();
    let online = true;
    let loadCalls = 0;
    const playAttemptSrcs: string[] = [];

    const mockAudio = {
      nodeType: 1,
      nodeName: 'AUDIO',
      tagName: 'AUDIO',
      preload: '',
      hidden: false,
      isConnected: false,
      src: '',
      paused: true,
      ended: false,
      readyState: 4,
      duration: 3600,
      currentTime: 0,
      volume: 1,
      playbackRate: 1,
      defaultPlaybackRate: 1,
      setAttribute(name: string, value: string) {
        audioAttrs.set(name, value);
      },
      getAttribute(name: string) {
        return audioAttrs.get(name) ?? (name === 'src' && this.src ? this.src : null);
      },
      removeAttribute(name: string) {
        audioAttrs.delete(name);
        if (name === 'src') this.src = '';
      },
      load() {
        loadCalls += 1;
      },
      remove() {
        this.isConnected = false;
      },
      pause() {
        if (!this.paused) {
          this.paused = true;
          for (const fn of Array.from(audioListeners.get('pause') ?? [])) fn();
        }
      },
      async play() {
        playAttemptSrcs.push(this.src);
        if (!online && !this.src.startsWith('blob:')) {
          throw new Error('Network offline for remote audio');
        }
        this.paused = false;
        for (const fn of Array.from(audioListeners.get('play') ?? [])) fn();
      },
      dispatch(type: string) {
        for (const fn of Array.from(audioListeners.get(type) ?? [])) fn();
      },
      addEventListener(type: string, fn: () => void) {
        const set = audioListeners.get(type) ?? new Set();
        set.add(fn);
        audioListeners.set(type, set);
      },
      removeEventListener(type: string, fn: () => void) {
        audioListeners.get(type)?.delete(fn);
      },
    };

    const createFakeNode = (tagName: string) => {
      const node: Record<string, unknown> = {
        nodeType: 1,
        nodeName: tagName,
        tagName,
        namespaceURI: 'http://www.w3.org/1999/xhtml',
        childNodes: [] as unknown[],
        style: {},
        appendChild(child: Record<string, unknown>) {
          (node.childNodes as unknown[]).push(child);
          child.parentNode = node;
          if (child === mockAudio) mockAudio.isConnected = true;
          return child;
        },
        removeChild(child: Record<string, unknown>) {
          const list = node.childNodes as unknown[];
          const pos = list.indexOf(child);
          if (pos >= 0) list.splice(pos, 1);
          child.parentNode = null;
          return child;
        },
        insertBefore(child: Record<string, unknown>) {
          return (node.appendChild as (c: Record<string, unknown>) => unknown)(child);
        },
        addEventListener() {},
        removeEventListener() {},
      };
      return node;
    };

    const bodyEl = createFakeNode('BODY');
    const container = createFakeNode('DIV');
    const docMock = {
      nodeType: 9,
      visibilityState: 'visible',
      documentElement: createFakeNode('HTML'),
      body: bodyEl,
      createElement: (tag: string) => {
        if (tag.toLowerCase() === 'audio') return mockAudio;
        const el = createFakeNode(tag.toUpperCase());
        el.ownerDocument = docMock;
        return el;
      },
      createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text, ownerDocument: docMock }),
      addEventListener() {},
      removeEventListener() {},
    };
    bodyEl.ownerDocument = docMock;
    container.ownerDocument = docMock;

    const winMock = {
      document: docMock,
      HTMLIFrameElement: class {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener() {},
      removeEventListener() {},
    };

    const localStorageMock = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    };

    const { idb } = createInMemoryIndexedDb();
    const navMock = {
      get onLine() {
        return online;
      },
      storage: undefined,
    };

    let blobCounter = 0;
    const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const origIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const origAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    Object.defineProperty(globalThis, 'window', { value: winMock, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: docMock, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: navMock, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'indexedDB', { value: idb, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true, writable: true });
    URL.createObjectURL = () => `blob:swm-offline-${++blobCounter}`;
    URL.revokeObjectURL = () => {};
    resetOfflineStorageForTests();

    const ep1 = makeSampleEpisode({ id: 'ep-1' });
    let currentDownloadedMap: Record<string, OfflineDownloadMeta> = {};
    let currentOfflineVersion = 0;
    let latest!: ReturnType<typeof useBedtimePlayer>;

    function Harness({
      dlMap,
      ver,
    }: {
      dlMap: Record<string, OfflineDownloadMeta>;
      ver: number;
    }) {
      latest = useBedtimePlayer([ep1], [ep1], ver, dlMap);
      return null;
    }

    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(React.createElement(Harness, { dlMap: currentDownloadedMap, ver: currentOfflineVersion }));
      });

      // 1) Play online, seek to 120s, and pause
      await act(async () => {
        await latest.playEpisodeCut(ep1, 'full', 'series');
      });
      assert.equal(latest.isPlaying, true);
      assert.equal(latest.isPlayingOffline, false);
      assert.equal(mockAudio.src, ep1.fullCut!.audioUrl);

      mockAudio.currentTime = 120;
      await act(async () => {
        await latest.togglePlayPause();
      });
      assert.equal(latest.isPlaying, false);

      // 2) Download ep-1::full into offline storage and re-render with updated downloadedMap
      const savedMeta = await saveOfflineAudioFromResponse({
        episode: ep1,
        cutKind: 'full',
        audioUrl: ep1.fullCut!.audioUrl,
        durationSec: ep1.fullCut!.durationSec,
        response: new Response(new Uint8Array(256).fill(7), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
        }),
      });
      currentDownloadedMap = { [savedMeta.key]: savedMeta };
      currentOfflineVersion = 1;
      await act(async () => {
        root.render(React.createElement(Harness, { dlMap: currentDownloadedMap, ver: currentOfflineVersion }));
      });

      // 3) Enter Airplane Mode and resume via togglePlayPause() -> must upgrade to blob: URL at ~120s
      online = false;
      await act(async () => {
        await latest.togglePlayPause();
      });
      assert.ok(
        mockAudio.src.startsWith('blob:swm-offline-'),
        `Expected offline blob URL after download, got: ${mockAudio.src}`
      );
      assert.equal(latest.isPlayingOffline, true);
      assert.equal(latest.isPlaying, true);
      assert.equal(latest.audioError, null);
      assert.equal(mockAudio.currentTime, 120);

      // 4) Trigger <audio> 'error' event -> next Play tap must reload via audio.load() and recover cleanly
      await act(async () => {
        mockAudio.paused = true;
        mockAudio.dispatch('error');
      });
      assert.equal(latest.isPlaying, false);
      assert.equal(latest.isPlayingOffline, false);
      assert.ok(String(latest.audioError ?? '').includes('Audio stream could not be loaded'));

      const loadsBeforeRetry = loadCalls;
      await act(async () => {
        await latest.playEpisodeCut(ep1, 'full', 'series');
      });
      assert.ok(
        loadCalls > loadsBeforeRetry,
        'Expected fresh audio.load() recovery after <audio> error event'
      );
      assert.equal(latest.isPlaying, true);
      assert.equal(latest.isPlayingOffline, true);
      assert.equal(latest.audioError, null);
      assert.ok(playAttemptSrcs[playAttemptSrcs.length - 1]?.startsWith('blob:swm-offline-'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      resetOfflineStorageForTests();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin);
      else delete (globalThis as Record<string, unknown>).window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc);
      else delete (globalThis as Record<string, unknown>).document;
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else delete (globalThis as Record<string, unknown>).navigator;
      if (origLs) Object.defineProperty(globalThis, 'localStorage', origLs);
      else delete (globalThis as Record<string, unknown>).localStorage;
      if (origIdb) Object.defineProperty(globalThis, 'indexedDB', origIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
      if (origAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', origAct);
      else delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    }
  });

  it('T5-FE-4: OPFS worker abort ignores stale written reply and waits for aborted before terminating worker', async () => {
    const opfsFiles = new Map<string, Uint8Array<ArrayBuffer>>();
    const removedNames: string[] = [];

    const mockAudioDir = {
      async getFileHandle(name: string) {
        return {
          // Deliberately omit createWritable() to exercise Safari/iOS WebKit Worker path
          async getFile() {
            const bytes = opfsFiles.get(name) ?? new Uint8Array(new ArrayBuffer(0));
            return new Blob([bytes]);
          },
        };
      },
      async removeEntry(name: string) {
        removedNames.push(name);
        opfsFiles.delete(name);
      },
      async *entries(): AsyncIterableIterator<[string, unknown]> {
        for (const [k, v] of opfsFiles.entries()) {
          yield [k, v];
        }
      },
    };
    const mockRootDir = {
      async getDirectoryHandle() {
        return mockAudioDir;
      },
    };

    let workerAbortReceived = false;
    let workerAbortedSent = false;
    let workerTerminatedBeforeAborted = false;

    class MockOpfsWorker {
      private listeners = new Map<string, Set<(ev: unknown) => void>>();
      private terminated = false;
      private pendingTimers = new Set<ReturnType<typeof setTimeout>>();

      addEventListener(type: string, fn: (ev: unknown) => void) {
        const set = this.listeners.get(type) ?? new Set();
        set.add(fn);
        this.listeners.set(type, set);
      }
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        this.listeners.get(type)?.delete(fn);
      }
      private emit(data: unknown) {
        if (this.terminated) return;
        for (const fn of Array.from(this.listeners.get('message') ?? [])) {
          fn({ data });
        }
      }
      postMessage(msg: { type: string; filename?: string; buffer?: ArrayBuffer }) {
        if (this.terminated) return;
        if (msg.type === 'open') {
          if (msg.filename) opfsFiles.set(msg.filename, new Uint8Array(0));
          queueMicrotask(() => this.emit({ type: 'opened' }));
          return;
        }
        if (msg.type === 'write') {
          // Simulate in-flight sync write finishing AFTER abort was signalled
          const t = setTimeout(() => {
            this.pendingTimers.delete(t);
            this.emit({ type: 'written', totalBytes: msg.buffer?.byteLength ?? 0 });
          }, 25);
          this.pendingTimers.add(t);
          return;
        }
        if (msg.type === 'abort') {
          workerAbortReceived = true;
          // Emit 'aborted' AFTER the stale 'written' reply arrives
          const t = setTimeout(() => {
            this.pendingTimers.delete(t);
            workerAbortedSent = true;
            this.emit({ type: 'aborted' });
          }, 45);
          this.pendingTimers.add(t);
        }
      }
      terminate() {
        if (!workerAbortedSent) {
          workerTerminatedBeforeAborted = true;
        }
        this.terminated = true;
        for (const t of this.pendingTimers) clearTimeout(t);
        this.pendingTimers.clear();
      }
    }

    const { idb } = createInMemoryIndexedDb();
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const origWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');

    Object.defineProperty(globalThis, 'navigator', {
      value: {
        onLine: true,
        storage: { getDirectory: async () => mockRootDir },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      value: idb,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'Worker', {
      value: MockOpfsWorker,
      configurable: true,
      writable: true,
    });
    resetOfflineStorageForTests();

    try {
      const controller = new AbortController();
      const stream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(new Uint8Array(1024).fill(3));
          setTimeout(() => controller.abort(new DOMException('Cancelled', 'AbortError')), 5);
        },
      });
      const ep = makeSampleEpisode({ id: 'ep-worker-abort' });
      const res = new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });

      let caught: unknown = null;
      try {
        await saveOfflineAudioFromResponse({
          episode: ep,
          cutKind: 'full',
          audioUrl: ep.fullCut!.audioUrl,
          durationSec: ep.fullCut!.durationSec,
          response: res,
          signal: controller.signal,
        });
      } catch (err) {
        caught = err;
      }

      assert.ok(caught instanceof Error && caught.name === 'AbortError', `Expected AbortError, got ${String(caught)}`);
      assert.equal(workerAbortReceived, true, 'Worker must receive abort command');
      assert.equal(workerAbortedSent, true, 'Worker must emit aborted before termination');
      assert.equal(
        workerTerminatedBeforeAborted,
        false,
        'Worker must NOT be terminated on stale written reply before aborted'
      );
      assert.ok(removedNames.length >= 1, 'Partial OPFS file must be removed on abort');
    } finally {
      resetOfflineStorageForTests();
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else delete (globalThis as Record<string, unknown>).navigator;
      if (origIdb) Object.defineProperty(globalThis, 'indexedDB', origIdb);
      else delete (globalThis as Record<string, unknown>).indexedDB;
      if (origWorker) Object.defineProperty(globalThis, 'Worker', origWorker);
      else delete (globalThis as Record<string, unknown>).Worker;
    }
  });

  it('T5-FE-5: deep-link URL round-trip preserves subSeriesName and seasonName for single-subSeries and single-season series', () => {
    const fakeCatalog = {
      series: [
        {
          name: 'Star Trek',
          slug: 'star-trek',
          category: 'tv-film',
          categoryLabel: 'TV & Film Recaps',
          count: 4,
          withStoryCutCount: 4,
          latestTimestamp: 0,
          types: ['main'],
          sampleArtwork: '/artwork/series/star-trek.webp',
          subSeries: [
            {
              name: 'The Next Generation',
              slug: 'the-next-generation',
              count: 4,
              withStoryCutCount: 4,
              latestTimestamp: 0,
              seasons: [
                { name: 'Season 1', slug: 'season-1', order: 1, count: 2, withStoryCutCount: 2, latestTimestamp: 0 },
                { name: 'Season 2', slug: 'season-2', order: 2, count: 2, withStoryCutCount: 2, latestTimestamp: 0 },
              ],
            },
          ],
          seasons: [],
        },
        {
          name: 'Mini Series',
          slug: 'mini-series',
          category: 'original-fiction',
          categoryLabel: 'Original Stories',
          count: 3,
          withStoryCutCount: 1,
          latestTimestamp: 0,
          types: ['main'],
          sampleArtwork: '/artwork/default-cover.svg',
          subSeries: [],
          seasons: [
            { name: 'Season 1', slug: 'season-1', order: 1, count: 3, withStoryCutCount: 1, latestTimestamp: 0 },
          ],
        },
      ],
    } as unknown as CatalogResponse;

    // 1) Single subSeries with 2 seasons
    const builtSubUrl = buildUrlForState({
      tab: 'series',
      seriesPath: {
        categoryId: 'tv-film',
        seriesName: 'Star Trek',
        subSeriesName: 'The Next Generation',
        seasonName: 'Season 2',
        showAllEpisodes: false,
      },
      searchQuery: '',
    });
    assert.equal(builtSubUrl, '/catalog/tv-film/star-trek/the-next-generation/season-2');
    const parsedSub = parseRouteFromLocation({ pathname: builtSubUrl, search: '' });
    const resolvedSub = resolveSeriesPathFromSegments(
      parsedSub.rawSeriesSegments,
      parsedSub.rawSeriesShowAll,
      fakeCatalog
    );
    assert.equal(resolvedSub.seriesName, 'Star Trek');
    assert.equal(resolvedSub.subSeriesName, 'The Next Generation');
    assert.equal(resolvedSub.seasonName, 'Season 2');

    // 2) Zero subSeries with 1 season
    const builtSeasonUrl = buildUrlForState({
      tab: 'series',
      seriesPath: {
        categoryId: 'original-fiction',
        seriesName: 'Mini Series',
        subSeriesName: null,
        seasonName: 'Season 1',
        showAllEpisodes: false,
      },
      searchQuery: '',
    });
    assert.equal(builtSeasonUrl, '/catalog/original-fiction/mini-series/season-1');
    const parsedSeason = parseRouteFromLocation({ pathname: builtSeasonUrl, search: '' });
    const resolvedSeason = resolveSeriesPathFromSegments(
      parsedSeason.rawSeriesSegments,
      parsedSeason.rawSeriesShowAll,
      fakeCatalog
    );
    assert.equal(resolvedSeason.seriesName, 'Mini Series');
    assert.equal(resolvedSeason.subSeriesName, null);
    assert.equal(resolvedSeason.seasonName, 'Season 1');
  });
});
