import {
  isSeriesCategoryId,
  type CatalogMappingFile,
  type EpisodeMappingEntry,
  type EpisodeType,
  type FeedKind,
} from '../src/types/podcast.ts';

export type CatalogTaxonomy = CatalogMappingFile['taxonomy'];

export interface CatalogTaxonomyFile {
  version: number;
  updatedAt: string;
  taxonomy: CatalogTaxonomy;
}

export interface ParseEpisodeJsonlOptions {
  /** Throw on the first malformed JSON or schema-invalid line instead of skipping. Default: false. */
  strict?: boolean;
  /** Optional source filename/label for diagnostic warnings/errors. */
  sourceLabel?: string;
  /** Optional callback invoked for each malformed or schema-invalid line (1-based lineNumber). */
  onInvalidLine?: (info: { lineNumber: number; reason: string; rawLine: string }) => void;
}

const VALID_FEEDS = new Set<FeedKind>(['full', 'bonus', 'story', 'all_night']);
const VALID_EPISODE_TYPES = new Set<EpisodeType>([
  'main',
  'bonus',
  'story_exclusive',
  'all_night',
  'announcement',
]);

export function isValidEpisodeMappingEntry(value: unknown): value is EpisodeMappingEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Partial<EpisodeMappingEntry>;
  return (
    typeof obj.id === 'string' &&
    obj.id.trim().length > 0 &&
    typeof obj.feed === 'string' &&
    VALID_FEEDS.has(obj.feed as FeedKind) &&
    typeof obj.rawTitle === 'string' &&
    obj.rawTitle.trim().length > 0 &&
    typeof obj.displayTitle === 'string' &&
    obj.displayTitle.trim().length > 0 &&
    typeof obj.category === 'string' &&
    isSeriesCategoryId(obj.category) &&
    typeof obj.series === 'string' &&
    obj.series.trim().length > 0 &&
    typeof obj.episodeType === 'string' &&
    VALID_EPISODE_TYPES.has(obj.episodeType as EpisodeType)
  );
}

/**
 * Parses newline-delimited JSON (`.jsonl`) episode mapping lines.
 * By default skips malformed or schema-invalid lines with a diagnostic warning;
 * pass `{ strict: true }` or `{ onInvalidLine }` for custom handling.
 */
export function parseEpisodeJsonl(
  text: string,
  options?: ParseEpisodeJsonlOptions
): EpisodeMappingEntry[] {
  if (!text) return [];
  const entries: EpisodeMappingEntry[] = [];
  const lines = text.split(/\r?\n/);
  const prefix = options?.sourceLabel ? `${options.sourceLabel}:` : 'line ';

  const reportInvalid = (lineNumber: number, reason: string, rawLine: string) => {
    if (options?.strict) {
      throw new Error(`Corrupt episode JSONL at ${prefix}${lineNumber}: ${reason}`);
    }
    if (options?.onInvalidLine) {
      options.onInvalidLine({ lineNumber, reason, rawLine });
    } else {
      console.warn(`[mappingFormat] Skipping corrupt JSONL at ${prefix}${lineNumber}: ${reason}`);
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const lineNumber = i + 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (err) {
      const reason = `invalid JSON (${err instanceof Error ? err.message : String(err)})`;
      reportInvalid(lineNumber, reason, line);
      continue;
    }
    if (isValidEpisodeMappingEntry(parsed)) {
      entries.push(parsed);
    } else {
      reportInvalid(lineNumber, 'invalid episode mapping entry', line);
    }
  }
  return entries;
}

/**
 * Serializes episode mapping entries as newline-delimited JSON (one compact object per line).
 */
export function serializeEpisodeJsonl(entries: readonly EpisodeMappingEntry[]): string {
  if (entries.length === 0) return '';
  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`;
}

/**
 * Appends only unseen episode entries onto an existing JSONL log while preserving
 * existing lines verbatim (for minimal 1-line-per-episode diffs).
 */
export function appendEpisodeJsonlText(
  existingText: string,
  newEntries: readonly EpisodeMappingEntry[],
  alreadyKnownIds?: ReadonlySet<string>
): { nextText: string; addedEntries: EpisodeMappingEntry[] } {
  const existingEntries = parseEpisodeJsonl(existingText);
  const seen = new Set<string>(alreadyKnownIds ? Array.from(alreadyKnownIds) : []);
  for (const entry of existingEntries) {
    seen.add(entry.id);
  }

  const addedEntries: EpisodeMappingEntry[] = [];
  for (const entry of newEntries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    addedEntries.push(entry);
  }

  if (addedEntries.length === 0) {
    return { nextText: existingText, addedEntries: [] };
  }

  const normalizedExisting =
    existingText.length === 0
      ? ''
      : existingText.endsWith('\n')
        ? existingText
        : `${existingText}\n`;

  return {
    nextText: `${normalizedExisting}${serializeEpisodeJsonl(addedEntries)}`,
    addedEntries,
  };
}

/**
 * Merges base and update JSONL entry lists into a deduplicated entry list (last entry per id wins).
 */
export function compactEpisodeEntries(
  baseEntries: readonly EpisodeMappingEntry[],
  updateEntries: readonly EpisodeMappingEntry[]
): EpisodeMappingEntry[] {
  const map = new Map<string, EpisodeMappingEntry>();
  for (const entry of baseEntries) {
    map.set(entry.id, entry);
  }
  for (const entry of updateEntries) {
    map.set(entry.id, entry);
  }
  return Array.from(map.values());
}

/**
 * Assembles the runtime `CatalogMappingFile` API payload from the taxonomy seed file,
 * base JSONL episodes, and append-only updates JSONL.
 * Automatically folds any newly introduced series/subSeries into `taxonomy.series`
 * and derives `updatedAt` from the newest timestamp across all entries.
 */
export function buildCatalogMapping(
  seed: CatalogTaxonomyFile,
  baseEntries: readonly EpisodeMappingEntry[],
  updateEntries: readonly EpisodeMappingEntry[]
): CatalogMappingFile {
  const episodes: Record<string, EpisodeMappingEntry> = {};
  const taxonomy: CatalogTaxonomy = {
    categories: seed.taxonomy.categories.map((c) => ({ ...c })),
    series: seed.taxonomy.series.map((s) => ({
      ...s,
      ...(s.subSeries ? { subSeries: [...s.subSeries] } : {}),
    })),
  };

  const existingSeries = new Map(taxonomy.series.map((s) => [s.name, s]));
  let latestUpdatedAt = seed.updatedAt || '';

  const applyEntry = (entry: EpisodeMappingEntry) => {
    episodes[entry.id] = entry;

    if (typeof entry.updatedAt === 'string' && entry.updatedAt > latestUpdatedAt) {
      latestUpdatedAt = entry.updatedAt;
    }

    const existing = existingSeries.get(entry.series);
    if (!existing) {
      const added = {
        name: entry.series,
        category: entry.category,
        ...(entry.subSeries ? { subSeries: [entry.subSeries] } : {}),
      };
      taxonomy.series.push(added);
      existingSeries.set(entry.series, added);
    } else if (entry.subSeries) {
      if (!existing.subSeries) {
        existing.subSeries = [entry.subSeries];
      } else if (!existing.subSeries.includes(entry.subSeries)) {
        existing.subSeries.push(entry.subSeries);
      }
    }
  };

  for (const entry of baseEntries) applyEntry(entry);
  for (const entry of updateEntries) applyEntry(entry);

  return {
    version: seed.version || 1,
    updatedAt: latestUpdatedAt || new Date(0).toISOString(),
    taxonomy,
    episodes,
  };
}
