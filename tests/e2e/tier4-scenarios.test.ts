import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import { checkPublicFeedsChanged } from '../../server/checkPublicFeedsChanged.ts';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../../src/lib/feedRegistry.ts';
import {
  buildSamplePlusTemplateXml,
  buildSampleRssFeedXml,
  createServiceWorkerHarness,
  ensureBuiltArtifacts,
  makeSampleManifest,
  rawHttpRequest,
  REPO_ROOT,
  runCommand,
  sanitizeEnv,
  startFixtureHttpServer,
  startProductionServer,
  TSX_BIN,
} from './helpers/e2eHarness.ts';

async function collectFilesRecursive(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFilesRecursive(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

describe('Tier 4 — Real-World Pre-Launch & Open-Source Application Scenarios', () => {
  it('Scenario 1: Cold-start production Node server launch & active attack resilience (#1, #2, #3, #4, #7)', async () => {
    const freeFeed = buildSampleRssFeedXml(
      'Star Trek — Sleep With Me',
      Array.from({ length: 6 }, (_, i) => ({
        guid: `sc1-trek-${i + 1}`,
        title: `Star Trek TNG Cold Start Episode ${i + 1}`,
        audioUrl: `https://cdn.example.test/sc1-${i + 1}.mp3`,
        description: 'Soothing bedtime episode description for realistic gzip compression.',
      }))
    );
    const plusTemplate = buildSamplePlusTemplateXml();
    const manifestJson = JSON.stringify(makeSampleManifest(), null, 2);

    const srv = await startProductionServer({
      extraDistFiles: {
        'feeds/manifest.json': manifestJson,
        'feeds/star-trek.xml': freeFeed,
        'feeds/plus/_templates/star-trek.xml': plusTemplate,
      },
      env: {
        STATIC_SITE_URL: 'https://sleepwithme.example.test',
      },
    });

    try {
      // 1) Happy flow: SPA root + security headers
      const rootRes = await rawHttpRequest(srv.port, { path: '/' });
      assert.equal(rootRes.status, 200);
      assert.equal(String(rootRes.headers['referrer-policy'] ?? '').toLowerCase(), 'no-referrer');
      assert.equal(String(rootRes.headers['x-content-type-options'] ?? '').toLowerCase(), 'nosniff');
      assert.equal(String(rootRes.headers['x-frame-options'] ?? '').toUpperCase(), 'DENY');

      // 2) Happy flow: Gzipped /api/mapping.json + 304
      const mapRes = await rawHttpRequest(srv.port, {
        path: '/api/mapping.json',
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(mapRes.status, 200);
      assert.equal(mapRes.headers['content-encoding'], 'gzip');
      const map304 = await rawHttpRequest(srv.port, {
        path: '/api/mapping.json',
        headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': String(mapRes.headers.etag) },
      });
      assert.equal(map304.status, 304);

      // 3) Happy flow: Precompressed /feeds/manifest.json & /feeds/star-trek.xml + 304
      const mfRes = await rawHttpRequest(srv.port, {
        path: '/feeds/manifest.json',
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(mfRes.status, 200);
      assert.equal(mfRes.headers['content-encoding'], 'gzip');
      assert.ok(JSON.parse(zlib.gunzipSync(mfRes.body).toString('utf8')).entries.length === 1);

      const xmlRes = await rawHttpRequest(srv.port, {
        path: '/feeds/star-trek.xml',
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(xmlRes.status, 200);
      assert.equal(xmlRes.headers['content-encoding'], 'gzip');
      assert.equal(
        (
          await rawHttpRequest(srv.port, {
            path: '/feeds/star-trek.xml',
            headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': String(xmlRes.headers.etag) },
          })
        ).status,
        304
      );

      // 4) Active attack sequence interspersed with legitimate hydration
      const tok = 'SubscriberProdTok777';
      const attacks: Array<{
        desc: string;
        path: string;
        headers: Record<string, string>;
        verify: (r: Awaited<ReturnType<typeof rawHttpRequest>>) => void;
      }> = [
        {
          desc: 'Multi-value X-Forwarded-Proto + Host injection',
          path: `/feeds/plus/star-trek.xml?f=${tok}`,
          headers: { 'X-Forwarded-Proto': 'https, http', Host: 'evil.example' },
          verify: (r: Awaited<ReturnType<typeof rawHttpRequest>>) => {
            assert.equal(r.status, 200);
            assert.ok(!r.text.includes('evil.example'));
            assert.ok(r.text.includes('https://sleepwithme.example.test/feeds/plus/star-trek.xml'));
          },
        },
        {
          desc: 'Percent-encoded %5Ftemplates bypass',
          path: '/feeds/plus/%5Ftemplates/star-trek.xml',
          headers: {},
          verify: (r: Awaited<ReturnType<typeof rawHttpRequest>>) => {
            assert.equal(r.status, 404);
            assert.ok(!r.text.includes('<!--swm:meta'));
          },
        },
        {
          desc: 'XML $-pattern amplification & unknown query echo',
          path: `/feeds/plus/star-trek.xml?f=${tok}&x=$%60$%60$&evil=1`,
          headers: {},
          verify: (r: Awaited<ReturnType<typeof rawHttpRequest>>) => {
            assert.equal(r.status, 200);
            assert.equal((r.text.match(/<rss\b/g) ?? []).length, 1);
            assert.ok(!r.text.includes('evil=1'));
          },
        },
      ];

      for (const atk of attacks) {
        const res = await rawHttpRequest(srv.port, { path: atk.path, headers: atk.headers });
        assert.equal(srv.isAlive(), true, `Server crashed during attack: ${atk.desc}`);
        atk.verify(res);
      }

      // 5) Server remains completely healthy after attack burst
      const finalHealth = await rawHttpRequest(srv.port, { path: '/api/mapping-meta.json' });
      assert.equal(finalHealth.status, 200);
    } finally {
      await srv.close();
    }
  });

  it('Scenario 2: Offline-first PWA cold-launch & full network-cutover simulation (#23, #42)', async () => {
    await ensureBuiltArtifacts();
    const distDir = path.join(REPO_ROOT, 'dist');
    const indexHtml = await fs.readFile(path.join(distDir, 'index.html'), 'utf8');
    const swSource = await fs.readFile(path.join(distDir, 'sw.js'), 'utf8');
    const manifest = JSON.parse(
      await fs.readFile(path.join(distDir, 'manifest.webmanifest'), 'utf8')
    ) as { icons: Array<{ src: string }> };

    const builtAssets = Array.from(
      indexHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
      (m) => m[1]
    );
    assert.ok(builtAssets.length >= 2);

    const harness = createServiceWorkerHarness(swSource, {
      origin: 'https://pwa.example.test',
      async fetchHandler(input) {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const u = new URL(rawUrl, 'https://pwa.example.test');
        const rel = u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\//, '');
        const buf = await fs.readFile(path.join(distDir, rel));
        return new Response(buf, { status: 200 });
      },
    });

    // Install & activate with online dist/
    const install = await harness.dispatchInstall();
    assert.ok(install.waitUntilCount > 0);
    const activate = await harness.dispatchActivate();
    assert.equal(activate.claimed, true);

    // Online warm fetch for SWR manifest icons verifies event.waitUntil
    for (const icon of manifest.icons) {
      const warmIcon = await harness.dispatchFetch(
        new Request(`https://pwa.example.test${icon.src}`)
      );
      assert.equal(warmIcon.responded, true);
      assert.ok(warmIcon.waitUntilPromises.length > 0, `Background SW cache update must use event.waitUntil for ${icon.src}`);
      await warmIcon.awaitWaitUntil();
    }

    // Go completely offline (airplane mode)
    harness.setFetchHandler(async () => {
      throw new TypeError('Failed to fetch (offline)');
    });

    // Navigation routes work offline
    for (const navPath of ['/', '/catalog', '/downloads']) {
      const nav = await harness.dispatchFetch(new Request(`https://pwa.example.test${navPath}`), {
        mode: 'navigate',
      });
      assert.equal(nav.responded, true, `Offline navigation ${navPath} must be handled`);
      assert.equal(nav.response?.status, 200);
      assert.match(await nav.response!.text(), /<!doctype html>/i);
    }

    // Every hashed JS/CSS bundle (cold-precached during install!) + manifest & icons serve from cache offline
    for (const asset of [...builtAssets, '/manifest.webmanifest', ...manifest.icons.map((i) => i.src)]) {
      const r = await harness.dispatchFetch(new Request(`https://pwa.example.test${asset}`));
      assert.equal(r.responded, true, `Offline asset ${asset} must be intercepted by SW`);
      assert.equal(r.response?.status, 200, `Offline asset ${asset} must return 200 from cache`);
      const bytes = await r.response!.arrayBuffer();
      assert.ok(bytes.byteLength > 0, `Offline asset ${asset} must have non-empty body`);
    }

    // Range audio, /api/*, /feeds/*, and cross-origin URLs always bypass SW
    for (const req of [
      new Request('https://pwa.example.test/audio.mp3', { headers: { Range: 'bytes=0-512' } }),
      new Request('https://pwa.example.test/api/mapping.json'),
      new Request('https://pwa.example.test/feeds/star-trek.xml'),
      new Request('https://feeds.supercast.com/feeds/secret'),
    ]) {
      const bypassed = await harness.dispatchFetch(req);
      assert.equal(bypassed.responded, false, `SW must bypass ${req.url}`);
    }
  });

  it('Scenario 3: Clean-room open-source contributor & data maintainer CLI workflow (#14, #18, #19, #20)', async () => {
    const tmpWork = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-contrib-'));

    let etagValue = 'W/"stable-etag-1"';
    const localFeedServer = await startFixtureHttpServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (p === '/sync-full.xml') {
        res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
        res.end(
          buildSampleRssFeedXml('Sleep With Me', [
            {
              guid: '398143',
              title: 'Welcome to Sleep With Me Plus - Main Feed',
              audioUrl: 'https://cdn.example.test/welcome.mp3',
            },
          ])
        );
        return;
      }
      if (p === '/api/public-feed/meta.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            builtAt: '2026-12-30T00:00:00Z',
            mappingUpdatedAt: '2026-12-30T00:00:00Z',
            episodeCount: 2990,
            feeds: {
              full: { etag: '"stable-etag-1"', lastModified: null, sha256: 'x', bytes: 50 },
              story: { etag: '"story-etag-1"', lastModified: null, sha256: 'y', bytes: 50 },
            },
          })
        );
        return;
      }
      if (p === '/upstream/full') {
        const inm = String(req.headers['if-none-match'] ?? '').replace(/^W\//i, '');
        if (inm && inm === etagValue.replace(/^W\//i, '')) {
          res.writeHead(304, { ETag: etagValue });
          res.end();
          return;
        }
        res.writeHead(200, { ETag: etagValue, 'Content-Type': 'application/rss+xml' });
        res.end('<rss><channel><item><title>Full</title></item></channel></rss>');
        return;
      }
      if (p === '/upstream/story') {
        const storyEtag = '"story-etag-1"';
        const inm = String(req.headers['if-none-match'] ?? '').replace(/^W\//i, '');
        if (inm && inm === storyEtag) {
          res.writeHead(304, { ETag: storyEtag });
          res.end();
          return;
        }
        res.writeHead(200, { ETag: storyEtag, 'Content-Type': 'application/rss+xml' });
        res.end('<rss><channel><item><title>Story</title></item></channel></rss>');
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      // Deep-copy data/ into clean-room workspace
      await fs.cp(path.join(REPO_ROOT, 'data'), path.join(tmpWork, 'data'), { recursive: true });

      // 1) validate-catalog CLI
      const valRes = await runCommand(TSX_BIN, [path.join(REPO_ROOT, 'server', 'validateCatalog.ts')], {
        cwd: tmpWork,
        env: sanitizeEnv(),
      });
      assert.equal(valRes.exitCode, 0, `validate-catalog failed:\n${valRes.stdout}\n${valRes.stderr}`);

      // 2) eval-classifier CLI offline
      const evalRes = await runCommand(
        TSX_BIN,
        [path.join(REPO_ROOT, 'server', 'evalCatalogClassifier.ts')],
        { cwd: REPO_ROOT, env: sanitizeEnv({ GEMINI_API_KEY: '' }) }
      );
      assert.equal(evalRes.exitCode, 0, `eval-classifier failed:\n${evalRes.stdout}\n${evalRes.stderr}`);

      // 3) compact-mapping CLI on isolated copy
      const compactRes = await runCommand(
        TSX_BIN,
        [path.join(REPO_ROOT, 'server', 'compactMapping.ts')],
        { cwd: tmpWork, env: sanitizeEnv() }
      );
      assert.equal(compactRes.exitCode, 0, `compact-mapping failed:\n${compactRes.stdout}\n${compactRes.stderr}`);

      // 4) sync-mapping CLI with zero secrets -> clean exit 0
      const syncZero = await runCommand(
        TSX_BIN,
        [path.join(REPO_ROOT, 'server', 'syncCatalogMapping.ts')],
        { cwd: tmpWork, env: sanitizeEnv() }
      );
      assert.equal(syncZero.exitCode, 0, `sync-mapping (no secrets) failed:\n${syncZero.stderr}`);

      // 5) sync-mapping CLI with local fixture HTTP feed (already-mapped item) -> clean exit 0
      const syncLocal = await runCommand(
        TSX_BIN,
        [path.join(REPO_ROOT, 'server', 'syncCatalogMapping.ts')],
        {
          cwd: tmpWork,
          env: sanitizeEnv({ SWM_FULL_FEED_URL: `${localFeedServer.url}/sync-full.xml` }),
        }
      );
      assert.equal(
        syncLocal.exitCode,
        0,
        `sync-mapping (local already-mapped feed) failed:\n${syncLocal.stdout}\n${syncLocal.stderr}`
      );

      // 6) build:static-api -- --skip-feeds into isolated workspace dist/
      const staticRes = await runCommand(
        TSX_BIN,
        [path.join(REPO_ROOT, 'server', 'buildStaticApi.ts'), '--skip-feeds'],
        { cwd: tmpWork, env: sanitizeEnv() }
      );
      assert.equal(staticRes.exitCode, 0, `build:static-api failed:\n${staticRes.stderr}`);
      const metaStat = await fs.stat(path.join(tmpWork, 'dist', 'api', 'mapping-meta.json'));
      assert.ok(metaStat.size > 0);

      // 7) checkPublicFeedsChanged weak vs strong stability & update detection
      const proxyFetch: typeof fetch = (input, init) => {
        const u = typeof input === 'string' ? input : input.toString();
        if (u === FREE_PUBLIC_FULL_URL) return fetch(`${localFeedServer.url}/upstream/full`, init);
        if (u === FREE_PUBLIC_STORY_URL) return fetch(`${localFeedServer.url}/upstream/story`, init);
        if (!u.startsWith('http://127.0.0.1:')) {
          throw new Error(`Blocked unexpected non-loopback fetch URL in offline test: ${u}`);
        }
        return fetch(input, init);
      };
      const same = await checkPublicFeedsChanged(localFeedServer.url, proxyFetch);
      assert.equal(same.changed, false, `Weak vs strong ETag must stay unchanged (${same.reason})`);
      etagValue = '"stable-etag-2"';
      const updated = await checkPublicFeedsChanged(localFeedServer.url, proxyFetch);
      assert.equal(updated.changed, true, 'Updated ETag must be detected');
    } finally {
      await localFeedServer.close();
      await fs.rm(tmpWork, { recursive: true, force: true });
    }
  });

  it('Scenario 4: Full pre-launch open-source security, privacy, secret-leak & governance audit (#40, #43-#48)', async () => {
    await ensureBuiltArtifacts();

    // 1) Scan all tracked repository files (`git ls-files`) + built `dist/` for leaked credentials
    const lsRes = await runCommand('git', ['ls-files'], { cwd: REPO_ROOT });
    assert.equal(lsRes.exitCode, 0);
    const trackedFiles = lsRes.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const distFiles = await collectFilesRecursive(path.join(REPO_ROOT, 'dist'));

    const universalSecretPatterns: Array<{ name: string; re: RegExp }> = [
      { name: 'Google/Gemini API key', re: /AIza[0-9A-Za-z_-]{35}/ },
      { name: 'GitHub PAT', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
      { name: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    ];
    const supercastFeedTokenRe = /feeds\.supercast\.com\/feeds\/([A-Za-z0-9_-]{12,})/g;
    const docPlaceholderTokenRe = /YOUR_|EXAMPLE|PLACEHOLDER|REDACTED|your_/;

    const textExtRe = /\.(?:ts|tsx|js|mjs|cjs|json|jsonl|md|yml|yaml|html|css|svg|txt|xml|example|webmanifest)$|^Dockerfile$|^LICENSE$|^NOTICE$/;

    const leaks: string[] = [];

    for (const rel of trackedFiles) {
      if (!textExtRe.test(path.basename(rel)) && !rel.startsWith('.')) continue;
      const content = await fs.readFile(path.join(REPO_ROOT, rel), 'utf8').catch(() => '');
      for (const { name, re } of universalSecretPatterns) {
        if (re.test(content)) leaks.push(`${rel}: matched ${name}`);
      }
      if (!rel.startsWith('tests/')) {
        const isDocOrExample = /\.md$/i.test(rel) || path.basename(rel) === '.env.example';
        for (const m of content.matchAll(supercastFeedTokenRe)) {
          const token = m[1] ?? '';
          if (isDocOrExample && docPlaceholderTokenRe.test(token)) {
            continue;
          }
          leaks.push(`${rel}: matched Supercast feed URL with token`);
          break;
        }
      }
    }

    for (const absDist of distFiles) {
      if (!textExtRe.test(path.basename(absDist))) continue;
      const content = await fs.readFile(absDist, 'utf8').catch(() => '');
      const rel = path.relative(REPO_ROOT, absDist);
      for (const { name, re } of universalSecretPatterns) {
        if (re.test(content)) leaks.push(`${rel}: matched ${name}`);
      }
      supercastFeedTokenRe.lastIndex = 0;
      if (supercastFeedTokenRe.test(content)) {
        leaks.push(`${rel}: matched Supercast feed URL with token`);
      }
    }
    assert.deepEqual(leaks, [], `Secret scan found leaks:\n${leaks.join('\n')}`);

    // 2) Zero stale "Bedside Dim" mentions across tracked user-facing markdown & HTML
    const excludedPlanningDocs = new Set(['PROJECT.md', 'TEST_INFRA.md', 'TEST_READY.md']);
    const staleRefs: string[] = [];
    for (const rel of trackedFiles) {
      if (!/\.(?:md|html)$/i.test(rel)) continue;
      if (excludedPlanningDocs.has(rel)) continue;
      const content = await fs.readFile(path.join(REPO_ROOT, rel), 'utf8').catch(() => '');
      if (/bedside dim/i.test(content)) staleRefs.push(rel);
    }
    assert.deepEqual(staleRefs, [], `Found stale "Bedside Dim" references in: ${staleRefs.join(', ')}`);

    // 3) Privacy disclosure alignment across README.md, SECURITY.md & built dist/assets/*.js
    const readme = await fs.readFile(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const security = await fs.readFile(path.join(REPO_ROOT, 'SECURITY.md'), 'utf8');
    const appJsBundles = distFiles.filter((f) => /assets\/.*\.js$/i.test(f.replace(/\\/g, '/')));
    assert.ok(
      appJsBundles.length > 0,
      'Expected at least one built app JS bundle under dist/assets/*.js before verifying privacy copy'
    );
    const jsBundles = distFiles.filter((f) => f.endsWith('.js'));
    const allBuiltJs = (await Promise.all(jsBundles.map((f) => fs.readFile(f, 'utf8')))).join('\n');

    assert.ok(!/they are never sent to or stored by the server/i.test(readme));
    assert.match(readme, /\/feeds\/plus\//i);
    assert.match(security, /\/feeds\/plus\//i);
    assert.ok(!/never stored or logged/i.test(allBuiltJs) && !/without storing or logging/i.test(allBuiltJs));

    // 4) Governance, packaging & least-privilege CI workflows
    const pkg = JSON.parse(await fs.readFile(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      devDependencies?: Record<string, string>;
      dependencies?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    assert.ok(Boolean(pkg.devDependencies?.esbuild || pkg.dependencies?.esbuild));
    assert.ok(!/\brm\s+-rf\b/.test(pkg.scripts?.clean ?? ''));
    assert.ok(!/^NODE_ENV=production\s+/.test(pkg.scripts?.start ?? ''));

    for (const requiredFile of [
      '.nvmrc',
      '.github/dependabot.yml',
      '.github/ISSUE_TEMPLATE/config.yml',
      'CODE_OF_CONDUCT.md',
      'CONTRIBUTING.md',
      'SECURITY.md',
      'LICENSE',
      'NOTICE',
    ]) {
      const st = await fs.stat(path.join(REPO_ROOT, requiredFile));
      assert.ok(st.size > 0, `Required OSS file ${requiredFile} must exist and be non-empty`);
    }

    const wfDir = path.join(REPO_ROOT, '.github', 'workflows');
    for (const wf of (await fs.readdir(wfDir)).filter((f) => f.endsWith('.yml'))) {
      const text = await fs.readFile(path.join(wfDir, wf), 'utf8');
      assert.ok(!/secrets:\s*inherit/i.test(text), `Workflow ${wf} must not use "secrets: inherit"`);
    }
  });
});
