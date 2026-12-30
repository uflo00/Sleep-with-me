import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import zlib from 'node:zlib';
import { onRequest } from '../../functions/feeds/plus/[[path]].ts';
import { resolveListenHost } from '../../server.ts';
import {
  getGitHubMappingSyncConfig,
  fetchRemoteUpdatesJsonl,
} from '../../server/githubMappingSync.ts';
import {
  acceptsGzip,
  buildCompressedPayload,
  matchesIfNoneMatch,
} from '../../server/httpCompression.ts';
import {
  buildSamplePlusTemplateXml,
  buildSampleRssFeedXml,
  makeSampleManifest,
  rawHttpRequest,
  REPO_ROOT,
  startProductionServer,
  type ProductionServerHandle,
} from './helpers/e2eHarness.ts';

describe('Tier 1 — Express Production Server, Cloudflare Pages Edge Function & Headers', () => {
  let srv: ProductionServerHandle;

  const sampleFreeFeedXml = buildSampleRssFeedXml(
    'Star Trek — Sleep With Me',
    Array.from({ length: 6 }, (_, i) => ({
      guid: `free-trek-${i + 1}`,
      title: `Star Trek TNG Recap Episode ${i + 1}: A Very Long Sleepy Ramble Into Space`,
      audioUrl: `https://cdn.example.test/trek-${i + 1}.mp3`,
      description: 'Long soothing bedtime recap to make the payload comfortably compressible over 256 bytes.',
    }))
  );

  const sampleManifest = makeSampleManifest();
  const sampleManifestJson = JSON.stringify(sampleManifest, null, 2);
  const samplePlusTemplate = buildSamplePlusTemplateXml();

  before(async () => {
    srv = await startProductionServer({
      extraDistFiles: {
        'feeds/manifest.json': sampleManifestJson,
        'feeds/star-trek.xml': sampleFreeFeedXml,
        'feeds/plus/_templates/star-trek.xml': samplePlusTemplate,
      },
    });
  });

  after(async () => {
    if (srv) {
      await srv.close();
    }
  });

  it('serves SPA root and SPA client routes with HTTP security headers and no X-Powered-By (#4)', async () => {
    for (const route of ['/', '/series', '/feeds', '/continue']) {
      const res = await rawHttpRequest(srv.port, { path: route });
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      assert.match(String(res.headers['content-type'] ?? ''), /text\/html/i);
      assert.equal(res.headers['x-powered-by'], undefined, 'x-powered-by must be disabled');
      assert.equal(
        String(res.headers['referrer-policy'] ?? '').toLowerCase(),
        'no-referrer',
        `${route} must emit Referrer-Policy: no-referrer`
      );
      assert.equal(
        String(res.headers['x-content-type-options'] ?? '').toLowerCase(),
        'nosniff',
        `${route} must emit X-Content-Type-Options: nosniff`
      );
      assert.equal(
        String(res.headers['x-frame-options'] ?? '').toUpperCase(),
        'DENY',
        `${route} must emit X-Frame-Options: DENY`
      );
      assert.ok(
        String(res.headers['permissions-policy'] ?? '').length > 0,
        `${route} must emit Permissions-Policy`
      );
    }
  });

  it('serves /api/mapping.json and /api/mapping-meta.json with gzip, ETag, and 304 revalidation', async () => {
    const metaRes = await rawHttpRequest(srv.port, {
      path: '/api/mapping-meta.json',
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(metaRes.status, 200);
    assert.match(String(metaRes.headers['content-type'] ?? ''), /application\/json/i);
    assert.ok(metaRes.headers.etag, 'Expected ETag on /api/mapping-meta.json');
    const metaBody =
      metaRes.headers['content-encoding'] === 'gzip'
        ? zlib.gunzipSync(metaRes.body).toString('utf8')
        : metaRes.text;
    const meta = JSON.parse(metaBody) as { updatedAt: string; episodeCount: number };
    assert.ok(meta.episodeCount > 2000, `Expected >2000 mapped episodes, got ${meta.episodeCount}`);
    assert.ok(typeof meta.updatedAt === 'string' && meta.updatedAt.length > 0);

    const mapRes = await rawHttpRequest(srv.port, {
      path: '/api/mapping.json',
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(mapRes.status, 200);
    assert.equal(mapRes.headers['content-encoding'], 'gzip');
    assert.match(String(mapRes.headers.vary ?? ''), /accept-encoding/i);
    const etag = String(mapRes.headers.etag ?? '');
    assert.ok(etag.length > 0);
    const decoded = JSON.parse(zlib.gunzipSync(mapRes.body).toString('utf8')) as {
      episodes: Record<string, unknown>;
    };
    assert.equal(Object.keys(decoded.episodes).length, meta.episodeCount);

    const notModified = await rawHttpRequest(srv.port, {
      path: '/api/mapping.json',
      headers: {
        'Accept-Encoding': 'gzip',
        'If-None-Match': etag,
      },
    });
    assert.equal(notModified.status, 304);
    assert.equal(notModified.body.length, 0);
  });

  it('serves /feeds/manifest.json and /feeds/<slug>.xml precompressed with gzip, ETag, and 304 in production (#7)', async () => {
    const manifestRes = await rawHttpRequest(srv.port, {
      path: '/feeds/manifest.json',
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(manifestRes.status, 200);
    assert.equal(
      manifestRes.headers['content-encoding'],
      'gzip',
      '/feeds/manifest.json must be served gzip-compressed in production (not shadowed by disk route)'
    );
    assert.ok(manifestRes.headers.etag, '/feeds/manifest.json must include ETag');
    assert.match(String(manifestRes.headers.vary ?? ''), /accept-encoding/i);
    const parsedManifest = JSON.parse(zlib.gunzipSync(manifestRes.body).toString('utf8')) as {
      entries: unknown[];
    };
    assert.equal(parsedManifest.entries.length, 1);

    const manifest304 = await rawHttpRequest(srv.port, {
      path: '/feeds/manifest.json',
      headers: {
        'Accept-Encoding': 'gzip',
        'If-None-Match': String(manifestRes.headers.etag),
      },
    });
    assert.equal(manifest304.status, 304);

    const xmlRes = await rawHttpRequest(srv.port, {
      path: '/feeds/star-trek.xml',
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(xmlRes.status, 200);
    assert.equal(
      xmlRes.headers['content-encoding'],
      'gzip',
      '/feeds/<slug>.xml must be served gzip-compressed in production'
    );
    assert.ok(xmlRes.headers.etag, '/feeds/<slug>.xml must include ETag');
    assert.match(String(xmlRes.headers['x-robots-tag'] ?? ''), /noindex/i);
    const xmlText = zlib.gunzipSync(xmlRes.body).toString('utf8');
    assert.match(xmlText, /<item>/);

    const xml304 = await rawHttpRequest(srv.port, {
      path: '/feeds/star-trek.xml',
      headers: {
        'Accept-Encoding': 'gzip',
        'If-None-Match': String(xmlRes.headers.etag),
      },
    });
    assert.equal(xml304.status, 304);
  });

  it('hydrates /feeds/plus/<slug>.xml on Express with private cache, ETag, 304, security headers & blocks _templates (#1, #2, #3, #4)', async () => {
    const token = 'FakeTokFull999';
    const res = await rawHttpRequest(srv.port, {
      path: `/feeds/plus/star-trek.xml?f=${token}`,
    });
    assert.equal(res.status, 200);
    assert.match(String(res.headers['content-type'] ?? ''), /application\/rss\+xml/i);
    assert.match(String(res.headers['cache-control'] ?? ''), /private/i);
    assert.match(String(res.headers['x-robots-tag'] ?? ''), /noindex/i);
    assert.equal(String(res.headers['referrer-policy'] ?? '').toLowerCase(), 'no-referrer');
    assert.equal(String(res.headers['x-content-type-options'] ?? '').toLowerCase(), 'nosniff');
    assert.ok(res.headers.etag, 'Expected ETag on hydrated plus feed');
    assert.ok(!String(res.headers.etag).includes(token), 'ETag must never contain subscriber token');
    assert.ok(res.text.includes(`key=${token}`), 'Hydrated feed must inject supplied slot token');
    assert.ok(!res.text.includes('<!--swm:meta'), 'Meta comment must be stripped');
    assert.ok(!res.text.includes('supercast-bonus-1'), 'Unsupplied bonus slot must be omitted');

    const res304 = await rawHttpRequest(srv.port, {
      path: `/feeds/plus/star-trek.xml?f=${token}`,
      headers: { 'If-None-Match': String(res.headers.etag) },
    });
    assert.equal(res304.status, 304);

    const directTemplate = await rawHttpRequest(srv.port, {
      path: '/feeds/plus/_templates/star-trek.xml',
    });
    assert.equal(directTemplate.status, 404);
    assert.ok(!directTemplate.text.includes('<!--swm:meta'));
  });

  it('returns 404 JSON for unknown /api/public-feed/:kind', async () => {
    const res = await rawHttpRequest(srv.port, { path: '/api/public-feed/nonexistent.xml' });
    assert.equal(res.status, 404);
    const body = JSON.parse(res.text) as { error: string };
    assert.ok(body.error.length > 0);
  });

  it('Cloudflare Pages Function onRequest hydrates GET/HEAD, revalidates 304, blocks POST & _templates, emits security headers (#2, #4)', async () => {
    const token = 'CfTestToken12345';
    const assets = {
      async fetch(input: RequestInfo | URL): Promise<Response> {
        const u = new URL(typeof input === 'string' ? input : input.toString());
        if (u.pathname === '/feeds/plus/_templates/star-trek.xml') {
          return new Response(samplePlusTemplate, {
            status: 200,
            headers: { 'Content-Type': 'application/xml' },
          });
        }
        return new Response('Not Found', { status: 404 });
      },
    };

    const getRes = await onRequest({
      request: new Request(`https://example.pages.dev/feeds/plus/star-trek.xml?f=${token}`),
      env: { ASSETS: assets },
      params: { path: ['star-trek.xml'] },
    });
    assert.equal(getRes.status, 200);
    assert.match(getRes.headers.get('content-type') ?? '', /application\/rss\+xml/i);
    assert.match(getRes.headers.get('cache-control') ?? '', /private/i);
    assert.match(getRes.headers.get('x-robots-tag') ?? '', /noindex/i);
    assert.equal((getRes.headers.get('referrer-policy') ?? '').toLowerCase(), 'no-referrer');
    assert.equal((getRes.headers.get('x-content-type-options') ?? '').toLowerCase(), 'nosniff');
    const etag = getRes.headers.get('etag');
    assert.ok(etag && !etag.includes(token));
    const xml = await getRes.text();
    assert.ok(xml.includes(`key=${token}`));
    assert.ok(!xml.includes('<!--swm:meta'));

    const headRes = await onRequest({
      request: new Request(`https://example.pages.dev/feeds/plus/star-trek.xml?f=${token}`, {
        method: 'HEAD',
      }),
      env: { ASSETS: assets },
      params: { path: ['star-trek.xml'] },
    });
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), '');
    assert.equal(headRes.headers.get('etag'), etag);

    const notMod = await onRequest({
      request: new Request(`https://example.pages.dev/feeds/plus/star-trek.xml?f=${token}`, {
        headers: { 'If-None-Match': etag },
      }),
      env: { ASSETS: assets },
      params: { path: ['star-trek.xml'] },
    });
    assert.equal(notMod.status, 304);

    const postRes = await onRequest({
      request: new Request(`https://example.pages.dev/feeds/plus/star-trek.xml?f=${token}`, {
        method: 'POST',
      }),
      env: { ASSETS: assets },
      params: { path: ['star-trek.xml'] },
    });
    assert.equal(postRes.status, 405);
    assert.match(postRes.headers.get('allow') ?? '', /GET.*HEAD/);

    const blockedTemplate = await onRequest({
      request: new Request('https://example.pages.dev/feeds/plus/_templates/star-trek.xml'),
      env: { ASSETS: assets },
      params: { path: ['_templates', 'star-trek.xml'] },
    });
    assert.equal(blockedTemplate.status, 404);

    const noAssets = await onRequest({
      request: new Request(`https://example.pages.dev/feeds/plus/star-trek.xml?f=${token}`),
      env: {},
      params: { path: ['star-trek.xml'] },
    });
    assert.equal(noAssets.status, 503);
  });

  it('public/_headers defines global security headers and critical asset/SW/feed caching policies (#4)', async () => {
    const headersFile = await fs.readFile(path.join(REPO_ROOT, 'public', '_headers'), 'utf8');
    assert.match(headersFile, /^\/\*\s*$/m, 'public/_headers must contain a global /* block');
    assert.match(headersFile, /Referrer-Policy:\s*no-referrer/i);
    assert.match(headersFile, /X-Content-Type-Options:\s*nosniff/i);
    assert.match(headersFile, /X-Frame-Options:\s*DENY/i);
    assert.match(headersFile, /Permissions-Policy:/i);
    assert.match(headersFile, /\/sw\.js[\s\S]*Service-Worker-Allowed:\s*\//);
    assert.match(headersFile, /\/assets\/\*[\s\S]*immutable/);
    assert.match(headersFile, /\/feeds\/\*\.xml[\s\S]*X-Robots-Tag:\s*noindex/i);
  });

  it('server.ts defaults non-production dev listen host to loopback 127.0.0.1 while honoring HOST override & 0.0.0.0 in prod/Cloud Run (#5)', async () => {
    // 1) Behavioral check: production server respects explicit HOST=127.0.0.1 override
    const customHostSrv = await startProductionServer({
      copyBuiltDist: true,
      env: { HOST: '127.0.0.1' },
    });
    try {
      assert.match(
        customHostSrv.getStdout(),
        /listening on http:\/\/127\.0\.0\.1:\d+/,
        `Server must honor explicit HOST=127.0.0.1 override; stdout was: ${customHostSrv.getStdout()}`
      );
    } finally {
      await customHostSrv.close();
    }

    // 2) Production server without HOST binds 0.0.0.0 (Cloud Run / Docker parity)
    assert.match(
      srv.getStdout(),
      /listening on http:\/\/0\.0\.0\.0:\d+/,
      `Production server without HOST must bind 0.0.0.0; stdout was: ${srv.getStdout()}`
    );

    // 3) Behavioral verification of resolveListenHost across dev, prod, Cloud Run & explicit HOST overrides
    assert.equal(
      resolveListenHost({ NODE_ENV: 'development' }),
      '127.0.0.1',
      'NODE_ENV=development must default listen host to 127.0.0.1'
    );
    assert.equal(
      resolveListenHost({}),
      '127.0.0.1',
      'Empty env (non-production local run) must default listen host to 127.0.0.1'
    );
    assert.equal(
      resolveListenHost({ NODE_ENV: 'production' }),
      '0.0.0.0',
      'NODE_ENV=production must default listen host to 0.0.0.0'
    );
    assert.equal(
      resolveListenHost({ K_SERVICE: 'sleepwithme' }),
      '0.0.0.0',
      'Cloud Run (K_SERVICE set) must default listen host to 0.0.0.0'
    );
    assert.equal(
      resolveListenHost({ HOST: '0.0.0.0', NODE_ENV: 'development' }),
      '0.0.0.0',
      'Explicit HOST=0.0.0.0 must override development loopback default'
    );
    assert.equal(
      resolveListenHost({ HOST: '127.0.0.1', NODE_ENV: 'production' }),
      '127.0.0.1',
      'Explicit HOST=127.0.0.1 must override production 0.0.0.0 default'
    );
  });

  it('httpCompression & githubMappingSync handle standard valid inputs cleanly (#10, #11)', async () => {
    const payload = buildCompressedPayload('Sleep With Me '.repeat(100));
    assert.ok(payload.gzip.length < payload.raw.length);
    assert.ok(acceptsGzip('deflate, gzip, br'));
    assert.equal(acceptsGzip('gzip;q=0'), false);
    assert.ok(matchesIfNoneMatch(payload.etag, payload.etag));

    const prevEnabled = process.env.GITHUB_MAPPING_SYNC_ENABLED;
    const prevRepo = process.env.GITHUB_MAPPING_REPO;
    const prevBranch = process.env.GITHUB_MAPPING_BRANCH;
    const prevFetch = globalThis.fetch;
    try {
      process.env.GITHUB_MAPPING_SYNC_ENABLED = 'true';
      process.env.GITHUB_MAPPING_REPO = 'uflo00/Sleep-with-me';
      process.env.GITHUB_MAPPING_BRANCH = 'main';
      const cfg = getGitHubMappingSyncConfig();
      assert.equal(cfg.readEnabled, true);
      assert.equal(cfg.repo, 'uflo00/Sleep-with-me');
      assert.equal(cfg.branch, 'main');

      let capturedUrl = '';
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        return new Response('', { status: 200 });
      }) as typeof fetch;

      const text = await fetchRemoteUpdatesJsonl(cfg);
      assert.equal(text, '');
      assert.equal(
        capturedUrl,
        'https://raw.githubusercontent.com/uflo00/Sleep-with-me/main/data/catalog-updates.jsonl'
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
});
