import type {
  SeriesCategorySummary,
  SeriesHierarchyPath,
  SeriesSummary,
} from '../../types/podcast';
import { makeSeriesScopeKey, type ScopeListenStats } from '../../lib/episodeProgress';
import { formatYearMonth } from '../../lib/format';
import { makeSeriesMorphKey } from '../../lib/viewTransitions';
import { CatalogCard } from '../CatalogCard';

interface SeriesCardsGridProps {
  selectedCategory: SeriesCategorySummary;
  items: SeriesSummary[];
  likedSeries: Record<string, number>;
  listenStatsBySeries: Map<string, ScopeListenStats>;
  offlineCountsBySeries: Map<string, number>;
  onNavigate: (next: SeriesHierarchyPath, defaultSort?: 'chronological' | 'newest') => void;
  onToggleLikeSeries: (seriesName: string, subSeriesName?: string | null) => void;
}

export function SeriesCardsGrid({
  selectedCategory,
  items,
  likedSeries,
  listenStatsBySeries,
  offlineCountsBySeries,
  onNavigate,
  onToggleLikeSeries,
}: SeriesCardsGridProps) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
      {items.map((item) => {
        const subCount = item.subSeries.length >= 2 ? item.subSeries.length : 0;
        const seasonCount = item.seasons.length >= 2 ? item.seasons.length : 0;
        const metaItems = [`${item.count} ep${item.count === 1 ? '' : 's'}`];
        if (subCount > 0) metaItems.push(`${subCount} shows`);
        else if (seasonCount > 0) metaItems.push(`${seasonCount} seasons`);
        else if (item.latestTimestamp > 0) metaItems.push(formatYearMonth(item.latestTimestamp));

        return (
          <CatalogCard
            key={item.name}
            title={item.name}
            artworkSrc={item.sampleArtwork}
            fallbackArtworkSrc="/artwork/default-cover.svg"
            metaItems={metaItems}
            stats={listenStatsBySeries.get(item.name)}
            offlineCount={offlineCountsBySeries.get(item.name) ?? 0}
            liked={Boolean(likedSeries[makeSeriesScopeKey(item.name, null)])}
            morphKey={makeSeriesMorphKey(item.name)}
            onSelect={() =>
              onNavigate(
                {
                  categoryId: selectedCategory.id,
                  seriesName: item.name,
                  subSeriesName: null,
                  seasonName: null,
                  showAllEpisodes: false,
                },
                'chronological'
              )
            }
            onToggleLike={() => onToggleLikeSeries(item.name, null)}
          />
        );
      })}
    </div>
  );
}

interface SubSeriesCardsGridProps {
  selectedCategory: SeriesCategorySummary;
  selectedSeriesObj: SeriesSummary;
  likedSeries: Record<string, number>;
  listenStatsBySubSeries: Map<string, ScopeListenStats>;
  offlineCountsBySubSeries: Map<string, number>;
  onNavigate: (next: SeriesHierarchyPath, defaultSort?: 'chronological' | 'newest') => void;
  onToggleLikeSeries: (seriesName: string, subSeriesName?: string | null) => void;
}

export function SubSeriesCardsGrid({
  selectedCategory,
  selectedSeriesObj,
  likedSeries,
  listenStatsBySubSeries,
  offlineCountsBySubSeries,
  onNavigate,
  onToggleLikeSeries,
}: SubSeriesCardsGridProps) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
      {selectedSeriesObj.subSeries.map((sub) => {
        const metaItems = [`${sub.count} ep${sub.count === 1 ? '' : 's'}`];
        if (sub.seasons.length >= 2) metaItems.push(`${sub.seasons.length} seasons`);
        const subScopeKey = `${selectedSeriesObj.name}::${sub.name}`;

        return (
          <CatalogCard
            key={sub.name}
            title={sub.name}
            artworkSrc={sub.sampleArtwork}
            fallbackArtworkSrc={selectedSeriesObj.sampleArtwork || '/artwork/default-cover.svg'}
            metaItems={metaItems}
            stats={listenStatsBySubSeries.get(subScopeKey)}
            offlineCount={offlineCountsBySubSeries.get(subScopeKey) ?? 0}
            liked={Boolean(likedSeries[makeSeriesScopeKey(selectedSeriesObj.name, sub.name)])}
            morphKey={makeSeriesMorphKey(selectedSeriesObj.name, sub.name)}
            onSelect={() =>
              onNavigate(
                {
                  categoryId: selectedCategory.id,
                  seriesName: selectedSeriesObj.name,
                  subSeriesName: sub.name,
                  seasonName: null,
                  showAllEpisodes: false,
                },
                'chronological'
              )
            }
            onToggleLike={() => onToggleLikeSeries(selectedSeriesObj.name, sub.name)}
          />
        );
      })}
    </div>
  );
}
