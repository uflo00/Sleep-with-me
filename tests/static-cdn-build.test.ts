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

      const meta = await buildStaticApiArtifacts({ outDir: tmpDir, fetcher: mockFetch });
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
      'https://sleep-with-me.example.workers.dev',
      makeFetcher('"full-v1"', '"story-v1"')
    );
    assert.equal(unchanged.changed, false);

    const changedFull = await checkPublicFeedsChanged(
      'https://sleep-with-me.example.workers.dev',
      makeFetcher('"full-v2"', '"story-v1"')
    );
    assert.equal(changedFull.changed, true);

    const changedStory = await checkPublicFeedsChanged(
      'https://sleep-with-me.example.workers.dev',
      makeFetcher('"full-v1"', '"story-v2"')
    );
    assert.equal(changedStory.changed, true);
  });

  it('configures wrangler.jsonc for Workers Static Assets with SPA fallback and zero Worker script', async () => {
    const raw = await fs.readFile(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
    const stripped = raw.replace(/^\s*\/\/.*$/gm, '');
    const config = JSON.parse(stripped) as {
      name: string;
      main?: string;
      assets?: { directory?: string; not_found_handling?: string };
    };
    assert.equal(config.name, 'sleep-with-me');
    assert.equal(config.main, undefined);
    assert.equal(config.assets?.directory, './dist');
    assert.equal(config.assets?.not_found_handling, 'single-page-application');
  });
});
