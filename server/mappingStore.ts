import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  CatalogMappingFile,
  EpisodeMappingEntry,
  FeedKind,
  UnmappedFeedItem,
} from '../src/types/podcast.ts';
import {
  buildCompressedPayload,
  type CompressedPayload,
} from './httpCompression.ts';
import {
  fetchRemoteUpdatesJsonl,
  getGitHubMappingSyncConfig,
  type GitHubMappingSyncConfig,
} from './githubMappingSync.ts';
import {
  appendEpisodeJsonlText,
  buildCatalogMapping,
  parseEpisodeJsonl,
  type CatalogTaxonomyFile,
} from './mappingFormat.ts';

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
export const TAXONOMY_PATH = path.resolve(DATA_DIR, 'catalog-taxonomy.json');
export const BASE_EPISODES_PATH = path.resolve(DATA_DIR, 'catalog-episodes.jsonl');
export const UPDATES_EPISODES_PATH = path.resolve(DATA_DIR, 'catalog-updates.jsonl');

const VALID_FEEDS = new Set<FeedKind>(['full', 'bonus', 'story', 'all_night']);
const VALID_ID_RE = /^(full|bonus|story|all_night)-[A-Za-z0-9_.:/-]{1,120}$/;
const MAX_ITEMS_PER_REQUEST = 25;
const REMOTE_SYNC_TTL_MS = 5 * 60 * 1000;
const REMOTE_SYNC_FAILURE_BACKOFF_MS = 60_000;

interface BaseCache {
  signature: string;
  seed: CatalogTaxonomyFile;
  baseEntries: EpisodeMappingEntry[];
  baseIds: Set<string>;
}

export interface MappingHttpPayloads {
  mappingPayload: CompressedPayload;
  metaPayload: CompressedPayload;
  updatedAt: string;
  episodeCount: number;
}

interface HttpPayloadCache {
  signature: string;
  payloads: MappingHttpPayloads;
}

export interface MappingStoreOptions {
  dataDir?: string;
  remoteSyncTtlMs?: number;
  remoteSyncFailureBackoffMs?: number;
  fetchRemoteUpdates?: (config: GitHubMappingSyncConfig) => Promise<string | null>;
  getSyncConfig?: () => GitHubMappingSyncConfig;
  now?: () => number;
}

export interface MappingStore {
  invalidateMappingHttpCache: () => void;
  readMappingFile: () => Promise<CatalogMappingFile>;
  getCachedMappingHttpPayloads: () => Promise<MappingHttpPayloads>;
  mergeMappingEntriesAtomic: (
    newEntries: Record<string, EpisodeMappingEntry>
  ) => Promise<{ updatedCount: number; mappingUpdatedAt: string }>;
}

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

async function readTextIfExists(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return '';
    throw err;
  }
}

async function getFileSignature(filePath: string): Promise<string> {
  try {
    const stat = await fs.stat(filePath);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return 'missing';
    throw err;
  }
}

export function createMappingStore(options: MappingStoreOptions = {}): MappingStore {
  const dataDir = options.dataDir ?? DATA_DIR;
  const taxonomyPath = path.resolve(dataDir, 'catalog-taxonomy.json');
  const baseEpisodesPath = path.resolve(dataDir, 'catalog-episodes.jsonl');
  const updatesEpisodesPath = path.resolve(dataDir, 'catalog-updates.jsonl');
  const legacyMappingPath = path.resolve(dataDir, 'catalog-mapping.json');

  const remoteSyncTtlMs = options.remoteSyncTtlMs ?? REMOTE_SYNC_TTL_MS;
  const remoteSyncFailureBackoffMs =
    options.remoteSyncFailureBackoffMs ?? REMOTE_SYNC_FAILURE_BACKOFF_MS;
  const fetchRemoteUpdates = options.fetchRemoteUpdates ?? fetchRemoteUpdatesJsonl;
  const getSyncConfig = options.getSyncConfig ?? getGitHubMappingSyncConfig;
  const now = options.now ?? (() => Date.now());

  let mutationChain: Promise<void> = Promise.resolve();
  let remoteSyncInFlight: Promise<void> | null = null;
  let nextRemoteSyncAt = 0;

  let baseCache: BaseCache | null = null;
  let httpPayloadCache: HttpPayloadCache | null = null;
  let httpPayloadBuildInFlight: Promise<MappingHttpPayloads> | null = null;

  function invalidateMappingHttpCache(): void {
    httpPayloadCache = null;
  }

  async function getBaseFilesSignature(): Promise<string> {
    const [taxSig, baseSig] = await Promise.all([
      getFileSignature(taxonomyPath),
      getFileSignature(baseEpisodesPath),
    ]);
    if (taxSig === 'missing' || baseSig === 'missing') {
      const legacySig = await getFileSignature(legacyMappingPath);
      return `${taxSig}|${baseSig}|${legacySig}`;
    }
    return `${taxSig}|${baseSig}`;
  }

  async function loadBaseCatalog(): Promise<BaseCache> {
    const signature = await getBaseFilesSignature();
    if (baseCache && baseCache.signature === signature) {
      return baseCache;
    }

    try {
      const [rawTaxonomy, rawBaseJsonl] = await Promise.all([
        fs.readFile(taxonomyPath, 'utf8'),
        fs.readFile(baseEpisodesPath, 'utf8'),
      ]);
      const seed = JSON.parse(rawTaxonomy) as CatalogTaxonomyFile;
      const baseEntries = parseEpisodeJsonl(rawBaseJsonl);
      const baseIds = new Set(baseEntries.map((e) => e.id));
      baseCache = { signature, seed, baseEntries, baseIds };
      return baseCache;
    } catch (err) {
      // Graceful fallback if only a legacy catalog-mapping.json exists
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        const legacyRaw = await fs.readFile(legacyMappingPath, 'utf8');
        const legacy = JSON.parse(legacyRaw) as CatalogMappingFile;
        const seed: CatalogTaxonomyFile = {
          version: legacy.version,
          updatedAt: legacy.updatedAt,
          taxonomy: legacy.taxonomy,
        };
        const baseEntries = Object.values(legacy.episodes);
        const baseIds = new Set(baseEntries.map((e) => e.id));
        baseCache = { signature, seed, baseEntries, baseIds };
        return baseCache;
      }
      throw err;
    }
  }

  async function writeUpdatesAtomic(content: string): Promise<void> {
    await fs.mkdir(dataDir, { recursive: true });
    const tmp = path.resolve(
      dataDir,
      `catalog-updates.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp.jsonl`
    );
    try {
      await fs.writeFile(tmp, content, 'utf8');
      await fs.rename(tmp, updatesEpisodesPath);
    } catch (err) {
      await fs.unlink(tmp).catch(() => {});
      throw err;
    }
    invalidateMappingHttpCache();
  }

  async function ensureRemoteUpdatesSynced(): Promise<void> {
    const syncConfig = getSyncConfig();
    if (!syncConfig.readEnabled) return;

    if (now() < nextRemoteSyncAt) return;

    if (!remoteSyncInFlight) {
      remoteSyncInFlight = (async () => {
        try {
          let remoteText: string | null = null;
          try {
            remoteText = await fetchRemoteUpdates(syncConfig);
          } catch {
            remoteText = null;
          }

          if (remoteText === null) {
            nextRemoteSyncAt = now() + remoteSyncFailureBackoffMs;
            return;
          }
          nextRemoteSyncAt = now() + remoteSyncTtlMs;

          const remoteEntries = parseEpisodeJsonl(remoteText);
          if (remoteEntries.length === 0) return;

          // Serialize merging any remote lines into the local append-only file
          const mergeOp = async () => {
            const { baseIds } = await loadBaseCatalog();
            const localText = await readTextIfExists(updatesEpisodesPath);
            const { nextText, addedEntries } = appendEpisodeJsonlText(
              localText,
              remoteEntries,
              baseIds
            );
            if (addedEntries.length > 0) {
              await writeUpdatesAtomic(nextText);
            }
          };
          const queued = mutationChain.then(mergeOp, mergeOp);
          mutationChain = queued.then(
            () => undefined,
            () => undefined
          );
          await queued;
        } finally {
          remoteSyncInFlight = null;
        }
      })();
    }

    await remoteSyncInFlight;
  }

  async function readMappingFile(): Promise<CatalogMappingFile> {
    await ensureRemoteUpdatesSynced();
    const [{ seed, baseEntries }, localUpdatesText] = await Promise.all([
      loadBaseCatalog(),
      readTextIfExists(updatesEpisodesPath),
    ]);
    const updateEntries = parseEpisodeJsonl(localUpdatesText);
    return buildCatalogMapping(seed, baseEntries, updateEntries);
  }

  async function getCachedMappingHttpPayloads(): Promise<MappingHttpPayloads> {
    const syncConfig = getSyncConfig();
    const isImmutableProd = process.env.NODE_ENV === 'production' && !syncConfig.readEnabled;

    if (isImmutableProd && httpPayloadCache) {
      return httpPayloadCache.payloads;
    }

    if (syncConfig.readEnabled) {
      await ensureRemoteUpdatesSynced();
    }

    const signature = isImmutableProd
      ? 'prod-immutable'
      : `${await getBaseFilesSignature()}||${await getFileSignature(updatesEpisodesPath)}`;
    if (httpPayloadCache && httpPayloadCache.signature === signature) {
      return httpPayloadCache.payloads;
    }

    if (!httpPayloadBuildInFlight) {
      httpPayloadBuildInFlight = (async () => {
        try {
          const [{ seed, baseEntries }, localUpdatesText] = await Promise.all([
            loadBaseCatalog(),
            readTextIfExists(updatesEpisodesPath),
          ]);
          const updateEntries = parseEpisodeJsonl(localUpdatesText);
          const mapping = buildCatalogMapping(seed, baseEntries, updateEntries);
          const episodeCount = Object.keys(mapping.episodes).length;
          const mappingPayload = buildCompressedPayload(JSON.stringify(mapping));
          const metaPayload = buildCompressedPayload(
            JSON.stringify({
              updatedAt: mapping.updatedAt,
              episodeCount,
            })
          );
          const payloads: MappingHttpPayloads = {
            mappingPayload,
            metaPayload,
            updatedAt: mapping.updatedAt,
            episodeCount,
          };
          httpPayloadCache = { signature, payloads };
          return payloads;
        } finally {
          httpPayloadBuildInFlight = null;
        }
      })();
    }

    return httpPayloadBuildInFlight;
  }

  function mergeMappingEntriesAtomic(
    newEntries: Record<string, EpisodeMappingEntry>
  ): Promise<{ updatedCount: number; mappingUpdatedAt: string }> {
    const run = async () => {
      const { seed, baseEntries, baseIds } = await loadBaseCatalog();
      const incomingList = Object.values(newEntries);
      const localUpdatesText = await readTextIfExists(updatesEpisodesPath);

      if (incomingList.length === 0) {
        const current = buildCatalogMapping(seed, baseEntries, parseEpisodeJsonl(localUpdatesText));
        return {
          updatedCount: 0,
          mappingUpdatedAt: current.updatedAt,
        };
      }

      const { nextText, addedEntries } = appendEpisodeJsonlText(
        localUpdatesText,
        incomingList,
        baseIds
      );
      if (addedEntries.length === 0) {
        const current = buildCatalogMapping(seed, baseEntries, parseEpisodeJsonl(localUpdatesText));
        return {
          updatedCount: 0,
          mappingUpdatedAt: current.updatedAt,
        };
      }

      await writeUpdatesAtomic(nextText);

      const finalMapping = buildCatalogMapping(seed, baseEntries, parseEpisodeJsonl(nextText));

      return {
        updatedCount: addedEntries.length,
        mappingUpdatedAt: finalMapping.updatedAt,
      };
    };

    const resultPromise = mutationChain.then(run, run);
    mutationChain = resultPromise.then(
      () => undefined,
      () => undefined
    );
    return resultPromise;
  }

  return {
    invalidateMappingHttpCache,
    readMappingFile,
    getCachedMappingHttpPayloads,
    mergeMappingEntriesAtomic,
  };
}

const defaultStore = createMappingStore();

export function invalidateMappingHttpCache(): void {
  defaultStore.invalidateMappingHttpCache();
}

export function readMappingFile(): Promise<CatalogMappingFile> {
  return defaultStore.readMappingFile();
}

/**
 * Returns pre-serialized and pre-gzipped HTTP payloads for `/api/mapping` and
 * `/api/mapping/meta`. In production (with remote GitHub sync disabled), the baked-in
 * JSONL files are immutable per container revision, so this hits memory with zero disk
 * I/O, JSON serialization, or gzip CPU after startup.
 */
export function getCachedMappingHttpPayloads(): Promise<MappingHttpPayloads> {
  return defaultStore.getCachedMappingHttpPayloads();
}

/**
 * Appends newly classified episodes to the append-only `data/catalog-updates.jsonl` log
 * (serialized to prevent concurrent write races). Used by the scheduled GitHub Action
 * (`npm run sync-mapping`).
 */
export function mergeMappingEntriesAtomic(
  newEntries: Record<string, EpisodeMappingEntry>
): Promise<{ updatedCount: number; mappingUpdatedAt: string }> {
  return defaultStore.mergeMappingEntriesAtomic(newEntries);
}
