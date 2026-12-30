import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import {
  acceptsGzip,
  buildCompressedPayload,
  matchesIfNoneMatch,
} from '../server/httpCompression.ts';
import {
  getCachedMappingHttpPayloads,
  invalidateMappingHttpCache,
} from '../server/mappingStore.ts';

describe('HTTP compression & ETag helpers', () => {
  it('parses Accept-Encoding headers including q-values', () => {
    assert.equal(acceptsGzip('gzip, deflate, br'), true);
    assert.equal(acceptsGzip('br, x-gzip;q=0.5'), true);
    assert.equal(acceptsGzip('gzip;q=0, br'), false);
    assert.equal(acceptsGzip(undefined), false);
    assert.equal(acceptsGzip('br'), false);
  });

  it('matches strong, weak, wildcard, and comma-separated If-None-Match headers', () => {
    const etag = '"abc123"';
    assert.equal(matchesIfNoneMatch('"abc123"', etag), true);
    assert.equal(matchesIfNoneMatch('W/"abc123"', etag), true);
    assert.equal(matchesIfNoneMatch('"other", "abc123"', etag), true);
    assert.equal(matchesIfNoneMatch('*', etag), true);
    assert.equal(matchesIfNoneMatch('"different"', etag), false);
    assert.equal(matchesIfNoneMatch(undefined, etag), false);
  });

  it('pre-compresses large payloads and round-trips gzip losslessly', () => {
    const text = JSON.stringify({ repeated: 'sleep with me bedtime story '.repeat(200) });
    const payload = buildCompressedPayload(text);
    assert.ok(payload.gzip.length < payload.raw.length * 0.2);
    assert.equal(zlib.gunzipSync(payload.gzip).toString('utf8'), text);
    assert.match(payload.etag, /^"[0-9a-f]{24}"$/);
  });
});

describe('Cached pre-compressed mapping HTTP payloads', () => {
  it('pre-builds and reuses compressed mapping + meta payloads across calls', async () => {
    invalidateMappingHttpCache();
    const first = await getCachedMappingHttpPayloads();
    const second = await getCachedMappingHttpPayloads();

    assert.strictEqual(first, second);
    assert.ok(first.episodeCount >= 2956);
    assert.ok(first.mappingPayload.gzip.length < first.mappingPayload.raw.length * 0.35);

    const decodedMeta = JSON.parse(first.metaPayload.raw.toString('utf8')) as {
      updatedAt: string;
      episodeCount: number;
    };
    assert.equal(decodedMeta.episodeCount, first.episodeCount);
    assert.equal(decodedMeta.updatedAt, first.updatedAt);
  });
});
