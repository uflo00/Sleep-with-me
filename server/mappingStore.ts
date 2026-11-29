import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  CatalogMappingFile,
  EpisodeMappingEntry,
  FeedKind,
  UnmappedFeedItem,
} from '../src/types/podcast.ts';

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const MAPPING_PATH = path.resolve(DATA_DIR, 'catalog-mapping.json');

const VALID_FEEDS = new Set<FeedKind>(['full', 'bonus', 'story', 'all_night']);
const VALID_ID_RE = /^(full|bonus|story|all_night)-[A-Za-z0-9_.:/-]{1,120}$/;
const MAX_ITEMS_PER_REQUEST = 25;

let mutationChain: Promise<void> = Promise.resolve();

export function isValidFeedKind(value: string): value is FeedKind {
  return VALID_FEEDS.has(value as FeedKind);
}

export function sanitizeUnmappedItems(bodyItems: unknown[]): UnmappedFeedItem[] {
  const sanitized: UnmappedFeedItem[] = [];
  for (const raw of bodyItems.slice(0, MAX_ITEMS_PER_REQUEST)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const feed = typeof item.feed === 'string' ? item.feed.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 300) : '';
    if (!VALID_ID_RE.test(id) || !isValidFeedKind(feed) || !title) continue;
    sanitized.push({
      id,
      feed,
      title,
      pubDate: typeof item.pubDate === 'string' ? item.pubDate.slice(0, 64) : '',
      durationSec:
        typeof item.durationSec === 'number' && Number.isFinite(item.durationSec)
          ? Math.max(0, Math.floor(item.durationSec))
          : 0,
      descriptionSnippet:
        typeof item.descriptionSnippet === 'string'
          ? item.descriptionSnippet.slice(0, 400)
          : '',
    });
  }
  return sanitized;
}

export async function readMappingFile(): Promise<CatalogMappingFile> {
  const raw = await fs.readFile(MAPPING_PATH, 'utf8');
  return JSON.parse(raw) as CatalogMappingFile;
}

async function writeMappingFileAtomic(next: CatalogMappingFile): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = path.resolve(
    DATA_DIR,
    `catalog-mapping.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp.json`
  );
  await fs.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
  await fs.rename(tmp, MAPPING_PATH);
}

/**
 * Serializes mapping read-modify-write operations so concurrent `/api/mapping/update`
 * requests cannot overwrite each other's newly classified episodes.
 */
export function mergeMappingEntriesAtomic(
  newEntries: Record<string, EpisodeMappingEntry>
): Promise<{ updatedCount: number; mappingUpdatedAt: string }> {
  const run = async () => {
    const mapping = await readMappingFile();
    const entriesList = Object.values(newEntries);
    if (entriesList.length === 0) {
      return { updatedCount: 0, mappingUpdatedAt: mapping.updatedAt };
    }

    const now = new Date().toISOString();
    const existingSeries = new Map(mapping.taxonomy.series.map((s) => [s.name, s]));
    let addedCount = 0;

    for (const entry of entriesList) {
      if (mapping.episodes[entry.id]) continue;
      mapping.episodes[entry.id] = entry;
      addedCount++;

      const existing = existingSeries.get(entry.series);
      if (!existing) {
        const added = {
          name: entry.series,
          category: entry.category,
          ...(entry.subSeries ? { subSeries: [entry.subSeries] } : {}),
        };
        mapping.taxonomy.series.push(added);
        existingSeries.set(entry.series, added);
      } else if (entry.subSeries) {
        if (!existing.subSeries) {
          existing.subSeries = [entry.subSeries];
        } else if (!existing.subSeries.includes(entry.subSeries)) {
          existing.subSeries.push(entry.subSeries);
        }
      }
    }

    if (addedCount > 0) {
      mapping.updatedAt = now;
      await writeMappingFileAtomic(mapping);
    }

    return { updatedCount: addedCount, mappingUpdatedAt: mapping.updatedAt };
  };

  const resultPromise = mutationChain.then(run, run);
  mutationChain = resultPromise.then(
    () => undefined,
    () => undefined
  );
  return resultPromise;
}
