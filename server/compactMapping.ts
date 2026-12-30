import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCatalogMapping,
  compactEpisodeEntries,
  parseEpisodeJsonl,
  serializeEpisodeJsonl,
  type CatalogTaxonomyFile,
} from './mappingFormat.ts';
import {
  BASE_EPISODES_PATH,
  invalidateMappingHttpCache,
  TAXONOMY_PATH,
  UPDATES_EPISODES_PATH,
} from './mappingStore.ts';

export interface CompactMappingOptions {
  taxonomyPath?: string;
  baseEpisodesPath?: string;
  updatesEpisodesPath?: string;
  writeFileAtomicFn?: (targetPath: string, content: string) => Promise<void>;
}

export interface CompactMappingResult {
  compactedUpdates: number;
  totalEpisodes: number;
  updatedAt: string;
}

function isDirectEntrypoint(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === path.resolve(fileURLToPath(metaUrl));
}

export async function writeFileAtomic(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${base}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  try {
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export async function compactCatalogMapping(
  options: CompactMappingOptions = {}
): Promise<CompactMappingResult> {
  const taxonomyPath = options.taxonomyPath ?? TAXONOMY_PATH;
  const baseEpisodesPath = options.baseEpisodesPath ?? BASE_EPISODES_PATH;
  const updatesEpisodesPath = options.updatesEpisodesPath ?? UPDATES_EPISODES_PATH;
  const atomicWrite = options.writeFileAtomicFn ?? writeFileAtomic;

  const [rawTaxonomy, rawBase, rawUpdates] = await Promise.all([
    fs.readFile(taxonomyPath, 'utf8'),
    fs.readFile(baseEpisodesPath, 'utf8'),
    fs.readFile(updatesEpisodesPath, 'utf8').catch((err) => {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return '';
      throw err;
    }),
  ]);

  const seed = JSON.parse(rawTaxonomy) as CatalogTaxonomyFile;
  const baseEntries = parseEpisodeJsonl(rawBase, {
    strict: true,
    sourceLabel: path.basename(baseEpisodesPath),
  });
  const updateEntries = parseEpisodeJsonl(rawUpdates, {
    strict: true,
    sourceLabel: path.basename(updatesEpisodesPath),
  });

  if (updateEntries.length === 0) {
    console.log('Nothing to compact: data/catalog-updates.jsonl is already empty.');
    return {
      compactedUpdates: 0,
      totalEpisodes: baseEntries.length,
      updatedAt: seed.updatedAt,
    };
  }

  const compactedEntries = compactEpisodeEntries(baseEntries, updateEntries);
  const merged = buildCatalogMapping(seed, compactedEntries, []);

  const nextSeed: CatalogTaxonomyFile = {
    version: merged.version,
    updatedAt: merged.updatedAt,
    taxonomy: merged.taxonomy,
  };

  // Sequential atomic commit: base episodes first, then taxonomy, then truncate updates.
  // If step 1 or 2 fails, catalog-updates.jsonl remains intact so re-running is lossless and idempotent.
  await atomicWrite(baseEpisodesPath, serializeEpisodeJsonl(compactedEntries));
  await atomicWrite(taxonomyPath, `${JSON.stringify(nextSeed, null, 2)}\n`);
  await atomicWrite(updatesEpisodesPath, '');

  invalidateMappingHttpCache();

  console.log(
    `Compacted ${updateEntries.length} update line(s) into ${path.basename(baseEpisodesPath)} (${compactedEntries.length} total episodes).`
  );

  return {
    compactedUpdates: updateEntries.length,
    totalEpisodes: compactedEntries.length,
    updatedAt: nextSeed.updatedAt,
  };
}

if (isDirectEntrypoint(import.meta.url)) {
  compactCatalogMapping().catch((err) => {
    console.error('Failed to compact catalog mapping:', err);
    process.exit(1);
  });
}
