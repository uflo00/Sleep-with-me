import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  isSeriesCategoryId,
  type CatalogMappingFile,
  type EpisodeMappingEntry,
  type EpisodeType,
  type SeriesCategoryId,
  type UnmappedFeedItem,
} from '../src/types/podcast.ts';
import {
  extractLeadingEpisodeNumber,
  extractVaultNumber,
  hasConflictingTitleTokens,
  isStoryOnlyTitle,
  jaccardSimilarity,
  normalizeExact,
  primaryTitleSegment,
  stripStoryPrefix,
  tokenize,
} from '../src/lib/catalog/titleNormalization.ts';

const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const MS_PER_DAY = 86_400_000;
const MAX_DUPE_CANDIDATES_PER_ITEM = 8;

interface CandidateContext {
  id: string;
  feed: string;
  rawTitle: string;
  displayTitle: string;
  series: string;
  episodeNumber: string | null;
}

export interface PossibleDuplicateCandidate {
  id: string;
  feed: string;
  rawTitle: string;
  displayTitle: string;
  series: string;
  episodeNumber: string | null;
  pubDate?: string;
  durationSec?: number;
  reasons: string[];
  score: number;
}

function yearlessPrimarySegment(title: string): string {
  const cleaned = stripStoryPrefix(title)
    .replace(/^(\d{3,4}[a-z]?)\s*(?:[-–—:|]\s*|\s+)/i, '')
    .replace(/\b(19[5-9]\d|20[0-3]\d)\b/g, ' ');
  const firstPipe = cleaned.split('|')[0] || cleaned;
  return firstPipe
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Wide-net deterministic regex/heuristic detector that flags possible duplicate candidates
 * (across the entire historical mapping + current incoming batch) for Gemini to adjudicate.
 * Intentionally optimizes for high recall — it never auto-deletes anything.
 */
export function findPossibleDuplicateCandidates(
  item: UnmappedFeedItem,
  mapping: CatalogMappingFile,
  batchPeers: readonly UnmappedFeedItem[] = []
): PossibleDuplicateCandidate[] {
  if (item.feed === 'story') return [];

  const itemExact = normalizeExact(item.title);
  const itemEpNum = extractLeadingEpisodeNumber(item.title);
  const itemVault = extractVaultNumber(item.title);
  const itemPrim = primaryTitleSegment(item.title);
  const itemYearlessPrim = yearlessPrimarySegment(item.title);
  const itemTokens = tokenize(stripStoryPrefix(item.title));
  const itemTs = Date.parse(item.pubDate) || 0;

  const candidates: PossibleDuplicateCandidate[] = [];

  const evaluateCandidate = (cand: {
    id: string;
    feed: string;
    rawTitle: string;
    displayTitle: string;
    series: string;
    episodeNumber: string | null;
    vaultNumber: string | null;
    pubDate?: string;
    durationSec?: number;
    isSameBatch?: boolean;
  }) => {
    if (cand.id === item.id || cand.feed === 'story') return;

    const reasons: string[] = [];
    let score = 0;

    const candExact = normalizeExact(cand.rawTitle);
    const candEpNum = cand.episodeNumber ?? extractLeadingEpisodeNumber(cand.rawTitle);
    const candVault = cand.vaultNumber ?? extractVaultNumber(cand.rawTitle);
    const candPrim = primaryTitleSegment(cand.rawTitle);
    const candYearlessPrim = yearlessPrimarySegment(cand.rawTitle);
    const candTokens = tokenize(stripStoryPrefix(cand.rawTitle));
    const candTs = cand.pubDate ? Date.parse(cand.pubDate) || 0 : 0;

    if (itemExact && itemExact === candExact) {
      reasons.push('exact_title');
      score += 15;
    }
    if (itemEpNum && candEpNum && itemEpNum === candEpNum) {
      reasons.push('same_episode_number');
      score += 12;
    }
    if (itemVault && (candVault === itemVault || candEpNum === itemVault)) {
      reasons.push('same_vault_number');
      score += 10;
    }
    if (itemPrim.length >= 6 && itemPrim === candPrim) {
      reasons.push('same_primary_segment');
      score += 10;
    } else if (itemYearlessPrim.length >= 6 && itemYearlessPrim === candYearlessPrim) {
      reasons.push('same_base_title_different_year');
      score += 7;
    }

    const tokenSim = jaccardSimilarity(itemTokens, candTokens);
    if (tokenSim >= 0.45) {
      reasons.push(`title_overlap_${Math.round(tokenSim * 100)}pct`);
      score += Math.round(tokenSim * 10);
    }

    if (
      itemTs > 0 &&
      candTs > 0 &&
      item.feed !== cand.feed &&
      Math.abs(itemTs - candTs) <= 3 * MS_PER_DAY
    ) {
      reasons.push('published_within_3_days_other_feed');
      score += 4;
    }

    if (score === 0) return;

    if (cand.isSameBatch) {
      reasons.push('same_incoming_batch');
    }
    if (hasConflictingTitleTokens(item.title, cand.rawTitle)) {
      reasons.push('warning_conflicting_year_or_part');
    }

    candidates.push({
      id: cand.id,
      feed: cand.feed,
      rawTitle: cand.rawTitle,
      displayTitle: cand.displayTitle,
      series: cand.series,
      episodeNumber: candEpNum,
      ...(cand.pubDate ? { pubDate: cand.pubDate } : {}),
      ...(cand.durationSec ? { durationSec: cand.durationSec } : {}),
      reasons,
      score,
    });
  };

  for (const entry of Object.values(mapping.episodes)) {
    evaluateCandidate({
      id: entry.id,
      feed: entry.feed,
      rawTitle: entry.rawTitle,
      displayTitle: entry.displayTitle,
      series: entry.series,
      episodeNumber: entry.episodeNumber,
      vaultNumber: entry.vaultNumber,
    });
  }

  for (const peer of batchPeers) {
    if (peer.id === item.id || peer.feed === 'story') continue;
    evaluateCandidate({
      id: peer.id,
      feed: peer.feed,
      rawTitle: peer.title,
      displayTitle: peer.title,
      series: '(incoming batch)',
      episodeNumber: extractLeadingEpisodeNumber(peer.title),
      vaultNumber: extractVaultNumber(peer.title),
      pubDate: peer.pubDate,
      durationSec: peer.durationSec,
      isSameBatch: true,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return candidates.slice(0, MAX_DUPE_CANDIDATES_PER_ITEM);
}

function parseUpdatedAtMs(updatedAt?: string): number {
  if (typeof updatedAt !== 'string' || !updatedAt.trim()) return 0;
  const ts = Date.parse(updatedAt);
  return Number.isFinite(ts) ? ts : 0;
}

export function buildRecentCandidatesContext(
  mapping: CatalogMappingFile,
  incomingItems: UnmappedFeedItem[]
): CandidateContext[] {
  const allEntries = Object.values(mapping.episodes);
  const fullEntries = allEntries.filter(
    (e) =>
      (e.feed === 'full' || e.feed === 'bonus') &&
      e.episodeType !== 'story_exclusive' &&
      !isStoryOnlyTitle(e.rawTitle)
  );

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

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      parseUpdatedAtMs(b.entry.updatedAt) - parseUpdatedAtMs(a.entry.updatedAt)
  );
  const picked = new Map<string, EpisodeMappingEntry>();
  for (const { entry } of scored.slice(0, 60)) {
    picked.set(entry.id, entry);
  }
  // Always include the newest 40 Full/Bonus entries sorted by updatedAt descending
  const newestFullEntries = [...fullEntries].sort(
    (a, b) => parseUpdatedAtMs(b.updatedAt) - parseUpdatedAtMs(a.updatedAt)
  );
  for (const entry of newestFullEntries.slice(0, 40)) {
    if (picked.size >= 90) break;
    if (!picked.has(entry.id)) picked.set(entry.id, entry);
  }

  return Array.from(picked.values()).map((e) => ({
    id: e.id,
    feed: e.feed,
    rawTitle: e.rawTitle,
    displayTitle: e.displayTitle,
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

function buildCanonicalSeasonLookup(mapping: CatalogMappingFile): {
  bySeries: Record<string, string[]>;
  byScopeOrder: Map<string, string>;
} {
  const orderedCounts = new Map<string, Map<number, Map<string, number>>>();
  const unorderedByScope = new Map<string, Set<string>>();

  for (const entry of Object.values(mapping.episodes)) {
    const season = typeof entry.season === 'string' ? entry.season.trim() : '';
    if (!season) continue;
    const scopeKey = entry.subSeries ? `${entry.series} :: ${entry.subSeries}` : entry.series;
    if (
      typeof entry.seasonOrder === 'number' &&
      Number.isInteger(entry.seasonOrder) &&
      entry.seasonOrder >= 1
    ) {
      let byOrder = orderedCounts.get(scopeKey);
      if (!byOrder) {
        byOrder = new Map();
        orderedCounts.set(scopeKey, byOrder);
      }
      let labelCounts = byOrder.get(entry.seasonOrder);
      if (!labelCounts) {
        labelCounts = new Map();
        byOrder.set(entry.seasonOrder, labelCounts);
      }
      labelCounts.set(season, (labelCounts.get(season) ?? 0) + 1);
    } else {
      let set = unorderedByScope.get(scopeKey);
      if (!set) {
        set = new Set();
        unorderedByScope.set(scopeKey, set);
      }
      set.add(season);
    }
  }

  const allScopes = Array.from(
    new Set([...orderedCounts.keys(), ...unorderedByScope.keys()])
  ).sort((a, b) => a.localeCompare(b));

  const bySeries: Record<string, string[]> = {};
  const byScopeOrder = new Map<string, string>();

  for (const scopeKey of allScopes) {
    const labels: string[] = [];
    const seen = new Set<string>();
    const byOrder = orderedCounts.get(scopeKey);
    if (byOrder) {
      const sortedOrders = Array.from(byOrder.keys()).sort((a, b) => a - b);
      for (const order of sortedOrders) {
        const labelCounts = byOrder.get(order)!;
        const bestLabel = Array.from(labelCounts.entries()).sort(
          (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
        )[0][0];
        byScopeOrder.set(`${scopeKey}::${order}`, bestLabel);
        if (!seen.has(bestLabel)) {
          seen.add(bestLabel);
          labels.push(bestLabel);
        }
      }
    }
    const unordered = unorderedByScope.get(scopeKey);
    if (unordered) {
      for (const label of Array.from(unordered).sort((a, b) => a.localeCompare(b))) {
        if (!seen.has(label)) {
          seen.add(label);
          labels.push(label);
        }
      }
    }
    if (labels.length > 0) {
      bySeries[scopeKey] = labels;
    }
  }

  return { bySeries, byScopeOrder };
}

export function getCanonicalSeasonsBySeries(
  mapping: CatalogMappingFile
): Record<string, string[]> {
  return buildCanonicalSeasonLookup(mapping).bySeries;
}

export async function classifyNewEpisodesWithGemini(
  items: UnmappedFeedItem[],
  mapping: CatalogMappingFile
): Promise<Record<string, EpisodeMappingEntry>> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in your environment to automatically classify new episodes.'
    );
  }

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const ai = new GoogleGenAI({ apiKey });

  const candidates = buildRecentCandidatesContext(mapping, items);
  const subSeriesBySeries = getSubSeriesOptions(mapping);
  const canonicalSeasonsBySeries = getCanonicalSeasonsBySeries(mapping);
  const seriesNames = mapping.taxonomy.series.map((s) => `${s.name} [${s.category}]`);

  const enrichedItems = items.map((item) => {
    const possibleDuplicateCandidates = findPossibleDuplicateCandidates(item, mapping, items);
    return possibleDuplicateCandidates.length > 0
      ? {
          ...item,
          possibleDuplicateCandidates: possibleDuplicateCandidates.map(
            ({ score: _score, ...rest }) => rest
          ),
        }
      : item;
  });

  const prompt = [
    'You are updating the Sleep With Me podcast catalog mapping for newly published RSS feed items.',
    'Classify each new episode into the existing canonical taxonomy whenever possible (do NOT invent slightly renamed duplicates of existing series). Only propose a brand-new series name if it is clearly a new recurring series not represented below.',
    '',
    'Rules:',
    '1. displayTitle: Provide a clean, short human title WITHOUT redundant leading episode numbers ("1493 - "), WITHOUT "(Story Only)" prefixes/suffixes, WITHOUT series names or episode numbers repeated in the title ("— Metastasnooze #61", "— Snore Trek TNG", "— Bored Game Unboxing", "— All Intros 996-999", "Super Deluxe #55", "Ep 6", "S5 E5"), and WITHOUT "From the Vault #..." / "Listener Favorite #..." / "Patreon Exclusive" boilerplate. Keep meaningful subtitles and distinguishing years (e.g. "1988 Disney Parade", "1991 Disney Parade") so the title is never blank or ambiguous.',
    '2. category: Must be one of: tv-film, original-fiction, read-along, non-fiction, bonus-editions, feed-meta.',
    '3. series: Pick the matching canonical series name from the taxonomy list below.',
    '4. subSeries: Required for series that use sub-series (Star Trek -> "The Next Generation", "Discovery", "The Wrath of Khan", "Deep Space Nine", "Voyager", "The Original Series", etc.; Tale of the Tape / Theme Parks & Parades With Ray / On Location / Real Time / Posty Special Editions). Null otherwise.',
    '5. season & seasonOrder: Reuse the EXACT canonical season label from "Known Canonical Seasons by Series" below whenever the episode belongs to an existing season (e.g. "Season 2: The Stan Chronicles" with seasonOrder 2, "Collection 9 / Series 12" with seasonOrder 9, "Series 3" with seasonOrder 3). Do NOT shorten canonical season labels. Set both season and seasonOrder to null if not a seasoned series.',
    '6. episodeOrder & episodeOrderEnd: Starting integer episode number within the season/book/sequential series if known (else null). If an entry covers combined episodes (e.g. "S1 E1/2", "Ep 3&4", "S2 E6-12"), set episodeOrder to the first number (e.g. 1) and episodeOrderEnd to the last number (e.g. 2); otherwise episodeOrderEnd is null. Leave both null for non-sequential anthology/format series (Trending Tuesday, All Intros, On Location, Real Time, Catalogs, Seasonal, Retrospectives, Subscriber Summer, Bonus Specials).',
    '7. episodeNumber: Leading Sleep With Me podcast number if present (e.g. "1501"), else null. Do NOT treat calendar years like "1988" or "1992" as episodeNumber.',
    '8. vaultNumber: Vault number if "From the Vault #NNN" appears, else null.',
    '9. episodeType: One of main, bonus, story_exclusive, all_night (for All-Night Marathons & All-Intro compilations from the All Intro / All Nights feed), announcement (short <9min housekeeping/news/welcome tracks).',
    '10. linkedToFullId: For feed="story" items, OR for misfiled "(Story Only)" items appearing inside feed="full"/"bonus", set to the matching candidate Full/Bonus id if it is the Story-Only cut of that episode (matching topic, series, and/or episode number); otherwise null.',
    '11. remasterOfId: For "From the Vault #NNN" items in feed="full"/"bonus" ONLY, set to the matching original Full/Bonus id if that original episode exists in candidates; otherwise null.',
    '12. duplicateOfId: For feed="full"/"bonus"/"all_night" items ONLY (NOT feed="story", NOT misfiled "(Story Only)" items, and NOT Vault remasters which use remasterOfId). Review each item\'s possibleDuplicateCandidates carefully along with its title, pubDate, duration, and descriptionSnippet. Set duplicateOfId to the canonical existing or same-batch Full/Bonus id ONLY when it is genuinely the SAME episode republished across feeds (e.g. cross-feed Audio News, SWM+ Sneak Peek re-release of a prior Bonus episode, or an exact duplicate upload). Prefer the Main Feed ("full-...") id as canonical over Bonus ("bonus-..."). Set duplicateOfId to null whenever it is a DISTINCT episode (e.g. different year such as 1988 vs 1991 vs 1992 Disney Parade, different part/installment, or a different story even if it shares an intro or series).',
    '',
    `Canonical Categories & Series:\n${seriesNames.join('\n')}`,
    '',
    `Known Sub-Series:\n${JSON.stringify(subSeriesBySeries)}`,
    '',
    `Known Canonical Seasons by Series (reuse exact existing labels):\n${JSON.stringify(canonicalSeasonsBySeries)}`,
    '',
    `Candidate Existing Full/Bonus Episodes (for linking Story-Only cuts, Vault remasters & duplicates):\n${JSON.stringify(candidates)}`,
    '',
    `New Episodes to Map (with regex/heuristic possibleDuplicateCandidates flagged for review):\n${JSON.stringify(enrichedItems)}`,
  ].join('\n');

  const response = await ai.models.generateContent({
    model,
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
            duplicateOfId: { type: Type.STRING, nullable: true },
          },
          required: ['id', 'displayTitle', 'category', 'series', 'episodeType'],
        },
      },
    },
  });

  const text = (response.text ?? '[]').trim();
  const parsed: unknown = JSON.parse(text);
  return parseClassifierResponse(parsed, items, mapping);
}

function compareCanonicalEntry(a: EpisodeMappingEntry, b: EpisodeMappingEntry): number {
  if (a.feed === 'full' && b.feed !== 'full') return -1;
  if (b.feed === 'full' && a.feed !== 'full') return 1;
  return a.id.localeCompare(b.id);
}

function breakReferenceCycles(
  result: Record<string, EpisodeMappingEntry>,
  existingEpisodes: Record<string, EpisodeMappingEntry>,
  mode: 'duplicateOfId' | 'remasterOfId' | 'combined'
): void {
  const getEntry = (id: string): EpisodeMappingEntry | undefined =>
    Object.hasOwn(result, id) ? result[id] : existingEpisodes[id];

  const getNext = (entry: EpisodeMappingEntry): string | null => {
    if (mode === 'duplicateOfId') return entry.duplicateOfId ?? null;
    if (mode === 'remasterOfId') return entry.remasterOfId ?? null;
    return entry.duplicateOfId ?? entry.remasterOfId ?? null;
  };

  const clearEdge = (entry: EpisodeMappingEntry): void => {
    if (mode === 'duplicateOfId') {
      entry.duplicateOfId = null;
    } else if (mode === 'remasterOfId') {
      delete entry.remasterOfId;
    } else if (entry.duplicateOfId) {
      entry.duplicateOfId = null;
    } else if (entry.remasterOfId) {
      delete entry.remasterOfId;
    }
  };

  // 3-color traversal: 1 = visiting (on current stack), 2 = done
  const state = new Map<string, 1 | 2>();

  for (const startId of Object.keys(result)) {
    if (state.get(startId) === 2) continue;

    const path: string[] = [];
    const indexInPath = new Map<string, number>();
    let cur: string | null = startId;

    while (cur) {
      const st = state.get(cur);
      if (st === 2) break;
      if (st === 1) {
        const cycleStart = indexInPath.get(cur);
        if (cycleStart !== undefined) {
          const cycleIds = path.slice(cycleStart);
          const mutableInCycle = cycleIds.filter((cid) => Object.hasOwn(result, cid));
          if (mutableInCycle.length > 0) {
            mutableInCycle.sort((a, b) => compareCanonicalEntry(result[a], result[b]));
            clearEdge(result[mutableInCycle[0]]);
          }
        }
        break;
      }

      state.set(cur, 1);
      indexInPath.set(cur, path.length);
      path.push(cur);

      const entry = getEntry(cur);
      cur = entry ? getNext(entry) : null;
    }

    for (const nodeId of path) {
      state.set(nodeId, 2);
    }
  }
}

/**
 * Validates and sanitizes raw structured classifier output into canonical
 * EpisodeMappingEntry records and breaks any reference cycles across the batch
 * and existing catalog mapping.
 */
export function parseClassifierResponse(
  parsed: unknown,
  items: UnmappedFeedItem[],
  mapping: CatalogMappingFile,
  source: EpisodeMappingEntry['source'] = 'gemini'
): Record<string, EpisodeMappingEntry> {
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected response format from episode mapping classifier.');
  }

  const inputById = new Map(items.map((it) => [it.id, it]));
  const canonicalSeasonByScopeOrder = buildCanonicalSeasonLookup(mapping).byScopeOrder;
  const taxonomyCategoryBySeries = new Map<string, SeriesCategoryId>();
  for (const s of mapping.taxonomy.series) {
    if (typeof s.name === 'string' && s.name.trim() && isSeriesCategoryId(s.category)) {
      taxonomyCategoryBySeries.set(s.name, s.category);
    }
  }
  const validCandidateIds = new Set([
    ...Object.values(mapping.episodes)
      .filter(
        (e) =>
          e.feed !== 'story' &&
          !e.id.startsWith('story-') &&
          e.episodeType !== 'story_exclusive' &&
          !isStoryOnlyTitle(e.rawTitle)
      )
      .map((e) => e.id),
    ...items
      .filter(
        (i) => i.feed !== 'story' && !i.id.startsWith('story-') && !isStoryOnlyTitle(i.title)
      )
      .map((i) => i.id),
  ]);
  const now = new Date().toISOString();
  const result: Record<string, EpisodeMappingEntry> = {};

  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id : '';
    const src = inputById.get(id);
    if (!src) continue;

    const series =
      typeof raw.series === 'string' && raw.series.trim()
        ? raw.series.trim().slice(0, 120)
        : 'Standalone Stories & Specials';

    const categoryRaw = typeof raw.category === 'string' ? raw.category : 'non-fiction';
    const fallbackCategory: SeriesCategoryId = isSeriesCategoryId(categoryRaw)
      ? categoryRaw
      : 'non-fiction';
    const category: SeriesCategoryId = taxonomyCategoryBySeries.get(series) ?? fallbackCategory;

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

    const isStoryItem = src.feed === 'story' || isStoryOnlyTitle(src.title);
    const linkedId =
      isStoryItem &&
      typeof raw.linkedToFullId === 'string' &&
      raw.linkedToFullId !== id &&
      validCandidateIds.has(raw.linkedToFullId)
        ? raw.linkedToFullId
        : null;

    const remasterId =
      !isStoryItem &&
      typeof raw.remasterOfId === 'string' &&
      raw.remasterOfId !== id &&
      validCandidateIds.has(raw.remasterOfId)
        ? raw.remasterOfId
        : null;

    const duplicateId =
      !isStoryItem &&
      !remasterId &&
      typeof raw.duplicateOfId === 'string' &&
      raw.duplicateOfId !== id &&
      validCandidateIds.has(raw.duplicateOfId)
        ? raw.duplicateOfId
        : null;

    const displayTitle =
      typeof raw.displayTitle === 'string' && raw.displayTitle.trim()
        ? raw.displayTitle.trim().slice(0, 220)
        : src.title;

    const subSeries =
      typeof raw.subSeries === 'string' && raw.subSeries.trim()
        ? raw.subSeries.trim().slice(0, 120)
        : null;
    const rawSeason =
      typeof raw.season === 'string' && raw.season.trim()
        ? raw.season.trim().slice(0, 120)
        : null;
    const seasonOrder =
      rawSeason !== null &&
      typeof raw.seasonOrder === 'number' &&
      Number.isInteger(raw.seasonOrder) &&
      raw.seasonOrder >= 1
        ? raw.seasonOrder
        : null;
    // Enforce two-way (season, seasonOrder) pairing and reuse canonical season labels when known
    const scopeKey = subSeries ? `${series} :: ${subSeries}` : series;
    const season =
      rawSeason !== null && seasonOrder !== null
        ? (canonicalSeasonByScopeOrder.get(`${scopeKey}::${seasonOrder}`) ?? rawSeason)
        : null;
    const episodeOrder =
      typeof raw.episodeOrder === 'number' &&
      Number.isInteger(raw.episodeOrder) &&
      raw.episodeOrder >= 0
        ? raw.episodeOrder
        : null;
    const episodeOrderEnd =
      episodeOrder !== null &&
      typeof raw.episodeOrderEnd === 'number' &&
      Number.isInteger(raw.episodeOrderEnd) &&
      raw.episodeOrderEnd > episodeOrder
        ? raw.episodeOrderEnd
        : null;

    result[id] = {
      id,
      feed: src.feed,
      rawTitle: src.title,
      displayTitle,
      category,
      series,
      subSeries,
      season,
      seasonOrder,
      episodeOrder,
      episodeOrderEnd,
      episodeNumber:
        typeof raw.episodeNumber === 'string' && raw.episodeNumber.trim()
          ? raw.episodeNumber.trim().slice(0, 16)
          : null,
      vaultNumber:
        typeof raw.vaultNumber === 'string' && raw.vaultNumber.trim()
          ? raw.vaultNumber.trim().slice(0, 16)
          : null,
      episodeType,
      ...(isStoryItem ? { linkedToFullId: linkedId } : {}),
      ...(remasterId ? { remasterOfId: remasterId } : {}),
      ...(!isStoryItem && !remasterId ? { duplicateOfId: duplicateId } : {}),
      source,
      updatedAt: now,
    };
  }

  // Block same-batch links targeting story_exclusive items or input items omitted from parsed output
  const batchStoryExclusiveIds = new Set(
    Object.values(result)
      .filter((entry) => entry.episodeType === 'story_exclusive')
      .map((entry) => entry.id)
  );
  const isValidReferenceTarget = (refId: string): boolean =>
    (Object.hasOwn(mapping.episodes, refId) || Object.hasOwn(result, refId)) &&
    !batchStoryExclusiveIds.has(refId);

  for (const entry of Object.values(result)) {
    if (entry.linkedToFullId && !isValidReferenceTarget(entry.linkedToFullId)) {
      entry.linkedToFullId = null;
    }
    if (entry.remasterOfId && !isValidReferenceTarget(entry.remasterOfId)) {
      delete entry.remasterOfId;
    }
    if (entry.duplicateOfId && !isValidReferenceTarget(entry.duplicateOfId)) {
      entry.duplicateOfId = null;
    }
  }

  // Break any duplicateOfId, remasterOfId, or mixed reference cycles across batch + existing mapping
  breakReferenceCycles(result, mapping.episodes, 'duplicateOfId');
  breakReferenceCycles(result, mapping.episodes, 'remasterOfId');
  breakReferenceCycles(result, mapping.episodes, 'combined');

  return result;
}
