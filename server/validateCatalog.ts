import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slugify } from '../src/lib/format.ts';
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

function isDirectEntrypoint(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === path.resolve(fileURLToPath(metaUrl));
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

    const hasValidFeed = typeof entry.feed === 'string' && VALID_FEEDS.has(entry.feed as FeedKind);
    if (!hasValidFeed) {
      errors.push(`${loc} (${entry.id}): invalid feed "${String(entry.feed)}"`);
    } else if (!entry.id.startsWith(`${entry.feed}-`)) {
      errors.push(`${loc} (${entry.id}): id prefix must match feed "${entry.feed}-"`);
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

    if (entry.season !== null && entry.season !== undefined) {
      if (typeof entry.season !== 'string' || !entry.season.trim()) {
        errors.push(`${loc} (${entry.id}): season must be a non-empty string or null`);
      }
    }
    if (entry.seasonOrder !== null && entry.seasonOrder !== undefined) {
      if (
        typeof entry.seasonOrder !== 'number' ||
        !Number.isInteger(entry.seasonOrder) ||
        entry.seasonOrder < 1
      ) {
        errors.push(
          `${loc} (${entry.id}): seasonOrder (${String(entry.seasonOrder)}) must be an integer >= 1`
        );
      }
    }
    if ((entry.season != null) !== (entry.seasonOrder != null)) {
      errors.push(`${loc} (${entry.id}): season and seasonOrder must both be set or both be null`);
    }

    const hasValidEpisodeOrder =
      typeof entry.episodeOrder === 'number' &&
      Number.isInteger(entry.episodeOrder) &&
      entry.episodeOrder >= 0;
    if (entry.episodeOrder !== null && entry.episodeOrder !== undefined && !hasValidEpisodeOrder) {
      errors.push(
        `${loc} (${entry.id}): episodeOrder (${String(entry.episodeOrder)}) must be an integer >= 0`
      );
    }

    if (entry.episodeOrderEnd !== null && entry.episodeOrderEnd !== undefined) {
      if (typeof entry.episodeOrderEnd !== 'number' || !Number.isInteger(entry.episodeOrderEnd)) {
        errors.push(
          `${loc} (${entry.id}): episodeOrderEnd (${String(entry.episodeOrderEnd)}) must be an integer`
        );
      } else if (!hasValidEpisodeOrder || entry.episodeOrder == null) {
        errors.push(
          `${loc} (${entry.id}): episodeOrderEnd (${entry.episodeOrderEnd}) requires a valid episodeOrder`
        );
      } else if (entry.episodeOrderEnd <= entry.episodeOrder) {
        errors.push(
          `${loc} (${entry.id}): episodeOrderEnd (${entry.episodeOrderEnd}) must be > episodeOrder (${entry.episodeOrder})`
        );
      }
    }

    const hasValidStoryStart =
      typeof entry.storyStartSec === 'number' &&
      Number.isFinite(entry.storyStartSec) &&
      entry.storyStartSec > 0;
    if (entry.storyStartSec !== null && entry.storyStartSec !== undefined && !hasValidStoryStart) {
      errors.push(
        `${loc} (${entry.id}): storyStartSec (${String(entry.storyStartSec)}) must be a finite number > 0`
      );
    }
    if (entry.storyEndSec !== null && entry.storyEndSec !== undefined) {
      if (typeof entry.storyEndSec !== 'number' || !Number.isFinite(entry.storyEndSec)) {
        errors.push(
          `${loc} (${entry.id}): storyEndSec (${String(entry.storyEndSec)}) must be a finite number`
        );
      } else if (!hasValidStoryStart || entry.storyStartSec == null) {
        errors.push(
          `${loc} (${entry.id}): storyEndSec (${entry.storyEndSec}) requires a valid storyStartSec > 0`
        );
      } else if (entry.storyEndSec <= entry.storyStartSec) {
        errors.push(
          `${loc} (${entry.id}): storyEndSec (${entry.storyEndSec}) must be > storyStartSec (${entry.storyStartSec})`
        );
      }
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
    if (entry.feed === 'story' && (entry.remasterOfId || entry.duplicateOfId)) {
      errors.push(`${loc} (${entry.id}): story feed entry cannot set remasterOfId or duplicateOfId`);
    }
    if (entry.remasterOfId && entry.duplicateOfId) {
      errors.push(`${loc} (${entry.id}): entry cannot set both remasterOfId and duplicateOfId`);
    }

    entries.push(entry as EpisodeMappingEntry);
  }

  return entries;
}

function detectReferenceCycles(
  merged: Map<string, EpisodeMappingEntry>,
  mode: 'duplicateOfId' | 'remasterOfId' | 'mixed',
  errors: string[]
): void {
  // 3-color DFS: 1 = visiting, 2 = done
  const state = new Map<string, 1 | 2>();

  const getNext = (
    entry: EpisodeMappingEntry
  ): { nextId: string; kind: 'duplicateOfId' | 'remasterOfId' } | null => {
    if (mode === 'duplicateOfId') {
      return entry.duplicateOfId ? { nextId: entry.duplicateOfId, kind: 'duplicateOfId' } : null;
    }
    if (mode === 'remasterOfId') {
      return entry.remasterOfId ? { nextId: entry.remasterOfId, kind: 'remasterOfId' } : null;
    }
    if (entry.duplicateOfId) return { nextId: entry.duplicateOfId, kind: 'duplicateOfId' };
    if (entry.remasterOfId) return { nextId: entry.remasterOfId, kind: 'remasterOfId' };
    return null;
  };

  for (const startId of merged.keys()) {
    if (state.get(startId) === 2) continue;

    const path: string[] = [];
    const edgeKinds: Array<'duplicateOfId' | 'remasterOfId'> = [];
    const indexInPath = new Map<string, number>();
    let cur: string | null = startId;

    while (cur) {
      const st = state.get(cur);
      if (st === 2) break;
      if (st === 1) {
        const cycleStart = indexInPath.get(cur);
        if (cycleStart !== undefined) {
          const cycleIds = path.slice(cycleStart);
          // Skip direct self-loops (length 1) since validateJsonlText already reports them
          if (cycleIds.length >= 2) {
            const cycleEdges = edgeKinds.slice(cycleStart);
            const hasMixed =
              cycleEdges.includes('duplicateOfId') && cycleEdges.includes('remasterOfId');
            if (mode !== 'mixed' || hasMixed) {
              const label = mode === 'mixed' ? 'mixed duplicateOfId/remasterOfId' : mode;
              errors.push(
                `${cycleIds[0]}: ${label} cycle detected (${[...cycleIds, cycleIds[0]].join(' -> ')})`
              );
            }
          }
        }
        break;
      }

      state.set(cur, 1);
      indexInPath.set(cur, path.length);
      path.push(cur);

      const entry = merged.get(cur);
      const step = entry ? getNext(entry) : null;
      if (!step) {
        cur = null;
      } else {
        edgeKinds.push(step.kind);
        cur = step.nextId;
      }
    }

    for (const nodeId of path) {
      state.set(nodeId, 2);
    }
  }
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

  let parsedTaxonomy: unknown = null;
  try {
    parsedTaxonomy = JSON.parse(rawTaxonomy);
  } catch (err) {
    errors.push(
      `catalog-taxonomy.json: invalid JSON (${err instanceof Error ? err.message : String(err)})`
    );
  }

  const taxonomyCategories = new Set<string>();
  const taxonomySeriesMap = new Map<
    string,
    { category: string; subSeries: Set<string> | null }
  >();

  if (parsedTaxonomy !== null) {
    if (typeof parsedTaxonomy !== 'object' || Array.isArray(parsedTaxonomy)) {
      errors.push('catalog-taxonomy.json: top-level value must be a JSON object');
    } else {
      const taxonomy = parsedTaxonomy as Partial<CatalogTaxonomyFile>;
      if (taxonomy.version !== 1) {
        errors.push(`catalog-taxonomy.json: expected version 1, got ${String(taxonomy.version)}`);
      }
      if (!taxonomy.taxonomy || typeof taxonomy.taxonomy !== 'object' || Array.isArray(taxonomy.taxonomy)) {
        errors.push('catalog-taxonomy.json: missing "taxonomy" object');
      } else {
        const categories = taxonomy.taxonomy.categories;
        if (!Array.isArray(categories) || categories.length === 0) {
          errors.push('catalog-taxonomy.json: taxonomy.categories must be a non-empty array');
        } else {
          for (const cat of categories) {
            if (!cat || typeof cat !== 'object' || Array.isArray(cat)) {
              errors.push('catalog-taxonomy.json: invalid category entry');
              continue;
            }
            if (!isSeriesCategoryId(cat.id)) {
              errors.push(`catalog-taxonomy.json: invalid category id "${String(cat.id)}"`);
            } else if (taxonomyCategories.has(cat.id)) {
              errors.push(`catalog-taxonomy.json: duplicate category id "${cat.id}"`);
            } else {
              taxonomyCategories.add(cat.id);
            }
            if (typeof cat.label !== 'string' || !cat.label.trim()) {
              errors.push(`catalog-taxonomy.json: category "${String(cat.id)}" missing non-empty label`);
            }
          }
        }

        const seriesList = taxonomy.taxonomy.series;
        if (!Array.isArray(seriesList) || seriesList.length === 0) {
          errors.push('catalog-taxonomy.json: taxonomy.series must be a non-empty array');
        } else {
          const seenSeries = new Set<string>();
          for (const s of seriesList) {
            if (!s || typeof s !== 'object' || Array.isArray(s)) {
              errors.push('catalog-taxonomy.json: invalid series entry');
              continue;
            }
            if (typeof s.name !== 'string' || !s.name.trim()) {
              errors.push('catalog-taxonomy.json: series entry missing name');
              continue;
            }
            if (!isSeriesCategoryId(s.category)) {
              errors.push(
                `catalog-taxonomy.json: series "${s.name}" has invalid category "${String(s.category)}"`
              );
            } else if (taxonomyCategories.size > 0 && !taxonomyCategories.has(s.category)) {
              errors.push(
                `catalog-taxonomy.json: series "${s.name}" references undeclared category "${s.category}"`
              );
            }
            if (seenSeries.has(s.name)) {
              errors.push(`catalog-taxonomy.json: duplicate series "${s.name}"`);
            }
            seenSeries.add(s.name);

            let subSet: Set<string> | null = null;
            if (s.subSeries !== undefined) {
              if (!Array.isArray(s.subSeries)) {
                errors.push(`catalog-taxonomy.json: series "${s.name}" subSeries must be an array`);
              } else {
                subSet = new Set<string>();
                for (const sub of s.subSeries) {
                  if (typeof sub !== 'string' || !sub.trim()) {
                    errors.push(
                      `catalog-taxonomy.json: series "${s.name}" contains empty subSeries entry`
                    );
                  } else if (subSet.has(sub)) {
                    errors.push(
                      `catalog-taxonomy.json: series "${s.name}" has duplicate subSeries "${sub}"`
                    );
                  } else {
                    subSet.add(sub);
                  }
                }
              }
            }
            taxonomySeriesMap.set(s.name, { category: s.category, subSeries: subSet });
          }
        }
      }
    }
  }

  const baseEntries = validateJsonlText(rawBase, 'catalog-episodes.jsonl', errors);
  const updateEntries = validateJsonlText(rawUpdates, 'catalog-updates.jsonl', errors);

  const merged = new Map<string, EpisodeMappingEntry>();
  for (const entry of baseEntries) merged.set(entry.id, entry);
  for (const entry of updateEntries) merged.set(entry.id, entry);

  const isStoryTarget = (target: EpisodeMappingEntry): boolean =>
    target.feed === 'story' || target.episodeType === 'story_exclusive';

  type SeasonScopeStats = {
    orderToSeasons: Map<number, Map<string, { count: number; sampleId: string }>>;
    slugToRawSeasons: Map<string, Map<string, { count: number; sampleId: string }>>;
    slugToOrders: Map<string, Set<number>>;
  };
  const seasonScopes = new Map<string, SeasonScopeStats>();

  for (const entry of merged.values()) {
    if (taxonomySeriesMap.size > 0 && typeof entry.series === 'string' && entry.series.trim()) {
      const taxSeries = taxonomySeriesMap.get(entry.series);
      if (!taxSeries) {
        errors.push(`${entry.id}: series "${entry.series}" is not declared in catalog-taxonomy.json`);
      } else {
        if (entry.category !== taxSeries.category) {
          errors.push(
            `${entry.id}: category "${entry.category}" does not match taxonomy category "${taxSeries.category}" for series "${entry.series}"`
          );
        }
        if (entry.subSeries != null) {
          if (!taxSeries.subSeries || !taxSeries.subSeries.has(entry.subSeries)) {
            errors.push(
              `${entry.id}: subSeries "${entry.subSeries}" is not declared for series "${entry.series}" in catalog-taxonomy.json`
            );
          }
        } else if (taxSeries.subSeries && taxSeries.subSeries.size > 0) {
          warnings.push(
            `${entry.id}: series "${entry.series}" declares subSeries in taxonomy, but entry has null subSeries`
          );
        }
      }
    }

    if (entry.linkedToFullId) {
      const target = merged.get(entry.linkedToFullId);
      if (!target) {
        warnings.push(`${entry.id}: linkedToFullId "${entry.linkedToFullId}" not found in catalog`);
      } else if (isStoryTarget(target)) {
        errors.push(
          `${entry.id}: linkedToFullId "${entry.linkedToFullId}" must not target a story entry`
        );
      }
    }
    if (entry.remasterOfId) {
      const target = merged.get(entry.remasterOfId);
      if (!target) {
        warnings.push(`${entry.id}: remasterOfId "${entry.remasterOfId}" not found in catalog`);
      } else if (isStoryTarget(target)) {
        errors.push(
          `${entry.id}: remasterOfId "${entry.remasterOfId}" must not target a story entry`
        );
      }
    }
    if (entry.duplicateOfId) {
      const target = merged.get(entry.duplicateOfId);
      if (!target) {
        warnings.push(`${entry.id}: duplicateOfId "${entry.duplicateOfId}" not found in catalog`);
      } else if (isStoryTarget(target)) {
        errors.push(
          `${entry.id}: duplicateOfId "${entry.duplicateOfId}" must not target a story entry`
        );
      }
    }

    if (
      typeof entry.season === 'string' &&
      entry.season.trim() &&
      typeof entry.seasonOrder === 'number' &&
      Number.isInteger(entry.seasonOrder) &&
      entry.seasonOrder >= 1
    ) {
      const scopeKey = entry.subSeries ? `${entry.series} :: ${entry.subSeries}` : entry.series;
      let stats = seasonScopes.get(scopeKey);
      if (!stats) {
        stats = {
          orderToSeasons: new Map(),
          slugToRawSeasons: new Map(),
          slugToOrders: new Map(),
        };
        seasonScopes.set(scopeKey, stats);
      }

      let orderLabels = stats.orderToSeasons.get(entry.seasonOrder);
      if (!orderLabels) {
        orderLabels = new Map();
        stats.orderToSeasons.set(entry.seasonOrder, orderLabels);
      }
      const orderInfo = orderLabels.get(entry.season);
      if (orderInfo) {
        orderInfo.count++;
      } else {
        orderLabels.set(entry.season, { count: 1, sampleId: entry.id });
      }

      const seasonSlug = slugify(entry.season);
      let slugLabels = stats.slugToRawSeasons.get(seasonSlug);
      if (!slugLabels) {
        slugLabels = new Map();
        stats.slugToRawSeasons.set(seasonSlug, slugLabels);
      }
      const slugInfo = slugLabels.get(entry.season);
      if (slugInfo) {
        slugInfo.count++;
      } else {
        slugLabels.set(entry.season, { count: 1, sampleId: entry.id });
      }

      let slugOrders = stats.slugToOrders.get(seasonSlug);
      if (!slugOrders) {
        slugOrders = new Set();
        stats.slugToOrders.set(seasonSlug, slugOrders);
      }
      slugOrders.add(entry.seasonOrder);
    }
  }

  detectReferenceCycles(merged, 'duplicateOfId', errors);
  detectReferenceCycles(merged, 'remasterOfId', errors);
  detectReferenceCycles(merged, 'mixed', errors);

  for (const [scopeKey, stats] of seasonScopes.entries()) {
    for (const [order, labelMap] of stats.orderToSeasons.entries()) {
      if (labelMap.size > 1) {
        const summary = Array.from(labelMap.entries())
          .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
          .map(([label, info]) => `"${label}" (${info.count}, e.g. ${info.sampleId})`)
          .join(' vs ');
        errors.push(
          `season consistency (${scopeKey}, seasonOrder=${order}): conflicting season labels ${summary}`
        );
      }
    }
    for (const [seasonSlug, labelMap] of stats.slugToRawSeasons.entries()) {
      if (labelMap.size > 1) {
        const summary = Array.from(labelMap.entries())
          .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
          .map(([label, info]) => `"${label}" (${info.count}, e.g. ${info.sampleId})`)
          .join(' vs ');
        errors.push(
          `season consistency (${scopeKey}, slug="${seasonSlug}"): inconsistent season casing/spacing ${summary}`
        );
      }
    }
    for (const [seasonSlug, orderSet] of stats.slugToOrders.entries()) {
      if (orderSet.size > 1) {
        const orders = Array.from(orderSet).sort((a, b) => a - b).join(', ');
        errors.push(
          `season consistency (${scopeKey}, slug="${seasonSlug}"): season maps to multiple seasonOrder values (${orders})`
        );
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

if (isDirectEntrypoint(import.meta.url)) {
  main().catch((err) => {
    console.error('[validate-catalog] Fatal error:', err);
    process.exit(1);
  });
}
