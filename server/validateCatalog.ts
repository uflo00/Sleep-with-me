import fs from 'node:fs/promises';
import path from 'node:path';
import {
  isSeriesCategoryId,
  type EpisodeMappingEntry,
  type FeedKind,
} from '../src/types/podcast.ts';
import type { CatalogTaxonomyFile } from './mappingFormat.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const TAXONOMY_FILE = path.join(DATA_DIR, 'catalog-taxonomy.json');
const BASE_FILE = path.join(DATA_DIR, 'catalog-episodes.jsonl');
const UPDATES_FILE = path.join(DATA_DIR, 'catalog-updates.jsonl');

const VALID_FEEDS = new Set<FeedKind>(['full', 'bonus', 'story', 'all_night']);
const VALID_EPISODE_TYPES = new Set([
  'main',
  'bonus',
  'story_exclusive',
  'all_night',
  'announcement',
]);

export interface CatalogValidationReport {
  errors: string[];
  warnings: string[];
  baseCount: number;
  updatesCount: number;
  uniqueEpisodeCount: number;
}

function validateJsonlText(
  rawText: string,
  fileLabel: string,
  errors: string[]
): EpisodeMappingEntry[] {
  const entries: EpisodeMappingEntry[] = [];
  const seenIds = new Set<string>();
  const lines = rawText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const loc = `${fileLabel}:${i + 1}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (err) {
      errors.push(`${loc}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      errors.push(`${loc}: entry must be a JSON object`);
      continue;
    }

    const entry = parsed as Partial<EpisodeMappingEntry>;
    if (typeof entry.id !== 'string' || !entry.id.trim()) {
      errors.push(`${loc}: missing non-empty string "id"`);
      continue;
    }
    if (seenIds.has(entry.id)) {
      errors.push(`${loc}: duplicate id "${entry.id}" within ${fileLabel}`);
    }
    seenIds.add(entry.id);

    if (typeof entry.feed !== 'string' || !VALID_FEEDS.has(entry.feed as FeedKind)) {
      errors.push(`${loc} (${entry.id}): invalid feed "${String(entry.feed)}"`);
    }
    if (typeof entry.rawTitle !== 'string' || !entry.rawTitle.trim()) {
      errors.push(`${loc} (${entry.id}): missing non-empty "rawTitle"`);
    }
    if (typeof entry.displayTitle !== 'string' || !entry.displayTitle.trim()) {
      errors.push(`${loc} (${entry.id}): missing non-empty "displayTitle"`);
    }
    if (typeof entry.category !== 'string' || !isSeriesCategoryId(entry.category)) {
      errors.push(`${loc} (${entry.id}): invalid category "${String(entry.category)}"`);
    }
    if (typeof entry.series !== 'string' || !entry.series.trim()) {
      errors.push(`${loc} (${entry.id}): missing non-empty "series"`);
    }
    if (typeof entry.episodeType !== 'string' || !VALID_EPISODE_TYPES.has(entry.episodeType)) {
      errors.push(`${loc} (${entry.id}): invalid episodeType "${String(entry.episodeType)}"`);
    }
    if (entry.linkedToFullId === entry.id) {
      errors.push(`${loc} (${entry.id}): self-referential linkedToFullId`);
    }
    if (entry.remasterOfId === entry.id) {
      errors.push(`${loc} (${entry.id}): self-referential remasterOfId`);
    }
    if (entry.duplicateOfId === entry.id) {
      errors.push(`${loc} (${entry.id}): self-referential duplicateOfId`);
    }
    if (
      typeof entry.episodeOrder === 'number' &&
      typeof entry.episodeOrderEnd === 'number' &&
      entry.episodeOrderEnd <= entry.episodeOrder
    ) {
      errors.push(
        `${loc} (${entry.id}): episodeOrderEnd (${entry.episodeOrderEnd}) must be > episodeOrder (${entry.episodeOrder})`
      );
    }

    entries.push(entry as EpisodeMappingEntry);
  }

  return entries;
}

export async function validateCatalogFiles(dataDir = DATA_DIR): Promise<CatalogValidationReport> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const taxonomyPath = path.join(dataDir, path.basename(TAXONOMY_FILE));
  const basePath = path.join(dataDir, path.basename(BASE_FILE));
  const updatesPath = path.join(dataDir, path.basename(UPDATES_FILE));

  const [rawTaxonomy, rawBase, rawUpdates] = await Promise.all([
    fs.readFile(taxonomyPath, 'utf8'),
    fs.readFile(basePath, 'utf8'),
    fs.readFile(updatesPath, 'utf8').catch((err) => {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return '';
      throw err;
    }),
  ]);

  let taxonomy: CatalogTaxonomyFile | null = null;
  try {
    taxonomy = JSON.parse(rawTaxonomy) as CatalogTaxonomyFile;
  } catch (err) {
    errors.push(`catalog-taxonomy.json: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
  }

  if (taxonomy) {
    if (taxonomy.version !== 1) {
      errors.push(`catalog-taxonomy.json: expected version 1, got ${String(taxonomy.version)}`);
    }
    const seenSeries = new Set<string>();
    for (const cat of taxonomy.taxonomy?.categories ?? []) {
      if (!isSeriesCategoryId(cat.id)) {
        errors.push(`catalog-taxonomy.json: invalid category id "${cat.id}"`);
      }
    }
    for (const s of taxonomy.taxonomy?.series ?? []) {
      if (!s.name?.trim()) {
        errors.push('catalog-taxonomy.json: series entry missing name');
      }
      if (!isSeriesCategoryId(s.category)) {
        errors.push(`catalog-taxonomy.json: series "${s.name}" has invalid category "${s.category}"`);
      }
      if (seenSeries.has(s.name)) {
        errors.push(`catalog-taxonomy.json: duplicate series "${s.name}"`);
      }
      seenSeries.add(s.name);
    }
  }

  const baseEntries = validateJsonlText(rawBase, 'catalog-episodes.jsonl', errors);
  const updateEntries = validateJsonlText(rawUpdates, 'catalog-updates.jsonl', errors);

  const merged = new Map<string, EpisodeMappingEntry>();
  for (const entry of baseEntries) merged.set(entry.id, entry);
  for (const entry of updateEntries) merged.set(entry.id, entry);

  for (const entry of merged.values()) {
    if (entry.linkedToFullId && !merged.has(entry.linkedToFullId)) {
      warnings.push(`${entry.id}: linkedToFullId "${entry.linkedToFullId}" not found in catalog`);
    }
    if (entry.remasterOfId && !merged.has(entry.remasterOfId)) {
      warnings.push(`${entry.id}: remasterOfId "${entry.remasterOfId}" not found in catalog`);
    }
    if (entry.duplicateOfId) {
      const target = merged.get(entry.duplicateOfId);
      if (!target) {
        warnings.push(`${entry.id}: duplicateOfId "${entry.duplicateOfId}" not found in catalog`);
      } else if (target.duplicateOfId === entry.id) {
        errors.push(`${entry.id}: mutual duplicateOfId 2-cycle with "${target.id}"`);
      }
    }
  }

  return {
    errors,
    warnings,
    baseCount: baseEntries.length,
    updatesCount: updateEntries.length,
    uniqueEpisodeCount: merged.size,
  };
}

async function main(): Promise<void> {
  const report = await validateCatalogFiles();
  if (report.warnings.length > 0) {
    console.warn(`[validate-catalog] ${report.warnings.length} warning(s):`);
    for (const w of report.warnings.slice(0, 20)) console.warn(`  - ${w}`);
  }
  if (report.errors.length > 0) {
    console.error(`[validate-catalog] FAILED with ${report.errors.length} error(s):`);
    for (const e of report.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(
    `[validate-catalog] OK: ${report.uniqueEpisodeCount} unique episodes (${report.baseCount} base, ${report.updatesCount} updates).`
  );
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isEntrypoint) {
  main().catch((err) => {
    console.error('[validate-catalog] Fatal error:', err);
    process.exit(1);
  });
}
