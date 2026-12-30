import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { onRequest } from '../../functions/feeds/plus/[[path]].ts';
import { buildStaticApiArtifacts } from '../../server/buildStaticApi.ts';
import { assertNoSecretTokensInStrings } from '../../server/seriesFeedsBuilder.ts';
import { validateCatalogFiles } from '../../server/validateCatalog.ts';
import { ModalDialog } from '../../src/components/ModalDialog.tsx';
import { OfflineDownloadSheet } from '../../src/components/OfflineDownloadSheet.tsx';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../../src/lib/feedRegistry.ts';
import { hydratePlusFeedTemplate } from '../../src/lib/podcastFeeds.ts';
import {
  buildSampleRssFeedXml,
  createServiceWorkerHarness,
  ensureBuiltArtifacts,
  makeSampleEpisode,
  makeSampleManifest,
  rawHttpRequest,
  REPO_ROOT,
  runCommand,
  sanitizeEnv,
  startProductionServer,
  TSX_BIN,
  wcagContrastRatio,
} from './helpers/e2eHarness.ts';

describe('Tier 3 — Cross-Feature Pairwise Combinations', () => {
  it('Server + Precompressed /feeds/* + RFC 9110 Distinct Gzip/Identity ETags + 304 + Security Headers (#4 + #7 + #11)', async () => {
    const bigFeed = buildSampleRssFeedXml(
      'Star Trek — Sleep With Me',
      Array.from({ length: 8 }, (_, i) => ({
        guid: `combo-trek-${i + 1}`,
        title: `Star Trek TNG Combo Episode ${i + 1}`,
        audioUrl: `https://cdn.example.test/combo-${i + 1}.mp3`,
        description: 'Soothing bedtime episode description repeated for realistic gzip compression ratio.',
      }))
    );
    const manifestJson = JSON.stringify(makeSampleManifest(), null, 2);

    const srv = await startProductionServer({
      extraDistFiles: {
        'feeds/manifest.json': manifestJson,
        'feeds/star-trek.xml': bigFeed,
      },
    });

    try {
      for (const route of ['/feeds/manifest.json', '/feeds/star-trek.xml']) {
        const gzipRes = await rawHttpRequest(srv.port, {
          path: route,
          headers: { 'Accept-Encoding': 'gzip ; q=1' },
        });
        const plainRes = await rawHttpRequest(srv.port, {
          path: route,
          headers: { 'Accept-Encoding': 'identity' },
        });

        assert.equal(gzipRes.status, 200);
        assert.equal(plainRes.status, 200);
        assert.equal(gzipRes.headers['content-encoding'], 'gzip', `${route} must serve gzip for "gzip ; q=1"`);
        assert.equal(plainRes.headers['content-encoding'], undefined, `${route} must serve identity uncompressed`);

        // Security headers on both variants
        for (const r of [gzipRes, plainRes]) {
          assert.equal(String(r.headers['referrer-policy'] ?? '').toLowerCase(), 'no-referrer');
          assert.equal(String(r.headers['x-content-type-options'] ?? '').toLowerCase(), 'nosniff');
          assert.match(String(r.headers.vary ?? ''), /accept-encoding/i);
        }

        // Distinct ETags for gzip vs identity
        const gzipEtag = String(gzipRes.headers.etag ?? '');
        const plainEtag = String(plainRes.headers.etag ?? '');
        assert.ok(gzipEtag && plainEtag);
        assert.notEqual(
          gzipEtag,
          plainEtag,
          `${route} must emit distinct ETags for gzip (${gzipEtag}) vs identity (${plainEtag})`
        );

        // Decoded gzip body matches plain body byte-for-byte
        assert.deepEqual(zlib.gunzipSync(gzipRes.body), plainRes.body);

        // 304 revalidation works for each variant
        const gz304 = await rawHttpRequest(srv.port, {
          path: route,
          headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': gzipEtag },
        });
        assert.equal(gz304.status, 304);

        const pl304 = await rawHttpRequest(srv.port, {
          path: route,
          headers: { 'Accept-Encoding': 'identity', 'If-None-Match': plainEtag },
        });
        assert.equal(pl304.status, 304);
      }
    } finally {
      await srv.close();
    }
  });

  it('Static API Builder -> Series Feed Templates -> Token Scrub -> Pages Function & Hydrator with Adversarial Params (#2 + #12 + #19)', async () => {
    const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-combo-feeds-'));
    const buildSecretFull = 'BuildSecretFullToken7777';
    const buildSecretStory = 'BuildSecretStoryToken8888';
    const subscriberToken = 'SubLiveToken999999';

    try {
      const freeFullXml = buildSampleRssFeedXml('Sleep With Me', [
        {
          guid: 'free-st-1',
          title: 'Star Trek TNG: Farpoint Station',
          audioUrl: 'https://cdn.example.test/free-st-1.mp3',
        },
      ]);
      const freeStoryXml = buildSampleRssFeedXml('Story Only', [
        {
          guid: 'free-st-1s',
          title: 'Star Trek TNG: Farpoint Station (Story Only)',
          audioUrl: 'https://cdn.example.test/free-st-1s.mp3',
        },
      ]);
      const plusFullXml = buildSampleRssFeedXml('SWM+ Full', [
        {
          guid: 'plus-st-1',
          title: 'Star Trek TNG: {{TOKEN_FULL}} Farpoint',
          description: 'Description with literal {{TOKEN_FULL}} and {{PREFIX_FULL}}',
          audioUrl: `https://feeds.supercast.com/prefFull9/farpoint.mp3?key=${buildSecretFull}`,
          imageUrl: `https://feeds.supercast.com/art.jpg?key=${buildSecretFull}`,
        },
      ]);
      const plusStoryXml = buildSampleRssFeedXml('SWM+ Story', [
        {
          guid: 'plus-st-1s',
          title: 'Star Trek TNG: Farpoint (Story Only)',
          pubDate: 'Sat, 20 Jun 2026 04:00:00 GMT',
          audioUrl: `https://feeds.supercast.com/prefStor9/farpoint-story.mp3?key=${buildSecretStory}`,
        },
      ]);

      const mockFetcher: typeof fetch = async (input) => {
        const u = typeof input === 'string' ? input : input.toString();
        if (u === FREE_PUBLIC_FULL_URL) return new Response(freeFullXml, { status: 200 });
        if (u === FREE_PUBLIC_STORY_URL) return new Response(freeStoryXml, { status: 200 });
        if (u.includes(buildSecretFull)) return new Response(plusFullXml, { status: 200 });
        if (u.includes(buildSecretStory)) return new Response(plusStoryXml, { status: 200 });
        throw new Error(`Unexpected URL: ${u}`);
      };

      await buildStaticApiArtifacts({
        outDir: tmpOut,
        skipFeeds: false,
        siteOrigin: 'https://combo.example.test',
        plusFeedUrls: {
          full: `https://feeds.supercast.com/feeds/${buildSecretFull}`,
          story: `https://feeds.supercast.com/feeds/${buildSecretStory}`,
        },
        fetcher: mockFetcher,
      });

      const templatesDir = path.join(tmpOut, 'feeds', 'plus', '_templates');
      const templateFiles = (await fs.readdir(templatesDir)).filter((f) => f.endsWith('.xml'));
      assert.ok(templateFiles.length > 0, 'Expected generated SWM+ template files');

      const allArtifacts: Array<[string, string]> = [];
      for (const f of templateFiles) {
        allArtifacts.push([f, await fs.readFile(path.join(templatesDir, f), 'utf8')]);
      }
      allArtifacts.push([
        'manifest.json',
        await fs.readFile(path.join(tmpOut, 'feeds', 'manifest.json'), 'utf8'),
      ]);
      // Zero build-time secret tokens may appear anywhere in generated outputs
      assertNoSecretTokensInStrings(allArtifacts, [buildSecretFull, buildSecretStory]);

      // Pick the first full-cut template (non -story.xml)
      const fullTemplateFile = templateFiles.find((f) => !f.endsWith('-story.xml'))!;
      assert.ok(fullTemplateFile, 'Expected a full-cut SWM+ template');
      const templateXml = await fs.readFile(path.join(templatesDir, fullTemplateFile), 'utf8');

      // Hydrate through both direct hydrator and Cloudflare Pages Function with adversarial query params
      const attackUrl = `https://combo.example.test/feeds/plus/${fullTemplateFile}?f=${subscriberToken}&x=$\`$\`$&junk=1`;
      const directHydrated = hydratePlusFeedTemplate(
        templateXml,
        new URL(attackUrl).searchParams,
        attackUrl
      );
      assert.equal(directHydrated.ok, true);
      if (directHydrated.ok) {
        assert.equal((directHydrated.xml.match(/<rss\b/g) ?? []).length, 1);
        assert.ok(!directHydrated.xml.includes('junk=1'));
        assert.ok(directHydrated.xml.includes(`key=${subscriberToken}`));
        const titles = directHydrated.xml.match(/<title>[\s\S]*?<\/title>/g) ?? [];
        for (const t of titles) {
          assert.ok(!t.includes(subscriberToken), `Subscriber token leaked into <title>: ${t}`);
        }
      }

      const cfRes = await onRequest({
        request: new Request(attackUrl),
        env: {
          ASSETS: {
            async fetch() {
              return new Response(templateXml, { status: 200 });
            },
          },
        },
        params: { path: [fullTemplateFile] },
      });
      assert.equal(cfRes.status, 200);
      assert.equal((cfRes.headers.get('referrer-policy') ?? '').toLowerCase(), 'no-referrer');
      const cfXml = await cfRes.text();
      assert.equal((cfXml.match(/<rss\b/g) ?? []).length, 1);
      assert.ok(!cfXml.includes('junk=1'));
    } finally {
      await fs.rm(tmpOut, { recursive: true, force: true });
    }
  });

  it('Compacted Data -> Validator -> Static API Snapshot Consistency (#14 + #18 + #19)', async () => {
    const tmpWork = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-combo-data-'));
    try {
      await fs.cp(path.join(REPO_ROOT, 'data'), path.join(tmpWork, 'data'), { recursive: true });

      const compact = await runCommand(TSX_BIN, [path.join(REPO_ROOT, 'server', 'compactMapping.ts')], {
        cwd: tmpWork,
        env: sanitizeEnv(),
        timeoutMs: 30_000,
      });
      assert.equal(compact.exitCode, 0, compact.stderr);

      const val = await validateCatalogFiles(path.join(tmpWork, 'data'));
      assert.deepEqual(val.errors, []);

      const buildRes = await runCommand(
        TSX_BIN,
        [path.join(REPO_ROOT, 'server', 'buildStaticApi.ts'), '--skip-feeds'],
        { cwd: tmpWork, env: sanitizeEnv(), timeoutMs: 30_000 }
      );
      assert.equal(buildRes.exitCode, 0, buildRes.stderr);

      const mappingJson = JSON.parse(
        await fs.readFile(path.join(tmpWork, 'dist', 'api', 'mapping.json'), 'utf8')
      ) as { episodes: Record<string, { series: string; season: string | null }> };
      const metaJson = JSON.parse(
        await fs.readFile(path.join(tmpWork, 'dist', 'api', 'mapping-meta.json'), 'utf8')
      ) as { episodeCount: number };

      assert.equal(Object.keys(mappingJson.episodes).length, metaJson.episodeCount);
      assert.equal(metaJson.episodeCount, val.uniqueEpisodeCount);

      const bareSeason2 = Object.values(mappingJson.episodes).filter(
        (e) => e.series === 'Nuns in Space / The Stan Chronicles' && e.season === 'Season 2'
      );
      assert.equal(bareSeason2.length, 0, 'Compacted static mapping must have zero bare "Season 2" drift');
    } finally {
      await fs.rm(tmpWork, { recursive: true, force: true });
    }
  });

  it('Built dist/index.html + dist/manifest.webmanifest + dist/sw.js Offline Cutover Consistency (#23 + #42)', async () => {
    await ensureBuiltArtifacts();
    const distDir = path.join(REPO_ROOT, 'dist');
    const indexHtml = await fs.readFile(path.join(distDir, 'index.html'), 'utf8');
    const swSource = await fs.readFile(path.join(distDir, 'sw.js'), 'utf8');
    const manifest = JSON.parse(
      await fs.readFile(path.join(distDir, 'manifest.webmanifest'), 'utf8')
    ) as { icons: Array<{ src: string }> };

    const htmlAssets = Array.from(
      indexHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
      (m) => m[1]
    );
    assert.ok(htmlAssets.length >= 2);

    const harness = createServiceWorkerHarness(swSource, {
      async fetchHandler(input) {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const u = new URL(rawUrl, 'https://swm.example.test');
        const rel = u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\//, '');
        const buf = await fs.readFile(path.join(distDir, rel));
        return new Response(buf, { status: 200 });
      },
    });

    await harness.dispatchInstall();
    await harness.dispatchActivate();

    // Verify all manifest icons exist in dist/ and cache cleanly via SWR with event.waitUntil
    for (const icon of manifest.icons) {
      const iconStat = await fs.stat(path.join(distDir, icon.src.replace(/^\//, '')));
      assert.ok(iconStat.size > 0, `Manifest icon ${icon.src} must exist in dist/`);
      const warm = await harness.dispatchFetch(new Request(`https://swm.example.test${icon.src}`));
      assert.equal(warm.responded, true, `SW must handle manifest icon ${icon.src}`);
      assert.ok(warm.waitUntilPromises.length > 0, `SW must register event.waitUntil for ${icon.src}`);
      await warm.awaitWaitUntil();
    }

    // Cut network completely (airplane mode): every /assets/* bundle from dist/index.html
    // (never fetched online above — must be precached during install!) + all manifest icons serve 200
    harness.setFetchHandler(async () => {
      throw new TypeError('Offline');
    });

    for (const asset of [...htmlAssets, '/manifest.webmanifest']) {
      const r = await harness.dispatchFetch(new Request(`https://swm.example.test${asset}`));
      assert.equal(r.responded, true, `SW must respond offline for ${asset}`);
      assert.equal(r.response?.status, 200, `SW must serve 200 from cache offline for ${asset}`);
    }

    for (const icon of manifest.icons) {
      const r = await harness.dispatchFetch(new Request(`https://swm.example.test${icon.src}`));
      assert.equal(r.responded, true, `SW must respond offline for manifest icon ${icon.src}`);
      assert.equal(r.response?.status, 200, `SW must serve 200 from cache offline for ${icon.src}`);
    }
  });

  it('CSS Contrast Tokens + Sheet Safe Areas + Component Layout Consistency (#33 + #36 + #41)', async () => {
    await ensureBuiltArtifacts();

    const assetsDir = path.join(REPO_ROOT, 'dist', 'assets');
    const cssFiles = (await fs.readdir(assetsDir)).filter((f) => f.endsWith('.css'));
    const css = (
      await Promise.all(cssFiles.map((f) => fs.readFile(path.join(assetsDir, f), 'utf8')))
    ).join('\n');

    const continueSrc = await fs.readFile(
      path.join(REPO_ROOT, 'src', 'components', 'ContinueSeriesView.tsx'),
      'utf8'
    );
    const offlineSheetSrc = await fs.readFile(
      path.join(REPO_ROOT, 'src', 'components', 'OfflineDownloadSheet.tsx'),
      'utf8'
    );

    const noop = () => {};
    const sheetModalHtml = renderToStaticMarkup(
      React.createElement(ModalDialog, {
        isOpen: true,
        variant: 'sheet',
        onClose: noop,
        ariaLabel: 'Test sheet',
        children: React.createElement('div', null, 'Sheet content'),
      })
    );
    const offlineSheetHtml = renderToStaticMarkup(
      React.createElement(OfflineDownloadSheet, {
        target: { kind: 'episode', episode: makeSampleEpisode() },
        onClose: noop,
        downloadedMap: {},
        jobs: {},
        progressMap: {},
        preferences: {
          preferredCut: 'full',
          fallbackToOtherCut: true,
          hasChosenPreference: true,
        },
        storageEstimate: null,
        onUpdatePreferences: noop,
        onDownloadCut: noop,
        onEnqueueBatch: noop,
        onCancelDownload: noop,
        onCancelDownloadKeys: noop,
        onRemoveDownload: noop,
        onRemoveDownloadKeys: noop,
      })
    );

    // Inspect .swm-dialog-sheet rules in compiled CSS specifically (ignoring drag-dismiss transform: translateY(100dvh))
    const sheetCssRules = Array.from(
      css.matchAll(/swm-dialog-sheet[^{]*\{([^}]*)\}/gi),
      (m) => m[1]
    ).join('\n');

    const modalSheetProvidesSafeBottom =
      /safe-area-inset-bottom/i.test(sheetModalHtml) ||
      /safe-area-inset-bottom/i.test(sheetCssRules);
    const modalSheetProvidesMaxDvh =
      /max-h-\[[^\]]*dvh\]/i.test(sheetModalHtml) ||
      /max-height\s*:[^;}]*dvh/i.test(sheetCssRules);

    assert.ok(
      /safe-area-inset-bottom/i.test(continueSrc) || modalSheetProvidesSafeBottom,
      'ContinueSeriesView action sheet (or shared sheet ModalDialog/.swm-dialog-sheet CSS) must include env(safe-area-inset-bottom)'
    );
    assert.ok(
      /dvh/i.test(continueSrc) || modalSheetProvidesMaxDvh,
      'ContinueSeriesView action sheet (or shared sheet ModalDialog/.swm-dialog-sheet CSS) must bound max-height with dvh'
    );
    assert.ok(
      /safe-area-inset-bottom/i.test(offlineSheetHtml) ||
        /safe-area-inset-bottom/i.test(offlineSheetSrc) ||
        modalSheetProvidesSafeBottom,
      'OfflineDownloadSheet (or shared sheet ModalDialog/.swm-dialog-sheet CSS) must include env(safe-area-inset-bottom)'
    );
    assert.ok(
      (/dvh/i.test(offlineSheetHtml) && !/\bmax-h-\[\d+vh\]/i.test(offlineSheetHtml)) ||
        (/dvh/i.test(offlineSheetSrc) && !/\bmax-h-\[\d+vh\]/i.test(offlineSheetSrc)) ||
        modalSheetProvidesMaxDvh,
      'OfflineDownloadSheet (or shared sheet ModalDialog/.swm-dialog-sheet CSS) must use dvh (not bare vh)'
    );

    const subtleHex = css.match(/--color-ink-subtle:\s*(#[0-9a-fA-F]{3,6})/)?.[1];
    assert.ok(subtleHex, 'Expected --color-ink-subtle in built CSS');
    assert.ok(wcagContrastRatio(subtleHex, '#100e1b') >= 4.5);
    assert.match(css, /safe-area-inset-top/);
    assert.match(css, /safe-area-inset-bottom/);
  });

  it('Docs, CI Workflows & package.json Script/Link Cross-Check (#44 + #46 + #47)', async () => {
    const pkg = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, 'package.json'), 'utf8')
    ) as { scripts: Record<string, string> };
    const scriptNames = new Set(Object.keys(pkg.scripts));

    // Every server/*.ts referenced in package.json scripts must exist on disk
    for (const [name, cmd] of Object.entries(pkg.scripts)) {
      for (const m of cmd.matchAll(/\b(server(?:\/[A-Za-z0-9_-]+)?\.ts)\b/g)) {
        const target = path.join(REPO_ROOT, m[1]);
        const st = await fs.stat(target);
        assert.ok(st.isFile(), `package.json script "${name}" references missing file ${m[1]}`);
      }
    }

    // Every `npm run <script>` in README.md, CONTRIBUTING.md, and ci.yml must exist in package.json
    for (const relDoc of ['README.md', 'CONTRIBUTING.md', '.github/workflows/ci.yml']) {
      const content = await fs.readFile(path.join(REPO_ROOT, relDoc), 'utf8');
      for (const m of content.matchAll(/\bnpm run ([a-z0-9:_-]+)/g)) {
        assert.ok(
          scriptNames.has(m[1]),
          `${relDoc} references "npm run ${m[1]}" which does not exist in package.json scripts`
        );
      }
    }

    // Every relative markdown link in README.md and CONTRIBUTING.md (outside fenced/inline code) must point to a real file
    for (const relDoc of ['README.md', 'CONTRIBUTING.md']) {
      const rawContent = await fs.readFile(path.join(REPO_ROOT, relDoc), 'utf8');
      const proseOnly = rawContent
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`[^`\n]*`/g, '');
      for (const m of proseOnly.matchAll(/\]\((\.?\/?[^)#:\s]+\.[a-z0-9]+)\)/gi)) {
        const href = m[1];
        if (
          /^https?:\/\//i.test(href) ||
          href.startsWith('mailto:') ||
          /^\/(?:api|feeds|assets)\//i.test(href)
        ) {
          continue;
        }
        const resolved = path.resolve(REPO_ROOT, href.replace(/^\//, ''));
        await assert.doesNotReject(
          () => fs.stat(resolved),
          `${relDoc} contains broken relative link: "${href}"`
        );
      }
    }
  });
});
