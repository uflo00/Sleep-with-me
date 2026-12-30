import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ConfigEnv, ResolvedConfig, UserConfig } from 'vite';
import { sanitizeUnmappedItems } from '../server/mappingStore.ts';
import { useAppRouting } from '../src/hooks/useAppRouting.ts';
import { sanitizeFeedConfigUrls, isUsingFreeFeeds, FREE_PUBLIC_FEEDS } from '../src/lib/feedConfig.ts';
import {
  buildUrlForState,
  createHistorySessionId,
  parseRouteFromLocation,
  readHistoryDepth,
  resolveEpisodeFromLookup,
  resolveSeriesPathFromSegments,
  withHistoryState,
} from '../src/lib/routing.ts';
import { getCuratedSeriesArtwork, isGenericArtworkUrl } from '../src/lib/seriesArtwork.ts';
import type { CatalogResponse, UnifiedEpisode } from '../src/types/podcast.ts';
import viteConfigExport, { swPrecachePlugin } from '../vite.config.ts';

describe('Routing', () => {
  it('handles malformed percent-encoding without throwing URIError', () => {
    const route = parseRouteFromLocation({ pathname: '/episode/100%ZZ', search: '' });
    assert.equal(route.episodeLookupId, '100%ZZ');
  });

  it('omits removed dead routing fields from parseRouteFromLocation and supports minimal buildUrlForState', () => {
    const route = parseRouteFromLocation({
      pathname: '/episode/ep-42',
      search: '?cut=story&format=tv-film&series=Star+Trek&type=main&q=test',
    }) as unknown as Record<string, unknown>;

    assert.equal(route.episodeLookupId, 'ep-42');
    assert.equal(route.searchQuery, 'test');
    assert.equal('requestedCut' in route, false);
    assert.equal('selectedCategory' in route, false);
    assert.equal('selectedSeries' in route, false);
    assert.equal('typeFilter' in route, false);
    assert.equal('cutFilter' in route, false);

    assert.equal(
      buildUrlForState({
        tab: 'home',
        episodeId: 'ep-42',
        seriesPath: {
          categoryId: null,
          seriesName: null,
          subSeriesName: null,
          seasonName: null,
          showAllEpisodes: false,
        },
        searchQuery: '',
      }),
      '/episode/ep-42'
    );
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
    });
    assert.equal(url, '/catalog/tv-film/star-trek');
  });

  it('resolves offline-only downloaded episodes via resolveEpisodeFromLookup', () => {
    const offlineOnlyEpisode = {
      id: 'offline-ep-99',
      title: 'Offline Star Trek Episode',
      displayTitle: 'Offline Star Trek Episode',
      episodeNumber: '999',
    } as UnifiedEpisode;

    assert.equal(
      resolveEpisodeFromLookup('offline-ep-99', [offlineOnlyEpisode])?.id,
      'offline-ep-99'
    );
    assert.equal(resolveEpisodeFromLookup('999', [offlineOnlyEpisode])?.id, 'offline-ep-99');
    assert.equal(
      resolveEpisodeFromLookup('offline-star-trek-episode', [offlineOnlyEpisode])?.id,
      'offline-ep-99'
    );
  });

  it('tracks session-scoped numeric history depth across push, replace, back/forward, and tab duplication', () => {
    const sessionA = createHistorySessionId();
    const sessionB = createHistorySessionId();
    assert.ok(sessionA.length > 0);
    assert.notEqual(sessionA, sessionB);

    // Mount stamp at depth 0 preserves unrelated history state keys
    const initial = withHistoryState({ custom: 'keep' }, sessionA, 0);
    assert.equal(initial.custom, 'keep');
    assert.equal(readHistoryDepth(initial, sessionA), 0);

    // Push increments depth; replace preserves depth
    const pushed1 = withHistoryState(null, sessionA, 1);
    const pushed2 = withHistoryState(null, sessionA, 2);
    assert.equal(readHistoryDepth(pushed1, sessionA), 1);
    assert.equal(readHistoryDepth(pushed2, sessionA), 2);

    // Pop back to landing entry restores depth 0; forward restores depth 1
    assert.equal(readHistoryDepth(initial, sessionA), 0);
    assert.equal(readHistoryDepth(pushed1, sessionA), 1);

    // Duplicated tab / reloaded session has a different sessionId -> safely returns 0
    assert.equal(readHistoryDepth(pushed2, sessionB), 0);

    // Invalid / negative / non-finite depths clamp safely to 0
    assert.equal(readHistoryDepth({ swmSessionId: sessionA, swmDepth: -3 }, sessionA), 0);
    assert.equal(readHistoryDepth({ swmSessionId: sessionA, swmDepth: NaN }, sessionA), 0);
    assert.equal(readHistoryDepth(null, sessionA), 0);
    assert.equal(withHistoryState(null, sessionA, -5).swmDepth, 0);
    assert.equal(withHistoryState(null, sessionA, 2.9).swmDepth, 2);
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

  it('preserves subSeriesName and seasonName on deep links when a series has only 1 subSeries or 1 season (T5-FE-5)', () => {
    const fakeCatalog = {
      series: [
        {
          name: 'Star Trek',
          slug: 'star-trek',
          category: 'tv-film',
          categoryLabel: 'TV & Film Recaps',
          count: 2,
          withStoryCutCount: 2,
          latestTimestamp: 0,
          types: ['main'],
          sampleArtwork: '/artwork/series/star-trek.webp',
          subSeries: [
            {
              name: 'The Next Generation',
              slug: 'the-next-generation',
              count: 2,
              withStoryCutCount: 2,
              latestTimestamp: 0,
              seasons: [
                { name: 'Season 1', slug: 'season-1', order: 1, count: 1, withStoryCutCount: 1, latestTimestamp: 0 },
                { name: 'Season 2', slug: 'season-2', order: 2, count: 1, withStoryCutCount: 1, latestTimestamp: 0 },
              ],
            },
          ],
          seasons: [],
        },
        {
          name: 'Single Season Show',
          slug: 'single-season-show',
          category: 'tv-film',
          categoryLabel: 'TV & Film Recaps',
          count: 1,
          withStoryCutCount: 0,
          latestTimestamp: 0,
          types: ['main'],
          sampleArtwork: '/artwork/default-cover.svg',
          subSeries: [],
          seasons: [
            { name: 'Season 1', slug: 'season-1', order: 1, count: 1, withStoryCutCount: 0, latestTimestamp: 0 },
          ],
        },
      ],
    } as unknown as CatalogResponse;

    const resolvedSub = resolveSeriesPathFromSegments(
      ['tv-film', 'star-trek', 'the-next-generation', 'season-2'],
      false,
      fakeCatalog
    );
    assert.equal(resolvedSub.subSeriesName, 'The Next Generation');
    assert.equal(resolvedSub.seasonName, 'Season 2');

    const resolvedSingleSeason = resolveSeriesPathFromSegments(
      ['tv-film', 'single-season-show', 'season-1'],
      false,
      fakeCatalog
    );
    assert.equal(resolvedSingleSeason.seasonName, 'Season 1');
  });

  it('guards closeEpisodeDetail rapid double-click at depth 1 & depth 2 and avoids pre-hydration pushState on deep links', async () => {
    interface HistoryEntry {
      url: string;
      state: unknown;
    }

    function createRoutingEnv(initialUrl: string) {
      const entries: HistoryEntry[] = [{ url: initialUrl, state: null }];
      let idx = 0;
      let backCalls = 0;
      let pushCalls = 0;
      const pendingBacks: Array<() => void> = [];
      const winListeners = new Map<string, Set<(ev: unknown) => void>>();

      const parseParts = (rawUrl: string) => {
        const parsed = new URL(rawUrl, 'https://swm.example.com');
        return {
          pathname: parsed.pathname,
          search: parsed.search,
          hash: parsed.hash,
        };
      };

      const locationMock = {
        get pathname() {
          return parseParts(entries[idx].url).pathname;
        },
        get search() {
          return parseParts(entries[idx].url).search;
        },
        get hash() {
          return parseParts(entries[idx].url).hash;
        },
      };

      const dispatchPopState = () => {
        const ev = { state: entries[idx].state };
        for (const fn of Array.from(winListeners.get('popstate') ?? [])) {
          fn(ev);
        }
      };

      const historyMock = {
        get state() {
          return entries[idx].state;
        },
        replaceState(state: unknown, _title: string, url?: string | URL | null) {
          entries[idx] = {
            url: url != null ? String(url) : entries[idx].url,
            state,
          };
        },
        pushState(state: unknown, _title: string, url?: string | URL | null) {
          pushCalls += 1;
          entries.splice(idx + 1);
          entries.push({
            url: url != null ? String(url) : entries[idx].url,
            state,
          });
          idx = entries.length - 1;
        },
        back() {
          backCalls += 1;
          pendingBacks.push(() => {
            if (idx > 0) {
              idx -= 1;
              dispatchPopState();
            }
          });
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
          dataset: {},
          appendChild(child: Record<string, unknown>) {
            (node.childNodes as unknown[]).push(child);
            child.parentNode = node;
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

      const rootEl = createFakeNode('HTML');
      const bodyEl = createFakeNode('BODY');
      const container = createFakeNode('DIV');
      const docMock = {
        nodeType: 9,
        documentElement: rootEl,
        body: bodyEl,
        createElement: (tag: string) => {
          const el = createFakeNode(tag.toUpperCase());
          el.ownerDocument = docMock;
          return el;
        },
        createTextNode: (text: string) => ({
          nodeType: 3,
          nodeValue: text,
          ownerDocument: docMock,
        }),
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {},
      };
      rootEl.ownerDocument = docMock;
      bodyEl.ownerDocument = docMock;
      container.ownerDocument = docMock;

      const winMock = {
        document: docMock,
        HTMLIFrameElement: class {},
        location: locationMock,
        history: historyMock,
        scrollTo() {},
        matchMedia: () => ({ matches: true }),
        addEventListener(type: string, fn: (ev: unknown) => void) {
          const set = winListeners.get(type) ?? new Set();
          set.add(fn);
          winListeners.set(type, set);
        },
        removeEventListener(type: string, fn: (ev: unknown) => void) {
          winListeners.get(type)?.delete(fn);
        },
      };

      const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
      const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
      const origAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');

      Object.defineProperty(globalThis, 'window', { value: winMock, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'document', { value: docMock, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
        value: true,
        configurable: true,
        writable: true,
      });

      return {
        container: container as unknown as Element,
        entries,
        getIdx: () => idx,
        getBackCalls: () => backCalls,
        getPushCalls: () => pushCalls,
        getPathname: () => locationMock.pathname,
        flushPendingBacks: async () => {
          while (pendingBacks.length > 0) {
            const task = pendingBacks.shift()!;
            await act(async () => {
              task();
            });
          }
        },
        restore: () => {
          if (origWin) Object.defineProperty(globalThis, 'window', origWin);
          else delete (globalThis as Record<string, unknown>).window;
          if (origDoc) Object.defineProperty(globalThis, 'document', origDoc);
          else delete (globalThis as Record<string, unknown>).document;
          if (origAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', origAct);
          else delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
        },
      };
    }

    const offlineEp = {
      id: 'ep-offline-1',
      title: 'Offline Episode 1',
      displayTitle: 'Offline Episode 1',
      episodeNumber: '101',
    } as UnifiedEpisode;

    // 1a. Rapid double-click on closeEpisodeDetail() at depth === 1
    {
      const env = createRoutingEnv('/');
      let latest!: ReturnType<typeof useAppRouting>;
      function Harness() {
        latest = useAppRouting(null, [offlineEp]);
        return null;
      }
      const root = createRoot(env.container);
      try {
        await act(async () => {
          root.render(React.createElement(Harness));
        });
        await act(async () => {
          latest.openEpisodeDetail(offlineEp);
        });
        assert.equal(env.getPathname(), '/episode/ep-offline-1');
        assert.equal(env.entries.length, 2);

        // Fire two rapid closes BEFORE async popstate resolves
        await act(async () => {
          latest.closeEpisodeDetail();
          latest.closeEpisodeDetail();
        });
        await env.flushPendingBacks();

        assert.equal(env.getBackCalls(), 1);
        assert.equal(latest.detailEpisodeId, null);
        assert.equal(env.getPathname(), '/');
        assert.equal(env.entries.length, 2);
        assert.equal(env.getIdx(), 0);
      } finally {
        await act(async () => {
          root.unmount();
        });
        env.restore();
      }
    }

    // 1b. Rapid double-click on closeEpisodeDetail() at depth === 2 (/ -> /downloads -> /episode/ep-offline-1)
    {
      const env = createRoutingEnv('/');
      let latest!: ReturnType<typeof useAppRouting>;
      function Harness() {
        latest = useAppRouting(null, [offlineEp]);
        return null;
      }
      const root = createRoot(env.container);
      try {
        await act(async () => {
          root.render(React.createElement(Harness));
        });
        await act(async () => {
          latest.selectTab('downloads');
        });
        await act(async () => {
          latest.openEpisodeDetail(offlineEp);
        });
        assert.equal(env.getPathname(), '/episode/ep-offline-1');
        assert.equal(env.getIdx(), 2);

        await act(async () => {
          latest.closeEpisodeDetail();
          latest.closeEpisodeDetail();
        });
        await env.flushPendingBacks();

        assert.equal(env.getBackCalls(), 1);
        assert.equal(latest.detailEpisodeId, null);
        assert.equal(env.getPathname(), '/downloads');
        assert.equal(env.getIdx(), 1);
      } finally {
        await act(async () => {
          root.unmount();
        });
        env.restore();
      }
    }

    // 2a. Mount-time deep-link /episode/ep-offline-1 with pre-populated allPlayableEpisodes -> 0 pushState calls
    {
      const env = createRoutingEnv('/episode/ep-offline-1');
      let latest!: ReturnType<typeof useAppRouting>;
      function Harness() {
        latest = useAppRouting(null, [offlineEp]);
        return null;
      }
      const root = createRoot(env.container);
      try {
        await act(async () => {
          root.render(React.createElement(Harness));
        });
        assert.equal(latest.detailEpisodeId, 'ep-offline-1');
        assert.equal(env.getPathname(), '/episode/ep-offline-1');
        assert.equal(env.getPushCalls(), 0);
        assert.equal(env.entries.length, 1);
        assert.equal(env.getIdx(), 0);
      } finally {
        await act(async () => {
          root.unmount();
        });
        env.restore();
      }
    }

    // 2b. Mount-time deep-link /series/read-along/frankenstein with pre-populated catalog -> canonical replaceState, 0 pushState calls
    {
      const fakeCatalog = {
        episodes: [],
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

      const env = createRoutingEnv('/series/read-along/frankenstein');
      let latest!: ReturnType<typeof useAppRouting>;
      function Harness() {
        latest = useAppRouting(fakeCatalog, []);
        return null;
      }
      const root = createRoot(env.container);
      try {
        await act(async () => {
          root.render(React.createElement(Harness));
        });
        assert.equal(latest.activeTab, 'series');
        assert.equal(latest.seriesPath.seriesName, 'Frankenstein');
        assert.equal(env.getPathname(), '/catalog/read-along/frankenstein');
        assert.equal(env.getPushCalls(), 0);
        assert.equal(env.entries.length, 1);
      } finally {
        await act(async () => {
          root.unmount();
        });
        env.restore();
      }
    }
  });
});

describe('Vite config security, dev feeds & SW precache plugin', () => {
  it('defaults dev host to 127.0.0.1, honors HOST override, omits allowedHosts, and injects all 6 dev feeds only in serve mode', () => {
    const configFn = viteConfigExport as (env: ConfigEnv) => UserConfig;
    const savedEnv = {
      HOST: process.env.HOST,
      SWM_FULL_FEED_URL: process.env.SWM_FULL_FEED_URL,
      SWM_BONUS_FEED_URL: process.env.SWM_BONUS_FEED_URL,
      SWM_STORY_FEED_URL: process.env.SWM_STORY_FEED_URL,
      SWM_ALLNIGHT_FEED_URL: process.env.SWM_ALLNIGHT_FEED_URL,
      SWM_SNORETREK_FEED_URL: process.env.SWM_SNORETREK_FEED_URL,
      SWM_GBBO_FEED_URL: process.env.SWM_GBBO_FEED_URL,
    };

    try {
      delete process.env.HOST;
      process.env.SWM_FULL_FEED_URL = 'https://feeds.example.com/full';
      process.env.SWM_BONUS_FEED_URL = 'https://feeds.example.com/bonus';
      process.env.SWM_STORY_FEED_URL = 'https://feeds.example.com/story';
      process.env.SWM_ALLNIGHT_FEED_URL = 'https://feeds.example.com/allnight';
      process.env.SWM_SNORETREK_FEED_URL = 'https://feeds.example.com/snoretrek';
      process.env.SWM_GBBO_FEED_URL = 'https://feeds.example.com/gbbo';

      const serveCfg = configFn({ command: 'serve', mode: 'development' });
      assert.equal(serveCfg.server?.host, '127.0.0.1');
      assert.equal(serveCfg.server?.allowedHosts, undefined);

      const devFeeds = JSON.parse(String(serveCfg.define?.__DEV_SWM_FEEDS__));
      assert.deepEqual(devFeeds, {
        fullUrl: 'https://feeds.example.com/full',
        bonusUrl: 'https://feeds.example.com/bonus',
        storyUrl: 'https://feeds.example.com/story',
        allIntroAllNightUrl: 'https://feeds.example.com/allnight',
        snoreTrekUrl: 'https://feeds.example.com/snoretrek',
        gbboUrl: 'https://feeds.example.com/gbbo',
      });

      process.env.HOST = '0.0.0.0';
      const customHostCfg = configFn({ command: 'serve', mode: 'development' });
      assert.equal(customHostCfg.server?.host, '0.0.0.0');

      const buildCfg = configFn({ command: 'build', mode: 'production' });
      assert.equal(JSON.parse(String(buildCfg.define?.__DEV_SWM_FEEDS__)), null);
    } finally {
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    }
  });

  it('injects BUILD_HASH and PRECACHE_ASSETS into built sw.js and fails loudly if markers are missing', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-sw-plugin-'));
    try {
      const assetsDir = path.join(tmpDir, 'assets');
      await fs.mkdir(assetsDir, { recursive: true });
      await fs.writeFile(path.join(assetsDir, 'index-abc.js'), 'console.log(1);');
      await fs.writeFile(path.join(assetsDir, 'index-abc.css'), 'body{}');
      await fs.writeFile(path.join(assetsDir, 'opfsWriterWorker-def.js'), 'self.onmessage=()=>{}');
      await fs.writeFile(path.join(assetsDir, 'index-abc.js.map'), '{}');
      await fs.writeFile(
        path.join(tmpDir, 'sw.js'),
        "const BUILD_HASH = '';\nconst PRECACHE_ASSETS = [];\n"
      );

      const plugin = swPrecachePlugin();
      const fakeResolved = {
        root: tmpDir,
        base: '/',
        build: { outDir: '.', ssr: false },
      } as unknown as ResolvedConfig;

      const configResolvedHook = plugin.configResolved;
      if (typeof configResolvedHook === 'function') {
        configResolvedHook.call({} as never, fakeResolved);
      }
      const closeBundleHook = plugin.closeBundle;
      assert.equal(typeof closeBundleHook, 'function');
      await (closeBundleHook as () => Promise<void>)();

      const updatedSw = await fs.readFile(path.join(tmpDir, 'sw.js'), 'utf8');
      assert.match(updatedSw, /const BUILD_HASH = '[0-9a-f]{10}';/);
      assert.ok(updatedSw.includes('/assets/index-abc.js'));
      assert.ok(updatedSw.includes('/assets/index-abc.css'));
      assert.ok(updatedSw.includes('/assets/opfsWriterWorker-def.js'));
      assert.equal(updatedSw.includes('.map'), false);

      // Missing markers must throw loudly
      await fs.writeFile(path.join(tmpDir, 'sw.js'), 'const SOMETHING_ELSE = 1;\n');
      await assert.rejects(() => (closeBundleHook as () => Promise<void>)(), /markers/i);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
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
