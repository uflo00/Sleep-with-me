import { ArrowDownToLine, Check, CheckCircle2, ChevronDown, Loader2 } from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  ProgressEntry,
  UnifiedEpisode,
} from '../types/podcast';
import type { ScopeListenStats } from '../lib/episodeProgress';
import { formatYearMonth, slugify } from '../lib/format';
import { computeOfflineScopeStats } from '../lib/offlinePlanner';
import { Collapsible } from './Collapsible';
import { SeriesEpisodeItem } from './SeriesEpisodeItem';

export interface SeasonGroup {
  key: string;
  label: string;
  episodes: UnifiedEpisode[];
  visibleEpisodes: UnifiedEpisode[];
  latestTimestamp: number;
  listenStats: ScopeListenStats;
}

interface CatalogSeasonListProps {
  seasonGroups: SeasonGroup[];
  expandedSeasons: Set<string>;
  hideListened: boolean;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  progressMap: Record<string, ProgressEntry>;
  downloadedMap?: Record<string, OfflineDownloadMeta>;
  jobs?: Record<string, DownloadJobState>;
  onToggleSeason: (seasonKey: string) => void;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
  onRequestSeasonDownload?: (seasonLabel: string, episodes: UnifiedEpisode[]) => void;
  onRequestEpisodeDownload?: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads?: (episode: UnifiedEpisode) => void;
  onCancelDownload?: (key: string) => void;
  onShowAll?: () => void;
}

export function CatalogSeasonList({
  seasonGroups,
  expandedSeasons,
  hideListened,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  progressMap,
  downloadedMap = {},
  jobs = {},
  onToggleSeason,
  onPlayCut,
  onOpenEpisode,
  onRequestSeasonDownload,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
  onShowAll,
}: CatalogSeasonListProps) {
  const visibleGroups = seasonGroups.filter(
    (group) => !hideListened || group.visibleEpisodes.length > 0
  );

  if (hideListened && seasonGroups.length > 0 && visibleGroups.length === 0) {
    return (
      <div className="rounded-2xl border border-[#7EC8B0]/20 bg-[#100E1B] px-6 py-10 text-center">
        <p className="font-display text-lg font-medium text-[#E4DFF0]">All episodes listened</p>
        <p className="mt-1.5 text-sm text-[#9D94B4]">
          Every episode across these seasons has been listened to.
        </p>
        {onShowAll && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={onShowAll}
              className="inline-flex min-h-[42px] items-center rounded-xl bg-[#A288D9] px-4 py-2 text-xs font-semibold text-[#090711] transition-colors hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
            >
              Show all episodes
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {visibleGroups.map((group) => {
          const isOpen = expandedSeasons.has(group.key);
          const { listenStats } = group;
          const total = listenStats.total;
          const completionRatio = total > 0 ? Math.min(1, listenStats.listenedCount / total) : 0;
          const panelId = `season-panel-${slugify(group.key)}`;
          const offlineStats = computeOfflineScopeStats(group.episodes, downloadedMap, jobs);

          return (
            <div
              key={group.key}
              className={`overflow-hidden rounded-2xl border ${
                listenStats.isAllListened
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
                          listenStats.isAllListened ? 'text-[#B8B0CC]' : 'text-[#E4DFF0]'
                        }`}
                      >
                        {group.label}
                      </span>
                      {listenStats.isAllListened && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#7EC8B0]/30 bg-[#7EC8B0]/14 px-2 py-0.5 font-mono-nums text-[11px] font-medium text-[#8ED6BE]">
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>Listened</span>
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
                      {listenStats.hasActivity && !listenStats.isAllListened && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#B8A3E3]">
                            {listenStats.listenedCount}/{total} listened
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
                      onClick={() => onRequestSeasonDownload(group.label, group.episodes)}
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

              {listenStats.hasActivity && !isOpen && (
                <div className="h-[2.5px] w-full bg-[#1C1730]">
                  <div
                    className={`h-full ${
                      listenStats.isAllListened ? 'bg-[#7EC8B0]/70' : 'bg-[#A288D9]/80'
                    }`}
                    style={{ width: `${Math.max(5, Math.round(completionRatio * 100))}%` }}
                  />
                </div>
              )}

              <Collapsible isOpen={isOpen} id={panelId}>
                <div className="space-y-2 border-t border-[#B6A5E0]/10 bg-[#0B0914]/60 p-2.5 sm:p-3">
                  {group.visibleEpisodes.map((ep) => (
                    <SeriesEpisodeItem
                      key={ep.id}
                      episode={ep}
                      activeEpisodeId={activeEpisodeId}
                      activeCutKind={activeCutKind}
                      isPlaying={isPlaying}
                      progressMap={progressMap}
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
              </Collapsible>
            </div>
          );
        })}
    </div>
  );
}
