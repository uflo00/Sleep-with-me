import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  applyPlaybackRate,
  ensureManagedAudioElement,
  isAudioLoadedForTrack,
  persistOutgoingTrackProgress,
  SEEK_END_CLAMP_SEC,
} from '../src/hooks/player/audioUtils.ts';
import { createAudioSeekQueue } from '../src/hooks/player/useAudioSeekQueue.ts';
import { useBedtimePlayer } from '../src/hooks/useBedtimePlayer.ts';
import { fetchFeedsManifest, resetFeedsManifestCache } from '../src/hooks/usePodcastFeeds.ts';
import { createTimeoutSignal, loadClientCatalog } from '../src/lib/catalog/client.ts';
import { startAppViewTransition } from '../src/lib/viewTransitions.ts';
import type { AudioCut, ProgressEntry, UnifiedEpisode } from '../src/types/podcast.ts';

function makeAudioCut(overrides?: Partial<AudioCut>): AudioCut {
  return {
    kind: 'full',
    feed: 'full',
    title: 'Full Episode',
    audioUrl: 'https://cdn.example.com/ep.mp3',
    durationSec: 3600,
    durationLabel: '60m',
    pubDate: '2025-01-01T00:00:00Z',
    guid: 'guid-1',
    ...overrides,
  };
}

function createMockAudioElement() {
  const listeners = new Map<string, Set<() => void>>();
  let playbackRate = 1;
  let defaultPlaybackRate = 1;
  let playbackRateWrites = 0;
  let defaultPlaybackRateWrites = 0;
  const attrs = new Map<string, string>();

  const audio = {
    preload: '',
    hidden: false,
    isConnected: true,
    src: '',
    paused: true,
    ended: false,
    readyState: 0,
    duration: 3600,
    currentTime: 0,
    get playbackRate() {
      return playbackRate;
    },
    set playbackRate(v: number) {
      playbackRateWrites += 1;
      playbackRate = v;
    },
    get defaultPlaybackRate() {
      return defaultPlaybackRate;
    },
    set defaultPlaybackRate(v: number) {
      defaultPlaybackRateWrites += 1;
      defaultPlaybackRate = v;
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value);
    },
    addEventListener(type: string, fn: () => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string) {
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn();
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
    get playbackRateWrites() {
      return playbackRateWrites;
    },
    get defaultPlaybackRateWrites() {
      return defaultPlaybackRateWrites;
    },
  };

  return audio;
}

describe('FE P1-1: Catalog client AbortSignal compatibility', () => {
  it('works when AbortSignal.any and AbortSignal.timeout are unavailable', async () => {
    const origAnyDesc = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    const origTimeoutDesc = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');

    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true, writable: true });
    Object.defineProperty(AbortSignal, 'timeout', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      // 1. Pre-aborted parent signal preserves custom reason
      const preController = new AbortController();
      const customReason = new DOMException('User cancelled', 'AbortError');
      preController.abort(customReason);
      const preHandle = createTimeoutSignal(preController.signal, 50);
      assert.equal(preHandle.signal.aborted, true);
      assert.equal(preHandle.signal.reason, customReason);
      preHandle.cleanup();

      // 2. Mid-flight parent abort propagates reason and clears timer
      const parentController = new AbortController();
      const midHandle = createTimeoutSignal(parentController.signal, 5000);
      assert.equal(midHandle.signal.aborted, false);
      const midReason = new DOMException('Unmount abort', 'AbortError');
      parentController.abort(midReason);
      assert.equal(midHandle.signal.aborted, true);
      assert.equal(midHandle.signal.reason, midReason);
      midHandle.cleanup();

      // 3. Timeout expiration produces TimeoutError and detaches parent listener
      const slowParent = new AbortController();
      const timeoutHandle = createTimeoutSignal(slowParent.signal, 15);
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(timeoutHandle.signal.aborted, true);
      assert.equal((timeoutHandle.signal.reason as Error).name, 'TimeoutError');
      timeoutHandle.cleanup();

      // 4. Normal completion cleanup() cancels timer and detaches parent listener (idempotent)
      const normalParent = new AbortController();
      const cleanHandle = createTimeoutSignal(normalParent.signal, 20);
      cleanHandle.cleanup();
      cleanHandle.cleanup();
      await new Promise((r) => setTimeout(r, 35));
      assert.equal(cleanHandle.signal.aborted, false);
      normalParent.abort(new DOMException('Late abort', 'AbortError'));
      assert.equal(cleanHandle.signal.aborted, false);
    } finally {
      if (origAnyDesc) Object.defineProperty(AbortSignal, 'any', origAnyDesc);
      if (origTimeoutDesc) Object.defineProperty(AbortSignal, 'timeout', origTimeoutDesc);
    }
  });

  it('loads catalog end-to-end when AbortSignal.any and AbortSignal.timeout are missing', async () => {
    const origAnyDesc = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    const origTimeoutDesc = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
    const origFetch = globalThis.fetch;

    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true, writable: true });
    Object.defineProperty(AbortSignal, 'timeout', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
        <channel>
          <title>Sleep With Me</title>
          <item>
            <title>Episode 101: Gentle Train</title>
            <guid>ep-101</guid>
            <pubDate>Mon, 01 Jan 2025 00:00:00 GMT</pubDate>
            <enclosure url="https://cdn.example.com/ep101.mp3" type="audio/mpeg" length="1000" />
            <itunes:duration>01:00:00</itunes:duration>
          </item>
        </channel>
      </rss>`;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/mapping')) {
        return new Response(null, { status: 404 });
      }
      return new Response(sampleRss, {
        status: 200,
        headers: { 'content-type': 'application/xml' },
      });
    }) as typeof fetch;

    try {
      const controller = new AbortController();
      const catalog = await loadClientCatalog(
        {
          fullUrl: 'https://feeds.example.com/full.xml',
          bonusUrl: '',
          storyUrl: '',
          allIntroAllNightUrl: '',
          snoreTrekUrl: '',
          gbboUrl: '',
        },
        {
          forceRefresh: true,
          mappingOverride: {
            version: 2,
            updatedAt: '2025-01-01T00:00:00Z',
            taxonomy: { categories: [], series: [] },
            episodes: {},
          },
          signal: controller.signal,
        }
      );

      assert.equal(catalog.episodes.length, 1);
      assert.equal(catalog.episodes[0].title, 'Episode 101: Gentle Train');
    } finally {
      globalThis.fetch = origFetch;
      if (origAnyDesc) Object.defineProperty(AbortSignal, 'any', origAnyDesc);
      if (origTimeoutDesc) Object.defineProperty(AbortSignal, 'timeout', origTimeoutDesc);
    }
  });

  it('rejects captive-portal HTTP 200 HTML responses without returning an empty catalog (T5-FE-2)', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('<!doctype html><html><body>Sign in to Wi-Fi</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;

    try {
      await assert.rejects(
        () =>
          loadClientCatalog(
            {
              fullUrl: 'https://feeds.example.com/full.xml',
              bonusUrl: '',
              storyUrl: '',
              allIntroAllNightUrl: '',
              snoreTrekUrl: '',
              gbboUrl: '',
            },
            {
              forceRefresh: true,
              mappingOverride: {
                version: 2,
                updatedAt: '2025-01-01T00:00:00Z',
                taxonomy: { categories: [], series: [] },
                episodes: {},
              },
            }
          ),
        /Invalid RSS|<item>/i
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('FE P1-4 & FE P2-1: Track load identity & playbackRate helpers', () => {
  it('guards track identity against mid-switch state and mismatched loaded audio.src', () => {
    const trackA = { episodeId: 'ep-a', cutKind: 'full' as const };
    const trackB = { episodeId: 'ep-b', cutKind: 'full' as const };

    // Mid-switch: never treated as loaded/same-track
    assert.equal(isAudioLoadedForTrack(trackA, trackA, 'https://cdn/a.mp3', true), false);

    // Track B selected while audio.src still holds Track A
    assert.equal(isAudioLoadedForTrack(trackA, trackB, 'https://cdn/a.mp3', false), false);

    // Empty audioSrc is not loaded
    assert.equal(isAudioLoadedForTrack(trackA, trackA, '', false), false);
    assert.equal(isAudioLoadedForTrack(trackA, trackA, null, false), false);

    // Exact loaded match with truthy src and not switching
    assert.equal(isAudioLoadedForTrack(trackA, trackA, 'https://cdn/a.mp3', false), true);
  });

  it('skips outgoing progress persistence while switching or when unloaded', () => {
    const mockAudio = createMockAudioElement();
    mockAudio.src = 'https://cdn.example.com/a.mp3';
    mockAudio.currentTime = 450;
    const savedCalls: Array<{ epId: string; pos: number }> = [];
    const cut = makeAudioCut();
    const progressMap: Record<string, ProgressEntry> = {};

    persistOutgoingTrackProgress(
      mockAudio as unknown as HTMLAudioElement,
      'ep-b',
      cut,
      true,
      false,
      progressMap,
      (epId, _kind, pos) => savedCalls.push({ epId, pos })
    );
    assert.equal(savedCalls.length, 0);

    persistOutgoingTrackProgress(
      mockAudio as unknown as HTMLAudioElement,
      'ep-a',
      cut,
      false,
      false,
      progressMap,
      (epId, _kind, pos) => savedCalls.push({ epId, pos })
    );
    assert.equal(savedCalls.length, 1);
    assert.equal(savedCalls[0].epId, 'ep-a');
    assert.equal(savedCalls[0].pos, 450);
  });

  it('sets both defaultPlaybackRate and playbackRate without redundant writes and ignores invalid rates', () => {
    const mockAudio = createMockAudioElement();

    applyPlaybackRate(mockAudio as unknown as HTMLAudioElement, 0.85);
    assert.equal(mockAudio.defaultPlaybackRate, 0.85);
    assert.equal(mockAudio.playbackRate, 0.85);
    assert.equal(mockAudio.defaultPlaybackRateWrites, 1);
    assert.equal(mockAudio.playbackRateWrites, 1);

    // Redundant call does not re-write properties
    applyPlaybackRate(mockAudio as unknown as HTMLAudioElement, 0.85);
    assert.equal(mockAudio.defaultPlaybackRateWrites, 1);
    assert.equal(mockAudio.playbackRateWrites, 1);

    // Invalid rates are ignored
    for (const invalid of [NaN, 0, -1, Infinity, -Infinity]) {
      applyPlaybackRate(mockAudio as unknown as HTMLAudioElement, invalid);
    }
    assert.equal(mockAudio.defaultPlaybackRate, 0.85);
    assert.equal(mockAudio.playbackRate, 0.85);

    // ensureManagedAudioElement configures both properties
    const managed = ensureManagedAudioElement(mockAudio as unknown as HTMLAudioElement, 1.25);
    assert.equal(managed.defaultPlaybackRate, 1.25);
    assert.equal(managed.playbackRate, 1.25);
  });
});

describe('FE P2-2: Deferred audio seek queue', () => {
  it('cancels a pending restore seek when clearPendingSeek is called before loadedmetadata (seekTo(0))', () => {
    const queue = createAudioSeekQueue();
    const audio = createMockAudioElement();
    audio.readyState = 0;
    audio.currentTime = 0;

    queue.scheduleSeekOnReady(audio as unknown as HTMLAudioElement, 1200, true);
    assert.equal(audio.listenerCount('loadedmetadata'), 1);

    // Unconditional clearPendingSeek() (as seekTo(0) now calls)
    queue.clearPendingSeek();
    assert.equal(audio.listenerCount('loadedmetadata'), 0);

    audio.dispatch('loadedmetadata');
    assert.equal(audio.currentTime, 0);
  });

  it('clears a waitForMetadata seek even when readyState >= 1 and replaces/clamps active seeks cleanly', () => {
    const queue = createAudioSeekQueue();
    const audio = createMockAudioElement();
    audio.readyState = 1;
    audio.duration = 1000;
    audio.currentTime = 10;

    queue.scheduleSeekOnReady(audio as unknown as HTMLAudioElement, 500, true);
    queue.clearPendingSeek();
    audio.dispatch('loadedmetadata');
    assert.equal(audio.currentTime, 10);

    // Replace seek A with seek B and verify clamping near duration end
    audio.readyState = 0;
    queue.scheduleSeekOnReady(audio as unknown as HTMLAudioElement, 300, true);
    queue.scheduleSeekOnReady(audio as unknown as HTMLAudioElement, 999.9, true);
    assert.equal(audio.listenerCount('loadedmetadata'), 1);

    audio.dispatch('loadedmetadata');
    assert.equal(audio.currentTime, 1000 - SEEK_END_CLAMP_SEC);
    assert.equal(audio.listenerCount('loadedmetadata'), 0);
  });
});

describe('FE P2-5: Podcast feeds manifest fetch retry & caching', () => {
  it('does not stick on network errors, non-OK responses, or invalid payloads, and deduplicates/caches successes', async () => {
    const origFetch = globalThis.fetch;
    resetFeedsManifestCache();

    try {
      // 1. Network error -> null, next healthy call retries & succeeds
      globalThis.fetch = (async () => {
        throw new TypeError('Offline');
      }) as typeof fetch;
      assert.equal(await fetchFeedsManifest(), null);

      // 2. Non-OK 503 -> null, does not stick
      globalThis.fetch = (async () => new Response('down', { status: 503 })) as typeof fetch;
      assert.equal(await fetchFeedsManifest(), null);

      // 3. Invalid payload (missing entries array) -> null, does not stick
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ generatedAt: '2025-01-01' }), { status: 200 })) as typeof fetch;
      assert.equal(await fetchFeedsManifest(), null);

      // 4. Concurrent in-flight calls deduplicate to a single fetch & cache result
      let fetchCalls = 0;
      const validManifest = {
        generatedAt: '2025-01-01T00:00:00Z',
        entries: [],
      };
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return new Response(JSON.stringify(validManifest), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      const [r1, r2] = await Promise.all([fetchFeedsManifest(), fetchFeedsManifest()]);
      assert.equal(fetchCalls, 1);
      assert.deepEqual(r1, validManifest);
      assert.deepEqual(r2, validManifest);

      // 5. Cached manifest serves subsequent calls with 0 additional fetches
      const r3 = await fetchFeedsManifest();
      assert.equal(fetchCalls, 1);
      assert.deepEqual(r3, validManifest);
    } finally {
      resetFeedsManifestCache();
      globalThis.fetch = origFetch;
    }
  });

  it('prevents a stale pre-reset in-flight response from poisoning cachedManifest', async () => {
    const origFetch = globalThis.fetch;
    resetFeedsManifestCache();

    const manifestV1 = { generatedAt: '2025-01-01T00:00:00Z', entries: [] };
    const manifestV2 = { generatedAt: '2026-01-01T00:00:00Z', entries: [] };

    type DeferredResponse = { resolve: (res: Response) => void };
    const pending: DeferredResponse[] = [];
    let fetchCount = 0;

    globalThis.fetch = (() => {
      fetchCount += 1;
      return new Promise<Response>((resolve) => {
        pending.push({ resolve });
      });
    }) as unknown as typeof fetch;

    try {
      // Case A: reset while fetch #1 is in-flight, immediately start fetch #2, resolve #1 first
      const pOld = fetchFeedsManifest();
      resetFeedsManifestCache();
      const pNew = fetchFeedsManifest();
      assert.equal(fetchCount, 2);

      pending[0].resolve(
        new Response(JSON.stringify(manifestV1), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
      assert.deepEqual(await pOld, manifestV1);

      // While fetch #2 is still in-flight, a third caller must join fetch #2 instead of reading stale V1
      const pThird = fetchFeedsManifest();
      assert.equal(fetchCount, 2);

      pending[1].resolve(
        new Response(JSON.stringify(manifestV2), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
      assert.deepEqual(await pNew, manifestV2);
      assert.deepEqual(await pThird, manifestV2);
      assert.deepEqual(await fetchFeedsManifest(), manifestV2);
      assert.equal(fetchCount, 2);

      // Case B: reset with no concurrent second request yet; stale response resolves before next call
      resetFeedsManifestCache();
      const pStale = fetchFeedsManifest();
      assert.equal(fetchCount, 3);
      resetFeedsManifestCache();

      pending[2].resolve(
        new Response(JSON.stringify(manifestV1), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
      assert.deepEqual(await pStale, manifestV1);

      const pFresh = fetchFeedsManifest();
      assert.equal(fetchCount, 4);
      pending[3].resolve(
        new Response(JSON.stringify(manifestV2), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
      assert.deepEqual(await pFresh, manifestV2);
    } finally {
      resetFeedsManifestCache();
      globalThis.fetch = origFetch;
    }
  });
});

describe('FE P2-10: Overlapping View Transitions race guard', () => {
  function createMockDom(options?: { reducedMotion?: boolean }) {
    const elementsByAttr = new Map<string, Array<{ style: { viewTransitionName: string }; getBoundingClientRect: () => { width: number; height: number } }>>();
    const root = { dataset: {} as Record<string, string | undefined> };
    const transitions: Array<{
      update: () => void | Promise<void>;
      resolveFinished: () => void;
      rejectFinished: (err: unknown) => void;
    }> = [];

    let throwOnAllStart = false;

    const doc = {
      documentElement: root,
      querySelectorAll: (selector: string) => elementsByAttr.get(selector) ?? [],
      startViewTransition: (
        arg: (() => void | Promise<void>) | { update: () => void | Promise<void>; types?: string[] }
      ) => {
        if (throwOnAllStart) {
          throw new Error('startViewTransition failed');
        }
        const updateFn = typeof arg === 'function' ? arg : arg.update;
        let resolveFinished!: () => void;
        let rejectFinished!: (err: unknown) => void;
        const finished = new Promise<void>((res, rej) => {
          resolveFinished = res;
          rejectFinished = rej;
        });
        transitions.push({ update: updateFn, resolveFinished, rejectFinished });
        return {
          finished,
          ready: Promise.resolve(),
          updateCallbackDone: Promise.resolve(),
        };
      },
    };

    const win = {
      matchMedia: () => ({ matches: Boolean(options?.reducedMotion) }),
    };

    const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const origWinDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');

    Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });

    const makeEl = () => ({
      style: { viewTransitionName: '' },
      getBoundingClientRect: () => ({ width: 100, height: 100 }),
    });

    return {
      root,
      transitions,
      elementsByAttr,
      makeEl,
      setThrowOnAllStart: (v: boolean) => {
        throwOnAllStart = v;
      },
      restore: () => {
        if (origDocDesc) Object.defineProperty(globalThis, 'document', origDocDesc);
        else delete (globalThis as Record<string, unknown>).document;
        if (origWinDesc) Object.defineProperty(globalThis, 'window', origWinDesc);
        else delete (globalThis as Record<string, unknown>).window;
      },
    };
  }

  it('prevents an aborted transition T1 from wiping T2 morph names, vtDirection, or destination tags', async () => {
    const dom = createMockDom();
    try {
      const el1 = dom.makeEl();
      const el2 = dom.makeEl();
      dom.elementsByAttr.set('[data-vt-key="ep:1"]', [el1]);
      dom.elementsByAttr.set('[data-vt-key="ep:2"]', [el2]);

      let u1Ran = false;
      let u2Ran = false;

      // Start T1 with direction 'nav-back'
      startAppViewTransition(
        () => {
          u1Ran = true;
        },
        { direction: 'nav-back', morphKey: 'ep:1' }
      );
      assert.equal(el1.style.viewTransitionName, 'shared-artwork');
      assert.equal(dom.root.dataset.vtDirection, 'nav-back');

      // Start T2 synchronously with the SAME direction 'nav-back' before T1 settles
      startAppViewTransition(
        () => {
          u2Ran = true;
        },
        { direction: 'nav-back', morphKey: 'ep:2' }
      );
      assert.equal(el1.style.viewTransitionName, '');
      assert.equal(el2.style.viewTransitionName, 'shared-artwork');
      assert.equal(dom.root.dataset.vtDirection, 'nav-back');

      // Superseded T1's performUpdate still executes update(), without mutating T2's morphs
      await dom.transitions[0].update();
      assert.equal(u1Ran, true);
      assert.equal(el2.style.viewTransitionName, 'shared-artwork');

      // T1 aborts and its .finally() runs before T2 finishes -> must NOT clear T2!
      dom.transitions[0].rejectFinished(new DOMException('Skipped', 'AbortError'));
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(el2.style.viewTransitionName, 'shared-artwork');
      assert.equal(dom.root.dataset.vtDirection, 'nav-back');

      // T2 runs performUpdate and finishes -> now morphs and vtDirection clear cleanly
      await dom.transitions[1].update();
      assert.equal(u2Ran, true);
      assert.equal(el2.style.viewTransitionName, 'shared-artwork');

      dom.transitions[1].resolveFinished();
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(el2.style.viewTransitionName, '');
      assert.equal(dom.root.dataset.vtDirection, undefined);
    } finally {
      dom.restore();
    }
  });

  it('cleans up and runs update synchronously on startViewTransition error or reduced motion', () => {
    const dom = createMockDom();
    try {
      const el = dom.makeEl();
      dom.elementsByAttr.set('[data-vt-key="ep:err"]', [el]);
      dom.setThrowOnAllStart(true);

      let fallbackRan = false;
      startAppViewTransition(
        () => {
          fallbackRan = true;
        },
        { direction: 'crossfade', morphKey: 'ep:err' }
      );

      assert.equal(fallbackRan, true);
      assert.equal(el.style.viewTransitionName, '');
      assert.equal(dom.root.dataset.vtDirection, undefined);
    } finally {
      dom.restore();
    }

    const reducedDom = createMockDom({ reducedMotion: true });
    try {
      let reducedRan = false;
      startAppViewTransition(
        () => {
          reducedRan = true;
        },
        { direction: 'tab-left' }
      );
      assert.equal(reducedRan, true);
      assert.equal(reducedDom.transitions.length, 0);
    } finally {
      reducedDom.restore();
    }
  });
});

describe('FE P1-4 / P2-3: Sleep timer pauses on track-switch error exits', () => {
  it('pauses sleep timer when switching tracks fails offline or when audio.play() rejects', async () => {
    const audioListeners = new Map<string, Set<() => void>>();
    const docListeners = new Map<string, Set<() => void>>();
    const intervals = new Map<number, () => void>();
    let nextIntervalId = 1;
    let fakeNow = 1_000_000;
    let online = true;
    let playRejectError: Error | null = null;
    const storage = new Map<string, string>();
    const audioAttrs = new Map<string, string>();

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
      load() {},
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
        if (playRejectError) {
          throw playRejectError;
        }
        this.paused = false;
        for (const fn of Array.from(audioListeners.get('play') ?? [])) fn();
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
      addEventListener(type: string, fn: () => void) {
        const set = docListeners.get(type) ?? new Set();
        set.add(fn);
        docListeners.set(type, set);
      },
      removeEventListener(type: string, fn: () => void) {
        docListeners.get(type)?.delete(fn);
      },
    };
    bodyEl.ownerDocument = docMock;
    container.ownerDocument = docMock;

    const winMock = {
      document: docMock,
      HTMLIFrameElement: class {},
      setInterval(fn: () => void) {
        const id = nextIntervalId++;
        intervals.set(id, fn);
        return id;
      },
      clearInterval(id: number) {
        intervals.delete(id);
      },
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

    const navMock = {
      get onLine() {
        return online;
      },
    };

    const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const origAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const origDateNow = Date.now;

    Object.defineProperty(globalThis, 'window', { value: winMock, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: docMock, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: navMock, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', {
      value: localStorageMock,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
      value: true,
      configurable: true,
      writable: true,
    });
    Date.now = () => fakeNow;

    const ep1 = {
      id: 'ep-1',
      title: 'Episode 1',
      displayTitle: 'Episode 1',
      pubDate: '2025-01-01T00:00:00Z',
      timestamp: 1000,
      fullCut: makeAudioCut({ audioUrl: 'https://cdn.example.com/ep1.mp3', guid: 'g1' }),
      storyCut: null,
      originalCut: null,
      category: 'stories',
      seriesName: 'Test Series',
    } as unknown as UnifiedEpisode;

    const ep2 = {
      id: 'ep-2',
      title: 'Episode 2',
      displayTitle: 'Episode 2',
      pubDate: '2025-01-02T00:00:00Z',
      timestamp: 2000,
      fullCut: makeAudioCut({ audioUrl: 'https://cdn.example.com/ep2.mp3', guid: 'g2' }),
      storyCut: null,
      originalCut: null,
      category: 'stories',
      seriesName: 'Test Series',
    } as unknown as UnifiedEpisode;

    let latest!: ReturnType<typeof useBedtimePlayer>;
    function Harness() {
      latest = useBedtimePlayer([ep1, ep2], [ep1, ep2], 0, {});
      return null;
    }

    const root = createRoot(container as unknown as Element);
    const tickIntervals = async () => {
      await act(async () => {
        for (const fn of Array.from(intervals.values())) fn();
      });
    };

    try {
      await act(async () => {
        root.render(React.createElement(Harness));
      });

      // 1. Start playing ep1 and enable 15-minute (900s) sleep timer
      await act(async () => {
        await latest.playEpisodeCut(ep1, 'full', 'series');
      });
      await act(async () => {
        latest.setSleepTimerMode(15);
      });
      assert.equal(latest.isPlaying, true);
      assert.equal(latest.sleepRemainingSec, 900);

      // 2. Go offline and attempt to switch to un-downloaded ep2 -> sleep timer MUST freeze at 900s
      online = false;
      await act(async () => {
        await latest.playEpisodeCut(ep2, 'full', 'series');
      });
      assert.equal(latest.isPlaying, false);
      assert.ok(latest.audioError?.includes('offline'));

      fakeNow += 60_000;
      await tickIntervals();
      assert.equal(latest.sleepRemainingSec, 900);

      // 3. Go back online, resume ep1, then switch to ep2 when audio.play() rejects (NotAllowedError)
      online = true;
      await act(async () => {
        await latest.playEpisodeCut(ep1, 'full', 'series');
      });
      assert.equal(latest.isPlaying, true);

      playRejectError = new DOMException('Blocked by autoplay policy', 'NotAllowedError');
      await act(async () => {
        await latest.playEpisodeCut(ep2, 'full', 'series');
      });
      assert.equal(latest.isPlaying, false);
      assert.ok(latest.audioError?.includes('Tap Play'));

      fakeNow += 60_000;
      await tickIntervals();
      assert.equal(latest.sleepRemainingSec, 900);
    } finally {
      await act(async () => {
        root.unmount();
      });
      Date.now = origDateNow;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin);
      else delete (globalThis as Record<string, unknown>).window;
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc);
      else delete (globalThis as Record<string, unknown>).document;
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else delete (globalThis as Record<string, unknown>).navigator;
      if (origLs) Object.defineProperty(globalThis, 'localStorage', origLs);
      else delete (globalThis as Record<string, unknown>).localStorage;
      if (origAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', origAct);
      else delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    }
  });
});
