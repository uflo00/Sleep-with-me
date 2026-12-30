import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { onRequest } from '../../functions/feeds/plus/[[path]].ts';
import { createServerApp } from '../../server.ts';
import {
  fetchRemoteUpdatesJsonl,
  getGitHubMappingSyncConfig,
} from '../../server/githubMappingSync.ts';
import {
  acceptsGzip,
  buildCompressedPayload,
  sendCompressedPayload,
} from '../../server/httpCompression.ts';
import {
  handlePublicFeedProxy,
  resetPublicFeedCache,
} from '../../server/publicFeedProxy.ts';
import { hydratePlusFeedTemplate } from '../../src/lib/podcastFeeds.ts';
import {
  buildSamplePlusTemplateXml,
  buildSampleRssFeedXml,
  extractWorkflowSmokeScript,
  makeSampleManifest,
  rawHttpRequest,
  REPO_ROOT,
  runCommand,
  sanitizeEnv,
  startFixtureHttpServer,
  startProductionServer,
  type ProductionServerHandle,
} from './helpers/e2eHarness.ts';

function makeMockExpressRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let endedBody: Buffer | string | null = null;
  let jsonBody: unknown = null;

  const res = {
    setHeader(name: string, value: string | number | readonly string[]) {
      headers.set(name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
      return res;
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      jsonBody = payload;
      return res;
    },
    end(body?: Buffer | string) {
      endedBody = body ?? null;
      return res;
    },
  };

  return {
    res: res as unknown as ExpressResponse,
    getStatus: () => statusCode,
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    getBody: () => endedBody,
    getJson: () => jsonBody,
  };
}

describe('Tier 2 — Security, Adversarial HTTP/XML, Proxy, Compression & CI Smoke Boundaries', () => {
  let srv: ProductionServerHandle;

  const sampleTemplate = buildSamplePlusTemplateXml();

  before(async () => {
    srv = await startProductionServer({
      extraDistFiles: {
        'feeds/plus/_templates/star-trek.xml': sampleTemplate,
      },
      env: {
        STATIC_SITE_URL: 'https://canonical.example.test',
      },
    });
  });

  after(async () => {
    if (srv) {
      await srv.close();
    }
  });

  it('survives malformed X-Forwarded-Proto & Host headers without crashing and blocks Host header injection into <atom:link> (#1)', async () => {
    const token = 'HostInjectTok99';

    // Multi-value X-Forwarded-Proto (real proxy chain header) must not crash Express
    const multiProto = await rawHttpRequest(srv.port, {
      path: `/feeds/plus/star-trek.xml?f=${token}`,
      headers: {
        'X-Forwarded-Proto': 'https, http',
        Host: 'evil.example.com',
      },
    });
    assert.equal(srv.isAlive(), true, 'Server must remain alive after multi-value X-Forwarded-Proto');
    assert.equal(multiProto.status, 200);
    assert.ok(
      !multiProto.text.includes('evil.example.com'),
      `Injected Host "evil.example.com" must not appear in <atom:link>: ${multiProto.text}`
    );
    assert.ok(
      multiProto.text.includes('https://canonical.example.test/feeds/plus/star-trek.xml'),
      'Canonical STATIC_SITE_URL must be used in <atom:link>'
    );

    // Malformed Host header must not crash Node process
    const badHost = await rawHttpRequest(srv.port, {
      path: `/feeds/plus/star-trek.xml?f=${token}`,
      headers: {
        Host: 'bad host :// invalid',
        'X-Forwarded-Proto': 'javascript',
      },
    });
    assert.equal(srv.isAlive(), true, 'Server must remain alive after malformed Host / proto');
    assert.ok(
      badHost.status === 200 || badHost.status === 400,
      `Expected clean 200 or 400 on malformed Host, got ${badHost.status}`
    );

    // Subsequent health request confirms zero process crash
    const afterCheck = await rawHttpRequest(srv.port, { path: '/api/mapping-meta.json' });
    assert.equal(afterCheck.status, 200);
  });

  it('blocks percent-encoded %5Ftemplates, %5ftemplates, and nested /feeds/plus/ bypasses with HTTP 404 (#3)', async () => {
    const bypassPaths = [
      '/feeds/plus/_templates/star-trek.xml',
      '/feeds/plus/%5Ftemplates/star-trek.xml',
      '/feeds/plus/%5ftemplates/star-trek.xml',
      '/feeds/plus/a/b.xml',
      '/feeds/plus/_templates/../../index.html',
    ];

    for (const p of bypassPaths) {
      const res = await rawHttpRequest(srv.port, { path: p });
      assert.equal(
        res.status,
        404,
        `Path "${p}" must return HTTP 404, got ${res.status} (body snippet: ${res.text.slice(0, 120)})`
      );
      assert.ok(
        !res.text.includes('<!--swm:meta') && !res.text.includes('{{TOKEN_FULL}}'),
        `Path "${p}" must never leak raw template content`
      );
    }
  });

  it('blocks XML $-pattern injection/amplification and strips unknown query parameters across hydrator, Express, and Pages Function (#2)', async () => {
    const token = 'SafeTokenABC123';
    const attackQuery = `f=${token}&x=$%60$%60$%60$&evil=<injected>`;
    const params = new URLSearchParams(attackQuery);

    // 1) Direct hydratePlusFeedTemplate call with raw uncanonicalized URL containing $` and unknown params
    const rawAttackUrl = `https://canonical.example.test/feeds/plus/star-trek.xml?f=${token}&x=$\`$\`$\`$$&&evil=1`;
    const hydrated = hydratePlusFeedTemplate(sampleTemplate, params, rawAttackUrl);
    assert.equal(hydrated.ok, true);
    if (hydrated.ok) {
      const rssOpenCount = (hydrated.xml.match(/<rss\b/g) ?? []).length;
      assert.equal(
        rssOpenCount,
        1,
        `$-pattern injection amplified <rss> tag (${rssOpenCount} occurrences)`
      );
      assert.ok(
        !hydrated.xml.includes('evil=') && !hydrated.xml.includes('&amp;x='),
        `Unknown query params leaked into hydrated XML <atom:link>: ${hydrated.xml}`
      );
    }

    // 2) Live Express server
    const expRes = await rawHttpRequest(srv.port, {
      path: `/feeds/plus/star-trek.xml?f=${token}&x=$%60$%60$&evil=1`,
    });
    assert.equal(expRes.status, 200);
    assert.equal((expRes.text.match(/<rss\b/g) ?? []).length, 1);
    assert.ok(!expRes.text.includes('evil=') && !expRes.text.includes('&amp;x='));

    // 3) Cloudflare Pages Function
    const cfRes = await onRequest({
      request: new Request(
        `https://canonical.example.test/feeds/plus/star-trek.xml?f=${token}&x=$%60$%60$&evil=1`
      ),
      env: {
        ASSETS: {
          async fetch() {
            return new Response(sampleTemplate, { status: 200 });
          },
        },
      },
      params: { path: ['star-trek.xml'] },
    });
    assert.equal(cfRes.status, 200);
    const cfXml = await cfRes.text();
    assert.equal((cfXml.match(/<rss\b/g) ?? []).length, 1);
    assert.ok(!cfXml.includes('evil=') && !cfXml.includes('&amp;x='));
  });

  it('does not substitute literal {{TOKEN_FULL}} / {{PREFIX_FULL}} placeholders inside episode title or description (#12)', () => {
    const templateWithLiteral = buildSamplePlusTemplateXml({
      items: [
        {
          slot: 'full',
          guid: 'lit-1',
          title: 'Episode about {{TOKEN_FULL}} and {{PREFIX_FULL}}',
          description: 'Mentions {{TOKEN_FULL}} in show notes.',
          audioFile: 'ep-lit.mp3',
        },
      ],
    });
    const secretToken = 'SuperSecretSubscriberToken999';
    const result = hydratePlusFeedTemplate(
      templateWithLiteral,
      new URLSearchParams(`f=${secretToken}`),
      `https://canonical.example.test/feeds/plus/star-trek.xml?f=${secretToken}`
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      const titleMatch = result.xml.match(/<title>([^<]*)<\/title>/g) ?? [];
      const epTitle = titleMatch[1] ?? '';
      assert.ok(
        !epTitle.includes(secretToken),
        `Subscriber token leaked into episode <title>: ${epTitle}`
      );
      const descMatch = result.xml.match(/<description>([^<]*)<\/description>/g) ?? [];
      const epDesc = descMatch[1] ?? '';
      assert.ok(
        !epDesc.includes(secretToken),
        `Subscriber token leaked into episode <description>: ${epDesc}`
      );
      assert.ok(
        result.xml.includes(`ep-lit.mp3?key=${secretToken}`),
        'Enclosure URL must still receive hydrated subscriber token'
      );
    }
  });

  it('Cloudflare Pages Function returns 404 when env.ASSETS masks a missing template with HTTP 200 SPA index.html (#9)', async () => {
    const res = await onRequest({
      request: new Request('https://example.pages.dev/feeds/plus/missing-series.xml?f=ValidToken12345'),
      env: {
        ASSETS: {
          async fetch() {
            return new Response(
              '<!doctype html><html><head><title>Sleep With Me</title></head><body><div id="root"></div></body></html>',
              { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            );
          },
        },
      },
      params: { path: ['missing-series.xml'] },
    });
    assert.equal(
      res.status,
      404,
      `SPA 200 HTML fallback for missing template must return 404, got ${res.status}`
    );
  });

  it('does not leak filesystem paths or internal error strings in HTTP 500/502 JSON responses (#6)', async () => {
    // 1) 502 on handlePublicFeedProxy with an internal filesystem-like error message
    const prevFetch = globalThis.fetch;
    try {
      resetPublicFeedCache();
      globalThis.fetch = (async () => {
        throw new Error('ENOENT: open /home/secret-user/private/path.xml failed');
      }) as typeof fetch;

      const req = {
        params: { kind: 'story.xml' },
        headers: {},
        method: 'GET',
      } as unknown as ExpressRequest;
      const mock = makeMockExpressRes();
      await handlePublicFeedProxy(req, mock.res);

      assert.equal(mock.getStatus(), 502);
      const serialized = JSON.stringify(mock.getJson());
      assert.ok(
        !serialized.includes('/home/secret-user') && !serialized.includes('ENOENT'),
        `502 JSON leaked raw internal error details: ${serialized}`
      );
    } finally {
      globalThis.fetch = prevFetch;
      resetPublicFeedCache();
    }

    // 2) Live HTTP 500 on /api/mapping.json & /api/mapping-meta.json via createServerApp (warmMappingCache: false)
    const failingApp = await createServerApp({
      isProd: true,
      warmMappingCache: false,
      loadMappingPayloads: async () => {
        throw new Error('ENOENT: open /home/secret-user/data/catalog-episodes.jsonl');
      },
    });
    const httpServer = http.createServer(failingApp);
    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(0, '127.0.0.1', () => {
        httpServer.removeListener('error', reject);
        resolve();
      });
    });
    const port = (httpServer.address() as AddressInfo).port;
    try {
      for (const route of ['/api/mapping.json', '/api/mapping-meta.json']) {
        const res = await rawHttpRequest(port, { path: route });
        assert.equal(
          res.status,
          500,
          `Expected HTTP 500 on ${route} when mapping loader throws, got ${res.status} (${res.text})`
        );
        const parsed = JSON.parse(res.text) as { error?: unknown };
        assert.ok(
          typeof parsed.error === 'string' && parsed.error.trim().length > 0,
          `Expected JSON { error } on ${route} 500 response, got: ${res.text}`
        );
        assert.ok(
          !res.text.includes('ENOENT') &&
            !res.text.includes('/home/secret-user') &&
            !res.text.includes('catalog-episodes.jsonl'),
          `HTTP 500 on ${route} leaked internal error or filesystem path: ${res.text}`
        );
      }
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('hardens publicFeedProxy: rejects non-RSS 200 bodies, caps >25MB responses, uses GitHub User-Agent, and backs off on refresh errors (#8)', async () => {
    const prevFetch = globalThis.fetch;
    const prevDateNow = Date.now;
    try {
      const capturedUserAgents: string[] = [];

      // 1) Reject HTTP 200 HTML lacking <item
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const ua = new Headers(init?.headers).get('user-agent') ?? '';
        capturedUserAgents.push(ua);
        return new Response('<html><body>Maintenance page</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }) as typeof fetch;

      const htmlMock = makeMockExpressRes();
      await handlePublicFeedProxy(
        { params: { kind: 'full' }, headers: {}, method: 'GET' } as unknown as ExpressRequest,
        htmlMock.res
      );
      assert.equal(
        htmlMock.getStatus(),
        502,
        `Non-RSS HTTP 200 response lacking <item must be rejected with 502, got ${htmlMock.getStatus()}`
      );
      assert.ok(
        capturedUserAgents.some((ua) => ua.includes('github.com/uflo00/Sleep-with-me')),
        `publicFeedProxy User-Agent must reference GitHub repo, got: ${JSON.stringify(capturedUserAgents)}`
      );

      // 2) Reject oversized (>25MB) upstream response
      globalThis.fetch = (async () => {
        return new Response('<rss><channel><item><title>x</title></item></channel></rss>', {
          status: 200,
          headers: {
            'Content-Type': 'application/rss+xml',
            'Content-Length': String(30 * 1024 * 1024),
          },
        });
      }) as typeof fetch;

      const bigMock = makeMockExpressRes();
      await handlePublicFeedProxy(
        { params: { kind: 'full' }, headers: {}, method: 'GET' } as unknown as ExpressRequest,
        bigMock.res
      );
      assert.equal(
        bigMock.getStatus(),
        502,
        `Upstream feed declaring >25 MB Content-Length must be rejected with 502, got ${bigMock.getStatus()}`
      );

      // 3) Valid feed populates cache, then after TTL expires a failing refresh backs off (60s) while serving stale cache
      let nowMs = 1_700_000_000_000;
      Date.now = () => nowMs;

      const validRss = buildSampleRssFeedXml('Sleep With Me', [
        {
          guid: 'proxy-1',
          title: 'Proxy Episode 1',
          audioUrl: 'https://cdn.example.test/proxy-1.mp3',
        },
      ]);
      let fetchCalls = 0;
      globalThis.fetch = (async () => {
        fetchCalls++;
        if (fetchCalls === 1) {
          return new Response(validRss, {
            status: 200,
            headers: { 'Content-Type': 'application/rss+xml', ETag: '"rss-1"' },
          });
        }
        return new Response('Upstream Down', { status: 503 });
      }) as typeof fetch;

      const okMock = makeMockExpressRes();
      await handlePublicFeedProxy(
        { params: { kind: 'full' }, headers: {}, method: 'GET' } as unknown as ExpressRequest,
        okMock.res
      );
      assert.equal(okMock.getStatus(), 200);
      assert.equal(fetchCalls, 1);

      // Advance past 15-minute TTL -> triggers 1 failing refresh (fetchCalls = 2) and serves stale cache
      nowMs += 16 * 60 * 1000;
      const stale1 = makeMockExpressRes();
      await handlePublicFeedProxy(
        { params: { kind: 'full' }, headers: {}, method: 'GET' } as unknown as ExpressRequest,
        stale1.res
      );
      assert.equal(stale1.getStatus(), 200);
      assert.equal(fetchCalls, 2);

      // 5 seconds later (within 60s backoff): must serve stale cache WITHOUT hitting upstream again!
      nowMs += 5_000;
      const stale2 = makeMockExpressRes();
      await handlePublicFeedProxy(
        { params: { kind: 'full' }, headers: {}, method: 'GET' } as unknown as ExpressRequest,
        stale2.res
      );
      assert.equal(stale2.getStatus(), 200);
      assert.equal(
        fetchCalls,
        2,
        `Expected 60s failure backoff (2 upstream calls), but upstream was hammered (${fetchCalls} calls)`
      );
    } finally {
      globalThis.fetch = prevFetch;
      Date.now = prevDateNow;
      resetPublicFeedCache();
    }
  });

  it('githubMappingSync rejects invalid repo formats and encodes slash-delimited branch segments individually (#10)', async () => {
    const prevEnabled = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    const prevRepo = process.env.GITHUB_MAPPING_REPO;
    const prevBranch = process.env.GITHUB_MAPPING_BRANCH;
    const prevFetch = globalThis.fetch;

    try {
      process.env.GITHUB_MAPPING_SYNC_ENABLED = 'true';

      for (const badRepo of [
        'owner/repo/../../evil',
        'owner/repo?token=leak',
        '../etc/passwd',
        'owner/repo#frag',
      ]) {
        process.env.GITHUB_MAPPING_REPO = badRepo;
        process.env.GITHUB_MAPPING_BRANCH = 'main';
        const cfg = getGitHubMappingSyncConfig();
        let fetched = false;
        globalThis.fetch = (async () => {
          fetched = true;
          return new Response('', { status: 200 });
        }) as typeof fetch;

        const out = await fetchRemoteUpdatesJsonl(cfg);
        assert.equal(out, null, `Invalid repo "${badRepo}" must return null`);
        assert.equal(fetched, false, `Invalid repo "${badRepo}" must never trigger fetch()`);
      }

      process.env.GITHUB_MAPPING_REPO = 'uflo00/Sleep-with-me';
      process.env.GITHUB_MAPPING_BRANCH = 'release/v1.0';
      const validCfg = getGitHubMappingSyncConfig();
      assert.equal(validCfg.readEnabled, true);

      let capturedUrl = '';
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        return new Response('', { status: 200 });
      }) as typeof fetch;

      await fetchRemoteUpdatesJsonl(validCfg);
      assert.equal(
        capturedUrl,
        'https://raw.githubusercontent.com/uflo00/Sleep-with-me/release/v1.0/data/catalog-updates.jsonl',
        `Slash-delimited branch must preserve "/" separators instead of %2F, got: ${capturedUrl}`
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevEnabled === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevEnabled;
      if (prevRepo === undefined) delete process.env.GITHUB_MAPPING_REPO;
      else process.env.GITHUB_MAPPING_REPO = prevRepo;
      if (prevBranch === undefined) delete process.env.GITHUB_MAPPING_BRANCH;
      else process.env.GITHUB_MAPPING_BRANCH = prevBranch;
    }
  });

  it('httpCompression honors RFC 9110 whitespace in Accept-Encoding and emits distinct ETags for gzip vs identity (#11)', () => {
    assert.equal(
      acceptsGzip('gzip ; q=1'),
      true,
      'acceptsGzip("gzip ; q=1") must trim whitespace around encoding token per RFC 9110'
    );
    assert.equal(acceptsGzip('  x-gzip ; q=0.8 '), true);
    assert.equal(acceptsGzip('gzip ; q=0'), false);

    const payload = buildCompressedPayload('Bedtime podcast episode payload '.repeat(80));
    const gzipMock = makeMockExpressRes();
    sendCompressedPayload(
      { headers: { 'accept-encoding': 'gzip ; q=1' }, method: 'GET' } as unknown as ExpressRequest,
      gzipMock.res,
      payload,
      { contentType: 'application/json', cacheControl: 'no-cache' }
    );
    const plainMock = makeMockExpressRes();
    sendCompressedPayload(
      { headers: { 'accept-encoding': 'identity' }, method: 'GET' } as unknown as ExpressRequest,
      plainMock.res,
      payload,
      { contentType: 'application/json', cacheControl: 'no-cache' }
    );

    const gzipEtag = gzipMock.getHeader('etag');
    const plainEtag = plainMock.getHeader('etag');
    assert.ok(gzipEtag && plainEtag);
    assert.equal(gzipMock.getHeader('content-encoding'), 'gzip');
    assert.equal(plainMock.getHeader('content-encoding'), undefined);
    assert.notEqual(
      gzipEtag,
      plainEtag,
      `RFC 9110 requires distinct ETags for gzip (${gzipEtag}) vs uncompressed (${plainEtag}) representations`
    );

    const gzip304 = makeMockExpressRes();
    sendCompressedPayload(
      {
        headers: { 'accept-encoding': 'gzip', 'if-none-match': gzipEtag },
        method: 'GET',
      } as unknown as ExpressRequest,
      gzip304.res,
      payload,
      { contentType: 'application/json', cacheControl: 'no-cache' }
    );
    assert.equal(gzip304.getStatus(), 304);

    const plain304 = makeMockExpressRes();
    sendCompressedPayload(
      {
        headers: { 'accept-encoding': 'identity', 'if-none-match': plainEtag },
        method: 'GET',
      } as unknown as ExpressRequest,
      plain304.res,
      payload,
      { contentType: 'application/json', cacheControl: 'no-cache' }
    );
    assert.equal(plain304.getStatus(), 304);
  });

  it('deploy workflow bash smoke checks genuinely fail non-zero against broken mock HTTP endpoints (#44)', async () => {
    type FailureMode = 'healthy' | 'broken-rss' | 'broken-manifest' | 'leaked-template';
    let mode: FailureMode = 'healthy';

    const securityHeaders = {
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    };
    const healthyManifestJson = JSON.stringify(makeSampleManifest());

    const mockServer = await startFixtureHttpServer((req, res) => {
      const urlPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;

      if (urlPath === '/' || urlPath === '/series' || urlPath === '/feeds') {
        res.writeHead(200, { 'Content-Type': 'text/html', ...securityHeaders });
        res.end('<!doctype html><html><body>ok</body></html>');
        return;
      }
      if (urlPath === '/api/mapping-meta.json' || urlPath === '/api/mapping/meta') {
        res.writeHead(200, { 'Content-Type': 'application/json', ...securityHeaders });
        res.end(JSON.stringify({ updatedAt: '2026-12-30T00:00:00Z', episodeCount: 2990 }));
        return;
      }
      if (urlPath === '/api/public-feed/meta.json') {
        res.writeHead(200, { 'Content-Type': 'application/json', ...securityHeaders });
        res.end(JSON.stringify({ builtAt: '2026-12-30T00:00:00Z', feeds: {} }));
        return;
      }
      if (
        urlPath === '/api/public-feed/full.xml' ||
        urlPath === '/api/public-feed/full' ||
        urlPath === '/api/public-feed/story.xml' ||
        urlPath === '/api/public-feed/story'
      ) {
        res.writeHead(200, { 'Content-Type': 'application/rss+xml', ...securityHeaders });
        if (mode === 'broken-rss' && urlPath.includes('full')) {
          res.end('<rss><channel><title>Broken Empty Feed</title></channel></rss>');
        } else {
          res.end('<rss><channel><item><title>OK</title></item></channel></rss>');
        }
        return;
      }
      if (urlPath === '/feeds/manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json', ...securityHeaders });
        if (mode === 'broken-manifest') {
          res.end('{}');
        } else {
          res.end(healthyManifestJson);
        }
        return;
      }
      if (urlPath.startsWith('/feeds/plus/_templates/')) {
        if (mode === 'leaked-template') {
          res.writeHead(200, { 'Content-Type': 'application/xml', ...securityHeaders });
          res.end('<!--swm:meta hash=abc-->LEAKED');
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain', ...securityHeaders });
          res.end('Not Found');
        }
        return;
      }

      res.writeHead(404, securityHeaders);
      res.end('Not Found');
    });

    const summaryDir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-smoke-'));
    const summaryFile = path.join(summaryDir, 'summary.md');

    const buildSmokeEnv = (envLines: string[], mockUrl: string): Record<string, string> => {
      const bound: Record<string, string> = {
        CF_PROJECT: 'test-project',
        PROD_PUBLIC_URL: '',
      };
      let boundAnyUrl = false;
      for (const line of envLines) {
        const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
        if (!m) continue;
        const [, key, rawVal] = m;
        if (
          /steps\.deploy\.outputs|deployment-url|pages-deployment-alias-url|STATIC_SITE_URL/i.test(
            rawVal
          )
        ) {
          bound[key] = mockUrl;
          boundAnyUrl = true;
        } else if (/PROD_PUBLIC_URL/i.test(rawVal) || key === 'PROD_PUBLIC_URL') {
          bound[key] = '';
        } else if (/CLOUDFLARE_PAGES_PROJECT|CF_PROJECT/i.test(rawVal) || key === 'CF_PROJECT') {
          bound[key] = 'test-project';
        } else if (!rawVal.includes('${{')) {
          bound[key] = rawVal.replace(/^['"]|['"]$/g, '');
        } else {
          bound[key] = '';
        }
      }
      if (!boundAnyUrl) {
        bound.URL = mockUrl;
      }
      return bound;
    };

    try {
      const workflows = [
        {
          file: 'deploy-staging.yml',
          checkTemplateLeak: true,
          checkManifest: true,
        },
        {
          file: 'deploy-static.yml',
          checkTemplateLeak: true,
          checkManifest: true,
        },
        {
          file: 'deploy-production.yml',
          checkTemplateLeak: false,
          checkManifest: true,
        },
      ];

      for (const wf of workflows) {
        const yamlText = await fs.readFile(
          path.join(REPO_ROOT, '.github', 'workflows', wf.file),
          'utf8'
        );
        const extracted = extractWorkflowSmokeScript(yamlText);
        // Replace any un-migrated GHA expression only for local URL injection so we execute the exact bash logic;
        // note tier1 already asserts deploy-production.yml must not contain inline ${{ steps.deploy.outputs.url }}.
        const runnableScript = extracted.script.replace(
          /\$\{\{\s*steps\.deploy\.outputs\.url\s*\}\}/g,
          mockServer.url
        );
        const dynamicEnv = buildSmokeEnv(extracted.envLines, mockServer.url);
        if (/\bSTATIC_SITE_URL\b/.test(runnableScript) && !(dynamicEnv.STATIC_SITE_URL)) {
          dynamicEnv.STATIC_SITE_URL = mockServer.url;
        }

        const runSmoke = async (testMode: FailureMode) => {
          mode = testMode;
          await fs.writeFile(summaryFile, '');
          // Match GitHub Actions default bash invocation: `bash --noprofile --norc -eo pipefail`
          return runCommand('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', runnableScript], {
            env: sanitizeEnv({
              GITHUB_STEP_SUMMARY: summaryFile,
              ...dynamicEnv,
            }),
            timeoutMs: 15_000,
          });
        };

        const healthyRes = await runSmoke('healthy');
        assert.equal(
          healthyRes.exitCode,
          0,
          `${wf.file} smoke script failed on healthy mock server (exit ${healthyRes.exitCode}):\n${healthyRes.stdout}\n${healthyRes.stderr}`
        );

        const brokenRssRes = await runSmoke('broken-rss');
        assert.notEqual(
          brokenRssRes.exitCode,
          0,
          `${wf.file} smoke script SILENTLY PASSED (exit 0) when /api/public-feed/full returned zero <item> tags!`
        );

        if (wf.checkManifest) {
          const brokenManifestRes = await runSmoke('broken-manifest');
          assert.notEqual(
            brokenManifestRes.exitCode,
            0,
            `${wf.file} smoke script SILENTLY PASSED (exit 0) when /feeds/manifest.json lacked "entries"!`
          );
        }

        if (wf.checkTemplateLeak) {
          const leakedRes = await runSmoke('leaked-template');
          assert.notEqual(
            leakedRes.exitCode,
            0,
            `${wf.file} smoke script SILENTLY PASSED (exit 0) when /feeds/plus/_templates/* returned HTTP 200!`
          );
        }
      }
    } finally {
      await mockServer.close();
      await fs.rm(summaryDir, { recursive: true, force: true });
    }
  });
});
