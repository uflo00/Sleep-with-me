import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  CloudOff,
  HardDrive,
  Loader2,
  Pause,
  Play,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CutKind,
  DownloadJobState,
  OfflineDownloadMeta,
  OfflinePreferences,
  ProgressEntry,
  StorageEstimateInfo,
  UnifiedEpisode,
} from '../types/podcast';
import { getEpisodeListenCount, getEpisodeProgressSummary } from '../lib/episodeProgress';
import {
  formatBytes,
  formatEpisodeOrderLabel,
  getCutDurationLabel,
  getCutLabel,
} from '../lib/format';
import { getFinishedDownloadKeys, groupOfflineDownloads } from '../lib/offlinePlanner';
import { ArtworkImage } from './ArtworkImage';
import { EpisodeLink } from './EpisodeLink';
import { InstallPromoBanner } from './InstallPromoBanner';

interface DownloadsViewProps {
  isOnline: boolean;
  downloadedMap: Record<string, OfflineDownloadMeta>;
  downloadedMetaList: OfflineDownloadMeta[];
  downloadedEpisodeCount: number;
  totalDownloadedBytes: number;
  activeJobsList: DownloadJobState[];
  failedJobsList: DownloadJobState[];
  preferences: OfflinePreferences;
  storageEstimate: StorageEstimateInfo | null;
  catalogEpisodesById: ReadonlyMap<string, UnifiedEpisode>;
  progressMap: Record<string, ProgressEntry>;
  activeEpisodeId: string | null;
  activeCutKind: CutKind;
  isPlaying: boolean;
  canInstallApp?: boolean;
  isIos?: boolean;
  onInstallApp?: () => void;
  onUpdatePreferences: (patch: Partial<OfflinePreferences>) => void;
  onPlayCut: (episode: UnifiedEpisode, cut: CutKind) => void;
  onCancelDownload: (key: string) => void;
  onCancelAllDownloads: () => void;
  onDismissJobError: (key: string) => void;
  onClearFailedJobs: () => void;
  onRemoveDownload: (key: string) => void;
  onRemoveDownloadKeys: (keys: string[]) => void;
  onClearAllDownloads: () => void;
  onOpenEpisode: (episode: UnifiedEpisode) => void;
  onSelectSeries: (seriesName: string, subSeries?: string | null, season?: string | null) => void;
  onBrowseSeries: () => void;
  onBrowseHome: () => void;
}

export function DownloadsView({
  isOnline,
  downloadedMap,
  downloadedMetaList,
  downloadedEpisodeCount,
  totalDownloadedBytes,
  activeJobsList,
  failedJobsList,
  preferences,
  storageEstimate,
  catalogEpisodesById,
  progressMap,
  activeEpisodeId,
  activeCutKind,
  isPlaying,
  canInstallApp = false,
  isIos = false,
  onInstallApp,
  onUpdatePreferences,
  onPlayCut,
  onCancelDownload,
  onCancelAllDownloads,
  onDismissJobError,
  onClearFailedJobs,
  onRemoveDownload,
  onRemoveDownloadKeys,
  onClearAllDownloads,
  onOpenEpisode,
  onSelectSeries,
  onBrowseSeries,
  onBrowseHome,
}: DownloadsViewProps) {
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const groupedSeries = useMemo(
    () => groupOfflineDownloads(downloadedMetaList, catalogEpisodesById),
    [downloadedMetaList, catalogEpisodesById]
  );

  const finishedKeys = useMemo(
    () => getFinishedDownloadKeys(downloadedMap, progressMap),
    [downloadedMap, progressMap]
  );

  const downloadingJobs = useMemo(
    () => activeJobsList.filter((j) => j.status === 'downloading'),
    [activeJobsList]
  );
  const queuedJobs = useMemo(
    () => activeJobsList.filter((j) => j.status === 'queued'),
    [activeJobsList]
  );

  const quotaRatio =
    storageEstimate && storageEstimate.quotaBytes > 0
      ? Math.min(1, storageEstimate.usageBytes / storageEstimate.quotaBytes)
      : 0;

  return (
    <section aria-label="Offline downloads" className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h1 className="font-display text-2xl font-semibold text-[#E4DFF0]">Downloads</h1>
          {downloadedEpisodeCount > 0 && (
            <span className="font-mono-nums text-xs text-[#9CC8E4]">
              {downloadedEpisodeCount} episode{downloadedEpisodeCount === 1 ? '' : 's'} ·{' '}
              {formatBytes(totalDownloadedBytes)}
            </span>
          )}
        </div>
        <span className="text-xs text-[#9D94B4]">Stored on this device</span>
      </div>

      {/* Proactive install protection notice on iOS / installable browsers */}
      {canInstallApp && onInstallApp && (
        <InstallPromoBanner
          isIos={isIos}
          downloadedEpisodeCount={downloadedEpisodeCount}
          onInstall={onInstallApp}
        />
      )}

      {/* Offline Status Pill */}
      {!isOnline && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-[#7FB3D5]/30 bg-[#7FB3D5]/10 px-4 py-3 text-xs text-[#CBE3F4]"
        >
          <CloudOff className="h-4 w-4 shrink-0 text-[#7FB3D5]" aria-hidden="true" />
          <span>
            You&apos;re offline.{' '}
            {downloadedEpisodeCount > 0
              ? `All ${downloadedEpisodeCount} downloaded episode${downloadedEpisodeCount === 1 ? '' : 's'} below are ready to play.`
              : 'Reconnect to download episodes for offline bedtime listening.'}
          </span>
        </div>
      )}

      {/* Active Download Queue */}
      {activeJobsList.length > 0 && (
        <div className="space-y-3 rounded-2xl border border-[#7FB3D5]/30 bg-[#100E1B] p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-[#E4DFF0]">
              <Loader2 className="h-4 w-4 animate-spin text-[#7FB3D5]" aria-hidden="true" />
              <span>
                Downloading {downloadingJobs.length}
                {queuedJobs.length > 0 ? ` · ${queuedJobs.length} queued` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={onCancelAllDownloads}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#B6A5E0]/15 bg-[#07060D] px-2.5 text-xs font-medium text-[#C9C1DC] hover:border-[#E3C578]/45 hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5]"
            >
              <X className="h-3.5 w-3.5" />
              <span>Cancel all</span>
            </button>
          </div>

          <div className="space-y-2">
            {downloadingJobs.map((job) => {
              const pct = Math.round(job.progress * 100);
              return (
                <div
                  key={job.key}
                  className="rounded-xl border border-[#B6A5E0]/10 bg-[#0B0914] px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-[#E4DFF0]">
                        {job.episodeTitle}
                      </p>
                      <p className="mt-0.5 font-mono-nums text-[11px] text-[#9D94B4]">
                        {job.series} · {job.cutKind === 'story' ? 'Story Only' : job.cutKind === 'original' ? 'Original' : 'Full'}
                        {job.totalBytes
                          ? ` · ${formatBytes(job.receivedBytes)} / ${formatBytes(job.totalBytes)} (${pct}%)`
                          : job.receivedBytes > 0
                            ? ` · ${formatBytes(job.receivedBytes)}`
                            : ' · Starting...'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCancelDownload(job.key)}
                      aria-label={`Cancel download of ${job.episodeTitle}`}
                      className="flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-lg text-[#9D94B4] hover:bg-[#19152B] hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#1C1730]">
                    <div
                      className="h-full rounded-full bg-[#7FB3D5] transition-[width] duration-150"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}

            {queuedJobs.length > 0 && (
              <p className="px-1 text-[11px] text-[#8C82A6]">
                Up next in queue:{' '}
                {queuedJobs
                  .slice(0, 3)
                  .map((j) => j.episodeTitle)
                  .join(', ')}
                {queuedJobs.length > 3 ? ` +${queuedJobs.length - 3} more` : ''}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Failed Downloads Notice */}
      {failedJobsList.length > 0 && (
        <div
          role="alert"
          className="space-y-2 rounded-2xl border border-[#E3C578]/30 bg-[#100E1B] p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[#E3C578]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                {failedJobsList.length} download{failedJobsList.length === 1 ? '' : 's'} couldn&apos;t
                finish
              </span>
            </div>
            <button
              type="button"
              onClick={onClearFailedJobs}
              className="rounded px-2 py-1 text-xs text-[#9D94B4] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
            >
              Dismiss all
            </button>
          </div>
          <div className="space-y-1.5">
            {failedJobsList.slice(0, 4).map((job) => (
              <div
                key={job.key}
                className="flex items-center justify-between gap-2 rounded-lg bg-[#0B0914] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-[#E4DFF0]">{job.episodeTitle}</p>
                  <p className="text-[11px] text-[#9D94B4]">{job.error || 'Download failed'}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onDismissJobError(job.key)}
                  aria-label={`Dismiss error for ${job.episodeTitle}`}
                  className="-my-1 -mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#8C82A6] transition-colors hover:bg-[#19152B] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Storage & Default Cut Preference Card */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#B6A5E0]/12 bg-[#100E1B] p-4 sm:grid-cols-2 sm:gap-5 sm:p-5">
        {/* Default Download Cut */}
        <div className="space-y-2.5">
          <div>
            <p className="text-xs font-medium text-[#E4DFF0]">Episode Download Version</p>
            <p className="mt-0.5 text-[11px] text-[#9D94B4]">
              Choose whether tapping download asks which version or always grabs one in 1 tap.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-[#B6A5E0]/12 bg-[#07060D] p-1">
            <button
              type="button"
              aria-pressed={!preferences.hasChosenPreference}
              onClick={() => onUpdatePreferences({ hasChosenPreference: false })}
              className={`min-h-[38px] rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${
                !preferences.hasChosenPreference
                  ? 'bg-[#7FB3D5] text-[#07101A]'
                  : 'text-[#9D94B4] hover:text-[#E4DFF0]'
              }`}
            >
              Always ask
            </button>
            <button
              type="button"
              aria-pressed={preferences.hasChosenPreference && preferences.preferredCut === 'full'}
              onClick={() =>
                onUpdatePreferences({ preferredCut: 'full', hasChosenPreference: true })
              }
              className={`min-h-[38px] rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
                preferences.hasChosenPreference && preferences.preferredCut === 'full'
                  ? 'bg-[#A288D9] text-[#090711]'
                  : 'text-[#9D94B4] hover:text-[#E4DFF0]'
              }`}
            >
              Full
            </button>
            <button
              type="button"
              aria-pressed={preferences.hasChosenPreference && preferences.preferredCut === 'story'}
              onClick={() =>
                onUpdatePreferences({ preferredCut: 'story', hasChosenPreference: true })
              }
              className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E3C578] ${
                preferences.hasChosenPreference && preferences.preferredCut === 'story'
                  ? 'bg-[#E3C578] text-[#0B0914]'
                  : 'text-[#9D94B4] hover:text-[#E4DFF0]'
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Story Only</span>
            </button>
          </div>
          {preferences.hasChosenPreference && (
            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#9D94B4]">
              <input
                type="checkbox"
                checked={preferences.fallbackToOtherCut}
                onChange={(e) => onUpdatePreferences({ fallbackToOtherCut: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-[#B6A5E0]/30 bg-[#07060D] accent-[#7FB3D5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5]"
              />
              <span>Fall back to the other cut if preferred version isn&apos;t available</span>
            </label>
          )}
        </div>

        {/* Storage Usage & Cleanup */}
        <div className="flex flex-col justify-between gap-3 border-t border-[#B6A5E0]/10 pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#E4DFF0]">
                <HardDrive className="h-3.5 w-3.5 text-[#7FB3D5]" aria-hidden="true" />
                <span>Offline Storage</span>
              </span>
              <span className="font-mono-nums text-[#9CC8E4]">
                {formatBytes(totalDownloadedBytes)}
              </span>
            </div>

            {storageEstimate && storageEstimate.quotaBytes > 0 && (
              <>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C1730]">
                  <div
                    className="h-full rounded-full bg-[#7FB3D5]"
                    style={{ width: `${Math.max(totalDownloadedBytes > 0 ? 3 : 0, Math.round(quotaRatio * 100))}%` }}
                  />
                </div>
                <p className="font-mono-nums text-[11px] text-[#8C82A6]">
                  ~{formatBytes(Math.max(0, storageEstimate.quotaBytes - storageEstimate.usageBytes))}{' '}
                  available on device
                  {storageEstimate.persisted ? ' · Protected storage' : ''}
                </p>
              </>
            )}

            {!canInstallApp &&
              storageEstimate &&
              !storageEstimate.persisted &&
              downloadedEpisodeCount > 0 && (
                <p className="text-[11px] leading-relaxed text-ink-subtle">
                  Tip: Installing Sleep With Me to your Home Screen helps keep offline downloads
                  protected across browser cleanups.
                </p>
              )}
          </div>

          {downloadedMetaList.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {finishedKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() => onRemoveDownloadKeys(finishedKeys)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#7EC8B0]/30 bg-[#7EC8B0]/10 px-3 py-1.5 text-xs font-medium text-[#8ED6BE] hover:border-[#7EC8B0]/55 hover:bg-[#7EC8B0]/18 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7EC8B0]"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Clear finished ({finishedKeys.length})</span>
                </button>
              )}

              {!confirmClearAll ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 py-1.5 text-xs font-medium text-[#9D94B4] hover:border-[#E087A8]/45 hover:text-[#F2A7C3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove all</span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#E087A8]/40 bg-[#E087A8]/12 px-2.5 py-1 text-xs">
                  <span className="text-[#F2A7C3]">Delete all?</span>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearAll(false);
                      onClearAllDownloads();
                    }}
                    className="rounded-lg bg-[#E087A8] px-2 py-1 font-semibold text-[#0B0914] hover:bg-[#EA9BB8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="rounded-lg px-2 py-1 text-[#C9C1DC] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Downloaded Content Grouped by Series -> Season -> Episodes */}
      {groupedSeries.length === 0 ? (
        <div className="rounded-2xl border border-[#B6A5E0]/10 bg-[#100E1B] px-6 py-12 text-center">
          <p className="font-display text-lg font-medium text-[#E4DFF0]">
            No offline episodes yet
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#9D94B4]">
            Tap the download icon on any episode, season, or series to store audio locally for
            flights, spotty Wi-Fi, or airplane-mode bedtimes.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onBrowseSeries}
              className="inline-flex min-h-[42px] items-center rounded-xl bg-[#A288D9] px-4 py-2 text-xs font-medium text-[#090711] hover:bg-[#B49EE0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
            >
              Browse Catalog
            </button>
            <button
              type="button"
              onClick={onBrowseHome}
              className="inline-flex min-h-[42px] items-center rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-4 py-2 text-xs font-medium text-[#E4DFF0] hover:border-[#A288D9]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
            >
              Current Episodes
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {groupedSeries.map((group) => (
            <article
              key={group.groupKey}
              className="overflow-hidden rounded-2xl border border-[#B6A5E0]/14 bg-[#100E1B]"
            >
              {/* Series Group Header */}
              <div className="flex items-center justify-between gap-3 border-b border-[#B6A5E0]/10 px-4 py-3">
                <button
                  type="button"
                  onClick={() => onSelectSeries(group.series, group.subSeries, null)}
                  className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                >
                  <ArtworkImage
                    src={group.artworkUrl}
                    fallbackSrc={group.fallbackArtwork}
                    alt={`${group.title} artwork`}
                    className="h-10 w-10 shrink-0 rounded-lg border border-[#B6A5E0]/15 bg-[#181428] object-cover"
                  />
                  <span className="min-w-0 flex-1 block">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-display text-sm font-semibold text-[#E4DFF0] group-hover:text-white sm:text-base">
                        {group.title}
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]" />
                    </span>
                    <span className="block font-mono-nums text-xs text-[#9D94B4]">
                      {group.episodeCount} ep{group.episodeCount === 1 ? '' : 's'} ·{' '}
                      {formatBytes(group.totalBytes)}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onRemoveDownloadKeys(group.allKeys)}
                  aria-label={`Remove all offline downloads for ${group.title}`}
                  title="Remove series downloads"
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[#B6A5E0]/12 bg-[#0B0914] px-2.5 py-1.5 text-xs font-medium text-[#9D94B4] hover:border-[#E087A8]/45 hover:text-[#F2A7C3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Remove</span>
                </button>
              </div>

              {/* Seasons & Episodes */}
              <div className="divide-y divide-[#B6A5E0]/8">
                {group.seasons.map((season) => (
                  <div key={season.seasonLabel} className="p-3 sm:p-4">
                    {group.seasons.length > 1 || season.seasonLabel !== 'Episodes' ? (
                      <div className="mb-2 flex items-center justify-between gap-2 px-1">
                        <span className="text-xs font-medium text-[#B8A3E3]">
                          {season.seasonLabel}
                        </span>
                        <span className="font-mono-nums text-[11px] text-ink-subtle">
                          {formatBytes(season.totalBytes)}
                        </span>
                      </div>
                    ) : null}

                    <div className="space-y-2">
                      {season.items.map((meta) => {
                        const ep = meta.episodeSnapshot;
                        const isCurrent =
                          activeEpisodeId === ep.id && activeCutKind === meta.cutKind;
                        const isTrackPlaying = isCurrent && isPlaying;
                        const epTag = formatEpisodeOrderLabel(ep.episodeOrder, ep.episodeOrderEnd);
                        const durLabel = getCutDurationLabel(ep, meta.cutKind);
                        const progressSummary = getEpisodeProgressSummary(
                          ep,
                          progressMap,
                          activeEpisodeId,
                          activeCutKind
                        );
                        const listenCount =
                          progressSummary?.listenCount ?? getEpisodeListenCount(ep, progressMap);
                        const isDone = listenCount > 0 && !progressSummary?.inProgress;

                        return (
                          <div
                            key={meta.key}
                            className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
                              isCurrent
                                ? 'border-[#A288D9]/45 bg-[#161226]'
                                : 'border-[#B6A5E0]/10 bg-[#0B0914] hover:border-[#B6A5E0]/22'
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <button
                                type="button"
                                onClick={() => onPlayCut(ep, meta.cutKind)}
                                aria-label={`${isTrackPlaying ? 'Pause' : 'Play'} ${ep.displayTitle} (${getCutLabel(ep, meta.cutKind)})`}
                                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] ${
                                  meta.cutKind === 'story'
                                    ? isTrackPlaying
                                      ? 'bg-[#E3C578] text-[#0B0914]'
                                      : 'border border-[#E3C578]/40 bg-[#E3C578]/15 text-[#E3C578] hover:bg-[#E3C578] hover:text-[#0B0914]'
                                    : isTrackPlaying
                                      ? 'bg-[#A288D9] text-[#090711]'
                                      : 'border border-[#A288D9]/40 bg-[#A288D9]/15 text-[#D0C1F0] hover:bg-[#A288D9] hover:text-[#090711]'
                                }`}
                              >
                                {isTrackPlaying ? (
                                  <Pause className="h-4 w-4 fill-current" />
                                ) : (
                                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                                )}
                              </button>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  {epTag && (
                                    <span className="shrink-0 rounded bg-[#19152B] px-1.5 py-0.5 font-mono-nums text-[10px] font-medium text-[#9D94B4]">
                                      {epTag}
                                    </span>
                                  )}
                                  <h3 className="min-w-0 truncate text-sm font-medium text-[#E4DFF0]">
                                    <EpisodeLink
                                      episode={ep}
                                      onOpenEpisode={onOpenEpisode}
                                      className="rounded hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A288D9]"
                                    >
                                      {ep.displayTitle}
                                    </EpisodeLink>
                                  </h3>
                                  {isDone && (
                                    <span
                                      title={
                                        listenCount >= 2
                                          ? `Listened ${listenCount} times`
                                          : 'Listened'
                                      }
                                      aria-label={
                                        listenCount >= 2
                                          ? `Listened ${listenCount} times`
                                          : 'Listened'
                                      }
                                      className="inline-flex shrink-0 items-center gap-0.5 font-mono-nums text-[11px] font-semibold text-[#7EC8B0]"
                                    >
                                      <Check className="h-3 w-3 shrink-0 stroke-[2.75]" aria-hidden="true" />
                                      {listenCount >= 2 && <span>{listenCount}×</span>}
                                    </span>
                                  )}
                                </div>

                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-nums text-[11px] text-[#9D94B4]">
                                  <span
                                    className={
                                      meta.cutKind === 'story'
                                        ? 'font-sans font-medium text-[#E3C578]'
                                        : 'font-sans font-medium text-[#B8A3E3]'
                                    }
                                  >
                                    {getCutLabel(ep, meta.cutKind)}
                                  </span>
                                  {durLabel && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{durLabel}</span>
                                    </>
                                  )}
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#9CC8E4]">{formatBytes(meta.sizeBytes)}</span>
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => onRemoveDownload(meta.key)}
                              aria-label={`Remove offline download of ${ep.displayTitle}`}
                              title="Remove download"
                              className="flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg text-[#8C82A6] transition-colors hover:bg-[#19152B] hover:text-[#F2A7C3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
