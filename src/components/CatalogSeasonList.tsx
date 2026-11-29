import { ArrowDownToLine, Check, CheckCircle2, ChevronDown, Loader2 } from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  UnifiedEpisode,
} from '../types/podcast';
import type { ScopeLapStats } from '../lib/episodeProgress';
import { formatYearMonth, slugify } from '../lib/format';
import { computeOfflineScopeStats } from '../lib/offlinePlanner';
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
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
  onToggleSeason: (seasonKey: string) => void;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
  onRequestSeasonDownload?: (seasonLabel: string, episodes: UnifiedEpisode[], targetLap: number) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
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
  downloadedMap = {},
  jobs = {},
  onToggleSeason,
  onPlayCut,
  onOpenEpisode,
  onRequestSeasonDownload,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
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
          const offlineStats = computeOfflineScopeStats(group.episodes, downloadedMap, jobs);

          return (
            <div
              key={group.key}
              className={`overflow-hidden rounded-2xl border ${
                lapStats.isAllCaughtUpOnLap
                  ? 'border-[#7EC8B0]/20 bg-[#0D0B17]'
                  : 'border-[#B6A5E0]/12 bg-[#100E1B]'
              }`}
            >
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => onToggleSeason(group.key)}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  className="flex min-h-[56px] min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#161224] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A288D9]"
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
                      {offlineStats.downloadedEpisodes > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#7FB3D5]/30 bg-[#7FB3D5]/12 px-2 py-0.5 font-mono-nums text-[11px] font-medium text-[#9CC8E4]">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {offlineStats.allDownloaded
                              ? 'Offline'
                              : `${offlineStats.downloadedEpisodes}/${offlineStats.totalEpisodes} offline`}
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

                {onRequestSeasonDownload && (
                  <div className="shrink-0 pr-3">
                    <button
                      type="button"
                      onClick={() =>
                        onRequestSeasonDownload(group.label, group.episodes, targetLap)
                      }
                      aria-label={`Download ${group.label} for offline listening`}
                      title={
                        offlineStats.activeCount > 0
                          ? `Downloading ${offlineStats.activeCount} — tap to manage`
                          : offlineStats.allDownloaded
                            ? 'Season saved offline · tap to manage'
                            : `Download ${group.label}`
                      }
                      className={`inline-flex min-h-[38px] min-w-[38px] items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${
                        offlineStats.activeCount > 0 || offlineStats.allDownloaded
                          ? 'border-[#7FB3D5]/35 bg-[#7FB3D5]/14 text-[#9CC8E4] hover:border-[#7FB3D5]/60'
                          : 'border-[#B6A5E0]/12 bg-[#0B0914] text-[#9D94B4] hover:border-[#7FB3D5]/45 hover:text-[#9CC8E4]'
                      }`}
                    >
                      {offlineStats.activeCount > 0 ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span className="hidden font-mono-nums sm:inline">
                            {offlineStats.activeCount}
                          </span>
                        </>
                      ) : offlineStats.allDownloaded ? (
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                )}
              </div>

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
                      downloadedMap={downloadedMap}
                      jobs={jobs}
                      onPlayCut={onPlayCut}
                      onOpenEpisode={onOpenEpisode}
                      onRequestEpisodeDownload={onRequestEpisodeDownload}
                      onManageEpisodeDownloads={onManageEpisodeDownloads}
                      onCancelDownload={onCancelDownload}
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
