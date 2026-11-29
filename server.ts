import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  CatalogMappingFile,
  EpisodeMappingEntry,
  EpisodeType,
  SeriesCategoryId,
  UnmappedFeedItem,
} from './src/types/podcast.ts';

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const MAPPING_PATH = path.resolve(DATA_DIR, 'catalog-mapping.json');
const PORT = Number(process.env.PORT || 3000);

const VALID_CATEGORIES = new Set<SeriesCategoryId>([
  'tv-film',
  'original-fiction',
  'read-along',
  'non-fiction',
  'bonus-editions',
  'feed-meta',
]);

const VALID_FEEDS = new Set(['full', 'bonus', 'story', 'all_night']);
const VALID_ID_RE = /^(full|bonus|story|all_night)-[A-Za-z0-9_.:/-]{1,120}$/;

let writeChain: Promise<void> = Promise.resolve();

async function readMappingFile(): Promise<CatalogMappingFile> {
  const raw = await fs.readFile(MAPPING_PATH, 'utf8');
  return JSON.parse(raw) as CatalogMappingFile;
}

async function writeMappingFileAtomic(next: CatalogMappingFile): Promise<void> {
  const op = async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = path.resolve(DATA_DIR, `catalog-mapping.${Date.now()}.tmp.json`);
    await fs.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
    await fs.rename(tmp, MAPPING_PATH);
  };
  writeChain = writeChain.then(op, op);
  await writeChain;
}

function buildRecentCandidatesContext(
  mapping: CatalogMappingFile,
  incomingItems: UnmappedFeedItem[]
): Array<{
  id: string;
  feed: string;
  rawTitle: string;
  series: string;
  episodeNumber: string | null;
}> {
  const allEntries = Object.values(mapping.episodes);
  const fullEntries = allEntries.filter((e) => e.feed === 'full' || e.feed === 'bonus');

  // Collect matching episode numbers or title keywords from incoming items
  const keywords = new Set<string>();
  const numTokens = new Set<string>();
  for (const item of incomingItems) {
    const nums = item.title.match(/\b\d{2,4}\b/g);
    if (nums) nums.forEach((n) => numTokens.add(n));
    for (const word of item.title.toLowerCase().split(/[^a-z0-9]+/)) {
      if (word.length >= 4) keywords.add(word);
    }
  }

  const scored: Array<{ entry: EpisodeMappingEntry; score: number }> = [];
  for (const entry of fullEntries) {
    let score = 0;
    if (entry.episodeNumber && numTokens.has(entry.episodeNumber)) score += 10;
    if (entry.vaultNumber && numTokens.has(entry.vaultNumber)) score += 6;
    const lower = entry.rawTitle.toLowerCase();
    for (const kw of keywords) {
      if (lower.includes(kw)) score += 1;
    }
    if (score > 0) scored.push({ entry, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const picked = new Map<string, EpisodeMappingEntry>();
  for (const { entry } of scored.slice(0, 60)) {
    picked.set(entry.id, entry);
  }
  // Always include the newest 40 Full/Bonus entries as baseline context
  for (const entry of fullEntries.slice(0, 40)) {
    if (picked.size >= 90) break;
    if (!picked.has(entry.id)) picked.set(entry.id, entry);
  }

  return Array.from(picked.values()).map((e) => ({
    id: e.id,
    feed: e.feed,
    rawTitle: e.rawTitle,
    series: e.series,
    episodeNumber: e.episodeNumber,
  }));
}

function getSubSeriesOptions(mapping: CatalogMappingFile): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const s of mapping.taxonomy.series) {
    if (s.subSeries && s.subSeries.length > 0) {
      map[s.name] = s.subSeries;
    }
  }
  return map;
}

async function classifyNewEpisodesWithGemini(
  items: UnmappedFeedItem[],
  mapping: CatalogMappingFile
): Promise<Record<string, EpisodeMappingEntry>> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to automatically classify new episodes.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const candidates = buildRecentCandidatesContext(mapping, items);
  const subSeriesBySeries = getSubSeriesOptions(mapping);
  const seriesNames = mapping.taxonomy.series.map((s) => `${s.name} [${s.category}]`);

  const prompt = [
    'You are updating the Sleep With Me podcast catalog mapping for newly published RSS feed items.',
    'Classify each new episode into the existing canonical taxonomy whenever possible (do NOT invent slightly renamed duplicates of existing series). Only propose a brand-new series name if it is clearly a new recurring series not represented below.',
    '',
    'Rules:',
    '1. displayTitle: Provide a clean, short human title WITHOUT redundant leading episode numbers ("1493 - "), WITHOUT "(Story Only)" prefixes/suffixes, WITHOUT series names or episode numbers repeated in the title ("— Metastasnooze #61", "— Snore Trek TNG", "— Bored Game Unboxing", "— All Intros 996-999", "Super Deluxe #55", "Ep 6", "S5 E5"), and WITHOUT "From the Vault #..." / "Listener Favorite #..." / "Patreon Exclusive" boilerplate. Keep meaningful subtitles when needed so the title is never blank.',
    '2. category: Must be one of: tv-film, original-fiction, read-along, non-fiction, bonus-editions, feed-meta.',
    '3. series: Pick the matching canonical series name from the taxonomy list below.',
    '4. subSeries: Required for series that use sub-series (Star Trek -> "The Next Generation", "Discovery", "The Wrath of Khan", "Deep Space Nine", "Voyager", "The Original Series", etc.; Tale of the Tape / Theme Parks & Parades With Ray / On Location / Real Time / Posty Special Editions). Null otherwise.',
    '5. season & seasonOrder: E.g. "Season 3" with seasonOrder 3, or "Collection 9 / Series 12" with seasonOrder 9. Null if not a seasoned series.',
    '6. episodeOrder & episodeOrderEnd: Starting integer episode number within the season/book/sequential series if known (else null). If an entry covers combined episodes (e.g. "S1 E1/2", "Ep 3&4", "S2 E6-12"), set episodeOrder to the first number (e.g. 1) and episodeOrderEnd to the last number (e.g. 2); otherwise episodeOrderEnd is null. Leave both null for non-sequential anthology/format series (Trending Tuesday, All Intros, On Location, Real Time, Catalogs, Seasonal, Retrospectives, Subscriber Summer, Bonus Specials).',
    '7. episodeNumber: Leading Sleep With Me podcast number if present (e.g. "1501"), else null.',
    '8. vaultNumber: Vault number if "From the Vault #NNN" appears, else null.',
    '9. episodeType: One of main, bonus, story_exclusive, all_night (for All-Night Marathons & All-Intro compilations from the All Intro / All Nights feed), announcement (short <9min housekeeping/news/welcome tracks).',
    '10. linkedToFullId: For feed="story" items ONLY, set to the matching candidate Full/Bonus id if it is the Story-Only cut of that episode (matching topic, series, and/or episode number); otherwise null.',
    '11. remasterOfId: For "From the Vault #NNN" items in feed="full"/"bonus" ONLY, set to the matching original Full/Bonus id if that original episode exists in candidates; otherwise null.',
    '',
    `Canonical Categories & Series:\n${seriesNames.join('\n')}`,
    '',
    `Known Sub-Series:\n${JSON.stringify(subSeriesBySeries)}`,
    '',
    `Candidate Existing Full/Bonus Episodes (for linking Story-Only cuts & Vault remasters):\n${JSON.stringify(candidates)}`,
    '',
    `New Episodes to Map:\n${JSON.stringify(items)}`,
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            displayTitle: { type: Type.STRING },
            category: { type: Type.STRING },
            series: { type: Type.STRING },
            subSeries: { type: Type.STRING, nullable: true },
            season: { type: Type.STRING, nullable: true },
            seasonOrder: { type: Type.INTEGER, nullable: true },
            episodeOrder: { type: Type.INTEGER, nullable: true },
            episodeOrderEnd: { type: Type.INTEGER, nullable: true },
            episodeNumber: { type: Type.STRING, nullable: true },
            vaultNumber: { type: Type.STRING, nullable: true },
            episodeType: { type: Type.STRING },
            linkedToFullId: { type: Type.STRING, nullable: true },
            remasterOfId: { type: Type.STRING, nullable: true },
          },
          required: ['id', 'displayTitle', 'category', 'series', 'episodeType'],
        },
      },
    },
  });

  const text = (response.text ?? '[]').trim();
  const parsed = JSON.parse(text) as Array<Record<string, unknown>>;
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected response format from Gemini mapping classifier.');
  }

  const inputById = new Map(items.map((it) => [it.id, it]));
  const validCandidateIds = new Set([
    ...Object.keys(mapping.episodes),
    ...items.filter((i) => i.feed !== 'story').map((i) => i.id),
  ]);
  const now = new Date().toISOString();
  const result: Record<string, EpisodeMappingEntry> = {};

  for (const raw of parsed) {
    const id = typeof raw.id === 'string' ? raw.id : '';
    const src = inputById.get(id);
    if (!src) continue;

    const categoryRaw = typeof raw.category === 'string' ? raw.category : 'non-fiction';
    const category: SeriesCategoryId = VALID_CATEGORIES.has(categoryRaw as SeriesCategoryId)
      ? (categoryRaw as SeriesCategoryId)
      : 'non-fiction';

    const epTypeRaw = typeof raw.episodeType === 'string' ? raw.episodeType : '';
    const episodeType: EpisodeType =
      epTypeRaw === 'main' ||
      epTypeRaw === 'bonus' ||
      epTypeRaw === 'story_exclusive' ||
      epTypeRaw === 'all_night' ||
      epTypeRaw === 'announcement'
        ? epTypeRaw
        : src.feed === 'bonus'
        ? 'bonus'
        : src.feed === 'story'
        ? 'story_exclusive'
        : src.feed === 'all_night'
        ? 'all_night'
        : 'main';

    const linkedId =
      src.feed === 'story' &&
      typeof raw.linkedToFullId === 'string' &&
      validCandidateIds.has(raw.linkedToFullId)
        ? raw.linkedToFullId
        : null;

    const remasterId =
      src.feed !== 'story' &&
      typeof raw.remasterOfId === 'string' &&
      raw.remasterOfId !== id &&
      validCandidateIds.has(raw.remasterOfId)
        ? raw.remasterOfId
        : null;

    const series =
      typeof raw.series === 'string' && raw.series.trim()
        ? raw.series.trim().slice(0, 120)
        : 'Standalone Stories & Specials';

    const displayTitle =
      typeof raw.displayTitle === 'string' && raw.displayTitle.trim()
        ? raw.displayTitle.trim().slice(0, 220)
        : src.title;

    result[id] = {
      id,
      feed: src.feed,
      rawTitle: src.title,
      displayTitle,
      category,
      series,
      subSeries:
        typeof raw.subSeries === 'string' && raw.subSeries.trim()
          ? raw.subSeries.trim().slice(0, 120)
          : null,
      season:
        typeof raw.season === 'string' && raw.season.trim()
          ? raw.season.trim().slice(0, 120)
          : null,
      seasonOrder:
        typeof raw.seasonOrder === 'number' && Number.isFinite(raw.seasonOrder)
          ? raw.seasonOrder
          : null,
      episodeOrder:
        typeof raw.episodeOrder === 'number' && Number.isFinite(raw.episodeOrder)
          ? raw.episodeOrder
          : null,
      episodeOrderEnd:
        typeof raw.episodeOrderEnd === 'number' &&
        Number.isFinite(raw.episodeOrderEnd) &&
        typeof raw.episodeOrder === 'number' &&
        raw.episodeOrderEnd > raw.episodeOrder
          ? raw.episodeOrderEnd
          : null,
      episodeNumber:
        typeof raw.episodeNumber === 'string' && raw.episodeNumber.trim()
          ? raw.episodeNumber.trim().slice(0, 16)
          : null,
      vaultNumber:
        typeof raw.vaultNumber === 'string' && raw.vaultNumber.trim()
          ? raw.vaultNumber.trim().slice(0, 16)
          : null,
      episodeType,
      ...(src.feed === 'story' ? { linkedToFullId: linkedId } : {}),
      ...(remasterId ? { remasterOfId: remasterId } : {}),
      source: 'gemini',
      updatedAt: now,
    };
  }

  return result;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  const PUBLIC_FEED_URLS: Record<string, string> = {
    full: 'https://feed.sleepwithmepodcast.com/',
    story: 'https://bedtimestories.feed.sleepwithmepodcast.com/',
  };
  const PUBLIC_FEED_CACHE_TTL_MS = 10 * 60 * 1000;
  const publicFeedCache = new Map<string, { xml: string; fetchedAt: number }>();

  app.get('/api/public-feed/:kind', async (req, res) => {
    const kind = String(req.params.kind || '').toLowerCase();
    const targetUrl = PUBLIC_FEED_URLS[kind];
    if (!targetUrl) {
      res.status(404).json({ error: 'Unknown public feed.' });
      return;
    }

    const cached = publicFeedCache.get(kind);
    if (cached && Date.now() - cached.fetchedAt < PUBLIC_FEED_CACHE_TTL_MS) {
      res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(cached.xml);
      return;
    }

    try {
      const upstream = await fetch(targetUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'SleepWithMePlayer/1.0 (+https://sleepwithmepodcast.com)',
          Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
      });
      if (!upstream.ok) {
        if (cached) {
          res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
          res.send(cached.xml);
          return;
        }
        res.status(502).json({
          error: `Upstream public feed returned HTTP ${upstream.status}`,
        });
        return;
      }
      const xml = await upstream.text();
      publicFeedCache.set(kind, { xml, fetchedAt: Date.now() });
      res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(xml);
    } catch (err) {
      if (cached) {
        res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
        res.send(cached.xml);
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch public RSS feed.',
      });
    }
  });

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

      const sanitized: UnmappedFeedItem[] = [];
      for (const raw of bodyItems.slice(0, 25)) {
        if (!raw || typeof raw !== 'object') continue;
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        const feed = typeof raw.feed === 'string' ? raw.feed.trim() : '';
        const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 300) : '';
        if (!VALID_ID_RE.test(id) || !VALID_FEEDS.has(feed) || !title) continue;
        sanitized.push({
          id,
          feed: feed as 'full' | 'bonus' | 'story',
          title,
          pubDate: typeof raw.pubDate === 'string' ? raw.pubDate.slice(0, 64) : '',
          durationSec:
            typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec)
              ? Math.max(0, Math.floor(raw.durationSec))
              : 0,
          descriptionSnippet:
            typeof raw.descriptionSnippet === 'string'
              ? raw.descriptionSnippet.slice(0, 400)
              : '',
        });
      }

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

      // Process Full/Bonus items first before Story-Only items if mixed in the same batch
      missing.sort((a, b) => (a.feed === 'story' ? 1 : 0) - (b.feed === 'story' ? 1 : 0));

      const newEntries = await classifyNewEpisodesWithGemini(missing, mapping);
      const count = Object.keys(newEntries).length;

      if (count > 0) {
        const now = new Date().toISOString();
        const existingSeries = new Map(mapping.taxonomy.series.map((s) => [s.name, s]));
        for (const entry of Object.values(newEntries)) {
          mapping.episodes[entry.id] = entry;
          if (!existingSeries.has(entry.series)) {
            const added = {
              name: entry.series,
              category: entry.category,
              ...(entry.subSeries ? { subSeries: [entry.subSeries] } : {}),
            };
            mapping.taxonomy.series.push(added);
            existingSeries.set(entry.series, added);
          } else if (entry.subSeries) {
            const existing = existingSeries.get(entry.series)!;
            if (!existing.subSeries) {
              existing.subSeries = [entry.subSeries];
            } else if (!existing.subSeries.includes(entry.subSeries)) {
              existing.subSeries.push(entry.subSeries);
            }
          }
        }
        mapping.updatedAt = now;
        await writeMappingFileAtomic(mapping);
      }

      res.json({
        updatedCount: count,
        entries: newEntries,
        mappingUpdatedAt: mapping.updatedAt,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update mapping with Gemini.';
      const status =
        /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)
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
