import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import {
  createServerApp,
  resolveListenHost,
  resolveListenPort,
  SECURITY_HEADERS,
  type CreateServerAppOptions,
} from '../server.ts';
import {
  encodeGitHubBranchPath,
  fetchRemoteUpdatesJsonl,
  getGitHubMappingSyncConfig,
  isValidGitHubRepo,
} from '../server/githubMappingSync.ts';
import {
  acceptsGzip,
  buildCompressedPayload,
  sendCompressedPayload,
} from '../server/httpCompression.ts';

interface RawHttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

const SAMPLE_PLUS_TEMPLATE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <!--swm:meta hash=abc123456789 prefixes=full=feedAAA1-->
    <title>Sleep With Me — Star Trek (SWM+)</title>
    <atom:link href="{{SELF_URL}}" rel="self" type="application/rss+xml" />
    <!--swm:slot=full-->
    <item>
      <title>Star Trek TNG Episode 1</title>
      <guid>swm-st-1</guid>
      <enclosure url="https://feeds.supercast.com/{{PREFIX_FULL}}/st1.mp3?key={{TOKEN_FULL}}&amp;v=1" length="12345" type="audio/mpeg" />
    </item>
    <!--/swm-->
  </channel>
</rss>`;

const SAMPLE_FREE_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Sleep With Me — Star Trek</title>
    <item>
      <title>Star Trek Episode 1</title>
      <description>${'A long rambling Star Trek sleep story. '.repeat(25)}</description>
      <enclosure url="https://dts.podtrac.com/redirect.mp3/prx/st1.mp3" length="50000" type="audio/mpeg" />
    </item>
  </channel>
</rss>`;

const SAMPLE_MANIFEST_JSON = JSON.stringify(
  {
    version: 1,
    builtAt: '2026-12-30T00:00:00.000Z',
    mappingUpdatedAt: '2026-12-30T00:00:00.000Z',
    hasFreeFeeds: true,
    hasPlusTemplates: true,
    plusDefaultPrefixes: { full: 'feedAAA1' },
    entries: Array.from({ length: 5 }, (_, i) => ({
      slug: `star-trek-${i}`,
      title: `Star Trek Series ${i} — Sleep With Me Bedtime Recaps`,
    })),
  },
  null,
  2
);

const SAMPLE_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head><title>Sleep With Me Player</title></head>
  <body><div id="root">${'Sleep With Me bedtime podcast player. '.repeat(20)}</div></body>
</html>`;

async function createTempDist(opts?: { omitManifest?: boolean }): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-server-sec-'));
  await fs.mkdir(path.join(dir, 'feeds', 'plus', '_templates'), { recursive: true });
  await fs.writeFile(path.join(dir, 'index.html'), SAMPLE_INDEX_HTML, 'utf8');
  if (!opts?.omitManifest) {
    await fs.writeFile(path.join(dir, 'feeds', 'manifest.json'), SAMPLE_MANIFEST_JSON, 'utf8');
  }
  await fs.writeFile(path.join(dir, 'feeds', 'star-trek.xml'), SAMPLE_FREE_FEED_XML, 'utf8');
  await fs.writeFile(
    path.join(dir, 'feeds', 'plus', '_templates', 'star-trek.xml'),
    SAMPLE_PLUS_TEMPLATE,
    'utf8'
  );
  return dir;
}

async function rawRequest(
  port: number,
  reqPath: string,
  options?: { method?: string; headers?: Record<string, string> }
): Promise<RawHttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: options?.method ?? 'GET',
        path: reqPath,
        headers: options?.headers,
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
}

async function withServer(
  options: CreateServerAppOptions,
  fn: (port: number) => Promise<void>
): Promise<void> {
  const app = await createServerApp({
    isProd: true,
    warmMappingCache: false,
    ...options,
  });
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    await fn(addr.port);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

function assertAllSecurityHeaders(headers: http.IncomingHttpHeaders, label: string): void {
  for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
    assert.equal(headers[name.toLowerCase()], expected, `${label}: ${name}`);
  }
}

describe('Express server security hardening (P0-1, P1-1, P1-2/F-03, F-07, P2-1, P2-5)', () => {
  it('resists X-Forwarded-Proto/Host crashes and prevents Host header injection (P0-1)', async () => {
    const distDir = await createTempDist();
    try {
      // Case A: STATIC_SITE_URL unset, trustCloudRunHost false
      await withServer(
        { distDir, staticSiteUrl: '', trustCloudRunHost: false, port: 3456 },
        async (port) => {
          const rMultiProto = await rawRequest(port, '/feeds/plus/star-trek.xml?f=ValidToken123', {
            headers: {
              Host: `127.0.0.1:${port}`,
              'X-Forwarded-Proto': 'https, http',
            },
          });
          assert.equal(rMultiProto.status, 200);
          assert.ok(
            rMultiProto.body
              .toString('utf8')
              .includes(`<atom:link href="https://127.0.0.1:${port}/feeds/plus/star-trek.xml?f=ValidToken123"`)
          );

          const rBadHost = await rawRequest(port, '/feeds/plus/star-trek.xml?f=ValidToken123', {
            headers: { Host: 'invalid host!@#' },
          });
          assert.equal(rBadHost.status, 200);
          assert.ok(
            rBadHost.body
              .toString('utf8')
              .includes('<atom:link href="http://localhost:3456/feeds/plus/star-trek.xml?f=ValidToken123"')
          );

          const rEvilHost = await rawRequest(port, '/feeds/plus/star-trek.xml?f=ValidToken123', {
            headers: {
              Host: 'evil.example.com',
              'X-Forwarded-Proto': 'https',
            },
          });
          assert.equal(rEvilHost.status, 200);
          const evilXml = rEvilHost.body.toString('utf8');
          assert.equal(evilXml.includes('evil.example.com'), false);
          assert.ok(
            evilXml.includes('<atom:link href="http://localhost:3456/feeds/plus/star-trek.xml?f=ValidToken123"')
          );

          const rExtraParams = await rawRequest(
            port,
            '/feeds/plus/star-trek.xml?f=ValidToken123&extra=evil&x=$%60',
            { headers: { Host: `127.0.0.1:${port}` } }
          );
          assert.equal(rExtraParams.status, 200);
          const extraXml = rExtraParams.body.toString('utf8');
          assert.equal(extraXml.includes('extra=evil'), false);
          assert.equal(extraXml.includes('$`'), false);
          assert.ok(extraXml.includes('star-trek.xml?f=ValidToken123"'));

          const rProtoRel = await rawRequest(
            port,
            '//evil.com/feeds/plus/star-trek.xml?f=ValidToken123',
            { headers: { Host: `127.0.0.1:${port}` } }
          );
          assert.equal(rProtoRel.body.toString('utf8').includes('evil.com'), false);
        }
      );

      // Case B: STATIC_SITE_URL set -> overrides Host completely
      await withServer(
        { distDir, staticSiteUrl: 'https://sleep-with-me-player.pages.dev', trustCloudRunHost: false },
        async (port) => {
          const rStatic = await rawRequest(port, '/feeds/plus/star-trek.xml?f=ValidToken123', {
            headers: {
              Host: 'evil.example.com',
              'X-Forwarded-Proto': 'http',
            },
          });
          assert.equal(rStatic.status, 200);
          const xml = rStatic.body.toString('utf8');
          assert.equal(xml.includes('evil.example.com'), false);
          assert.ok(
            xml.includes(
              '<atom:link href="https://sleep-with-me-player.pages.dev/feeds/plus/star-trek.xml?f=ValidToken123"'
            )
          );
        }
      );

      // Case C: Cloud Run host trusted when K_SERVICE / trustCloudRunHost is enabled
      await withServer(
        { distDir, staticSiteUrl: '', trustCloudRunHost: true },
        async (port) => {
          const rCloudRun = await rawRequest(port, '/feeds/plus/star-trek.xml?f=ValidToken123', {
            headers: {
              Host: 'sleepwithme-abc.a.run.app',
              'X-Forwarded-Proto': 'https, http',
            },
          });
          assert.equal(rCloudRun.status, 200);
          assert.ok(
            rCloudRun.body
              .toString('utf8')
              .includes(
                '<atom:link href="https://sleepwithme-abc.a.run.app/feeds/plus/star-trek.xml?f=ValidToken123"'
              )
          );
        }
      );
    } finally {
      await fs.rm(distDir, { recursive: true, force: true });
    }
  });

  it('blocks every encoded, normalized, and case-shifted _templates bypass attempt (P1-1)', async () => {
    const distDir = await createTempDist();
    try {
      await withServer({ distDir }, async (port) => {
        const blocked404Paths = [
          '/feeds/plus/_templates/star-trek.xml',
          '/feeds/plus/%5Ftemplates/star-trek.xml',
          '/feeds/plus/%5ftemplates/star-trek.xml',
          '/feeds/%70lus/_templates/star-trek.xml',
          '/%66eeds/%70lus/%5Ftemplates/star-trek.xml',
          '/FEEDS/PLUS/_TEMPLATES/star-trek.xml',
          '/feeds/plus/%255Ftemplates/star-trek.xml',
          '/feeds/./plus/_templates/star-trek.xml',
          '/feeds/plus/_templates/star-trek.xml/',
        ];

        for (const p of blocked404Paths) {
          const res = await rawRequest(port, p);
          assert.equal(res.status, 404, `Expected 404 for ${p}, got ${res.status}`);
          const body = res.body.toString('utf8');
          assert.equal(body.includes('<!--swm:meta'), false, `${p} leaked template meta`);
          assert.equal(body.includes('{{TOKEN_FULL}}'), false, `${p} leaked token placeholder`);
          assertAllSecurityHeaders(res.headers, `404 ${p}`);
        }

        const malformed = await rawRequest(port, '/feeds/plus/%E0%A4%A');
        assert.equal(malformed.status, 400);
        assert.equal(malformed.body.toString('utf8').includes('<!--swm:meta'), false);
        assertAllSecurityHeaders(malformed.headers, '400 malformed');

        const postRes = await rawRequest(port, '/feeds/plus/star-trek.xml', { method: 'POST' });
        assert.equal(postRes.status, 405);
        assert.equal(postRes.headers['allow'], 'GET, HEAD');
        assertAllSecurityHeaders(postRes.headers, '405 POST');
      });
    } finally {
      await fs.rm(distDir, { recursive: true, force: true });
    }
  });

  it('emits HTTP security headers across all routes and in public/_headers (P1-2/F-03)', async () => {
    const distDir = await createTempDist();
    try {
      const dummyPayload = buildCompressedPayload(JSON.stringify({ ok: true }));
      await withServer(
        {
          distDir,
          loadMappingPayloads: async () => ({
            mappingPayload: dummyPayload,
            metaPayload: dummyPayload,
            episodeCount: 1,
            updatedAt: '2026-12-30T00:00:00.000Z',
          }),
        },
        async (port) => {
          const rHome = await rawRequest(port, '/');
          assert.equal(rHome.status, 200);
          assertAllSecurityHeaders(rHome.headers, 'GET /');

          const rMeta = await rawRequest(port, '/api/mapping/meta');
          assert.equal(rMeta.status, 200);
          assertAllSecurityHeaders(rMeta.headers, 'GET /api/mapping/meta');

          const rManifest = await rawRequest(port, '/feeds/manifest.json');
          assert.equal(rManifest.status, 200);
          assertAllSecurityHeaders(rManifest.headers, 'GET /feeds/manifest.json');

          const rFreeFeed = await rawRequest(port, '/feeds/star-trek.xml');
          assert.equal(rFreeFeed.status, 200);
          assertAllSecurityHeaders(rFreeFeed.headers, 'GET /feeds/star-trek.xml');

          const rPlus200 = await rawRequest(port, '/feeds/plus/star-trek.xml?f=ValidToken123');
          assert.equal(rPlus200.status, 200);
          assertAllSecurityHeaders(rPlus200.headers, 'GET /feeds/plus 200');
          const etag = String(rPlus200.headers['etag'] ?? '');
          assert.ok(etag);

          const rPlus304 = await rawRequest(port, '/feeds/plus/star-trek.xml?f=ValidToken123', {
            headers: { 'If-None-Match': etag },
          });
          assert.equal(rPlus304.status, 304);
          assertAllSecurityHeaders(rPlus304.headers, 'GET /feeds/plus 304');

          const rPlus400 = await rawRequest(port, '/feeds/plus/star-trek.xml');
          assert.equal(rPlus400.status, 400);
          assertAllSecurityHeaders(rPlus400.headers, 'GET /feeds/plus 400');

          const rTpl404 = await rawRequest(port, '/feeds/plus/%5Ftemplates/star-trek.xml');
          assert.equal(rTpl404.status, 404);
          assertAllSecurityHeaders(rTpl404.headers, 'GET _templates 404');
        }
      );

      const headersFile = await fs.readFile(path.resolve(process.cwd(), 'public/_headers'), 'utf8');
      assert.match(headersFile, /^\/\*\r?\n/m);
      assert.ok(headersFile.includes('Referrer-Policy: no-referrer'));
      assert.ok(headersFile.includes('X-Content-Type-Options: nosniff'));
      assert.ok(headersFile.includes('X-Frame-Options: DENY'));
      assert.ok(headersFile.includes('Permissions-Policy: camera=(), microphone=(), geolocation=()'));
      for (const block of [
        '/assets/*',
        '/sw.js',
        '/manifest.webmanifest',
        '/api/*',
        '/feeds/*.xml',
        '/feeds/manifest.json',
      ]) {
        assert.ok(headersFile.includes(block), `public/_headers missing ${block}`);
      }
    } finally {
      await fs.rm(distDir, { recursive: true, force: true });
    }
  });

  it('defaults dev listen host to 127.0.0.1 and prod/Cloud Run to 0.0.0.0 (F-07)', () => {
    assert.equal(resolveListenHost({}), '127.0.0.1');
    assert.equal(resolveListenHost({ NODE_ENV: 'development' }), '127.0.0.1');
    assert.equal(resolveListenHost({ NODE_ENV: 'production' }), '0.0.0.0');
    assert.equal(resolveListenHost({ K_SERVICE: 'sleepwithme' }), '0.0.0.0');
    assert.equal(resolveListenHost({ HOST: '0.0.0.0' }), '0.0.0.0');
    assert.equal(resolveListenHost({ NODE_ENV: 'production', HOST: '127.0.0.1' }), '127.0.0.1');
    assert.equal(resolveListenPort({}), 3000);
    assert.equal(resolveListenPort({ PORT: '8080' }), 8080);
    assert.equal(resolveListenPort({ PORT: 'not-a-port' }), 3000);
  });

  it('sanitizes HTTP 500 JSON error responses for mapping endpoints (P2-1)', async () => {
    const distDir = await createTempDist();
    try {
      await withServer(
        {
          distDir,
          loadMappingPayloads: async () => {
            throw new Error("ENOENT: open '/secret/data/catalog-mapping.json'");
          },
        },
        async (port) => {
          const rMap = await rawRequest(port, '/api/mapping');
          assert.equal(rMap.status, 500);
          const mapText = rMap.body.toString('utf8');
          assert.deepEqual(JSON.parse(mapText), { error: 'Unable to read catalog mapping.' });
          assert.equal(mapText.includes('/secret/data'), false);
          assert.equal(mapText.includes('ENOENT'), false);

          const rMeta = await rawRequest(port, '/api/mapping/meta');
          assert.equal(rMeta.status, 500);
          const metaText = rMeta.body.toString('utf8');
          assert.deepEqual(JSON.parse(metaText), { error: 'Unable to read mapping metadata.' });
          assert.equal(metaText.includes('/secret/data'), false);
          assert.equal(metaText.includes('ENOENT'), false);
        }
      );
    } finally {
      await fs.rm(distDir, { recursive: true, force: true });
    }
  });

  it('serves precompressed /feeds/* in production with 404 fallbacks while preserving /feeds SPA route (P2-5)', async () => {
    const distDir = await createTempDist();
    const distNoManifest = await createTempDist({ omitManifest: true });
    try {
      await withServer({ distDir }, async (port) => {
        // Free RSS feed served precompressed with gzip, strong ETag, Vary, Cache-Control, X-Robots-Tag
        const rFeed = await rawRequest(port, '/feeds/star-trek.xml', {
          headers: { 'Accept-Encoding': 'gzip' },
        });
        assert.equal(rFeed.status, 200);
        assert.equal(rFeed.headers['content-encoding'], 'gzip');
        assert.equal(rFeed.headers['content-type'], 'application/rss+xml; charset=utf-8');
        assert.equal(rFeed.headers['cache-control'], 'public, max-age=900, must-revalidate');
        assert.equal(rFeed.headers['x-robots-tag'], 'noindex, nofollow');
        assert.equal(rFeed.headers['vary'], 'Accept-Encoding');
        const feedEtag = String(rFeed.headers['etag'] ?? '');
        assert.ok(feedEtag);
        assert.equal(zlib.gunzipSync(rFeed.body).toString('utf8'), SAMPLE_FREE_FEED_XML);

        const rFeed304 = await rawRequest(port, '/feeds/star-trek.xml', {
          headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': feedEtag },
        });
        assert.equal(rFeed304.status, 304);

        // Manifest served precompressed with gzip and public, max-age=0, must-revalidate
        const rManifest = await rawRequest(port, '/feeds/manifest.json', {
          headers: { 'Accept-Encoding': 'gzip' },
        });
        assert.equal(rManifest.status, 200);
        assert.equal(rManifest.headers['content-encoding'], 'gzip');
        assert.equal(rManifest.headers['content-type'], 'application/json; charset=utf-8');
        assert.equal(rManifest.headers['cache-control'], 'public, max-age=0, must-revalidate');
        const manifestEtag = String(rManifest.headers['etag'] ?? '');
        assert.ok(manifestEtag);
        assert.equal(zlib.gunzipSync(rManifest.body).toString('utf8'), SAMPLE_MANIFEST_JSON);

        const rManifest304 = await rawRequest(port, '/feeds/manifest.json', {
          headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': manifestEtag },
        });
        assert.equal(rManifest304.status, 304);

        // Missing feed XML returns 404 plain text (NOT HTML)
        const rMissingXml = await rawRequest(port, '/feeds/nonexistent.xml');
        assert.equal(rMissingXml.status, 404);
        assert.match(String(rMissingXml.headers['content-type']), /^text\/plain/);
        assert.equal(rMissingXml.body.toString('utf8'), 'Series feed not found.');

        // Exact /feeds SPA route still serves index.html
        const rSpa = await rawRequest(port, '/feeds');
        assert.equal(rSpa.status, 200);
        assert.match(String(rSpa.headers['content-type']), /^text\/html/);
        assert.ok(rSpa.body.toString('utf8').includes('Sleep With Me Player'));
      });

      // Missing manifest.json returns 404 JSON (NOT SPA index.html 200)
      await withServer({ distDir: distNoManifest }, async (port) => {
        const rMissingManifest = await rawRequest(port, '/feeds/manifest.json');
        assert.equal(rMissingManifest.status, 404);
        assert.deepEqual(JSON.parse(rMissingManifest.body.toString('utf8')), {
          error: 'Feeds manifest not built yet.',
        });
      });

      // T5-BE-1: dot-segment escapes from /feeds/plus/* and case-insensitive /API /FEEDS/*.XML
      await withServer({ distDir }, async (port) => {
        for (const escapePath of [
          '/feeds/plus/%2e%2e/star-trek.xml?f=Tok123',
          '/feeds/plus/%2e%2e/manifest.json?f=Tok123',
          '/feeds/plus/%2e%2e/%2e%2e/index.html?f=Tok123',
          '/feeds/plus/%2e%2e/_templates/star-trek.xml?f=Tok123',
          '/FEEDS/NONEXISTENT.XML',
          '/feeds/nonexistent.XML',
          '/API/nonexistent',
        ]) {
          const r = await rawRequest(port, escapePath);
          assert.equal(r.status, 404, `Expected 404 for ${escapePath}, got ${r.status}`);
          assert.match(String(r.headers['content-type'] ?? ''), /^text\/plain/i);
          assert.equal(r.headers['cache-control'], 'no-store');
          assert.equal(r.headers['x-robots-tag'], 'noindex, nofollow');
        }
      });
    } finally {
      await fs.rm(distDir, { recursive: true, force: true });
      await fs.rm(distNoManifest, { recursive: true, force: true });
    }
  });
});

describe('httpCompression RFC 9110 parsing & distinct gzip/plain ETags (P3-6)', () => {
  it('trims encoding tokens and q params and respects RFC 9110 wildcard precedence', () => {
    assert.equal(acceptsGzip('gzip ; q=1'), true);
    assert.equal(acceptsGzip('gzip ; q=0'), false);
    assert.equal(acceptsGzip('gzip; q = 0'), false);
    assert.equal(acceptsGzip('gzip;q=0.001'), true);
    assert.equal(acceptsGzip('gzip;q=1.000'), true);
    assert.equal(acceptsGzip('* ; q=0.5'), true);
    assert.equal(acceptsGzip('*'), true);
    assert.equal(acceptsGzip('* ; q=0'), false);
    assert.equal(acceptsGzip('*, gzip;q=0'), false);
    assert.equal(acceptsGzip('gzip;q=0, *'), false);
    assert.equal(acceptsGzip(['deflate', 'x-gzip ; q=0.8']), true);

    // Malformed or out-of-range RFC 9110 §12.4.2 qvalues must be rejected (q=0)
    assert.equal(acceptsGzip('gzip ; q=invalid'), false);
    assert.equal(acceptsGzip('gzip;q='), false);
    assert.equal(acceptsGzip('gzip;q=NaN'), false);
    assert.equal(acceptsGzip('gzip;q=Infinity'), false);
    assert.equal(acceptsGzip('gzip;q=2'), false);
    assert.equal(acceptsGzip('gzip;q=1.001'), false);
    assert.equal(acceptsGzip('gzip;q=-0.5'), false);
    assert.equal(acceptsGzip('gzip;q=0.1234'), false);
    assert.equal(acceptsGzip('* ; q=invalid'), false);

    // Duplicate or bare q parameters on the same coding must fail closed (RFC 9110 §12.5.3)
    assert.equal(acceptsGzip('gzip; q=0; q=1'), false);
    assert.equal(acceptsGzip('gzip; q=1; q=invalid'), false);
    assert.equal(acceptsGzip('gzip; q=invalid; q=1'), false);
    assert.equal(acceptsGzip('gzip; q; q=1'), false);
    assert.equal(acceptsGzip('gzip; q=1; q=1'), false);
    assert.equal(acceptsGzip('gzip; q'), false);
    assert.equal(acceptsGzip('gzip; q=0; q=0.5'), false);
    assert.equal(acceptsGzip('gzip; q=1; q'), false);
    assert.equal(acceptsGzip('* ; q=0; q=1'), false);
  });

  it('produces distinct plain and gzip ETags and validates each representation independently', async () => {
    const largeText = JSON.stringify({ story: 'sleep with me bedtime tale '.repeat(80) });
    const largePayload = buildCompressedPayload(largeText);
    assert.match(largePayload.etag, /^"[0-9a-f]{24}"$/);
    assert.equal(largePayload.gzipEtag, `${largePayload.etag.slice(0, -1)}-gzip"`);

    const weakOverride = buildCompressedPayload(largeText, 'W/"up1"');
    assert.equal(weakOverride.etag, 'W/"up1"');
    assert.equal(weakOverride.gzipEtag, 'W/"up1-gzip"');

    const tinyPayload = buildCompressedPayload('tiny');
    assert.equal(tinyPayload.gzipEtag, tinyPayload.etag);

    const app = express();
    app.get('/large', (req, res) => {
      sendCompressedPayload(req, res, largePayload, {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=60',
      });
    });
    app.get('/tiny', (req, res) => {
      sendCompressedPayload(req, res, tinyPayload, {
        contentType: 'text/plain; charset=utf-8',
        cacheControl: 'public, max-age=60',
      });
    });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const port = addr.port;

    try {
      const rGzip = await rawRequest(port, '/large', { headers: { 'Accept-Encoding': 'gzip' } });
      assert.equal(rGzip.status, 200);
      assert.equal(rGzip.headers['content-encoding'], 'gzip');
      assert.equal(rGzip.headers['etag'], largePayload.gzipEtag);
      assert.equal(rGzip.headers['vary'], 'Accept-Encoding');
      assert.equal(zlib.gunzipSync(rGzip.body).toString('utf8'), largeText);

      const rPlain = await rawRequest(port, '/large');
      assert.equal(rPlain.status, 200);
      assert.equal(rPlain.headers['content-encoding'], undefined);
      assert.equal(rPlain.headers['etag'], largePayload.etag);
      assert.equal(rPlain.headers['vary'], 'Accept-Encoding');
      assert.equal(rPlain.body.toString('utf8'), largeText);

      const rGzip304 = await rawRequest(port, '/large', {
        headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': largePayload.gzipEtag! },
      });
      assert.equal(rGzip304.status, 304);
      assert.equal(rGzip304.headers['etag'], largePayload.gzipEtag);

      const rPlain304 = await rawRequest(port, '/large', {
        headers: { 'If-None-Match': largePayload.etag },
      });
      assert.equal(rPlain304.status, 304);
      assert.equal(rPlain304.headers['etag'], largePayload.etag);

      // Cross-representation revalidations must NOT return 304
      const rCrossGzip = await rawRequest(port, '/large', {
        headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': largePayload.etag },
      });
      assert.equal(rCrossGzip.status, 200);
      assert.equal(rCrossGzip.headers['content-encoding'], 'gzip');
      assert.equal(rCrossGzip.headers['etag'], largePayload.gzipEtag);

      const rCrossPlain = await rawRequest(port, '/large', {
        headers: { 'If-None-Match': largePayload.gzipEtag! },
      });
      assert.equal(rCrossPlain.status, 200);
      assert.equal(rCrossPlain.headers['content-encoding'], undefined);
      assert.equal(rCrossPlain.headers['etag'], largePayload.etag);

      // Tiny payload stays uncompressed with base ETag even when client accepts gzip
      const rTiny = await rawRequest(port, '/tiny', { headers: { 'Accept-Encoding': 'gzip' } });
      assert.equal(rTiny.status, 200);
      assert.equal(rTiny.headers['content-encoding'], undefined);
      assert.equal(rTiny.headers['etag'], tinyPayload.etag);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});

describe('githubMappingSync repo validation & branch path encoding (P3-1)', () => {
  it('validates GitHub owner/repo strings and rejects traversal or injection inputs', () => {
    assert.equal(isValidGitHubRepo('uflo00/Sleep-with-me'), true);
    assert.equal(isValidGitHubRepo('my_org/my.repo-2'), true);

    for (const bad of [
      '../evil',
      'owner/..',
      './repo',
      'owner/.',
      'owner/repo/extra',
      'https://evil.com/a/b',
      'owner/repo?x=1',
      'owner/repo#frag',
      '',
    ]) {
      assert.equal(isValidGitHubRepo(bad), false, `Expected invalid repo: ${bad}`);
    }
  });

  it('encodes slash-delimited branch segments individually and rejects unsafe paths', () => {
    assert.equal(encodeGitHubBranchPath('main'), 'main');
    assert.equal(encodeGitHubBranchPath('release/v1'), 'release/v1');
    assert.equal(encodeGitHubBranchPath('feature/a b/c#1'), 'feature/a%20b/c%231');

    for (const bad of ['', '/main', 'main/', 'release//v1', '..', 'main/../../other', './main']) {
      assert.equal(encodeGitHubBranchPath(bad), null, `Expected invalid branch: ${bad}`);
    }
  });

  it('fails closed in getGitHubMappingSyncConfig and fetchRemoteUpdatesJsonl', async () => {
    const prevEnabled = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    const prevRepo = process.env.GITHUB_MAPPING_REPO;
    const prevGhRepo = process.env.GITHUB_REPOSITORY;
    const prevBranch = process.env.GITHUB_MAPPING_BRANCH;

    try {
      process.env.GITHUB_MAPPING_SYNC_ENABLED = 'true';
      delete process.env.GITHUB_REPOSITORY;

      process.env.GITHUB_MAPPING_REPO = '../evil';
      process.env.GITHUB_MAPPING_BRANCH = 'main';
      assert.deepEqual(getGitHubMappingSyncConfig(), {
        repo: '',
        branch: 'main',
        readEnabled: false,
      });

      process.env.GITHUB_MAPPING_REPO = 'owner/repo/extra';
      assert.equal(getGitHubMappingSyncConfig().readEnabled, false);

      process.env.GITHUB_MAPPING_REPO = 'uflo00/Sleep-with-me';
      process.env.GITHUB_MAPPING_BRANCH = 'main/../../other';
      assert.deepEqual(getGitHubMappingSyncConfig(), {
        repo: 'uflo00/Sleep-with-me',
        branch: '',
        readEnabled: false,
      });

      process.env.GITHUB_MAPPING_BRANCH = 'release/v1';
      assert.deepEqual(getGitHubMappingSyncConfig(), {
        repo: 'uflo00/Sleep-with-me',
        branch: 'release/v1',
        readEnabled: true,
      });
    } finally {
      if (prevEnabled === undefined) delete process.env.GITHUB_MAPPING_SYNC_ENABLED;
      else process.env.GITHUB_MAPPING_SYNC_ENABLED = prevEnabled;
      if (prevRepo === undefined) delete process.env.GITHUB_MAPPING_REPO;
      else process.env.GITHUB_MAPPING_REPO = prevRepo;
      if (prevGhRepo === undefined) delete process.env.GITHUB_REPOSITORY;
      else process.env.GITHUB_REPOSITORY = prevGhRepo;
      if (prevBranch === undefined) delete process.env.GITHUB_MAPPING_BRANCH;
      else process.env.GITHUB_MAPPING_BRANCH = prevBranch;
    }

    const fetchedUrls: string[] = [];
    const mockFetcher: typeof fetch = async (input) => {
      fetchedUrls.push(String(input));
      return new Response('{"id":"ep1"}\n', { status: 200 });
    };

    const okText = await fetchRemoteUpdatesJsonl(
      { repo: 'uflo00/Sleep-with-me', branch: 'release/v1', readEnabled: true },
      mockFetcher
    );
    assert.equal(okText, '{"id":"ep1"}\n');
    assert.deepEqual(fetchedUrls, [
      'https://raw.githubusercontent.com/uflo00/Sleep-with-me/release/v1/data/catalog-updates.jsonl',
    ]);

    let blockedCalls = 0;
    const blockingFetcher: typeof fetch = async () => {
      blockedCalls++;
      return new Response('should not run', { status: 200 });
    };

    assert.equal(
      await fetchRemoteUpdatesJsonl(
        { repo: '../evil', branch: 'main', readEnabled: true },
        blockingFetcher
      ),
      null
    );
    assert.equal(
      await fetchRemoteUpdatesJsonl(
        { repo: 'uflo00/Sleep-with-me', branch: 'main/../../other', readEnabled: true },
        blockingFetcher
      ),
      null
    );
    assert.equal(blockedCalls, 0);
  });
});
