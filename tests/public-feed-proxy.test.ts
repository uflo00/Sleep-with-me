import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import {
  createPublicFeedProxy,
  MAX_UPSTREAM_FEED_BYTES,
  PUBLIC_FEED_COLD_FAILURE_THRESHOLD,
  PUBLIC_FEED_USER_AGENT,
  type PublicFeedProxyOptions,
} from '../server/publicFeedProxy.ts';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedRegistry.ts';

interface RawHttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function makeRssXml(title: string, extraText = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${title}</title>
    <item>
      <title>Episode 1 - ${title}</title>
      <guid>ep-1-${title}</guid>
      <description>${extraText || 'A rambling bedtime story.'}</description>
    </item>
  </channel>
</rss>`;
}

async function withProxyServer(
  options: PublicFeedProxyOptions,
  fn: (
    request: (reqPath: string, headers?: Record<string, string>) => Promise<RawHttpResult>,
    proxy: ReturnType<typeof createPublicFeedProxy>
  ) => Promise<void>
): Promise<void> {
  const proxy = createPublicFeedProxy(options);
  const app = express();
  app.get('/api/public-feed/:kind', proxy.handler);

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const port = addr.port;

  const send = (reqPath: string, headers: Record<string, string> = {}): Promise<RawHttpResult> =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'GET',
          path: reqPath,
          headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            });
          });
        }
      );
      req.on('error', reject);
      req.end();
    });

  try {
    await fn(send, proxy);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe('publicFeedProxy hardening (P2-1, P2-7, F-09, P3-6)', () => {
  it('enforces strict feed kind allowlist and maps full/story variants cleanly', async () => {
    const requestedUrls: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      requestedUrls.push(String(input));
      return new Response(makeRssXml('Allowed'), { status: 200 });
    };

    await withProxyServer({ fetcher }, async (request) => {
      const bad1 = await request('/api/public-feed/unknown');
      assert.equal(bad1.status, 404);
      assert.deepEqual(JSON.parse(bad1.body.toString('utf8')), { error: 'Unknown public feed.' });

      const bad2 = await request('/api/public-feed/..%2F..%2Fetc');
      assert.equal(bad2.status, 404);
      assert.deepEqual(JSON.parse(bad2.body.toString('utf8')), { error: 'Unknown public feed.' });
      assert.equal(requestedUrls.length, 0);

      const fullRes = await request('/api/public-feed/FULL.xml');
      assert.equal(fullRes.status, 200);
      const storyRes = await request('/api/public-feed/story');
      assert.equal(storyRes.status, 200);
      const storyXmlRes = await request('/api/public-feed/story.xml');
      assert.equal(storyXmlRes.status, 200);

      assert.deepEqual(requestedUrls, [FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL]);
    });
  });

  it('sends the GitHub repository User-Agent header (F-09)', async () => {
    assert.equal(
      PUBLIC_FEED_USER_AGENT,
      'SleepWithMePlayer/1.0 (+https://github.com/uflo00/Sleep-with-me)'
    );
    let capturedUserAgent: string | null = null;
    const fetcher: typeof fetch = async (_input, init) => {
      const h = new Headers(init?.headers);
      capturedUserAgent = h.get('user-agent');
      return new Response(makeRssXml('UA Test'), { status: 200 });
    };

    await withProxyServer({ fetcher }, async (request) => {
      const res = await request('/api/public-feed/full');
      assert.equal(res.status, 200);
      assert.equal(
        capturedUserAgent,
        'SleepWithMePlayer/1.0 (+https://github.com/uflo00/Sleep-with-me)'
      );
      assert.equal(capturedUserAgent?.includes('sleepwithmepodcast.com'), false);
    });
  });

  it('serves cached responses within 15m TTL and conditionally revalidates with 304 after TTL', async () => {
    let clock = 1_000_000;
    let fetchCount = 0;
    let lastInm: string | null = null;
    let lastIms: string | null = null;

    const fetcher: typeof fetch = async (_input, init) => {
      fetchCount++;
      const h = new Headers(init?.headers);
      lastInm = h.get('if-none-match');
      lastIms = h.get('if-modified-since');
      if (fetchCount === 1) {
        return new Response(makeRssXml('Cached RSS'), {
          status: 200,
          headers: {
            ETag: '"upstream-v1"',
            'Last-Modified': 'Mon, 01 Jan 2026 00:00:00 GMT',
          },
        });
      }
      return new Response(null, { status: 304 });
    };

    await withProxyServer({ fetcher, now: () => clock }, async (request) => {
      const r1 = await request('/api/public-feed/full');
      assert.equal(r1.status, 200);
      assert.equal(fetchCount, 1);

      // t + 5m: still fresh in cache
      clock += 5 * 60 * 1000;
      const r2 = await request('/api/public-feed/full');
      assert.equal(r2.status, 200);
      assert.equal(fetchCount, 1);

      // t + 16m: expired -> conditional revalidation gets 304
      clock += 11 * 60 * 1000;
      const r3 = await request('/api/public-feed/full');
      assert.equal(r3.status, 200);
      assert.equal(fetchCount, 2);
      assert.equal(lastInm, '"upstream-v1"');
      assert.equal(lastIms, 'Mon, 01 Jan 2026 00:00:00 GMT');
      assert.match(r3.body.toString('utf8'), /Cached RSS/);

      // t + 17m: fresh again after 304 refresh
      clock += 60 * 1000;
      const r4 = await request('/api/public-feed/full');
      assert.equal(r4.status, 200);
      assert.equal(fetchCount, 2);
    });
  });

  it('coalesces concurrent cold-cache requests into a single upstream fetch', async () => {
    let fetchCount = 0;
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const fetcher: typeof fetch = async () => {
      fetchCount++;
      await gate;
      return new Response(makeRssXml('Coalesced'), { status: 200 });
    };

    await withProxyServer({ fetcher }, async (request) => {
      const p1 = request('/api/public-feed/full');
      const p2 = request('/api/public-feed/full.xml');
      releaseFetch();
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(fetchCount, 1);
      assert.match(r1.body.toString('utf8'), /Coalesced/);
      assert.match(r2.body.toString('utf8'), /Coalesced/);
    });
  });

  it('rejects non-RSS HTTP 200 HTML responses without poisoning cache (P2-7)', async () => {
    let clock = 2_000_000;
    let mode: 'html' | 'valid' = 'html';

    const fetcher: typeof fetch = async () => {
      if (mode === 'html') {
        return new Response('<html><body>Cloudflare challenge</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response(makeRssXml('Good RSS'), { status: 200 });
    };

    await withProxyServer({ fetcher, now: () => clock }, async (request) => {
      // Cold cache + HTML 200 -> 502 generic error, not cached
      const coldHtml = await request('/api/public-feed/full');
      assert.equal(coldHtml.status, 502);
      assert.deepEqual(JSON.parse(coldHtml.body.toString('utf8')), {
        error: 'Unable to fetch public RSS feed.',
      });

      // Subsequent valid response succeeds
      mode = 'valid';
      const warmOk = await request('/api/public-feed/full');
      assert.equal(warmOk.status, 200);
      assert.match(warmOk.body.toString('utf8'), /Good RSS/);

      // Stale cache + HTML 200 -> serves stale valid RSS, does NOT poison cache
      clock += 16 * 60 * 1000;
      mode = 'html';
      const staleRes = await request('/api/public-feed/full');
      assert.equal(staleRes.status, 200);
      assert.match(staleRes.body.toString('utf8'), /Good RSS/);
      assert.equal(staleRes.body.toString('utf8').includes('Cloudflare'), false);
    });
  });

  it('applies 60s failure backoff when serving stale cache after refresh error (P2-7)', async () => {
    let clock = 3_000_000;
    let fetchCount = 0;
    let shouldFail = false;

    const fetcher: typeof fetch = async () => {
      fetchCount++;
      if (shouldFail) {
        return new Response('Internal Error', { status: 500 });
      }
      return new Response(makeRssXml(`Version ${fetchCount}`), { status: 200 });
    };

    await withProxyServer({ fetcher, now: () => clock }, async (request) => {
      // Warm cache at t = 0
      const r1 = await request('/api/public-feed/full');
      assert.equal(r1.status, 200);
      assert.equal(fetchCount, 1);

      // t = 16m: refresh fails -> serves stale cache & sets 60s backoff
      clock += 16 * 60 * 1000;
      shouldFail = true;
      const r2 = await request('/api/public-feed/full');
      assert.equal(r2.status, 200);
      assert.match(r2.body.toString('utf8'), /Version 1/);
      assert.equal(fetchCount, 2);

      // t = 16m + 10s: served from stale cache without calling upstream
      clock += 10 * 1000;
      const r3 = await request('/api/public-feed/full');
      assert.equal(r3.status, 200);
      assert.match(r3.body.toString('utf8'), /Version 1/);
      assert.equal(fetchCount, 2);

      // t = 16m + 61s: backoff expired -> retries upstream and refreshes cache
      clock += 51 * 1000;
      shouldFail = false;
      const r4 = await request('/api/public-feed/full');
      assert.equal(r4.status, 200);
      assert.match(r4.body.toString('utf8'), /Version 3/);
      assert.equal(fetchCount, 3);
    });
  });

  it('enforces the 25 MB response size limit via Content-Length and streaming chunks (P2-7)', async () => {
    assert.equal(MAX_UPSTREAM_FEED_BYTES, 25 * 1024 * 1024);

    const limit = 1024;
    let mode: 'oversized-header' | 'oversized-stream' | 'boundary-ok' = 'oversized-header';
    let streamCancelled = false;
    let streamChunksEmitted = 0;

    const fetcher: typeof fetch = async () => {
      if (mode === 'oversized-header') {
        return new Response(makeRssXml('Tiny body but huge Content-Length'), {
          status: 200,
          headers: { 'Content-Length': String(limit + 1) },
        });
      }
      if (mode === 'oversized-stream') {
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            streamChunksEmitted++;
            if (streamChunksEmitted <= 10) {
              controller.enqueue(Buffer.from('a'.repeat(400)));
            } else {
              controller.close();
            }
          },
          cancel() {
            streamCancelled = true;
          },
        });
        return new Response(stream, { status: 200 });
      }
      const okXml = makeRssXml('Within Limit');
      assert.ok(Buffer.byteLength(okXml, 'utf8') <= limit);
      return new Response(okXml, { status: 200 });
    };

    await withProxyServer({ fetcher, maxUpstreamBytes: limit }, async (request) => {
      // 1. Content-Length pre-check rejects before reading
      const rHeader = await request('/api/public-feed/full');
      assert.equal(rHeader.status, 502);
      assert.deepEqual(JSON.parse(rHeader.body.toString('utf8')), {
        error: 'Unable to fetch public RSS feed.',
      });

      // 2. Chunked ReadableStream without Content-Length aborts & cancels cleanly before draining
      mode = 'oversized-stream';
      const rStream = await request('/api/public-feed/full');
      assert.equal(rStream.status, 502);
      assert.equal(streamCancelled, true);
      assert.ok(streamChunksEmitted < 10, `expected early abort, got ${streamChunksEmitted} chunks`);
      assert.deepEqual(JSON.parse(rStream.body.toString('utf8')), {
        error: 'Unable to fetch public RSS feed.',
      });

      // 3. Valid RSS within limit succeeds
      mode = 'boundary-ok';
      const rOk = await request('/api/public-feed/full');
      assert.equal(rOk.status, 200);
      assert.match(rOk.body.toString('utf8'), /Within Limit/);
    });
  });

  it('never leaks raw upstream error details in HTTP 502 JSON (P2-1)', async () => {
    const fetcher: typeof fetch = async () => {
      throw new Error('ECONNREFUSED /internal/secret/path:8080');
    };

    await withProxyServer({ fetcher }, async (request) => {
      const res = await request('/api/public-feed/full');
      assert.equal(res.status, 502);
      const text = res.body.toString('utf8');
      assert.deepEqual(JSON.parse(text), { error: 'Unable to fetch public RSS feed.' });
      assert.equal(text.includes('ECONNREFUSED'), false);
      assert.equal(text.includes('/internal/secret/path'), false);
    });
  });

  it('serves distinct ETags for gzip vs plain responses with accurate 304 revalidation (P3-6)', async () => {
    const largeXml = makeRssXml('Compressible Feed', 'sleep with me bedtime story '.repeat(60));
    const fetcher: typeof fetch = async () =>
      new Response(largeXml, {
        status: 200,
        headers: { ETag: '"upstream-abc"' },
      });

    await withProxyServer({ fetcher }, async (request) => {
      const gzipRes = await request('/api/public-feed/full', { 'Accept-Encoding': 'gzip' });
      assert.equal(gzipRes.status, 200);
      assert.equal(gzipRes.headers['content-encoding'], 'gzip');
      assert.equal(gzipRes.headers['etag'], '"upstream-abc-gzip"');
      assert.equal(zlib.gunzipSync(gzipRes.body).toString('utf8'), largeXml);

      const plainRes = await request('/api/public-feed/full', { 'Accept-Encoding': 'identity' });
      assert.equal(plainRes.status, 200);
      assert.equal(plainRes.headers['content-encoding'], undefined);
      assert.equal(plainRes.headers['etag'], '"upstream-abc"');
      assert.equal(plainRes.body.toString('utf8'), largeXml);

      // Matching If-None-Match -> 304
      const gzip304 = await request('/api/public-feed/full', {
        'Accept-Encoding': 'gzip',
        'If-None-Match': '"upstream-abc-gzip"',
      });
      assert.equal(gzip304.status, 304);

      // Cross-representation If-None-Match -> 200 with requested representation
      const crossRes = await request('/api/public-feed/full', {
        'Accept-Encoding': 'gzip',
        'If-None-Match': '"upstream-abc"',
      });
      assert.equal(crossRes.status, 200);
      assert.equal(crossRes.headers['content-encoding'], 'gzip');
      assert.equal(crossRes.headers['etag'], '"upstream-abc-gzip"');
    });
  });

  it('recovers cleanly from synchronous throws in custom fetcher without wedging inFlightRefreshes', async () => {
    let shouldThrow = true;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const fetcher: typeof fetch = (() => {
      if (shouldThrow) {
        throw new Error('synchronous fetcher crash /secret/internal');
      }
      return Promise.resolve(new Response(makeRssXml('Recovered After Sync Throw'), { status: 200 }));
    }) as typeof fetch;

    try {
      await withProxyServer({ fetcher }, async (request) => {
        const single = await request('/api/public-feed/full');
        assert.equal(single.status, 502);
        assert.deepEqual(JSON.parse(single.body.toString('utf8')), {
          error: 'Unable to fetch public RSS feed.',
        });
        assert.equal(single.body.toString('utf8').includes('/secret/internal'), false);

        const [r1, r2] = await Promise.all([
          request('/api/public-feed/full'),
          request('/api/public-feed/full.xml'),
        ]);
        assert.equal(r1.status, 502);
        assert.equal(r2.status, 502);
        assert.equal(r1.body.toString('utf8').includes('/secret/internal'), false);
        assert.equal(r2.body.toString('utf8').includes('/secret/internal'), false);

        shouldThrow = false;
        const r3 = await request('/api/public-feed/full');
        assert.equal(r3.status, 200);
        assert.match(r3.body.toString('utf8'), /Recovered After Sync Throw/);
      });
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    assert.equal(unhandled.length, 0);
  });

  it('isolates concurrent clearCache() so pre-clear in-flight refreshes never overwrite fresher cache or resurrect evicted cache', async () => {
    // Scenario A: Slow pre-clear refresh resolves AFTER fast post-clear refresh
    {
      let fetchNum = 0;
      let notifyFirstStarted!: () => void;
      const firstStarted = new Promise<void>((resolve) => {
        notifyFirstStarted = resolve;
      });
      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });

      const fetcher: typeof fetch = async () => {
        fetchNum++;
        if (fetchNum === 1) {
          notifyFirstStarted();
          await firstGate;
          return new Response(makeRssXml('V1_STALE'), { status: 200 });
        }
        return new Response(makeRssXml('V2_FRESH'), { status: 200 });
      };

      await withProxyServer({ fetcher }, async (request, proxy) => {
        const p1 = request('/api/public-feed/full');
        await firstStarted;

        proxy.clearCache();

        const r2 = await request('/api/public-feed/full');
        assert.equal(r2.status, 200);
        assert.match(r2.body.toString('utf8'), /V2_FRESH/);

        releaseFirst();
        const r1 = await p1;
        assert.equal(r1.status, 200);

        // Subsequent request must still get V2_FRESH from cache, NOT overwritten V1_STALE
        const r3 = await request('/api/public-feed/full');
        assert.equal(r3.status, 200);
        assert.match(r3.body.toString('utf8'), /V2_FRESH/);
        assert.equal(fetchNum, 2);
      });
    }

    // Scenario B: Slow pre-clear refresh resolves BEFORE slow post-clear refresh completes
    {
      let fetchNum = 0;
      let notifyFirstStarted!: () => void;
      const firstStarted = new Promise<void>((resolve) => {
        notifyFirstStarted = resolve;
      });
      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let notifySecondStarted!: () => void;
      const secondStarted = new Promise<void>((resolve) => {
        notifySecondStarted = resolve;
      });
      let releaseSecond!: () => void;
      const secondGate = new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });

      const fetcher: typeof fetch = async () => {
        fetchNum++;
        if (fetchNum === 1) {
          notifyFirstStarted();
          await firstGate;
          return new Response(makeRssXml('V1_STALE'), { status: 200 });
        }
        notifySecondStarted();
        await secondGate;
        return new Response(makeRssXml('V2_FRESH'), { status: 200 });
      };

      await withProxyServer({ fetcher }, async (request, proxy) => {
        const p1 = request('/api/public-feed/full');
        await firstStarted;

        proxy.clearCache();

        const p2 = request('/api/public-feed/full');
        await secondStarted;

        // Pre-clear p1 finishes while p2 is still in flight; must NOT poison cache for r3
        releaseFirst();
        const r1 = await p1;
        assert.equal(r1.status, 200);

        const p3 = request('/api/public-feed/full');
        releaseSecond();
        const [r2, r3] = await Promise.all([p2, p3]);
        assert.equal(r2.status, 200);
        assert.equal(r3.status, 200);
        assert.match(r2.body.toString('utf8'), /V2_FRESH/);
        assert.match(r3.body.toString('utf8'), /V2_FRESH/);
        assert.equal(fetchNum, 2);
      });
    }

    // Scenario C: Failing pre-clear refresh must NOT resurrect evicted cache with 60s backoff
    {
      let clock = 5_000_000;
      let fetchNum = 0;
      let notifyRefreshStarted!: () => void;
      const refreshStarted = new Promise<void>((resolve) => {
        notifyRefreshStarted = resolve;
      });
      let releaseRefresh!: () => void;
      const refreshGate = new Promise<void>((resolve) => {
        releaseRefresh = resolve;
      });

      const fetcher: typeof fetch = async () => {
        fetchNum++;
        if (fetchNum === 1) {
          return new Response(makeRssXml('V0_OLD'), { status: 200 });
        }
        if (fetchNum === 2) {
          notifyRefreshStarted();
          await refreshGate;
          return new Response('Upstream Down', { status: 500 });
        }
        return new Response(makeRssXml('V3_AFTER_CLEAR'), { status: 200 });
      };

      await withProxyServer({ fetcher, now: () => clock }, async (request, proxy) => {
        // Warm cache with V0_OLD
        const r0 = await request('/api/public-feed/full');
        assert.equal(r0.status, 200);
        assert.match(r0.body.toString('utf8'), /V0_OLD/);

        // Expire TTL and start refresh (which captures cached = V0_OLD)
        clock += 16 * 60 * 1000;
        const pRefresh = request('/api/public-feed/full');
        await refreshStarted;

        // Clear cache while refresh is in flight, then fail the refresh
        proxy.clearCache();
        releaseRefresh();
        const rFailed = await pRefresh;
        assert.equal(rFailed.status, 502);

        // Immediately request again at same timestamp: must fetch V3_AFTER_CLEAR (NOT resurrected V0_OLD)
        const rAfterClear = await request('/api/public-feed/full');
        assert.equal(rAfterClear.status, 200);
        assert.match(rAfterClear.body.toString('utf8'), /V3_AFTER_CLEAR/);
        assert.equal(fetchNum, 3);
      });
    }
  });

  it('throttles sustained cold-cache outages after coldFailureThreshold and recovers after backoff or clearCache (T5-BE-5)', async () => {
    let clock = 8_000_000;
    let upstreamCalls = 0;
    let fail = true;

    const fetcher: typeof fetch = async () => {
      upstreamCalls++;
      if (fail) return new Response('Upstream Down', { status: 503 });
      return new Response(makeRssXml('Recovered'), { status: 200 });
    };

    await withProxyServer(
      { fetcher, now: () => clock, failureBackoffMs: 60_000 },
      async (request, proxy) => {
        for (let i = 0; i < 10; i++) {
          clock += 100;
          const res = await request('/api/public-feed/full');
          assert.equal(res.status, 502);
          assert.equal(res.headers['cache-control'], 'no-store');
        }
        assert.equal(upstreamCalls, PUBLIC_FEED_COLD_FAILURE_THRESHOLD);

        // clearCache immediately clears cold-failure breaker
        fail = false;
        proxy.clearCache();
        const okRes = await request('/api/public-feed/full');
        assert.equal(okRes.status, 200);
        assert.equal(upstreamCalls, PUBLIC_FEED_COLD_FAILURE_THRESHOLD + 1);
      }
    );
  });
});
