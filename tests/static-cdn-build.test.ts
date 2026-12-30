import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildStaticApiArtifacts } from '../server/buildStaticApi.ts';
import { checkPublicFeedsChanged } from '../server/checkPublicFeedsChanged.ts';
import { FREE_PUBLIC_FULL_URL, FREE_PUBLIC_STORY_URL } from '../src/lib/feedRegistry.ts';

const SAMPLE_RSS = `<?xml version="1.0"?><rss><channel><item><title>1500 - Sample</title></item></channel></rss>`;

describe('Static CDN API builder & ETag change detector', () => {
  it('writes mapping.json, mapping-meta.json, public RSS XMLs, and meta.json into dist/api/', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-static-test-'));
    try {
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        const etag = url === FREE_PUBLIC_FULL_URL ? '"full-etag-1"' : '"story-etag-1"';
        return new Response(SAMPLE_RSS, {
          status: 200,
          headers: {
            'content-type': 'application/rss+xml; charset=utf-8',
            etag,
          },
        });
      };

      const meta = await buildStaticApiArtifacts({
        outDir: tmpDir,
        fetcher: mockFetch,
        plusFeedUrls: {},
      });
      assert.ok(meta.episodeCount > 2000);
      assert.equal(meta.feeds.full?.etag, '"full-etag-1"');
      assert.equal(meta.feeds.story?.etag, '"story-etag-1"');

      const [mappingRaw, metaRaw, fullXml, storyXml, feedsMetaRaw] = await Promise.all([
        fs.readFile(path.join(tmpDir, 'api/mapping.json'), 'utf8'),
        fs.readFile(path.join(tmpDir, 'api/mapping-meta.json'), 'utf8'),
        fs.readFile(path.join(tmpDir, 'api/public-feed/full.xml'), 'utf8'),
        fs.readFile(path.join(tmpDir, 'api/public-feed/story.xml'), 'utf8'),
        fs.readFile(path.join(tmpDir, 'api/public-feed/meta.json'), 'utf8'),
      ]);

      const parsedMapping = JSON.parse(mappingRaw) as { episodes: Record<string, unknown> };
      const parsedMeta = JSON.parse(metaRaw) as { episodeCount: number; updatedAt: string };
      const parsedFeedsMeta = JSON.parse(feedsMetaRaw) as { feeds: { full: { etag: string } } };

      assert.equal(Object.keys(parsedMapping.episodes).length, parsedMeta.episodeCount);
      assert.ok(fullXml.includes('<item>'));
      assert.ok(storyXml.includes('<item>'));
      assert.equal(parsedFeedsMeta.feeds.full.etag, '"full-etag-1"');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports --skip-feeds offline mode without making network requests', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-static-skip-'));
    try {
      const failingFetch: typeof fetch = async () => {
        throw new Error('fetch should not be called when skipFeeds is true');
      };
      const meta = await buildStaticApiArtifacts({
        outDir: tmpDir,
        skipFeeds: true,
        fetcher: failingFetch,
      });
      assert.ok(meta.episodeCount > 2000);
      assert.equal(meta.feeds.full, undefined);
      assert.equal(meta.feeds.story, undefined);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('detects unchanged vs changed public RSS ETags cleanly', async () => {
    const empty = await checkPublicFeedsChanged('');
    assert.equal(empty.changed, false);

    const makeFetcher = (fullEtag: string, storyEtag: string): typeof fetch => async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public-feed/meta.json')) {
        return new Response(
          JSON.stringify({
            builtAt: '2026-12-21T00:00:00Z',
            mappingUpdatedAt: '2026-12-21T00:00:00Z',
            episodeCount: 2980,
            feeds: {
              full: { etag: '"full-v1"', lastModified: null, sha256: 'abc', bytes: 100 },
              story: { etag: '"story-v1"', lastModified: null, sha256: 'def', bytes: 100 },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === FREE_PUBLIC_FULL_URL) {
        return new Response(null, { status: 200, headers: { etag: fullEtag } });
      }
      if (url === FREE_PUBLIC_STORY_URL) {
        return new Response(null, { status: 200, headers: { etag: storyEtag } });
      }
      return new Response(null, { status: 404 });
    };

    const unchanged = await checkPublicFeedsChanged(
      'https://sleep-with-me-player.pages.dev',
      makeFetcher('"full-v1"', '"story-v1"')
    );
    assert.equal(unchanged.changed, false);

    const changedFull = await checkPublicFeedsChanged(
      'https://sleep-with-me-player.pages.dev',
      makeFetcher('"full-v2"', '"story-v1"')
    );
    assert.equal(changedFull.changed, true);

    const changedStory = await checkPublicFeedsChanged(
      'https://sleep-with-me-player.pages.dev',
      makeFetcher('"full-v1"', '"story-v2"')
    );
    assert.equal(changedStory.changed, true);
  });

  it('ships static CDN cache rules in public/_headers for assets, SW, and API snapshots', async () => {
    const headers = await fs.readFile(path.resolve(process.cwd(), 'public/_headers'), 'utf8');
    assert.ok(headers.includes('/assets/*'));
    assert.ok(headers.includes('/sw.js'));
    assert.ok(headers.includes('/manifest.webmanifest'));
    assert.ok(headers.includes('/api/*'));
  });

  it('has every referenced local artwork asset present under public/ and no legacy channel cover binaries', async () => {
    const src = await fs.readFile(path.resolve(process.cwd(), 'src/lib/seriesArtwork.ts'), 'utf8');
    const paths = new Set<string>(['/artwork/default-cover.svg']);
    for (const match of src.matchAll(/'(\/artwork\/[^']+)'/g)) {
      paths.add(match[1]);
    }
    for (const rel of paths) {
      const fullPath = path.resolve(process.cwd(), 'public', rel.replace(/^\//, ''));
      await fs.access(fullPath);
    }
    for (const removed of ['art_full.jpg', 'art_bonus.png', 'art_story.png']) {
      await assert.rejects(fs.access(path.resolve(process.cwd(), 'public/artwork', removed)));
    }
    const externalUrls = [...src.matchAll(/'(https?:\/\/[^']+)'/g)].map((m) => m[1]);
    assert.ok(externalUrls.length > 0);
    for (const url of externalUrls) {
      assert.equal(new URL(url).hostname, 'www.sleepwithmepodcast.com');
    }
  });
});
