import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  isSeriesCategoryId,
  type CatalogMappingFile,
  type EpisodeMappingEntry,
  type EpisodeType,
  type SeriesCategoryId,
  type UnmappedFeedItem,
} from '../src/types/podcast.ts';

const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

interface CandidateContext {
  id: string;
  feed: string;
  rawTitle: string;
  series: string;
  episodeNumber: string | null;
}

function buildRecentCandidatesContext(
  mapping: CatalogMappingFile,
  incomingItems: UnmappedFeedItem[]
): CandidateContext[] {
  const allEntries = Object.values(mapping.episodes);
  const fullEntries = allEntries.filter((e) => e.feed === 'full' || e.feed === 'bonus');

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
          },
          required: ['id', 'displayTitle', 'category', 'series', 'episodeType'],
        },
      },
    },
  });

  const text = (response.text ?? '[]').trim();
  const parsed: unknown = JSON.parse(text);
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

  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id : '';
    const src = inputById.get(id);
    if (!src) continue;

    const categoryRaw = typeof raw.category === 'string' ? raw.category : 'non-fiction';
    const category: SeriesCategoryId = isSeriesCategoryId(categoryRaw)
      ? categoryRaw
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
