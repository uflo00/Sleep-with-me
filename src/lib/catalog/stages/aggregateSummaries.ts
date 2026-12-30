import type {
  CatalogMappingFile,
  SeasonSummary,
  SeriesCategoryId,
  SeriesCategorySummary,
  SeriesSummary,
  SubSeriesSummary,
  UnifiedEpisode,
} from '../../../types/podcast';
import { slugify } from '../../format';
import { isGenericArtworkUrl, resolveSeriesArtwork } from '../../seriesArtwork';
import { CATEGORY_META, subSeriesOrderFor } from '../taxonomy';

export function aggregateCatalogSummaries(
  finalEpisodes: UnifiedEpisode[],
  channelArtworks: string[],
  mapping?: CatalogMappingFile | null
): { series: SeriesSummary[]; categories: SeriesCategorySummary[] } {
  const liveArtworkBySeries = new Map<string, string>();
  const liveArtworkBySubSeries = new Map<string, string>();

  for (const ep of finalEpisodes) {
    const rawArt = ep.artworkUrl;
    if (rawArt && !isGenericArtworkUrl(rawArt, channelArtworks)) {
      const sSlug = slugify(ep.series);
      if (!liveArtworkBySeries.has(sSlug)) liveArtworkBySeries.set(sSlug, rawArt);
      if (ep.subSeries) {
        const subKey = `${sSlug}::${slugify(ep.subSeries)}`;
        if (!liveArtworkBySubSeries.has(subKey)) liveArtworkBySubSeries.set(subKey, rawArt);
      }
    }
  }

  const rawArtworkByEpisodeId = new Map<string, string>();
  for (const ep of finalEpisodes) {
    if (ep.artworkUrl) rawArtworkByEpisodeId.set(ep.id, ep.artworkUrl);
  }

  for (const ep of finalEpisodes) {
    const sSlug = slugify(ep.series);
    const subKey = ep.subSeries ? `${sSlug}::${slugify(ep.subSeries)}` : null;
    const rawArt = rawArtworkByEpisodeId.get(ep.id) ?? ep.artworkUrl;
    const liveSeriesArt =
      rawArt && !isGenericArtworkUrl(rawArt, channelArtworks)
        ? rawArt
        : (subKey ? liveArtworkBySubSeries.get(subKey) : undefined) ||
          liveArtworkBySeries.get(sSlug) ||
          rawArt;
    ep.artworkUrl = resolveSeriesArtwork(
      ep.series,
      ep.subSeries,
      liveSeriesArt,
      rawArt || ep.fallbackArtwork,
      channelArtworks
    );
  }

  const taxonomySeriesBySlug = new Map<string, { name: string; category: SeriesCategoryId }>();
  for (const ts of mapping?.taxonomy?.series ?? []) {
    if (Object.hasOwn(CATEGORY_META, ts.category)) {
      const tSlug = slugify(ts.name);
      if (!taxonomySeriesBySlug.has(tSlug)) {
        taxonomySeriesBySlug.set(tSlug, { name: ts.name, category: ts.category });
      }
    }
  }

  const seriesMap = new Map<
    string,
    SeriesSummary & {
      _subMap: Map<string, SubSeriesSummary & { _seasonMap: Map<string, SeasonSummary> }>;
      _seasonMap: Map<string, SeasonSummary>;
    }
  >();

  const updateSeasonMap = (map: Map<string, SeasonSummary>, ep: UnifiedEpisode) => {
    if (!ep.season) return;
    const sSlug = slugify(ep.season);
    const existing = map.get(sSlug);
    if (!existing) {
      map.set(sSlug, {
        name: ep.season,
        slug: sSlug,
        order: ep.seasonOrder ?? 99,
        count: 1,
        withStoryCutCount: ep.storyCut ? 1 : 0,
        latestTimestamp: ep.timestamp,
        sampleArtwork: ep.artworkUrl,
      });
    } else {
      ep.season = existing.name;
      existing.count++;
      if (ep.storyCut) existing.withStoryCutCount++;
      if (ep.timestamp > existing.latestTimestamp) existing.latestTimestamp = ep.timestamp;
      if (ep.seasonOrder !== null && ep.seasonOrder < existing.order) {
        existing.order = ep.seasonOrder;
      }
    }
  };

  for (const ep of finalEpisodes) {
    const slug = slugify(ep.series);
    const rawArt = rawArtworkByEpisodeId.get(ep.id);
    let entry = seriesMap.get(slug);
    if (!entry) {
      const canonical = taxonomySeriesBySlug.get(slug);
      const entryName = canonical?.name ?? ep.series;
      const entryCategory = canonical?.category ?? ep.category;
      const entryCategoryLabel = CATEGORY_META[entryCategory]?.label ?? ep.categoryLabel;
      ep.series = entryName;
      ep.category = entryCategory;
      ep.categoryLabel = entryCategoryLabel;
      entry = {
        name: entryName,
        slug,
        category: entryCategory,
        categoryLabel: entryCategoryLabel,
        count: 1,
        withStoryCutCount: ep.storyCut ? 1 : 0,
        latestTimestamp: ep.timestamp,
        types: [ep.episodeType],
        sampleArtwork: resolveSeriesArtwork(
          entryName,
          null,
          liveArtworkBySeries.get(slug),
          rawArt || ep.fallbackArtwork,
          channelArtworks
        ),
        subSeries: [],
        seasons: [],
        _subMap: new Map(),
        _seasonMap: new Map(),
      };
      seriesMap.set(slug, entry);
    } else {
      ep.series = entry.name;
      ep.category = entry.category;
      ep.categoryLabel = entry.categoryLabel;
      entry.count++;
      if (ep.storyCut) entry.withStoryCutCount++;
      if (ep.timestamp > entry.latestTimestamp) entry.latestTimestamp = ep.timestamp;
      if (!entry.types.includes(ep.episodeType)) entry.types.push(ep.episodeType);
    }

    if (ep.subSeries) {
      const subSlug = slugify(ep.subSeries);
      let subEntry = entry._subMap.get(subSlug);
      if (!subEntry) {
        subEntry = {
          name: ep.subSeries,
          slug: subSlug,
          order: subSeriesOrderFor(ep.series, ep.subSeries, mapping?.taxonomy?.series),
          count: 1,
          withStoryCutCount: ep.storyCut ? 1 : 0,
          latestTimestamp: ep.timestamp,
          sampleArtwork: resolveSeriesArtwork(
            ep.series,
            ep.subSeries,
            liveArtworkBySubSeries.get(`${slug}::${subSlug}`) ?? liveArtworkBySeries.get(slug),
            rawArt || ep.fallbackArtwork,
            channelArtworks
          ),
          seasons: [],
          _seasonMap: new Map(),
        };
        entry._subMap.set(subSlug, subEntry);
      } else {
        ep.subSeries = subEntry.name;
        subEntry.count++;
        if (ep.storyCut) subEntry.withStoryCutCount++;
        if (ep.timestamp > subEntry.latestTimestamp) subEntry.latestTimestamp = ep.timestamp;
      }
      updateSeasonMap(subEntry._seasonMap, ep);
    } else {
      updateSeasonMap(entry._seasonMap, ep);
    }
  }

  const series: SeriesSummary[] = Array.from(seriesMap.values())
    .map(({ _subMap, _seasonMap, ...base }) => {
      const subSeries: SubSeriesSummary[] = Array.from(_subMap.values())
        .map(({ _seasonMap: subSeasonMap, ...subBase }) => ({
          ...subBase,
          seasons: Array.from(subSeasonMap.values()).sort(
            (a, b) => a.order - b.order || a.name.localeCompare(b.name)
          ),
        }))
        .sort((a, b) => a.order - b.order || b.count - a.count);

      const seasons: SeasonSummary[] = Array.from(_seasonMap.values()).sort(
        (a, b) => a.order - b.order || a.name.localeCompare(b.name)
      );

      return { ...base, subSeries, seasons };
    })
    .sort((a, b) => b.count - a.count);

  const categories: SeriesCategorySummary[] = (Object.keys(CATEGORY_META) as SeriesCategoryId[])
    .sort((a, b) => CATEGORY_META[a].order - CATEGORY_META[b].order)
    .map((id) => {
      const catEpisodes = finalEpisodes.filter((e) => e.category === id);
      const catSeries = series.filter((s) => s.category === id);
      return {
        id,
        label: CATEGORY_META[id].label,
        description: CATEGORY_META[id].description,
        episodeCount: catEpisodes.length,
        storyCutCount: catEpisodes.filter((e) => Boolean(e.storyCut)).length,
        seriesCount: catSeries.length,
      };
    })
    .filter((c) => c.episodeCount > 0);

  return { series, categories };
}
