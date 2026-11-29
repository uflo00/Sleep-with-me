import fs from 'node:fs/promises';
import {
  buildCatalogMapping,
  compactEpisodeEntries,
  parseEpisodeJsonl,
  serializeEpisodeJsonl,
  type CatalogTaxonomyFile,
} from './mappingFormat.ts';
import {
  BASE_EPISODES_PATH,
  TAXONOMY_PATH,
  UPDATES_EPISODES_PATH,
} from './mappingStore.ts';

async function compactCatalogMapping(): Promise<void> {
  const [rawTaxonomy, rawBase, rawUpdates] = await Promise.all([
    fs.readFile(TAXONOMY_PATH, 'utf8'),
    fs.readFile(BASE_EPISODES_PATH, 'utf8'),
    fs.readFile(UPDATES_EPISODES_PATH, 'utf8').catch(() => ''),
  ]);

  const seed = JSON.parse(rawTaxonomy) as CatalogTaxonomyFile;
  const baseEntries = parseEpisodeJsonl(rawBase);
  const updateEntries = parseEpisodeJsonl(rawUpdates);

  if (updateEntries.length === 0) {
    console.log('Nothing to compact: data/catalog-updates.jsonl is already empty.');
    return;
  }

  const compactedEntries = compactEpisodeEntries(baseEntries, updateEntries);
  const merged = buildCatalogMapping(seed, compactedEntries, []);

  const nextSeed: CatalogTaxonomyFile = {
    version: merged.version,
    updatedAt: merged.updatedAt,
    taxonomy: merged.taxonomy,
  };

  await Promise.all([
    fs.writeFile(TAXONOMY_PATH, `${JSON.stringify(nextSeed, null, 2)}\n`, 'utf8'),
    fs.writeFile(BASE_EPISODES_PATH, serializeEpisodeJsonl(compactedEntries), 'utf8'),
    fs.writeFile(UPDATES_EPISODES_PATH, '', 'utf8'),
  ]);

  console.log(
    `Compacted ${updateEntries.length} update line(s) into data/catalog-episodes.jsonl (${compactedEntries.length} total episodes).`
  );
}

compactCatalogMapping().catch((err) => {
  console.error('Failed to compact catalog mapping:', err);
  process.exit(1);
});
