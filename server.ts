import 'dotenv/config';
import express from 'express';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCompressedPayload,
  matchesIfNoneMatch,
  sendCompressedPayload,
  type CompressedPayload,
} from './server/httpCompression.ts';
import { getCachedMappingHttpPayloads } from './server/mappingStore.ts';
import { handlePublicFeedProxy } from './server/publicFeedProxy.ts';
import {
  hydratePlusFeedTemplate,
  parseFeedFileName,
} from './src/lib/podcastFeeds.ts';

const ROOT_DIR = process.cwd();

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const COMPRESSIBLE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/rss+xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const PLUS_ALLOWED_QUERY_PARAMS = ['f', 'b', 's', 'a', 'pf', 'pb', 'ps', 'pa'] as const;

const VALID_HOSTNAME_RE =
  /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|\[[0-9a-f:]+\]|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)$/i;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

export function resolveListenHost(env: NodeJS.ProcessEnv = process.env): string {
  const explicitHost = env.HOST?.trim();
  if (explicitHost) return explicitHost;
  if (env.NODE_ENV === 'production' || Boolean(env.K_SERVICE)) {
    return '0.0.0.0';
  }
  return '127.0.0.1';
}

export function resolveListenPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORT?.trim();
  if (!raw) return 3000;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : 3000;
}

function parseValidatedHost(rawHost: string | undefined): { host: string; hostname: string } | null {
  const trimmed = rawHost?.trim();
  if (!trimmed || trimmed.length > 255 || /[\s/@?#\\]/.test(trimmed)) return null;
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    const hostnameLower = parsed.hostname.toLowerCase();
    if (!VALID_HOSTNAME_RE.test(hostnameLower)) return null;
    // Reject obfuscated IP encodings (e.g. 0x7f000001 -> 127.0.0.1, 127.1 -> 127.0.0.1)
    const trimmedLower = trimmed.toLowerCase();
    const normalizedMatches =
      trimmedLower === parsed.host.toLowerCase() ||
      (parsed.port === '' && trimmedLower === `${hostnameLower}:80`);
    if (!normalizedMatches) return null;
    return { host: parsed.host, hostname: hostnameLower };
  } catch {
    return null;
  }
}

export function resolvePlusFeedOrigin(
  req: Pick<express.Request, 'get' | 'protocol'>,
  options?: {
    staticSiteUrl?: string;
    fallbackPort?: number;
    trustCloudRunHost?: boolean;
  }
): string {
  const rawStaticUrl = (options?.staticSiteUrl ?? process.env.STATIC_SITE_URL ?? '').trim();
  if (rawStaticUrl) {
    try {
      const parsed = new URL(rawStaticUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Fall through to validated Host/fallback
    }
  }

  const rawForwardedProto = req.get('x-forwarded-proto');
  const firstForwardedProto = rawForwardedProto?.split(',')[0]?.trim().toLowerCase();
  const candidateProto = firstForwardedProto || req.protocol?.toLowerCase() || 'http';
  const proto = candidateProto === 'https' || candidateProto === 'http' ? candidateProto : 'http';

  const validated = parseValidatedHost(req.get('host'));
  const trustCloudRunHost = options?.trustCloudRunHost ?? Boolean(process.env.K_SERVICE);
  if (validated && (trustCloudRunHost || LOOPBACK_HOSTNAMES.has(validated.hostname))) {
    return `${proto}://${validated.host}`;
  }

  const fallbackPort = options?.fallbackPort ?? resolveListenPort();
  return `http://localhost:${fallbackPort}`;
}

interface ParsedRequestPath {
  decodedLower: string;
  normalizedLower: string;
}

function parseRequestPathLower(rawPath: string): ParsedRequestPath | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  const slashCollapsed = decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  return {
    decodedLower: slashCollapsed.toLowerCase(),
    normalizedLower: path.posix.normalize(slashCollapsed).toLowerCase(),
  };
}

interface PrecompressedStaticAsset {
  payload: CompressedPayload;
  contentType: string;
  cacheControl: string;
  extraHeaders?: Record<string, string>;
}

async function loadPrecompressedStaticAssets(
  distDir: string
): Promise<Map<string, PrecompressedStaticAsset>> {
  const assets = new Map<string, PrecompressedStaticAsset>();

  async function walk(currentDir: string): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPath = `/${path.relative(distDir, fullPath).split(path.sep).join('/')}`;

      if (entry.isDirectory()) {
        // Never recurse into or serve raw SWM+ templates directly as static assets
        if (relPath === '/feeds/plus' || relPath.startsWith('/feeds/plus/')) continue;
        await walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;

      // Never serve raw SWM+ templates directly as static assets
      if (relPath.startsWith('/feeds/plus/')) continue;

      const ext = path.extname(entry.name).toLowerCase();
      const contentType = COMPRESSIBLE_CONTENT_TYPES[ext];
      if (!contentType) continue;

      const isFeedXml = relPath.startsWith('/feeds/') && ext === '.xml';
      if (isFeedXml && !parseFeedFileName(entry.name)) continue;

      const raw = await fs.readFile(fullPath);
      const isHashedAsset = relPath.startsWith('/assets/');
      const isSw = relPath === '/sw.js';
      const isFeedManifest = relPath === '/feeds/manifest.json';
      const isNoCache = isSw || relPath === '/index.html' || ext === '.webmanifest';

      assets.set(relPath, {
        payload: buildCompressedPayload(raw),
        contentType,
        cacheControl: isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : isFeedManifest
            ? 'public, max-age=0, must-revalidate'
            : isFeedXml
              ? 'public, max-age=900, must-revalidate'
              : isNoCache
                ? 'no-cache'
                : 'public, max-age=86400',
        extraHeaders: isSw
          ? { 'Service-Worker-Allowed': '/' }
          : isFeedXml
            ? { 'X-Robots-Tag': 'noindex, nofollow' }
            : undefined,
      });
    }
  }

  await walk(distDir);
  return assets;
}

export interface CreateServerAppOptions {
  isProd?: boolean;
  distDir?: string;
  staticSiteUrl?: string;
  port?: number;
  trustCloudRunHost?: boolean;
  loadMappingPayloads?: typeof getCachedMappingHttpPayloads;
  publicFeedHandler?: express.RequestHandler;
  warmMappingCache?: boolean;
}

export async function createServerApp(
  options: CreateServerAppOptions = {}
): Promise<express.Express> {
  const isProd = options.isProd ?? process.env.NODE_ENV === 'production';
  const distDir = options.distDir ?? path.resolve(ROOT_DIR, 'dist');
  const fallbackPort = options.port ?? resolveListenPort();
  const loadMappingPayloads = options.loadMappingPayloads ?? getCachedMappingHttpPayloads;
  const publicFeedHandler = options.publicFeedHandler ?? handlePublicFeedProxy;
  const feedsDir = path.join(distDir, 'feeds');
  const plusTemplatesDir = path.join(feedsDir, 'plus', '_templates');

  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      res.setHeader(name, value);
    }
    next();
  });

  app.get('/api/public-feed/:kind', async (req, res, next) => {
    try {
      await publicFeedHandler(req, res, next);
    } catch (err) {
      next(err);
    }
  });

  app.get(['/api/mapping', '/api/mapping.json'], async (req, res) => {
    try {
      const { mappingPayload } = await loadMappingPayloads();
      sendCompressedPayload(req, res, mappingPayload, {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=0, must-revalidate',
      });
    } catch (err) {
      console.error('[server] Failed to read catalog mapping:', err);
      res.status(500).json({
        error: 'Unable to read catalog mapping.',
      });
    }
  });

  app.get(['/api/mapping/meta', '/api/mapping-meta.json'], async (req, res) => {
    try {
      const { metaPayload } = await loadMappingPayloads();
      sendCompressedPayload(req, res, metaPayload, {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=0, must-revalidate',
      });
    } catch (err) {
      console.error('[server] Failed to read mapping metadata:', err);
      res.status(500).json({
        error: 'Unable to read mapping metadata.',
      });
    }
  });

  // Never allow direct static access to scrubbed SWM+ templates (including encoded/normalized paths)
  app.use((req, res, next) => {
    const parsed = parseRequestPathLower(req.path);
    if (parsed === null) {
      res
        .status(400)
        .setHeader('Cache-Control', 'no-store')
        .setHeader('X-Robots-Tag', 'noindex, nofollow')
        .type('text/plain; charset=utf-8')
        .send('Bad Request');
      return;
    }
    const isTemplatePath = (p: string) =>
      p === '/feeds/plus/_templates' || p.startsWith('/feeds/plus/_templates/');
    if (isTemplatePath(parsed.normalizedLower) || isTemplatePath(parsed.decodedLower)) {
      res
        .status(404)
        .setHeader('Cache-Control', 'no-store')
        .setHeader('X-Robots-Tag', 'noindex, nofollow')
        .type('text/plain; charset=utf-8')
        .send('Not Found');
      return;
    }
    next();
  });

  // Stateless SWM+ per-series RSS feed endpoint (matches Cloudflare Pages Function behavior)
  app.all('/feeds/plus/:fileName', async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res
          .status(405)
          .setHeader('Allow', 'GET, HEAD')
          .setHeader('Cache-Control', 'no-store')
          .setHeader('X-Robots-Tag', 'noindex, nofollow')
          .type('text/plain; charset=utf-8')
          .send('Method Not Allowed');
        return;
      }

      const fileName = req.params.fileName;
      if (!parseFeedFileName(fileName)) {
        res
          .status(404)
          .setHeader('Cache-Control', 'no-store')
          .setHeader('X-Robots-Tag', 'noindex, nofollow')
          .type('text/plain; charset=utf-8')
          .send('Not Found');
        return;
      }

      let templateXml: string;
      try {
        templateXml = await fs.readFile(path.join(plusTemplatesDir, fileName), 'utf8');
      } catch {
        res
          .status(404)
          .setHeader('Cache-Control', 'no-store')
          .setHeader('X-Robots-Tag', 'noindex, nofollow')
          .type('text/plain; charset=utf-8')
          .send('Series feed not found.');
        return;
      }

      if (!templateXml.includes('<!--swm:meta')) {
        res
          .status(404)
          .setHeader('Cache-Control', 'no-store')
          .setHeader('X-Robots-Tag', 'noindex, nofollow')
          .type('text/plain; charset=utf-8')
          .send('Series feed not found.');
        return;
      }

      const queryIndex = req.originalUrl.indexOf('?');
      const rawQuery = queryIndex >= 0 ? req.originalUrl.slice(queryIndex + 1) : '';
      const searchParams = new URLSearchParams(rawQuery);

      const origin = resolvePlusFeedOrigin(req, {
        staticSiteUrl: options.staticSiteUrl,
        fallbackPort,
        trustCloudRunHost: options.trustCloudRunHost,
      });
      const canonicalUrl = new URL(`/feeds/plus/${fileName}`, origin);
      for (const key of PLUS_ALLOWED_QUERY_PARAMS) {
        const val = searchParams.get(key)?.trim();
        if (val) canonicalUrl.searchParams.set(key, val);
      }

      const result = hydratePlusFeedTemplate(templateXml, searchParams, canonicalUrl.toString());

      if (!result.ok) {
        res
          .status(result.status)
          .setHeader('Cache-Control', 'no-store')
          .setHeader('X-Robots-Tag', 'noindex, nofollow')
          .type('text/plain; charset=utf-8')
          .send(result.message);
        return;
      }

      res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'private, max-age=1800');
      res.setHeader('ETag', result.etag);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');

      if (matchesIfNoneMatch(req.headers['if-none-match'], result.etag)) {
        res.status(304).end();
        return;
      }

      res.status(200).send(result.xml);
    } catch (err) {
      // Never log req.originalUrl or req.query (they contain subscriber Supercast bearer tokens)
      console.error('[server] Failed to hydrate SWM+ series feed:', err);
      if (!res.headersSent) {
        res
          .status(500)
          .setHeader('Cache-Control', 'no-store')
          .setHeader('X-Robots-Tag', 'noindex, nofollow')
          .type('text/plain; charset=utf-8')
          .send('Unable to generate series feed.');
      }
    }
  });

  // Catch-all blocker for any remaining /feeds/plus* path before static asset middleware
  app.use((req, res, next) => {
    const parsed = parseRequestPathLower(req.path);
    const isPlusPath = (p: string) => p === '/feeds/plus' || p.startsWith('/feeds/plus/');
    if (
      parsed === null ||
      isPlusPath(parsed.normalizedLower) ||
      isPlusPath(parsed.decodedLower)
    ) {
      res
        .status(parsed === null ? 400 : 404)
        .setHeader('Cache-Control', 'no-store')
        .setHeader('X-Robots-Tag', 'noindex, nofollow')
        .type('text/plain; charset=utf-8')
        .send(parsed === null ? 'Bad Request' : 'Not Found');
      return;
    }
    next();
  });

  if (isProd) {
    const tasks: Array<Promise<unknown>> = [loadPrecompressedStaticAssets(distDir)];
    if (options.warmMappingCache !== false) {
      tasks.push(loadMappingPayloads());
    }
    const [precompressedAssets] = (await Promise.all(tasks)) as [
      Map<string, PrecompressedStaticAsset>,
    ];
    const indexAsset = precompressedAssets.get('/index.html') ?? null;

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const lookupPath = req.path === '/' ? '/index.html' : req.path;
      const asset = precompressedAssets.get(lookupPath);
      if (asset) {
        sendCompressedPayload(req, res, asset.payload, {
          contentType: asset.contentType,
          cacheControl: asset.cacheControl,
          extraHeaders: asset.extraHeaders,
        });
        return;
      }
      next();
    });

    // Missing-feed 404 fallbacks (after precompressedAssets, before express.static & SPA fallback)
    app.get('/feeds/manifest.json', (_req, res) => {
      res.status(404).json({ error: 'Feeds manifest not built yet.' });
    });

    app.get('/feeds/:fileName', (req, res, next) => {
      if (!parseFeedFileName(req.params.fileName)) {
        next();
        return;
      }
      res.status(404).type('text/plain; charset=utf-8').send('Series feed not found.');
    });

    app.use(
      express.static(distDir, {
        maxAge: '7d',
        redirect: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Service-Worker-Allowed', '/');
          } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const parsed = parseRequestPathLower(req.path);
      const isNonSpaRoute = (p: string) =>
        p === '/api' ||
        p.startsWith('/api/') ||
        p === '/feeds/plus' ||
        p.startsWith('/feeds/plus/') ||
        p === '/feeds/manifest.json' ||
        (p.startsWith('/feeds/') && p.endsWith('.xml'));

      if (
        parsed === null ||
        isNonSpaRoute(parsed.normalizedLower) ||
        isNonSpaRoute(parsed.decodedLower)
      ) {
        res
          .status(parsed === null ? 400 : 404)
          .setHeader('Cache-Control', 'no-store')
          .setHeader('X-Robots-Tag', 'noindex, nofollow')
          .type('text/plain; charset=utf-8')
          .send(parsed === null ? 'Bad Request' : 'Not Found');
        return;
      }
      if (indexAsset) {
        sendCompressedPayload(req, res, indexAsset.payload, {
          contentType: indexAsset.contentType,
          cacheControl: indexAsset.cacheControl,
        });
        return;
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    // Serve generated feeds/manifest.json & free /feeds/<slug>.xml live from disk in dev mode
    app.get('/feeds/manifest.json', async (_req, res) => {
      try {
        const raw = await fs.readFile(path.join(feedsDir, 'manifest.json'), 'utf8');
        res
          .setHeader('Content-Type', 'application/json; charset=utf-8')
          .setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
          .status(200)
          .send(raw);
      } catch {
        res.status(404).json({ error: 'Feeds manifest not built yet.' });
      }
    });

    app.get('/feeds/:fileName', async (req, res, next) => {
      const fileName = req.params.fileName;
      if (!parseFeedFileName(fileName)) {
        next();
        return;
      }
      try {
        const raw = await fs.readFile(path.join(feedsDir, fileName), 'utf8');
        res
          .setHeader('Content-Type', 'application/rss+xml; charset=utf-8')
          .setHeader('Cache-Control', 'public, max-age=900, must-revalidate')
          .setHeader('X-Robots-Tag', 'noindex, nofollow')
          .status(200)
          .send(raw);
      } catch {
        res.status(404).type('text/plain; charset=utf-8').send('Series feed not found.');
      }
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use(
    (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      console.error('[server] Unhandled request error:', err);
      res.status(500).type('text/plain; charset=utf-8').send('Internal Server Error');
    }
  );

  return app;
}

export async function startServer(): Promise<http.Server> {
  const port = resolveListenPort();
  const host = resolveListenHost();
  const app = await createServerApp({ port });

  return new Promise<http.Server>((resolve, reject) => {
    const server = app.listen(port, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      console.log(`Sleep With Me server listening on http://${host}:${boundPort}`);
      resolve(server);
    });
    server.once('error', reject);
  });
}

function isMainModule(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  const modulePath = fileURLToPath(import.meta.url);
  const resolvedArg = path.resolve(entryArg);
  if (resolvedArg === modulePath) return true;
  try {
    return realpathSync(resolvedArg) === realpathSync(modulePath);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
