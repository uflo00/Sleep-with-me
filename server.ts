import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildCompressedPayload,
  sendCompressedPayload,
  type CompressedPayload,
} from './server/httpCompression.ts';
import { getCachedMappingHttpPayloads } from './server/mappingStore.ts';
import { handlePublicFeedProxy } from './server/publicFeedProxy.ts';

const ROOT_DIR = process.cwd();
const PORT = Number(process.env.PORT || 3000);

const COMPRESSIBLE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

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
      if (entry.isDirectory()) {
        await walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;

      const ext = path.extname(entry.name).toLowerCase();
      const contentType = COMPRESSIBLE_CONTENT_TYPES[ext];
      if (!contentType) continue;

      const relPath = `/${path.relative(distDir, fullPath).split(path.sep).join('/')}`;
      const raw = await fs.readFile(fullPath);
      const isHashedAsset = relPath.startsWith('/assets/');
      const isSw = relPath === '/sw.js';
      const isNoCache = isSw || relPath === '/index.html' || ext === '.webmanifest';

      assets.set(relPath, {
        payload: buildCompressedPayload(raw),
        contentType,
        cacheControl: isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : isNoCache
            ? 'no-cache'
            : 'public, max-age=86400',
        extraHeaders: isSw ? { 'Service-Worker-Allowed': '/' } : undefined,
      });
    }
  }

  await walk(distDir);
  return assets;
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/public-feed/:kind', handlePublicFeedProxy);

  app.get(['/api/mapping', '/api/mapping.json'], async (req, res) => {
    try {
      const { mappingPayload } = await getCachedMappingHttpPayloads();
      sendCompressedPayload(req, res, mappingPayload, {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=0, must-revalidate',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to read catalog mapping.',
      });
    }
  });

  app.get(['/api/mapping/meta', '/api/mapping-meta.json'], async (req, res) => {
    try {
      const { metaPayload } = await getCachedMappingHttpPayloads();
      sendCompressedPayload(req, res, metaPayload, {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=0, must-revalidate',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to read mapping metadata.',
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    const [precompressedAssets] = await Promise.all([
      loadPrecompressedStaticAssets(distDir),
      getCachedMappingHttpPayloads(),
    ]);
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

    app.use(
      express.static(distDir, {
        maxAge: '7d',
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
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api/')) {
        next();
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
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sleep With Me server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
