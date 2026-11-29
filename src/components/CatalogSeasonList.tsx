import { Check, ChevronDown } from 'lucide-react';
import type { CutKind, ProgressEntry, UnifiedEpisode } from '../types/podcast';
import type { ScopeLapStats } from '../lib/episodeProgress';
import { formatYearMonth, slugify } from '../lib/format';
import { SeriesEpisodeItem } from './SeriesEpisodeItem';

export interface SeasonGroup {
  key: string;
  label: string;
  episodes: UnifiedEpisode[];
  visibleEpisodes: UnifiedEpisode[];
  latestTimestamp: number;
  lapStats: ScopeLapStats;
}

interface CatalogSeasonListProps {
  seasonGroups: SeasonGroup[];
  expandedSeasons: Set<string>;
  hideDoneThisLap: boolean;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  progressMap: Record<string, ProgressEntry>;
  targetLap: number;
  onToggleSeason: (seasonKey: string) => void;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
}

export function CatalogSeasonList({
  seasonGroups,
  expandedSeasons,
  hideDoneThisLap,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  progressMap,
  targetLap,
  onToggleSeason,
  onPlayCut,
  onOpenEpisode,
}: CatalogSeasonListProps) {
  return (
    <div className="space-y-2.5">
      {seasonGroups
        .filter((group) => !hideDoneThisLap || group.visibleEpisodes.length > 0)
        .map((group) => {
          const isOpen = expandedSeasons.has(group.key);
          const { lapStats } = group;
          const total = lapStats.total;
          const completionRatio = total > 0 ? Math.min(1, lapStats.doneThisLap / total) : 0;
          const panelId = `season-panel-${slugify(group.key)}`;

          return (
            <div
              key={group.key}
              className={`overflow-hidden rounded-2xl border ${
                lapStats.isAllCaughtUpOnLap
                  ? 'border-[#7EC8B0]/20 bg-[#0D0B17]'
                  : 'border-[#B6A5E0]/12 bg-[#100E1B]'
              }`}
            >
              <button
                type="button"
                onClick={() => onToggleSeason(group.key)}
                aria-expanded={isOpen}
                aria-controls={panelId}
                className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A288D9]"
              >
                <span className="min-w-0 flex-1 block">
                  <span className="flex flex-wrap items-center gap-2">
                    <span
                      className={`truncate font-display text-base font-semibold ${
                        lapStats.isAllCaughtUpOnLap ? 'text-[#B8B0CC]' : 'text-[#E4DFF0]'
                      }`}
                    >
                      {group.label}
                    </span>
                    {lapStats.isAllCaughtUpOnLap && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#7EC8B0]/30 bg-[#7EC8B0]/14 px-2 py-0.5 font-mono-nums text-[11px] font-medium text-[#8ED6BE]">
                        <Check className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {lapStats.currentLap >= 2
                            ? `Lap ${lapStats.currentLap} done`
                            : 'Listened'}
                        </span>
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-nums text-xs text-[#9D94B4]">
                    <span>
                      {total} ep{total === 1 ? '' : 's'}
                    </span>
                    {lapStats.hasActivity && !lapStats.isAllCaughtUpOnLap && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            lapStats.currentLap >= 2 ? 'text-[#E3C578]' : 'text-[#B8A3E3]'
                          }
                        >
                          {lapStats.currentLap >= 2
                            ? `Lap ${lapStats.currentLap} · ${lapStats.doneThisLap}/${total}`
                            : `${lapStats.doneThisLap}/${total} listened`}
                        </span>
                      </>
                    )}
                    {group.latestTimestamp > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans">{formatYearMonth(group.latestTimestamp)}</span>
                      </>
                    )}
                  </span>
                </span>

                <ChevronDown
                  aria-hidden="true"
                  className={`h-5 w-5 shrink-0 text-[#9D94B4] transition-transform duration-200 ${
                    isOpen ? 'rotate-180 text-[#E4DFF0]' : ''
                  }`}
                />
              </button>

              {lapStats.hasActivity && !isOpen && (
                <div className="h-[2.5px] w-full bg-[#1C1730]">
                  <div
                    className={`h-full ${
                      lapStats.isAllCaughtUpOnLap
                        ? 'bg-[#7EC8B0]/70'
                        : lapStats.currentLap >= 2
                          ? 'bg-[#E3C578]/85'
                          : 'bg-[#A288D9]/80'
                    }`}
                    style={{ width: `${Math.max(5, Math.round(completionRatio * 100))}%` }}
                  />
                </div>
              )}

              {isOpen && (
                <div
                  id={panelId}
                  className="space-y-2 border-t border-[#B6A5E0]/10 bg-[#0B0914]/60 p-2.5 sm:p-3"
                >
                  {group.visibleEpisodes.map((ep) => (
                    <SeriesEpisodeItem
                      key={ep.id}
                      episode={ep}
                      activeEpisodeId={activeEpisodeId}
                      activeCutKind={activeCutKind}
                      isPlaying={isPlaying}
                      progressMap={progressMap}
                      targetLap={targetLap}
                      onPlayCut={onPlayCut}
                      onOpenEpisode={onOpenEpisode}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
    </div>
  );
}
