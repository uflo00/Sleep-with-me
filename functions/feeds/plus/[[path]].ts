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

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function errorResponse(
  message: string,
  status: number,
  options?: { extraHeaders?: Record<string, string>; isHead?: boolean }
): Response {
  return new Response(options?.isHead ? null : message, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      ...options?.extraHeaders,
    },
  });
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
  const isHead = method === 'HEAD';

  if (method !== 'GET' && method !== 'HEAD') {
    return errorResponse('Method Not Allowed', 405, {
      extraHeaders: { Allow: 'GET, HEAD' },
    });
  }

  const rawSegments = Array.isArray(params.path)
    ? params.path
    : typeof params.path === 'string' && params.path
      ? [params.path]
      : [];

  // Only single-segment `<slug>.xml` or `<slug>-story.xml` is valid; `_templates/*` always 404s.
  if (rawSegments.length !== 1) {
    return errorResponse('Not Found', 404, { isHead });
  }

  const fileName = rawSegments[0];
  if (!parseFeedFileName(fileName)) {
    return errorResponse('Not Found', 404, { isHead });
  }

  if (!env.ASSETS) {
    return errorResponse('Feed templates unavailable.', 503, { isHead });
  }

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return errorResponse('Bad Request', 400, { isHead });
  }

  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin === 'null') {
    return errorResponse('Bad Request', 400, { isHead });
  }

  try {
    const templateUrl = new URL(`/feeds/plus/_templates/${fileName}`, url.origin);
    const templateRes = await env.ASSETS.fetch(templateUrl);
    if (!templateRes.ok) {
      return errorResponse('Series feed not found.', 404, { isHead });
    }

    const templateXml = await templateRes.text();
    if (!templateXml.includes('<!--swm:meta')) {
      return errorResponse('Series feed not found.', 404, { isHead });
    }

    const canonicalBaseUrl = new URL(`/feeds/plus/${fileName}`, url.origin).toString();
    const result = hydratePlusFeedTemplate(templateXml, url.searchParams, canonicalBaseUrl);

    if (!result.ok) {
      return errorResponse(result.message, result.status, { isHead });
    }

    const commonHeaders: Record<string, string> = {
      ...SECURITY_HEADERS,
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

    return new Response(isHead ? null : result.xml, {
      status: 200,
      headers: commonHeaders,
    });
  } catch (err) {
    console.error('[feeds/plus] Failed to hydrate series feed:', err);
    return errorResponse('Unable to generate series feed.', 500, { isHead });
  }
}
