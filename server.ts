import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { classifyNewEpisodesWithGemini } from './server/geminiClassifier.ts';
import {
  mergeMappingEntriesAtomic,
  readMappingFile,
  sanitizeUnmappedItems,
} from './server/mappingStore.ts';
import { handlePublicAudioProxy, handlePublicFeedProxy } from './server/publicFeedProxy.ts';

const ROOT_DIR = process.cwd();
const PORT = Number(process.env.PORT || 3000);

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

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

  app.post('/api/mapping/update', async (req, res) => {
    try {
      const bodyItems = req.body?.items;
      if (!Array.isArray(bodyItems) || bodyItems.length === 0) {
        res.status(400).json({ error: 'Request must include a non-empty items array.' });
        return;
      }

      const sanitized = sanitizeUnmappedItems(bodyItems);
      if (sanitized.length === 0) {
        res.status(400).json({ error: 'No valid episode items provided.' });
        return;
      }

      const mapping = await readMappingFile();
      const missing = sanitized.filter((item) => !mapping.episodes[item.id]);

      if (missing.length === 0) {
        res.json({
          updatedCount: 0,
          entries: {},
          mappingUpdatedAt: mapping.updatedAt,
        });
        return;
      }

      // Process Full/Bonus items first before Story-Only items when mixed in the same batch
      missing.sort((a, b) => (a.feed === 'story' ? 1 : 0) - (b.feed === 'story' ? 1 : 0));

      const newEntries = await classifyNewEpisodesWithGemini(missing, mapping);
      const { updatedCount, mappingUpdatedAt, persistedToGitHub } =
        await mergeMappingEntriesAtomic(newEntries);

      res.json({
        updatedCount,
        entries: newEntries,
        mappingUpdatedAt,
        persistedToGitHub,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update mapping with Gemini.';
      const status = /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)
        ? 403
        : /RESOURCE_EXHAUSTED|429/i.test(msg)
          ? 429
          : 500;
      res.status(status).json({ error: msg });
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
