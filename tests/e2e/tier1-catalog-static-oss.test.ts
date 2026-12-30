import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildStaticApiArtifacts } from '../../server/buildStaticApi.ts';
import { parseEpisodeJsonl } from '../../server/mappingFormat.ts';
import { validateCatalogFiles } from '../../server/validateCatalog.ts';
import { BedtimePlayerSheet } from '../../src/components/BedtimePlayerSheet.tsx';
import { EpisodeDetailView } from '../../src/components/EpisodeDetailView.tsx';
import { FeedsDirectoryView } from '../../src/components/FeedsDirectoryView.tsx';
import { PlayerDock } from '../../src/components/PlayerDock.tsx';
import { SettingsModal } from '../../src/components/SettingsModal.tsx';
import { TopNav } from '../../src/components/TopNav.tsx';
import { ensureManagedAudioElement } from '../../src/hooks/player/audioUtils.ts';
import { buildCatalogFromParsedFeeds } from '../../src/lib/catalog/builder.ts';
import { parseRssFeed } from '../../src/lib/catalog/rssParser.ts';
import {
  EMPTY_FEED_CONFIG,
  FREE_PUBLIC_FULL_URL,
  FREE_PUBLIC_STORY_URL,
} from '../../src/lib/feedRegistry.ts';
import { PODCAST_APPS } from '../../src/lib/podcastFeeds.ts';
import {
  buildUrlForState,
  parseRouteFromLocation,
  resolveEpisodeFromLookup,
} from '../../src/lib/routing.ts';
import {
  evaluateSleepTimerClock,
  pauseSleepTimerClock,
  resumeSleepTimerClock,
  SLEEP_FADE_WINDOW_SEC,
  SLEEP_MIN_FADE_VOLUME,
} from '../../src/lib/sleepTimer.ts';
import { EMPTY_SERIES_PATH } from '../../src/types/podcast.ts';
import viteConfigExport from '../../vite.config.ts';
import {
  buildSampleRssFeedXml,
  createServiceWorkerHarness,
  ensureBuiltArtifacts,
  extractWorkflowSmokeScript,
  makeSampleEpisode,
  makeSampleManifest,
  REPO_ROOT,
  wcagContrastRatio,
} from './helpers/e2eHarness.ts';

function readTagAttr(tag: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = tag.match(re);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

function findMetaContent(html: string, keyAttr: 'property' | 'name', keyValue: string): string | null {
  const target = keyValue.toLowerCase();
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const k = readTagAttr(tag, keyAttr);
    if (k && k.toLowerCase() === target) {
      return readTagAttr(tag, 'content');
    }
  }
  return null;
}

function hasLinkTag(html: string, relValue: string, hrefValue: string): boolean {
  const targetRel = relValue.toLowerCase();
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = readTagAttr(tag, 'rel');
    const href = readTagAttr(tag, 'href');
    if (rel && rel.toLowerCase() === targetRel && href === hrefValue) {
      return true;
    }
  }
  return false;
}

async function readDistCssText(): Promise<string> {
  const assetsDir = path.join(REPO_ROOT, 'dist', 'assets');
  const files = await fs.readdir(assetsDir);
  const cssFiles = files.filter((f) => f.endsWith('.css'));
  assert.ok(cssFiles.length > 0, 'Expected at least one built CSS bundle in dist/assets/');
  const contents = await Promise.all(
    cssFiles.map((f) => fs.readFile(path.join(assetsDir, f), 'utf8'))
  );
  return contents.join('\n');
}

async function readDistJsText(): Promise<string> {
  const assetsDir = path.join(REPO_ROOT, 'dist', 'assets');
  const files = await fs.readdir(assetsDir);
  const jsFiles = files.filter((f) => f.endsWith('.js'));
  assert.ok(jsFiles.length > 0, 'Expected at least one built JS bundle in dist/assets/');
  const contents = await Promise.all(
    jsFiles.map((f) => fs.readFile(path.join(assetsDir, f), 'utf8'))
  );
  return contents.join('\n');
}

describe('Tier 1 — Catalog, Static API, Built SPA/PWA, UI Contracts & OSS Readiness', () => {
  it('validates live data/ catalog with 0 errors and canonical Nuns in Space Season 2 naming (#14)', async () => {
    const report = await validateCatalogFiles(path.join(REPO_ROOT, 'data'));
    assert.deepEqual(report.errors, [], `Live catalog validation failed: ${report.errors.join('; ')}`);
    assert.ok(report.uniqueEpisodeCount > 2000);

    const updatesText = await fs.readFile(
      path.join(REPO_ROOT, 'data', 'catalog-updates.jsonl'),
      'utf8'
    );
    const baseText = await fs.readFile(
      path.join(REPO_ROOT, 'data', 'catalog-episodes.jsonl'),
      'utf8'
    );
    const allEntries = [...parseEpisodeJsonl(baseText), ...parseEpisodeJsonl(updatesText)];
    const nunsSeason2Bare = allEntries.filter(
      (e) =>
        e.series === 'Nuns in Space / The Stan Chronicles' &&
        e.season !== null &&
        e.season !== undefined &&
        e.season.trim() === 'Season 2'
    );
    assert.equal(
      nunsSeason2Bare.length,
      0,
      `Found ${nunsSeason2Bare.length} Nuns in Space entries using bare "Season 2" instead of "Season 2: The Stan Chronicles": ${nunsSeason2Bare.map((e) => e.id).join(', ')}`
    );
  });

  it('parses RSS 2.0 feeds and builds a unified catalog cleanly (#13)', () => {
    const fullXml = buildSampleRssFeedXml('Sleep With Me', [
      {
        guid: 'ep-101',
        title: 'Star Trek TNG: Farpoint Station | #101',
        audioUrl: 'https://cdn.example.test/101-full.mp3',
        duration: '01:10:00',
      },
    ]);
    const storyXml = buildSampleRssFeedXml('Sleep With Me Story Only', [
      {
        guid: 'ep-101-story',
        title: 'Star Trek TNG: Farpoint Station (Story Only)',
        audioUrl: 'https://cdn.example.test/101-story.mp3',
        duration: '00:45:00',
      },
    ]);

    const fullParsed = parseRssFeed(fullXml, 'full');
    const storyParsed = parseRssFeed(storyXml, 'story');
    assert.equal(fullParsed.items.length, 1);
    assert.equal(storyParsed.items.length, 1);

    const catalog = buildCatalogFromParsedFeeds(
      fullParsed,
      { channelArtwork: '', items: [] },
      storyParsed,
      null
    );
    assert.equal(catalog.episodes.length, 1);
    assert.ok(catalog.episodes[0].fullCut);
    assert.ok(catalog.episodes[0].storyCut);
  });

  it('buildStaticApiArtifacts supports --skip-feeds and --skip-plus-templates with GitHub User-Agent (#19)', async () => {
    const tmpSkip = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-static-skip-'));
    const tmpFree = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-static-free-'));
    try {
      const skipMeta = await buildStaticApiArtifacts({
        outDir: tmpSkip,
        skipFeeds: true,
        siteOrigin: 'https://example.pages.dev',
      });
      assert.ok(skipMeta.episodeCount > 2000);
      const mappingMeta = JSON.parse(
        await fs.readFile(path.join(tmpSkip, 'api', 'mapping-meta.json'), 'utf8')
      ) as { episodeCount: number };
      assert.equal(mappingMeta.episodeCount, skipMeta.episodeCount);
      const skipManifest = JSON.parse(
        await fs.readFile(path.join(tmpSkip, 'feeds', 'manifest.json'), 'utf8')
      ) as { hasFreeFeeds: boolean; hasPlusTemplates: boolean };
      assert.equal(skipManifest.hasFreeFeeds, false);
      assert.equal(skipManifest.hasPlusTemplates, false);

      const seenUserAgents: string[] = [];
      const fullXml = buildSampleRssFeedXml('Sleep With Me', [
        {
          guid: 'free-item-1',
          title: 'Star Trek TNG: Encounter at Farpoint',
          audioUrl: 'https://cdn.example.test/free-1.mp3',
        },
      ]);
      const storyXml = buildSampleRssFeedXml('Sleep With Me Story Only', [
        {
          guid: 'story-item-1',
          title: 'Star Trek TNG: Encounter at Farpoint',
          audioUrl: 'https://cdn.example.test/story-1.mp3',
        },
      ]);

      const mockFetcher: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        const headers = new Headers(init?.headers);
        const ua = headers.get('user-agent') ?? '';
        if (ua) seenUserAgents.push(ua);

        if (url === FREE_PUBLIC_FULL_URL) {
          return new Response(fullXml, {
            status: 200,
            headers: { 'Content-Type': 'application/rss+xml', ETag: '"full-v1"' },
          });
        }
        if (url === FREE_PUBLIC_STORY_URL) {
          return new Response(storyXml, {
            status: 200,
            headers: { 'Content-Type': 'application/rss+xml', ETag: '"story-v1"' },
          });
        }
        throw new Error(`Unexpected fetch URL in offline test: ${url}`);
      };

      const freeMeta = await buildStaticApiArtifacts({
        outDir: tmpFree,
        skipFeeds: false,
        skipPlusTemplates: true,
        siteOrigin: 'https://example.pages.dev',
        plusFeedUrls: {
          full: 'https://feeds.supercast.com/feeds/ShouldNotBeFetched123456',
        },
        fetcher: mockFetcher,
      });

      assert.ok(freeMeta.feeds.full && freeMeta.feeds.full.bytes > 0);
      assert.ok(
        seenUserAgents.some((ua) => ua.includes('github.com/uflo00/Sleep-with-me')),
        `Expected GitHub repo URL in User-Agent, saw: ${JSON.stringify(seenUserAgents)}`
      );
      const freeManifest = JSON.parse(
        await fs.readFile(path.join(tmpFree, 'feeds', 'manifest.json'), 'utf8')
      ) as { hasFreeFeeds: boolean; hasPlusTemplates: boolean; entries: unknown[] };
      assert.equal(freeManifest.hasFreeFeeds, true);
      assert.equal(freeManifest.hasPlusTemplates, false);
      assert.ok(freeManifest.entries.length > 0);

      let templatesDirExists = true;
      try {
        await fs.stat(path.join(tmpFree, 'feeds', 'plus', '_templates'));
      } catch {
        templatesDirExists = false;
      }
      assert.equal(templatesDirExists, false, '--skip-plus-templates must not emit _templates/');
    } finally {
      await fs.rm(tmpSkip, { recursive: true, force: true });
      await fs.rm(tmpFree, { recursive: true, force: true });
    }
  });

  it('built dist/index.html & dist/manifest.webmanifest satisfy metadata, OG/Twitter, icons & routing contracts (#31, #42)', async () => {
    await ensureBuiltArtifacts();

    const indexHtml = await fs.readFile(path.join(REPO_ROOT, 'dist', 'index.html'), 'utf8');
    assert.match(indexHtml, /viewport-fit=cover/i);
    assert.ok(
      hasLinkTag(indexHtml, 'manifest', '/manifest.webmanifest'),
      'index.html must include <link rel="manifest" href="/manifest.webmanifest">'
    );
    const ogTitle = findMetaContent(indexHtml, 'property', 'og:title');
    const ogDesc = findMetaContent(indexHtml, 'property', 'og:description');
    const ogImage = findMetaContent(indexHtml, 'property', 'og:image');
    const twitterCard = findMetaContent(indexHtml, 'name', 'twitter:card');
    const twitterImage = findMetaContent(indexHtml, 'name', 'twitter:image');
    const metaDesc = findMetaContent(indexHtml, 'name', 'description');

    assert.ok(ogTitle && ogTitle.trim().length > 0, 'index.html must define non-empty og:title');
    assert.ok(ogDesc && ogDesc.trim().length > 0, 'index.html must define non-empty og:description');
    assert.ok(ogImage && ogImage.trim().length > 0, 'index.html must define non-empty og:image');
    assert.ok(twitterCard && twitterCard.trim().length > 0, 'index.html must define twitter:card');
    assert.ok(
      twitterImage && twitterImage.trim().length > 0,
      'index.html must define non-empty twitter:image'
    );
    assert.ok(
      metaDesc && /free/i.test(metaDesc),
      'index.html description must mention free public feeds'
    );

    assert.ok(
      ogImage.startsWith('/') || /^https?:\/\//i.test(ogImage),
      `og:image must be a local /... asset or https?:// URL, got "${ogImage}"`
    );
    if (ogImage.startsWith('/')) {
      const stat = await fs.stat(path.join(REPO_ROOT, 'dist', ogImage.slice(1)));
      assert.ok(stat.size > 0, `Referenced og:image ${ogImage} must exist in dist/`);
    }
    if (twitterImage.startsWith('/')) {
      const stat = await fs.stat(path.join(REPO_ROOT, 'dist', twitterImage.slice(1)));
      assert.ok(stat.size > 0, `Referenced twitter:image ${twitterImage} must exist in dist/`);
    }

    const manifestRaw = await fs.readFile(
      path.join(REPO_ROOT, 'dist', 'manifest.webmanifest'),
      'utf8'
    );
    const manifest = JSON.parse(manifestRaw) as {
      name: string;
      short_name: string;
      start_url: string;
      display: string;
      icons: Array<{ src: string }>;
      shortcuts: Array<{ name: string; short_name: string; url: string; icons?: Array<{ src: string }> }>;
    };
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.display, 'standalone');
    assert.ok(manifest.icons.length >= 2);
    for (const icon of manifest.icons) {
      const iconPath = path.join(REPO_ROOT, 'dist', icon.src.replace(/^\//, ''));
      const st = await fs.stat(iconPath);
      assert.ok(st.size > 0, `Manifest icon ${icon.src} must exist in dist/`);
    }

    const firstShortcut = manifest.shortcuts[0];
    assert.ok(firstShortcut, 'Manifest must define shortcuts');
    assert.ok(
      /current/i.test(firstShortcut.name) || /current/i.test(firstShortcut.short_name),
      `First manifest shortcut should use "Current" (matching TopNav), got "${firstShortcut.name}" / "${firstShortcut.short_name}"`
    );
    for (const sc of manifest.shortcuts) {
      const scUrl = new URL(sc.url, 'https://example.test');
      const parsed = parseRouteFromLocation({ pathname: scUrl.pathname, search: scUrl.search });
      assert.ok(
        ['home', 'series', 'continue', 'downloads', 'feeds'].includes(parsed.tab),
        `Shortcut URL "${sc.url}" must map to a valid NavTab`
      );
      for (const icon of sc.icons ?? []) {
        const st = await fs.stat(path.join(REPO_ROOT, 'dist', icon.src.replace(/^\//, '')));
        assert.ok(st.size > 0, `Shortcut icon ${icon.src} must exist in dist/`);
      }
    }
  });

  it('built dist/sw.js precaches all /assets/* bundles referenced by dist/index.html during install (#23)', async () => {
    await ensureBuiltArtifacts();

    const distDir = path.join(REPO_ROOT, 'dist');
    const indexHtml = await fs.readFile(path.join(distDir, 'index.html'), 'utf8');
    const swSource = await fs.readFile(path.join(distDir, 'sw.js'), 'utf8');

    const referencedAssets = Array.from(
      indexHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
      (m) => m[1]
    );
    assert.ok(referencedAssets.length >= 2, 'Expected built JS and CSS assets in dist/index.html');

    const harness = createServiceWorkerHarness(swSource, {
      async fetchHandler(input) {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const u = new URL(rawUrl, 'https://swm.example.test');
        const rel = u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\//, '');
        const buf = await fs.readFile(path.join(distDir, rel));
        const ct = rel.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : rel.endsWith('.js')
            ? 'application/javascript'
            : rel.endsWith('.css')
              ? 'text/css'
              : 'application/octet-stream';
        return new Response(buf, { status: 200, headers: { 'Content-Type': ct } });
      },
    });

    const installResult = await harness.dispatchInstall();
    assert.ok(installResult.waitUntilCount > 0, 'SW install handler must call event.waitUntil');
    const cachedPaths = harness.getCachedPathnames();
    assert.ok(cachedPaths.includes('/'), 'SW must precache / shell');
    for (const assetPath of referencedAssets) {
      assert.ok(
        cachedPaths.includes(assetPath),
        `SW install must precache built asset ${assetPath}; cached paths were: ${JSON.stringify(cachedPaths)}`
      );
    }
  });

  it('built dist/assets/*.css satisfies WCAG AA 4.5:1 contrast & safe-area rules; built JS has accurate privacy copy (#33, #36, #40, #41)', async () => {
    await ensureBuiltArtifacts();

    const css = await readDistCssText();
    const subtleMatch = css.match(/--color-ink-subtle:\s*(#[0-9a-fA-F]{3,6})/);
    assert.ok(subtleMatch, 'Expected --color-ink-subtle token in built CSS');
    const subtleHex = subtleMatch[1];
    const contrastCanvas = wcagContrastRatio(subtleHex, '#07060d');
    const contrastSurface = wcagContrastRatio(subtleHex, '#100e1b');
    assert.ok(
      contrastCanvas >= 4.5,
      `--color-ink-subtle (${subtleHex}) contrast on #07060d is ${contrastCanvas.toFixed(2)}:1 (must be >= 4.5:1)`
    );
    assert.ok(
      contrastSurface >= 4.5,
      `--color-ink-subtle (${subtleHex}) contrast on #100e1b is ${contrastSurface.toFixed(2)}:1 (must be >= 4.5:1)`
    );

    assert.ok(
      !/placeholder[^{]*\{[^}]*#6c6384/i.test(css),
      'Built CSS placeholder rules must not retain low-contrast #6c6384 color (3.3:1 fails WCAG AA)'
    );
    for (const m of css.matchAll(/placeholder[^{]*\{([^}]*)\}/gi)) {
      const ruleBody = m[1];
      for (const colorMatch of ruleBody.matchAll(/\bcolor\s*:\s*(#[0-9a-fA-F]{3,6})\b/gi)) {
        const hex = colorMatch[1];
        const ratio = wcagContrastRatio(hex, '#07060d');
        assert.ok(
          ratio >= 4.5,
          `Placeholder color ${hex} contrast on #07060d is ${ratio.toFixed(2)}:1 (must be >= 4.5:1)`
        );
      }
    }
    assert.match(css, /safe-area-inset-top/, 'Built CSS must include env(safe-area-inset-top) rules');
    assert.match(css, /safe-area-inset-bottom/, 'Built CSS must include env(safe-area-inset-bottom) rules');

    const js = await readDistJsText();
    assert.ok(
      !/never stored or logged/i.test(js) && !/without storing or logging/i.test(js),
      'Built client bundle must not contain misleading "never stored or logged" / "without storing or logging" privacy claims'
    );
  });

  it('audio utils, sleep timer clock, and routing helpers satisfy core contracts (#25, #27, #31)', () => {
    const attrs: Record<string, string> = {};
    const stubAudio = {
      preload: '',
      hidden: false,
      playbackRate: 1,
      defaultPlaybackRate: 1,
      isConnected: true,
      setAttribute(name: string, value: string) {
        attrs[name] = value;
      },
    } as unknown as HTMLAudioElement;

    const managed = ensureManagedAudioElement(stubAudio, 1.25);
    assert.equal(managed.playbackRate, 1.25);
    assert.equal(
      managed.defaultPlaybackRate,
      1.25,
      'ensureManagedAudioElement must set defaultPlaybackRate for iOS WebKit'
    );
    assert.equal(managed.preload, 'metadata');
    assert.equal(managed.hidden, true);
    assert.equal(attrs.playsinline, '');
    assert.equal(attrs['webkit-playsinline'], '');

    const clock = { bankedRemainingMs: 20_000, playingSinceMs: 1_000 };
    const snapMid = evaluateSleepTimerClock(clock, 1_000 + 10_000);
    assert.equal(snapMid.expired, false);
    assert.equal(snapMid.remainingSec, 10);
    assert.ok(
      snapMid.targetVolume < 1 && snapMid.targetVolume >= SLEEP_MIN_FADE_VOLUME,
      `Expected fade volume during last ${SLEEP_FADE_WINDOW_SEC}s, got ${snapMid.targetVolume}`
    );
    const paused = pauseSleepTimerClock(clock, 11_000);
    assert.equal(paused.playingSinceMs, null);
    assert.equal(paused.bankedRemainingMs, 10_000);
    const resumed = resumeSleepTimerClock(paused, 50_000);
    assert.equal(resumed.playingSinceMs, 50_000);
    const expired = evaluateSleepTimerClock(resumed, 60_000);
    assert.equal(expired.expired, true);
    assert.equal(expired.targetVolume, 1);

    const ep = makeSampleEpisode();
    assert.equal(resolveEpisodeFromLookup(ep.id, [ep])?.id, ep.id);
    assert.equal(resolveEpisodeFromLookup('42', [ep])?.id, ep.id);
    const epUrl = buildUrlForState({
      tab: 'home',
      episodeId: ep.id,
      seriesPath: EMPTY_SERIES_PATH,
      searchQuery: '',
    });
    assert.equal(epUrl, `/episode/${encodeURIComponent(ep.id)}`);
    const parsedEp = parseRouteFromLocation({ pathname: epUrl, search: '' });
    assert.equal(parsedEp.episodeLookupId, ep.id);
  });

  it('vite.config.ts defaults dev host to 127.0.0.1, omits allowedHosts: true, maps all 6 dev feeds, and strips secrets on build (#32)', () => {
    const prevEnv: Record<string, string | undefined> = {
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
      process.env.SWM_FULL_FEED_URL = 'https://feeds.supercast.com/feeds/fakeFullToken123';
      process.env.SWM_BONUS_FEED_URL = 'https://feeds.supercast.com/feeds/fakeBonusToken123';
      process.env.SWM_STORY_FEED_URL = 'https://feeds.supercast.com/feeds/fakeStoryToken123';
      process.env.SWM_ALLNIGHT_FEED_URL = 'https://feeds.supercast.com/feeds/fakeAllNight123';
      process.env.SWM_SNORETREK_FEED_URL = 'https://feeds.supercast.com/feeds/fakeSnoreTrek123';
      process.env.SWM_GBBO_FEED_URL = 'https://feeds.supercast.com/feeds/fakeGbboToken123';

      const configFn = viteConfigExport as (env: { command: 'serve' | 'build'; mode: string }) => {
        define?: Record<string, string>;
        server?: { host?: string | boolean; allowedHosts?: unknown };
      };

      const serveCfg = configFn({ command: 'serve', mode: 'development' });
      assert.ok(
        serveCfg.server?.host === '127.0.0.1' || serveCfg.server?.host === 'localhost',
        `Dev server host must default to loopback (127.0.0.1), got ${String(serveCfg.server?.host)}`
      );
      assert.notEqual(
        serveCfg.server?.allowedHosts,
        true,
        'vite.config.ts must not set server.allowedHosts = true'
      );

      const devFeeds = JSON.parse(serveCfg.define?.__DEV_SWM_FEEDS__ ?? 'null') as Record<
        string,
        string
      > | null;
      assert.ok(devFeeds, 'Expected __DEV_SWM_FEEDS__ object in dev serve mode');
      for (const key of [
        'fullUrl',
        'bonusUrl',
        'storyUrl',
        'allIntroAllNightUrl',
        'snoreTrekUrl',
        'gbboUrl',
      ]) {
        assert.ok(
          typeof devFeeds[key] === 'string' && devFeeds[key].length > 0,
          `Dev __DEV_SWM_FEEDS__ missing key "${key}"`
        );
      }

      const buildCfg = configFn({ command: 'build', mode: 'production' });
      assert.equal(
        buildCfg.define?.__DEV_SWM_FEEDS__,
        'null',
        'Production vite build must never embed __DEV_SWM_FEEDS__'
      );
    } finally {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('SSR UI contracts: TopNav safe-area, PlayerDock valid ARIA, BedtimePlayerSheet range scrubber, SettingsModal privacy copy (#33, #37, #38, #39, #40, #41)', async () => {
    await ensureBuiltArtifacts();
    const distCss = await readDistCssText();
    const noop = () => {};
    const ep = makeSampleEpisode();

    const topNavHtml = renderToStaticMarkup(
      React.createElement(TopNav, { activeTab: 'home', onSelectTab: noop })
    );
    const hasTopNavSafeArea =
      /safe-area-inset-top/i.test(topNavHtml) ||
      /\.vt-header[^{]*\{[^}]*safe-area-inset-top/i.test(distCss);
    assert.ok(
      hasTopNavSafeArea,
      'TopNav must apply safe-area-inset-top (in rendered markup or .vt-header CSS) for iOS standalone PWA'
    );

    const dockHtml = renderToStaticMarkup(
      React.createElement(PlayerDock, {
        episode: ep,
        cut: ep.fullCut,
        cutKind: 'full',
        isPlaying: true,
        isBuffering: false,
        isPlayingOffline: true,
        audioError: null,
        currentTime: 120,
        duration: 4200,
        playbackRate: 1,
        sleepTimerMode: 'off',
        sleepRemainingSec: null,
        autoPlay: false,
        nextAutoPlay: null,
        isEpisodeDone: false,
        nextSameType: null,
        onTogglePlayPause: noop,
        onSeek: noop,
        onSkip: noop,
        onSwitchCut: noop,
        onChangeRate: noop,
        onChangeSleepTimer: noop,
        onToggleAutoPlay: noop,
        onPlayNext: noop,
        onPlayNextSameType: noop,
      })
    );
    assert.match(dockHtml, /aria-label="Pause"/i);
    assert.ok(
      !/<span(?![^>]*\brole=)[^>]*\baria-label="Offline"/i.test(dockHtml),
      'PlayerDock must not place aria-label="Offline" on a generic role-less <span>'
    );

    const sheetHtml = renderToStaticMarkup(
      React.createElement(BedtimePlayerSheet, {
        isOpen: true,
        onClose: noop,
        episode: ep,
        cutKind: 'full',
        hasRemaster: false,
        hasMultipleCuts: true,
        isPlaying: true,
        isBuffering: false,
        audioError: null,
        currentTime: 300,
        duration: 4200,
        progressPercent: 7.1,
        playbackRate: 1,
        sleepTimerMode: 'off',
        sleepRemainingSec: null,
        autoPlay: false,
        nextAutoPlay: null,
        isEpisodeDone: false,
        nextSameType: null,
        onTogglePlayPause: noop,
        onSeek: noop,
        onSkip: noop,
        onSwitchCut: noop,
        onChangeRate: noop,
        onChangeSleepTimer: noop,
        onToggleAutoPlay: noop,
        onPlayNext: noop,
        onPlayNextSameType: noop,
      })
    );
    assert.match(sheetHtml, /<input[^>]+type="range"[^>]+aria-label="Seek audio position"/i);

    const settingsHtml = renderToStaticMarkup(
      React.createElement(SettingsModal, {
        isOpen: true,
        usingFreeFeeds: false,
        savedPaidFeeds: {
          ...EMPTY_FEED_CONFIG,
          fullUrl: 'https://feeds.supercast.com/feeds/FakeToken123456',
        },
        canClose: false,
        onClose: noop,
        onSavePaidFeeds: noop,
        onSwitchToFree: noop,
        onSwitchToPaid: noop,
        onClearPaidFeeds: noop,
      })
    );
    assert.ok(
      !/without storing or logging/i.test(settingsHtml),
      'SettingsModal must not contain misleading "without storing or logging" copy'
    );

    const detailHtml = renderToStaticMarkup(
      React.createElement(EpisodeDetailView, {
        episode: ep,
        activeEpisodeId: null,
        activeCutKind: 'full',
        isPlaying: false,
        isSeriesLiked: false,
        progressMap: {},
        onPlayCut: noop,
        onToggleLikeSeries: noop,
        onBack: noop,
        onNavigateSeries: noop,
      })
    );
    assert.match(detailHtml, /Encounter at Farpoint/);
  });

  it('FeedsDirectoryView uses a responsive mobile offset on its sticky bulk bar and accurate privacy copy (#35, #40)', () => {
    const noop = () => {};
    const manifest = makeSampleManifest();
    const feedsHtml = renderToStaticMarkup(
      React.createElement(FeedsDirectoryView, {
        manifest,
        manifestLoading: false,
        usingFreeFeeds: false,
        savedPaidFeeds: {
          ...EMPTY_FEED_CONFIG,
          fullUrl: 'https://feeds.supercast.com/feeds/FakeToken123456',
        },
        detectedPrefixes: {},
        likedSeries: {},
        preferredApp: 'apple',
        orderedApps: [...PODCAST_APPS],
        onSelectApp: noop,
        onSavePaidFeeds: noop,
        onBackToCatalog: noop,
        onOpenSettings: noop,
      })
    );
    assert.ok(
      !/never stored or logged/i.test(feedsHtml),
      'FeedsDirectoryView must not claim tokens are "never stored or logged"'
    );
    assert.ok(
      !/\bsticky\s+top-\[62px\](?=[\s"']|$)/.test(feedsHtml),
      'FeedsDirectoryView sticky bulk bar must not use bare non-responsive sticky top-[62px]'
    );
    const stickyBarClasses = Array.from(
      feedsHtml.matchAll(/class="([^"]*\bsticky\b[^"]*)"/gi),
      (m) => m[1]
    );
    assert.ok(stickyBarClasses.length > 0, 'Expected sticky bulk action bar in FeedsDirectoryView');
    assert.ok(
      stickyBarClasses.some((cls) =>
        /(?:md:top-|sm:top-|lg:top-|safe-area-inset-top)/.test(cls)
      ),
      `FeedsDirectoryView sticky bulk bar must declare a responsive mobile offset (md:top- / sm:top- / safe-area-inset-top), got classes: ${JSON.stringify(stickyBarClasses)}`
    );
  });

  it('OSS documentation, privacy accuracy, CI/CD hardening, Docker, packaging & community templates satisfy launch contracts (#43-#48)', async () => {
    const readme = await fs.readFile(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const security = await fs.readFile(path.join(REPO_ROOT, 'SECURITY.md'), 'utf8');
    const coc = await fs.readFile(path.join(REPO_ROOT, 'CODE_OF_CONDUCT.md'), 'utf8');
    const dockerfile = await fs.readFile(path.join(REPO_ROOT, 'Dockerfile'), 'utf8');
    const dockerignore = await fs.readFile(path.join(REPO_ROOT, '.dockerignore'), 'utf8');
    const gitignore = await fs.readFile(path.join(REPO_ROOT, '.gitignore'), 'utf8');
    const pkg = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, 'package.json'), 'utf8')
    ) as {
      license?: string;
      homepage?: string;
      bugs?: unknown;
      keywords?: string[];
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    // #43 Privacy accuracy
    assert.ok(
      !/they are never sent to or stored by the server/i.test(readme),
      'README.md must accurately qualify direct playback vs opt-in /feeds/plus/ hydration'
    );
    assert.match(readme, /\/feeds\/plus\//i, 'README.md must document /feeds/plus/ hydration');
    assert.match(security, /\/feeds\/plus\//i, 'SECURITY.md must document /feeds/plus/ hydration');
    assert.match(
      security,
      /access.?log|query.?string/i,
      'SECURITY.md must include self-hoster HTTP access-log / query-string guidance'
    );

    // #46 Docs sync
    assert.ok(!/bedside dim/i.test(readme), 'README.md must not reference non-existent "Bedside Dim"');
    assert.match(readme, /--skip-plus-templates/, 'README.md must document --skip-plus-templates');
    assert.match(readme, /opml/i, 'README.md must document Per-Series RSS / OPML export');

    // #44 CI/CD hardening
    const workflowsDir = path.join(REPO_ROOT, '.github', 'workflows');
    const workflowFiles = (await fs.readdir(workflowsDir)).filter((f) => f.endsWith('.yml'));
    assert.ok(workflowFiles.length >= 5);
    for (const wf of workflowFiles) {
      const text = await fs.readFile(path.join(workflowsDir, wf), 'utf8');
      assert.ok(
        !/secrets:\s*inherit/i.test(text),
        `Workflow ${wf} must not use "secrets: inherit"`
      );
    }

    const updateWf = await fs.readFile(path.join(workflowsDir, 'update-catalog-mapping.yml'), 'utf8');
    assert.match(
      updateWf,
      /^permissions:\s*\{\s*\}\s*(?:#.*)?$/m,
      'update-catalog-mapping.yml needs top-level permissions: {}'
    );
    assert.match(updateWf, /validate-catalog/, 'update-catalog-mapping.yml must run validate-catalog before commit/push');
    assert.match(
      updateWf,
      /schedule[\s\S]*?(github\.repository|repository\.fork|repository_owner)/i,
      'update-catalog-mapping.yml must guard scheduled cron runs on forks'
    );

    const prodWf = await fs.readFile(path.join(workflowsDir, 'deploy-production.yml'), 'utf8');
    const prodSmoke = extractWorkflowSmokeScript(prodWf);
    assert.ok(
      !prodSmoke.script.includes('${{'),
      'deploy-production.yml verify step must pass expressions via env:, not inline ${{ ... }} inside run:'
    );
    assert.match(prodWf, /\/feeds\/manifest\.json/, 'deploy-production.yml should verify /feeds/manifest.json');

    const dependabot = await fs.readFile(path.join(REPO_ROOT, '.github', 'dependabot.yml'), 'utf8');
    assert.match(dependabot, /package-ecosystem:\s*["']?npm["']?/);
    assert.match(dependabot, /package-ecosystem:\s*["']?github-actions["']?/);

    // #45 Docker & .dockerignore
    assert.match(dockerfile, /USER\s+node/, 'Dockerfile must run as non-root USER node');
    assert.match(
      dockerfile,
      /build:static(?:-api)?|buildStaticApi\.ts/,
      'Dockerfile must build static API/feeds'
    );
    assert.ok(
      !/^\s*(?:ARG|ENV)\s+(?:SWM_|GEMINI_API_KEY|CLOUDFLARE_API_TOKEN|GCP_SA_KEY)/m.test(dockerfile),
      'Dockerfile must never declare ARG/ENV for secrets'
    );
    for (const pattern of ['.dev.vars', '.wrangler', '.agents', 'dist-server', 'tests', '.github', '*.md']) {
      assert.ok(
        dockerignore.includes(pattern),
        `.dockerignore must exclude "${pattern}"`
      );
    }
    const agentsExcluded =
      dockerignore.includes('AGENTS.md') ||
      (dockerignore.includes('*.md') && !/^!AGENTS\.md\s*$/m.test(dockerignore));
    assert.ok(
      agentsExcluded,
      '.dockerignore must exclude AGENTS.md (explicitly or via *.md without !AGENTS.md)'
    );

    // #47 Packaging & cross-platform scripts
    assert.ok(
      Boolean(pkg.devDependencies?.esbuild || pkg.dependencies?.esbuild),
      'package.json must explicitly declare esbuild'
    );
    const cleanScript = pkg.scripts?.clean;
    const startScript = pkg.scripts?.start;
    assert.ok(
      typeof cleanScript === 'string' && cleanScript.trim().length > 0,
      'package.json must define a non-empty scripts.clean'
    );
    assert.ok(
      typeof startScript === 'string' && startScript.trim().length > 0,
      'package.json must define a non-empty scripts.start'
    );
    assert.ok(!/\brm\s+-rf\b/.test(cleanScript), 'scripts.clean must be cross-platform (no rm -rf)');
    assert.ok(
      !/^NODE_ENV=production\s+/.test(startScript),
      'scripts.start must be cross-platform (no POSIX inline NODE_ENV=production)'
    );
    assert.equal(pkg.license, 'MIT');
    assert.ok(typeof pkg.homepage === 'string' && pkg.homepage.length > 0);
    assert.ok(Boolean(pkg.bugs));
    assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.length > 0);

    // #48 Repo hygiene & community templates
    const nvmrc = (await fs.readFile(path.join(REPO_ROOT, '.nvmrc'), 'utf8')).trim();
    assert.match(nvmrc, /^v?22(\.|$)/, `.nvmrc must pin Node 22, got "${nvmrc}"`);
    assert.match(gitignore, /\.agents\/?/, '.gitignore must ignore .agents/');
    const issueConfig = await fs.readFile(
      path.join(REPO_ROOT, '.github', 'ISSUE_TEMPLATE', 'config.yml'),
      'utf8'
    );
    assert.ok(issueConfig.trim().length > 0);
    assert.ok(
      !/may be reported[^\n]*via\s+(?:public\s+)?github issues/i.test(coc) &&
        !/opening a github issue/i.test(coc),
      'CODE_OF_CONDUCT.md must not instruct reporters to file harassment reports via public GitHub Issues'
    );
    assert.match(
      coc,
      /private|email|security advisory|confidential/i,
      'CODE_OF_CONDUCT.md must provide private reporting guidance'
    );
    assert.ok((await fs.stat(path.join(REPO_ROOT, 'LICENSE'))).size > 100);
    assert.ok((await fs.stat(path.join(REPO_ROOT, 'NOTICE'))).size > 100);
  });
});
