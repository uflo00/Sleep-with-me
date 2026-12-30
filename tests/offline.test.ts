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
import {
  clearAllOfflineAudio,
  listOfflineDownloads,
  readOfflineMeta,
  resetOfflineStorageForTests,
  saveOfflineAudioFromResponse,
} from '../src/lib/offlineStorage.ts';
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

  it('plans bulk downloads with unplayed scope, next_5, and deduplication', () => {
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
    // s1e1 is finished; s1e2 is in progress on a re-listen so it should NOT be cleared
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
      }),
      '/downloads'
    );

    assert.equal(formatBytes(0), '0 MB');
    assert.equal(formatBytes(512 * 1024), '512 KB');
    assert.equal(formatBytes(45 * 1024 * 1024), '45 MB');
    assert.equal(formatBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB');
  });
});

interface MockStorageEnv {
  metaStore: Map<string, unknown>;
  audioStore: Map<string, unknown>;
  opfsFiles: Map<string, Uint8Array>;
  probeCreations: string[];
  writableAbortCalls: number;
  restore: () => void;
}

function installMockOfflineStorageEnv(options?: { enableOpfs?: boolean }): MockStorageEnv {
  const enableOpfs = options?.enableOpfs ?? true;
  const metaStore = new Map<string, unknown>();
  const audioStore = new Map<string, unknown>();
  const opfsFiles = new Map<string, Uint8Array>();
  const probeCreations: string[] = [];
  let writableAbortCalls = 0;

  const storesByName = new Map<string, Map<string, unknown>>([
    ['meta', metaStore],
    ['audio', audioStore],
  ]);

  const mockDb = {
    objectStoreNames: {
      contains: (name: string) => storesByName.has(name),
    },
    createObjectStore: (name: string) => {
      if (!storesByName.has(name)) storesByName.set(name, new Map());
    },
    close: () => {},
    onversionchange: null as (() => void) | null,
    onclose: null as (() => void) | null,
    transaction: (_storeNames: string | string[], _mode: string) => {
      const tx: {
        oncomplete: (() => void) | null;
        onerror: (() => void) | null;
        onabort: (() => void) | null;
        error: unknown;
        objectStore: (name: string) => unknown;
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore: (name: string) => {
          const store = storesByName.get(name)!;
          const makeReq = <T>(result: T) => {
            const req: { result: T; onsuccess: (() => void) | null; onerror: (() => void) | null } =
              { result, onsuccess: null, onerror: null };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          };
          return {
            get: (key: string) => makeReq(store.get(key)),
            getAll: () => makeReq(Array.from(store.values())),
            put: (value: unknown, key: string) => {
              store.set(key, value);
              return makeReq(key);
            },
            delete: (key: string) => {
              store.delete(key);
              return makeReq(undefined);
            },
            clear: () => {
              store.clear();
              return makeReq(undefined);
            },
          };
        },
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
  };

  const mockIndexedDb = {
    open: () => {
      const req: {
        result: typeof mockDb;
        error: unknown;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: mockDb,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  const audioDirHandle = {
    getFileHandle: async (name: string, opts?: { create?: boolean }) => {
      if (name.startsWith('.probe')) {
        probeCreations.push(name);
      }
      if (!opfsFiles.has(name)) {
        if (!opts?.create) throw new Error(`NotFoundError: ${name}`);
        opfsFiles.set(name, new Uint8Array(0));
      }
      return {
        createWritable: async () => {
          const chunks: Uint8Array[] = [];
          return {
            write: async (chunk: Uint8Array) => {
              chunks.push(new Uint8Array(chunk));
            },
            close: async () => {
              const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
              const out = new Uint8Array(total);
              let offset = 0;
              for (const c of chunks) {
                out.set(c, offset);
                offset += c.byteLength;
              }
              opfsFiles.set(name, out);
            },
            abort: async () => {
              writableAbortCalls += 1;
            },
          };
        },
        getFile: async () => {
          const bytes = opfsFiles.get(name) ?? new Uint8Array(0);
          return new File([new Uint8Array(bytes)], name, { type: 'audio/mpeg' });
        },
      };
    },
    removeEntry: async (name: string) => {
      opfsFiles.delete(name);
    },
    keys: async function* () {
      for (const k of Array.from(opfsFiles.keys())) {
        yield k;
      }
    },
  };

  let opfsDirExists = true;
  const rootDirHandle = {
    getDirectoryHandle: async (_name: string, opts?: { create?: boolean }) => {
      if (!opfsDirExists) {
        if (!opts?.create) throw new Error('NotFoundError');
        opfsDirExists = true;
      }
      return audioDirHandle;
    },
    removeEntry: async () => {
      opfsFiles.clear();
      opfsDirExists = false;
    },
  };

  const origIndexedDbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  Object.defineProperty(globalThis, 'indexedDB', {
    value: mockIndexedDb,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: enableOpfs
      ? {
          storage: {
            getDirectory: async () => rootDirHandle,
          },
        }
      : {},
    configurable: true,
  });

  resetOfflineStorageForTests();

  return {
    metaStore,
    audioStore,
    opfsFiles,
    probeCreations,
    get writableAbortCalls() {
      return writableAbortCalls;
    },
    restore: () => {
      resetOfflineStorageForTests();
      if (origIndexedDbDesc) {
        Object.defineProperty(globalThis, 'indexedDB', origIndexedDbDesc);
      } else {
        delete (globalThis as Record<string, unknown>).indexedDB;
      }
      if (origNavigatorDesc) {
        Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
      } else {
        delete (globalThis as Record<string, unknown>).navigator;
      }
    },
  };
}

describe('Offline storage (OPFS probe, abort, 0-byte, clearAll)', () => {
  it('memoizes the OPFS createWritable probe across concurrent downloads', async () => {
    const env = installMockOfflineStorageEnv({ enableOpfs: true });
    try {
      const ep1 = makeEpisode({ id: 'conc-1' });
      const ep2 = makeEpisode({ id: 'conc-2' });
      const res1 = new Response(new Uint8Array([1, 2, 3, 4]), {
        headers: { 'content-type': 'audio/mpeg', 'content-length': '4' },
      });
      const res2 = new Response(new Uint8Array([5, 6, 7, 8, 9]), {
        headers: { 'content-type': 'audio/mpeg', 'content-length': '5' },
      });

      const [m1, m2] = await Promise.all([
        saveOfflineAudioFromResponse({
          episode: ep1,
          cutKind: 'full',
          audioUrl: ep1.fullCut!.audioUrl,
          durationSec: 3600,
          response: res1,
        }),
        saveOfflineAudioFromResponse({
          episode: ep2,
          cutKind: 'full',
          audioUrl: ep2.fullCut!.audioUrl,
          durationSec: 3600,
          response: res2,
        }),
      ]);

      assert.equal(env.probeCreations.length, 1);
      assert.equal(m1.storageBackend, 'opfs');
      assert.equal(m2.storageBackend, 'opfs');
      assert.equal(m1.sizeBytes, 4);
      assert.equal(m2.sizeBytes, 5);
    } finally {
      env.restore();
    }
  });

  it('rejects immediately on a pre-aborted AbortSignal without touching OPFS or IDB', async () => {
    const env = installMockOfflineStorageEnv({ enableOpfs: true });
    try {
      const ep = makeEpisode({ id: 'pre-aborted' });
      const controller = new AbortController();
      controller.abort(new DOMException('Cancelled', 'AbortError'));
      const res = new Response(new Uint8Array([1, 2, 3]));

      await assert.rejects(
        () =>
          saveOfflineAudioFromResponse({
            episode: ep,
            cutKind: 'full',
            audioUrl: ep.fullCut!.audioUrl,
            durationSec: 3600,
            response: res,
            signal: controller.signal,
          }),
        (err: unknown) => err instanceof DOMException && err.name === 'AbortError'
      );

      assert.equal(env.opfsFiles.size, 0);
      assert.equal(env.metaStore.size, 0);
      assert.equal(env.audioStore.size, 0);
    } finally {
      env.restore();
    }
  });

  it('aborts OPFS stream mid-flight, calls writable.abort(), removes partial file, and writes no metadata', async () => {
    const env = installMockOfflineStorageEnv({ enableOpfs: true });
    try {
      const ep = makeEpisode({ id: 'abort-opfs' });
      const controller = new AbortController();
      let reads = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(ctrl) {
          reads += 1;
          if (reads === 1) {
            ctrl.enqueue(new Uint8Array([10, 20, 30]));
          } else {
            return new Promise<void>(() => {
              // stay pending until reader.cancel() resolves read()
            });
          }
        },
      });
      const res = new Response(stream, { headers: { 'content-type': 'audio/mpeg' } });

      const savePromise = saveOfflineAudioFromResponse({
        episode: ep,
        cutKind: 'full',
        audioUrl: ep.fullCut!.audioUrl,
        durationSec: 3600,
        response: res,
        signal: controller.signal,
        onProgress: () => {
          controller.abort();
        },
      });

      await assert.rejects(
        () => savePromise,
        (err: unknown) =>
          (err instanceof DOMException || err instanceof Error) && err.name === 'AbortError'
      );

      assert.ok(env.writableAbortCalls >= 1);
      assert.equal(env.opfsFiles.size, 0);
      assert.equal(env.metaStore.size, 0);
    } finally {
      env.restore();
    }
  });

  it('aborts IDB fallback stream mid-flight and leaves both IDB stores empty', async () => {
    const env = installMockOfflineStorageEnv({ enableOpfs: false });
    try {
      const ep = makeEpisode({ id: 'abort-idb' });
      const controller = new AbortController();
      let reads = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(ctrl) {
          reads += 1;
          if (reads === 1) {
            ctrl.enqueue(new Uint8Array([1, 2, 3, 4]));
          } else {
            return new Promise<void>(() => {});
          }
        },
      });
      const res = new Response(stream, { headers: { 'content-type': 'audio/mpeg' } });

      const savePromise = saveOfflineAudioFromResponse({
        episode: ep,
        cutKind: 'full',
        audioUrl: ep.fullCut!.audioUrl,
        durationSec: 3600,
        response: res,
        signal: controller.signal,
        onProgress: () => {
          controller.abort();
        },
      });

      await assert.rejects(
        () => savePromise,
        (err: unknown) =>
          (err instanceof DOMException || err instanceof Error) && err.name === 'AbortError'
      );

      assert.equal(env.metaStore.size, 0);
      assert.equal(env.audioStore.size, 0);
    } finally {
      env.restore();
    }
  });

  it('rejects 0-byte downloads across OPFS stream, IDB stream, and response.blob() paths', async () => {
    // 1. OPFS stream path
    const opfsEnv = installMockOfflineStorageEnv({ enableOpfs: true });
    try {
      const ep = makeEpisode({ id: 'zero-opfs' });
      const emptyStream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.close();
        },
      });
      await assert.rejects(
        () =>
          saveOfflineAudioFromResponse({
            episode: ep,
            cutKind: 'full',
            audioUrl: ep.fullCut!.audioUrl,
            durationSec: 3600,
            response: new Response(emptyStream),
          }),
        /0 bytes/i
      );
      assert.equal(opfsEnv.opfsFiles.size, 0);
      assert.equal(opfsEnv.metaStore.size, 0);
    } finally {
      opfsEnv.restore();
    }

    // 2. IDB stream path
    const idbEnv = installMockOfflineStorageEnv({ enableOpfs: false });
    try {
      const ep = makeEpisode({ id: 'zero-idb' });
      const emptyStream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.close();
        },
      });
      await assert.rejects(
        () =>
          saveOfflineAudioFromResponse({
            episode: ep,
            cutKind: 'full',
            audioUrl: ep.fullCut!.audioUrl,
            durationSec: 3600,
            response: new Response(emptyStream),
          }),
        /0 bytes/i
      );
      assert.equal(idbEnv.metaStore.size, 0);
      assert.equal(idbEnv.audioStore.size, 0);

      // 3. response.blob() fallback path (body: null)
      const blobOnlyResponse = {
        body: null,
        headers: new Headers({ 'content-type': 'audio/mpeg' }),
        blob: async () => new Blob([], { type: 'audio/mpeg' }),
      } as unknown as Response;

      await assert.rejects(
        () =>
          saveOfflineAudioFromResponse({
            episode: ep,
            cutKind: 'story',
            audioUrl: ep.storyCut!.audioUrl,
            durationSec: 2400,
            response: blobOnlyResponse,
          }),
        /0 bytes/i
      );
      assert.equal(idbEnv.metaStore.size, 0);
      assert.equal(idbEnv.audioStore.size, 0);
    } finally {
      idbEnv.restore();
    }
  });

  it('filters out legacy 0-byte metadata entries in listOfflineDownloads and readOfflineMeta', async () => {
    const env = installMockOfflineStorageEnv({ enableOpfs: false });
    try {
      const ep = makeEpisode({ id: 'legacy-zero' });
      const zeroMeta = makeMeta(ep, 'full', 0);
      env.metaStore.set(zeroMeta.key, zeroMeta);

      assert.deepEqual(await listOfflineDownloads(), []);
      assert.equal(await readOfflineMeta(zeroMeta.key), null);
    } finally {
      env.restore();
    }
  });

  it('wipes all OPFS files (including orphans and .probe) and clears both IDB stores in clearAllOfflineAudio', async () => {
    const env = installMockOfflineStorageEnv({ enableOpfs: true });
    try {
      const ep = makeEpisode({ id: 'tracked' });
      const validMeta = makeMeta(ep, 'full', 1024);
      const zeroMeta = makeMeta(makeEpisode({ id: 'corrupt-zero' }), 'full', 0);

      env.metaStore.set(validMeta.key, validMeta);
      env.metaStore.set(zeroMeta.key, zeroMeta);
      env.metaStore.set('corrupt-junk', { broken: true });
      env.audioStore.set('orphan-blob-key', new Blob([new Uint8Array([1, 2, 3])]));

      env.opfsFiles.set('tracked_file.audio', new Uint8Array([1, 2, 3]));
      env.opfsFiles.set('orphaned_partial.audio', new Uint8Array([4, 5]));
      env.opfsFiles.set('.probe_leftover', new Uint8Array(0));

      await clearAllOfflineAudio();

      assert.equal(env.opfsFiles.size, 0);
      assert.equal(env.metaStore.size, 0);
      assert.equal(env.audioStore.size, 0);
    } finally {
      env.restore();
    }
  });
});
