import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  SLEEP_FADE_WINDOW_SEC,
  SLEEP_MIN_FADE_VOLUME,
  evaluateSleepTimerClock,
  pauseSleepTimerClock,
  resumeSleepTimerClock,
} from '../src/lib/sleepTimer.ts';
import { resolveSleepTimerPlaybackVolume } from '../src/hooks/useSleepTimer.ts';
import { detectIosDevice, detectIosNonSafariBrowser } from '../src/hooks/usePwaInstall.ts';

const SW_SOURCE_PATH = path.resolve(import.meta.dirname, '..', 'public', 'sw.js');

interface MockResponseLike {
  ok: boolean;
  status: number;
  type: string;
  bodyText: string;
  headers: Headers;
  clone: () => MockResponseLike;
  text: () => Promise<string>;
}

function makeMockResponse(
  bodyText: string,
  options?: { ok?: boolean; status?: number; type?: string; contentType?: string }
): MockResponseLike {
  const headers = new Headers();
  if (options?.contentType !== undefined) {
    headers.set('content-type', options.contentType);
  }
  const res: MockResponseLike = {
    ok: options?.ok ?? true,
    status: options?.status ?? 200,
    type: options?.type ?? 'basic',
    bodyText,
    headers,
    clone: () => makeMockResponse(bodyText, options),
    text: async () => bodyText,
  };
  return res;
}

function createSwHarness(options?: {
  sourcePatch?: (src: string) => string;
  fetchImpl?: (input: unknown, init?: unknown) => Promise<MockResponseLike>;
}) {
  const rawSrc = fs.readFileSync(SW_SOURCE_PATH, 'utf8');
  const src = options?.sourcePatch ? options.sourcePatch(rawSrc) : rawSrc;

  const storeByCache = new Map<string, Map<string, MockResponseLike>>();
  const normalizeKey = (req: unknown): string => {
    const raw = typeof req === 'string' ? req : (req as { url: string }).url;
    const parsed = new URL(raw, 'https://swm.example.com');
    return parsed.pathname + parsed.search;
  };

  const getCache = (name: string) => {
    let map = storeByCache.get(name);
    if (!map) {
      map = new Map<string, MockResponseLike>();
      storeByCache.set(name, map);
    }
    return {
      put: async (req: unknown, res: MockResponseLike) => {
        map!.set(normalizeKey(req), res);
      },
      match: async (req: unknown) => map!.get(normalizeKey(req)),
      addAll: async (urls: string[]) => {
        for (const u of urls) {
          const r = await fetchMock(u);
          map!.set(normalizeKey(u), r);
        }
      },
    };
  };

  const cachesMock = {
    open: async (name: string) => getCache(name),
    keys: async () => Array.from(storeByCache.keys()),
    delete: async (name: string) => storeByCache.delete(name),
    match: async (req: unknown) => {
      const key = normalizeKey(req);
      for (const map of storeByCache.values()) {
        if (map.has(key)) return map.get(key);
      }
      return undefined;
    },
  };

  const listeners = new Map<string, Array<(event: unknown) => void>>();
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;

  const selfMock = {
    location: { origin: 'https://swm.example.com' },
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    skipWaiting: async () => {
      skipWaitingCalled = true;
    },
    clients: {
      claim: async () => {
        clientsClaimCalled = true;
      },
    },
  };

  const fetchMock =
    options?.fetchImpl ?? (async () => makeMockResponse('ok', { contentType: 'text/plain' }));

  const ResponseMock = {
    error: () => makeMockResponse('', { ok: false, status: 0, type: 'error' }),
  };

  const context = vm.createContext({
    self: selfMock,
    caches: cachesMock,
    fetch: fetchMock,
    URL,
    Headers,
    Response: ResponseMock,
    Promise,
    Set,
    Array,
    RegExp,
  });

  vm.runInContext(src, context);

  async function dispatchInstall() {
    const waitPromises: Promise<unknown>[] = [];
    for (const fn of listeners.get('install') ?? []) {
      fn({
        waitUntil: (p: Promise<unknown>) => {
          waitPromises.push(p);
        },
      });
    }
    await Promise.all(waitPromises);
  }

  function dispatchFetch(request: {
    url: string;
    method?: string;
    mode?: string;
    headers?: Headers;
  }): {
    responsePromise: Promise<MockResponseLike> | null;
    waitUntilPromises: Promise<unknown>[];
  } {
    let responsePromise: Promise<MockResponseLike> | null = null;
    const waitUntilPromises: Promise<unknown>[] = [];
    const reqObj = {
      url: request.url,
      method: request.method ?? 'GET',
      mode: request.mode ?? 'cors',
      headers: request.headers ?? new Headers(),
    };
    for (const fn of listeners.get('fetch') ?? []) {
      fn({
        request: reqObj,
        respondWith: (p: Promise<MockResponseLike>) => {
          responsePromise = p;
        },
        waitUntil: (p: Promise<unknown>) => {
          waitUntilPromises.push(p);
        },
      });
    }
    return { responsePromise, waitUntilPromises };
  }

  return {
    storeByCache,
    dispatchInstall,
    dispatchFetch,
    getSkipWaitingCalled: () => skipWaitingCalled,
    getClientsClaimCalled: () => clientsClaimCalled,
  };
}

describe('Wall-clock sleep timer', () => {
  it('computes accurate remaining time and expires after a long lock-screen jump', () => {
    const startMs = 1_000_000;
    const clock = { bankedRemainingMs: 15 * 60 * 1000, playingSinceMs: startMs };

    // Mid-way check
    const mid = evaluateSleepTimerClock(clock, startMs + 5 * 60 * 1000);
    assert.equal(mid.expired, false);
    assert.equal(mid.remainingSec, 10 * 60);
    assert.equal(mid.targetVolume, 1);

    // Jump straight past deadline (simulating throttled timers on locked iOS/Android screen)
    const afterDeadline = evaluateSleepTimerClock(clock, startMs + 15 * 60 * 1000 + 250);
    assert.equal(afterDeadline.expired, true);
    assert.equal(afterDeadline.remainingSec, 0);
    assert.equal(afterDeadline.targetVolume, 1);
  });

  it('freezes remaining time while paused and resumes from the banked balance', () => {
    const startMs = 10_000;
    const running = { bankedRemainingMs: 60_000, playingSinceMs: startMs };

    const paused = pauseSleepTimerClock(running, startMs + 20_000);
    assert.equal(paused.playingSinceMs, null);
    assert.equal(paused.bankedRemainingMs, 40_000);

    // Time passing while paused must not drain the timer
    const whilePaused = evaluateSleepTimerClock(paused, startMs + 500_000);
    assert.equal(whilePaused.expired, false);
    assert.equal(whilePaused.remainingSec, 40);
    assert.equal(whilePaused.targetVolume, 1);

    const resumed = resumeSleepTimerClock(paused, startMs + 500_000);
    assert.equal(resumed.playingSinceMs, startMs + 500_000);

    const afterResume = evaluateSleepTimerClock(resumed, startMs + 530_000);
    assert.equal(afterResume.expired, false);
    assert.equal(afterResume.remainingSec, 10);
  });

  it('fades volume linearly across the final 15 seconds down to the floor', () => {
    const startMs = 50_000;
    const clock = { bankedRemainingMs: 30_000, playingSinceMs: startMs };

    // Halfway through the 15s fade window (7.5s remaining)
    const halfFade = evaluateSleepTimerClock(
      clock,
      startMs + (30 - SLEEP_FADE_WINDOW_SEC / 2) * 1000
    );
    assert.equal(halfFade.expired, false);
    assert.ok(Math.abs(halfFade.targetVolume - 0.5) < 0.001);

    // Final 100ms clamps to SLEEP_MIN_FADE_VOLUME
    const nearEnd = evaluateSleepTimerClock(clock, startMs + 29_900);
    assert.equal(nearEnd.expired, false);
    assert.equal(nearEnd.targetVolume, SLEEP_MIN_FADE_VOLUME);
  });

  it('resolves target playback volume without loudness spikes during sleep timer fade-out', () => {
    const now = 100_000;

    // Off or end-of-episode mode (null clock) -> full volume
    assert.equal(resolveSleepTimerPlaybackVolume(null, now), 1);

    // Above 15s fade window -> full volume
    assert.equal(
      resolveSleepTimerPlaybackVolume(
        { bankedRemainingMs: 60_000, playingSinceMs: now - 10_000 },
        now
      ),
      1
    );

    // Running mid-fade (7.5s left) -> Auto Play next track stays at ~0.5 instead of spiking to 1.0
    const runningMidFade = resolveSleepTimerPlaybackVolume(
      { bankedRemainingMs: 20_000, playingSinceMs: now - 12_500 },
      now
    );
    assert.ok(Math.abs(runningMidFade - 0.5) < 0.001);

    // Paused mid-fade (7.5s banked, playingSinceMs: null) -> Resume stays at ~0.5 instead of spiking to 1.0
    const pausedMidFade = resolveSleepTimerPlaybackVolume(
      { bankedRemainingMs: 7_500, playingSinceMs: null },
      now
    );
    assert.ok(Math.abs(pausedMidFade - 0.5) < 0.001);

    // Already expired right before audio.play() -> starts at SLEEP_MIN_FADE_VOLUME until evaluateNow pauses
    const expiredVol = resolveSleepTimerPlaybackVolume(
      { bankedRemainingMs: 1_000, playingSinceMs: now - 2_000 },
      now
    );
    assert.equal(expiredVol, SLEEP_MIN_FADE_VOLUME);
  });
});

describe('PWA install detection', () => {
  it('detects classic iOS and desktop-mode iPadOS devices accurately', () => {
    assert.equal(
      detectIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'),
      true
    );
    assert.equal(
      detectIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5),
      true
    );
    assert.equal(
      detectIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0),
      false
    );
    assert.equal(
      detectIosDevice('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130.0.0.0 Mobile'),
      false
    );
  });

  it('distinguishes iOS non-Safari browsers from Safari', () => {
    assert.equal(
      detectIosNonSafariBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) CriOS/130.0.0.0'),
      true
    );
    assert.equal(
      detectIosNonSafariBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) FxiOS/130.0'),
      true
    );
    assert.equal(
      detectIosNonSafariBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
      ),
      false
    );
  });
});

describe('Service Worker precaching & event.waitUntil', () => {
  it('exposes build-injectable BUILD_HASH and PRECACHE_ASSETS markers', () => {
    const swSrc = fs.readFileSync(SW_SOURCE_PATH, 'utf8');
    assert.ok(swSrc.includes("const BUILD_HASH = '';"));
    assert.ok(swSrc.includes('const PRECACHE_ASSETS = [];'));
  });

  it('precaches SHELL_URLS and injected PRECACHE_ASSETS including worker bundles on install', async () => {
    const requested: string[] = [];
    const harness = createSwHarness({
      sourcePatch: (src) =>
        src
          .replace("const BUILD_HASH = '';", "const BUILD_HASH = 'deadbeef01';")
          .replace(
            'const PRECACHE_ASSETS = [];',
            'const PRECACHE_ASSETS = ["/assets/index-abc.js", "/assets/index-abc.css", "/assets/opfsWriterWorker-xyz.js"];'
          ),
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : (input as { url: string }).url;
        requested.push(url);
        return makeMockResponse(`body:${url}`, { contentType: 'text/html' });
      },
    });

    await harness.dispatchInstall();
    assert.equal(harness.getSkipWaitingCalled(), true);

    const cache = harness.storeByCache.get('swm-pwa-v8-deadbeef01');
    assert.ok(cache, 'expected versioned cache swm-pwa-v8-deadbeef01');
    assert.ok(cache.has('/'));
    assert.ok(cache.has('/assets/index-abc.js'));
    assert.ok(cache.has('/assets/index-abc.css'));
    assert.ok(cache.has('/assets/opfsWriterWorker-xyz.js'));
    assert.ok(requested.includes('/assets/opfsWriterWorker-xyz.js'));
  });

  it('falls back to extracting /assets/* URLs from root HTML when PRECACHE_ASSETS is empty', async () => {
    const html = [
      '<!doctype html><html><head>',
      '<link rel="stylesheet" href="/assets/index-111.css">',
      "<link rel=\"stylesheet\" href='/assets/single-quoted.css' />",
      '<script type="module" src="/assets/index-222.js"></script>',
      '<script src="/assets/with-query.js?v=123"></script>',
      "<link rel=\"stylesheet\" href='/assets/with-hash.css#v1' />",
      '<script src="/assets/query-and-hash.js?k=1#frag"></script>',
      '<script src="/not-assets/ignore.js"></script>',
      '<img src="https://cdn.example.com/assets/external.png" />',
      '<script src="/assets/mismatched-quote.js\'></script>',
      '</head></html>',
    ].join('');

    const requested: string[] = [];
    const harness = createSwHarness({
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : (input as { url: string }).url;
        requested.push(url);
        if (url === '/') {
          return makeMockResponse(html, { contentType: 'text/html; charset=utf-8' });
        }
        return makeMockResponse(`asset:${url}`, { contentType: 'application/javascript' });
      },
    });

    await harness.dispatchInstall();

    const cache = harness.storeByCache.get('swm-pwa-v8');
    assert.ok(cache);
    assert.ok(cache.has('/'));
    assert.ok(cache.has('/assets/index-111.css'));
    assert.ok(cache.has('/assets/single-quoted.css'));
    assert.ok(cache.has('/assets/index-222.js'));
    assert.ok(cache.has('/assets/with-query.js?v=123'));
    assert.ok(cache.has('/assets/with-hash.css'));
    assert.ok(cache.has('/assets/query-and-hash.js?k=1'));
    assert.equal(cache.has('/not-assets/ignore.js'), false);
    assert.equal(cache.has('/assets/external.png'), false);
    assert.equal(cache.has('/assets/mismatched-quote.js'), false);
    assert.ok(requested.includes('/assets/with-query.js?v=123'));
    assert.ok(requested.includes('/assets/with-hash.css'));
    assert.equal(requested.some((u) => u.includes('#')), false);
  });

  it('caches root shell for uppercase/mixed-case Content-Type: TEXT/HTML navigation responses', async () => {
    const harness = createSwHarness({
      fetchImpl: async () =>
        makeMockResponse('<html>UPPER</html>', { contentType: 'TEXT/HTML; charset=utf-8' }),
    });

    const initialCache = new Map<string, MockResponseLike>([
      ['/', makeMockResponse('<html>STALE_SHELL</html>', { contentType: 'text/html' })],
    ]);
    harness.storeByCache.set('swm-pwa-v8', initialCache);

    const nav = harness.dispatchFetch({
      url: 'https://swm.example.com/episode/upper-case-header',
      mode: 'navigate',
    });
    assert.ok(nav.responsePromise);
    assert.equal(nav.waitUntilPromises.length, 1);
    await nav.responsePromise;
    await Promise.all(nav.waitUntilPromises);

    assert.equal(harness.storeByCache.get('swm-pwa-v8')?.get('/')?.bodyText, '<html>UPPER</html>');
  });

  it('synchronously wraps navigation, /assets/*, and SWR cache writes in event.waitUntil and guards non-HTML navigation', async () => {
    let fetchCount = 0;
    const harness = createSwHarness({
      fetchImpl: async (input) => {
        fetchCount += 1;
        const url = typeof input === 'string' ? input : (input as { url: string }).url;
        if (url.endsWith('/episode/1')) {
          return makeMockResponse('<html>app</html>', { contentType: 'text/html; charset=utf-8' });
        }
        if (url.endsWith('/download.xml')) {
          return makeMockResponse('<rss/>', { contentType: 'application/xml' });
        }
        return makeMockResponse(`fresh-${fetchCount}`, { contentType: 'application/octet-stream' });
      },
    });

    // 1. HTML navigation caches '/' and calls event.waitUntil synchronously
    const nav = harness.dispatchFetch({
      url: 'https://swm.example.com/episode/1',
      mode: 'navigate',
    });
    assert.ok(nav.responsePromise);
    assert.equal(nav.waitUntilPromises.length, 1);
    await nav.responsePromise;
    await Promise.all(nav.waitUntilPromises);
    assert.equal(harness.storeByCache.get('swm-pwa-v8')?.get('/')?.bodyText, '<html>app</html>');

    // 2. Non-HTML navigation must NOT overwrite cached '/'
    const nonHtmlNav = harness.dispatchFetch({
      url: 'https://swm.example.com/download.xml',
      mode: 'navigate',
    });
    assert.ok(nonHtmlNav.responsePromise);
    await nonHtmlNav.responsePromise;
    await Promise.all(nonHtmlNav.waitUntilPromises);
    assert.equal(harness.storeByCache.get('swm-pwa-v8')?.get('/')?.bodyText, '<html>app</html>');

    // 3. /assets/* cache miss caches via waitUntil, second hit serves cached without extra fetch
    const asset1 = harness.dispatchFetch({
      url: 'https://swm.example.com/assets/chunk-1.js',
    });
    assert.equal(asset1.waitUntilPromises.length, 1);
    const asset1Res = await asset1.responsePromise;
    await Promise.all(asset1.waitUntilPromises);
    assert.ok(asset1Res?.ok);
    const countAfterMiss = fetchCount;

    const asset2 = harness.dispatchFetch({
      url: 'https://swm.example.com/assets/chunk-1.js',
    });
    const asset2Res = await asset2.responsePromise;
    await Promise.all(asset2.waitUntilPromises);
    assert.equal(asset2Res?.bodyText, asset1Res?.bodyText);
    assert.equal(fetchCount, countAfterMiss);

    // 4. SWR icon: seed cache, verify immediate cached response AND waitUntil updates cache in background
    const iconCache = harness.storeByCache.get('swm-pwa-v8')!;
    iconCache.set('/icons/icon-192.png', makeMockResponse('stale-icon'));

    const swr = harness.dispatchFetch({
      url: 'https://swm.example.com/icons/icon-192.png',
    });
    assert.equal(swr.waitUntilPromises.length, 1);
    const immediateRes = await swr.responsePromise;
    assert.equal(immediateRes?.bodyText, 'stale-icon');
    await Promise.all(swr.waitUntilPromises);
    assert.notEqual(iconCache.get('/icons/icon-192.png')?.bodyText, 'stale-icon');
  });

  it('bypasses /api/*, /feeds/* endpoints, range requests, and cross-origin URLs', () => {
    const harness = createSwHarness();
    const bypassCases = [
      { url: 'https://swm.example.com/api/mapping.json' },
      { url: 'https://swm.example.com/feeds/manifest.json' },
      { url: 'https://swm.example.com/feeds/star-trek.xml' },
      { url: 'https://swm.example.com/feeds/plus/star-trek.xml?f=tok' },
      { url: 'https://cdn.other.com/assets/audio.mp3' },
      {
        url: 'https://swm.example.com/assets/index.js',
        headers: new Headers({ range: 'bytes=0-100' }),
      },
      { url: 'https://swm.example.com/assets/index.js', method: 'POST' },
    ];

    for (const req of bypassCases) {
      const result = harness.dispatchFetch(req);
      assert.equal(result.responsePromise, null, `expected bypass for ${req.url}`);
      assert.equal(result.waitUntilPromises.length, 0);
    }
  });
});
