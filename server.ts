import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { readMappingFile } from './server/mappingStore.ts';
import { handlePublicAudioProxy, handlePublicFeedProxy } from './server/publicFeedProxy.ts';

const ROOT_DIR = process.cwd();
const PORT = Number(process.env.PORT || 3000);

async function startServer(): Promise<void> {
  const app = express();

  app.get('/api/public-feed/:kind', handlePublicFeedProxy);
  app.get('/api/public-audio', handlePublicAudioProxy);

  app.get('/api/mapping', async (_req, res) => {
    try {
      const mapping = await readMappingFile();
      res.setHeader('Cache-Control', 'no-store');
      res.json(mapping);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to read catalog mapping.',
      });
    }
  });

  app.get('/api/mapping/meta', async (_req, res) => {
    try {
      const mapping = await readMappingFile();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        updatedAt: mapping.updatedAt,
        episodeCount: Object.keys(mapping.episodes).length,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to read mapping metadata.',
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(
      express.static(distDir, {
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
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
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
