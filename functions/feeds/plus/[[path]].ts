import {
  hydratePlusFeedTemplate,
  parseFeedFileName,
} from '../../../src/lib/podcastFeeds';

interface AssetsBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface PagesFunctionContext {
  request: Request;
  env: {
    ASSETS?: AssetsBinding;
  };
  params: {
    path?: string | string[];
  };
}

function normalizeEtagValue(tag: string): string {
  return tag.trim().replace(/^W\//i, '');
}

function ifNoneMatchMatches(headerValue: string | null, currentEtag: string): boolean {
  if (!headerValue) return false;
  if (headerValue.trim() === '*') return true;
  const target = normalizeEtagValue(currentEtag);
  return headerValue
    .split(',')
    .some((part) => normalizeEtagValue(part) === target);
}

/**
 * Stateless Cloudflare Pages Function for `/feeds/plus/*`.
 *
 * - Blocks direct access to `/feeds/plus/_templates/*` (404).
 * - Loads the tiny pre-built, token-scrubbed series template from `env.ASSETS`.
 * - Substitutes the subscriber's Supercast token(s) in <1 ms CPU without storing or logging them.
 * - Returns `Cache-Control: private, max-age=1800` + deterministic `ETag` + `304 Not Modified`.
 */
export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const { request, env, params } = context;
  const method = request.method.toUpperCase();

  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD' },
    });
  }

  const rawSegments = Array.isArray(params.path)
    ? params.path
    : typeof params.path === 'string' && params.path
      ? [params.path]
      : [];

  // Only single-segment `<slug>.xml` or `<slug>-story.xml` is valid; `_templates/*` always 404s.
  if (rawSegments.length !== 1) {
    return new Response('Not Found', { status: 404 });
  }

  const fileName = rawSegments[0];
  if (!parseFeedFileName(fileName)) {
    return new Response('Not Found', { status: 404 });
  }

  if (!env.ASSETS) {
    return new Response('Feed templates unavailable.', { status: 503 });
  }

  const url = new URL(request.url);
  const templateUrl = new URL(`/feeds/plus/_templates/${fileName}`, url.origin);
  const templateRes = await env.ASSETS.fetch(templateUrl);
  if (!templateRes.ok) {
    return new Response('Series feed not found.', { status: 404 });
  }

  const templateXml = await templateRes.text();
  const result = hydratePlusFeedTemplate(templateXml, url.searchParams, url.toString());

  if (!result.ok) {
    return new Response(result.message, {
      status: result.status,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  const commonHeaders: Record<string, string> = {
    'Content-Type': 'application/rss+xml; charset=utf-8',
    'Cache-Control': 'private, max-age=1800',
    ETag: result.etag,
    Vary: 'Accept-Encoding',
    'X-Robots-Tag': 'noindex, nofollow',
  };

  if (ifNoneMatchMatches(request.headers.get('if-none-match'), result.etag)) {
    return new Response(null, {
      status: 304,
      headers: commonHeaders,
    });
  }

  return new Response(method === 'HEAD' ? null : result.xml, {
    status: 200,
    headers: commonHeaders,
  });
}
