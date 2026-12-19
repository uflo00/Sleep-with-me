import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  HardDrive,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AudioCut,
  BulkDownloadScope,
  DownloadJobState,
  OfflineCutPreference,
  OfflineDownloadMeta,
  OfflinePreferences,
  ProgressEntry,
  StorageEstimateInfo,
  UnifiedEpisode,
} from '../types/podcast';
import { formatBytes, getCutLabel } from '../lib/format';
import {
  computeOfflineScopeStats,
  estimateCutSizeBytes,
  getEpisodeAvailableCuts,
  makeOfflineKey,
  planBulkDownload,
} from '../lib/offlinePlanner';
import { ModalDialog } from './ModalDialog';

export type OfflineSheetTarget =
  | {
      kind: 'episode';
      episode: UnifiedEpisode;
      isFirstTimePrompt?: boolean;
    }
  | {
      kind: 'bulk';
      scopeKind: 'season' | 'series';
      scopeLabel: string;
      episodes: UnifiedEpisode[];
    };

interface OfflineDownloadSheetProps {
  target: OfflineSheetTarget | null;
  onClose: () => void;
  downloadedMap: Record<string, OfflineDownloadMeta>;
  jobs: Record<string, DownloadJobState>;
  progressMap: Record<string, ProgressEntry>;
  preferences: OfflinePreferences;
  storageEstimate: StorageEstimateInfo | null;
  onUpdatePreferences: (patch: Partial<OfflinePreferences>) => void;
  onDownloadCut: (episode: UnifiedEpisode, cut: AudioCut) => void;
  onEnqueueBatch: (items: ReadonlyArray<{ episode: UnifiedEpisode; cut: AudioCut }>) => void;
  onCancelDownload: (key: string) => void;
  onCancelDownloadKeys: (keys: string[]) => void;
  onRemoveDownload: (key: string) => void;
  onRemoveDownloadKeys: (keys: string[]) => void;
}

export function OfflineDownloadSheet({
  target,
  onClose,
  downloadedMap,
  jobs,
  progressMap,
  preferences,
  storageEstimate,
  onUpdatePreferences,
  onDownloadCut,
  onEnqueueBatch,
  onCancelDownload,
  onCancelDownloadKeys,
  onRemoveDownload,
  onRemoveDownloadKeys,
}: OfflineDownloadSheetProps) {
  const [selectedCutPref, setSelectedCutPref] = useState<OfflineCutPreference>(
    preferences.preferredCut
  );
  const [fallbackToOther, setFallbackToOther] = useState<boolean>(preferences.fallbackToOtherCut);
  const [rememberChoice, setRememberChoice] = useState<boolean>(false);
  const [scope, setScope] = useState<BulkDownloadScope>('all');

  useEffect(() => {
    if (!target) return;
    setSelectedCutPref(preferences.preferredCut);
    setFallbackToOther(preferences.fallbackToOtherCut);
    setRememberChoice(false);

    if (target.kind === 'bulk') {
      const probe = planBulkDownload({
        episodes: target.episodes,
        preferredCut: preferences.preferredCut,
        fallbackToOtherCut: preferences.fallbackToOtherCut,
        scope: 'unplayed',
        progressMap,
        downloadedMap,
        activeJobs: jobs,
      });
      if (probe.unplayedCount > 0 && probe.unplayedCount < target.episodes.length) {
        setScope('unplayed');
      } else if (target.episodes.length > 25) {
        setScope('next_5');
      } else {
        setScope('all');
      }
    }
    // Only reset modal draft state when the opened target changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const [renderedTarget, setRenderedTarget] = useState<OfflineSheetTarget | null>(target);

  useEffect(() => {
    if (target) setRenderedTarget(target);
  }, [target]);

  const activeTarget = target ?? renderedTarget;

  const bulkPlan = useMemo(() => {
    if (!activeTarget || activeTarget.kind !== 'bulk') return null;
    return planBulkDownload({
      episodes: activeTarget.episodes,
      preferredCut: selectedCutPref,
      fallbackToOtherCut: fallbackToOther,
      scope,
      progressMap,
      downloadedMap,
      activeJobs: jobs,
    });
  }, [activeTarget, selectedCutPref, fallbackToOther, scope, progressMap, downloadedMap, jobs]);

  const bulkFullPreview = useMemo(() => {
    if (!activeTarget || activeTarget.kind !== 'bulk') return null;
    return planBulkDownload({
      episodes: activeTarget.episodes,
      preferredCut: 'full',
      fallbackToOtherCut: true,
      scope,
      progressMap,
      downloadedMap,
      activeJobs: jobs,
    });
  }, [activeTarget, scope, progressMap, downloadedMap, jobs]);

  const bulkStoryPreview = useMemo(() => {
    if (!activeTarget || activeTarget.kind !== 'bulk') return null;
    return planBulkDownload({
      episodes: activeTarget.episodes,
      preferredCut: 'story',
      fallbackToOtherCut: fallbackToOther,
      scope,
      progressMap,
      downloadedMap,
      activeJobs: jobs,
    });
  }, [activeTarget, fallbackToOther, scope, progressMap, downloadedMap, jobs]);

  const bulkStoryStrictMissing = useMemo(() => {
    if (!activeTarget || activeTarget.kind !== 'bulk') return 0;
    const withFallback = planBulkDownload({
      episodes: activeTarget.episodes,
      preferredCut: 'story',
      fallbackToOtherCut: true,
      scope,
      progressMap,
      downloadedMap,
      activeJobs: jobs,
    });
    return withFallback.fallbackCount;
  }, [activeTarget, scope, progressMap, downloadedMap, jobs]);

  const bulkStats = useMemo(() => {
    if (!activeTarget || activeTarget.kind !== 'bulk') return null;
    return computeOfflineScopeStats(activeTarget.episodes, downloadedMap, jobs);
  }, [activeTarget, downloadedMap, jobs]);

  const availableQuotaBytes =
    storageEstimate && storageEstimate.quotaBytes > storageEstimate.usageBytes
      ? storageEstimate.quotaBytes - storageEstimate.usageBytes
      : null;

  return (
    <ModalDialog
      isOpen={Boolean(target)}
      onClose={onClose}
      ariaLabelledBy="offline-sheet-title"
      backdropClassName="fixed inset-0 z-50 flex items-end justify-center bg-[#040308]/80 backdrop-blur-sm sm:items-center sm:p-4"
      containerClassName="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-[#B6A5E0]/15 bg-[#100E1B] p-6 shadow-2xl sm:rounded-2xl"
    >
      <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-[#B6A5E0]/25 sm:hidden" />

      {!activeTarget ? null : activeTarget.kind === 'episode' ? (
        (() => {
          const { episode, isFirstTimePrompt } = activeTarget;
          const cuts = getEpisodeAvailableCuts(episode);

          const handleDownloadEpisodeCut = (cut: AudioCut) => {
            if (isFirstTimePrompt && rememberChoice && (cut.kind === 'full' || cut.kind === 'story')) {
              onUpdatePreferences({
                preferredCut: cut.kind,
                fallbackToOtherCut: fallbackToOther,
                hasChosenPreference: true,
              });
            }
            onDownloadCut(episode, cut);
            if (isFirstTimePrompt) {
              onClose();
            }
          };

          return (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#9CC8E4]">
                    {isFirstTimePrompt ? 'Choose offline version' : 'Offline storage'}
                  </p>
                  <h2
                    id="offline-sheet-title"
                    className="mt-0.5 font-display text-lg font-semibold leading-snug text-[#E4DFF0]"
                  >
                    {episode.displayTitle}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#9D94B4]">
                    {episode.series}
                    {episode.season ? ` · ${episode.season}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close offline options"
                  className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {isFirstTimePrompt && (
                <p className="text-xs leading-relaxed text-[#9D94B4]">
                  Pick the version to save to this device, or check the option below to always
                  download that version in 1 tap.
                </p>
              )}

              <div className="space-y-2">
                {cuts.map((cut) => {
                  const key = makeOfflineKey(episode.id, cut.kind);
                  const saved = downloadedMap[key];
                  const job = jobs[key];
                  const estSize = estimateCutSizeBytes(cut);
                  const isStory = cut.kind === 'story';

                  return (
                    <div
                      key={key}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        saved
                          ? 'border-[#7FB3D5]/35 bg-[#7FB3D5]/10'
                          : 'border-[#B6A5E0]/14 bg-[#0B0914]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-sm font-medium ${
                                isStory ? 'text-[#E3C578]' : 'text-[#E4DFF0]'
                              }`}
                            >
                              {getCutLabel(episode, cut.kind, 'full')}
                            </span>
                            {saved && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#7FB3D5]/35 bg-[#7FB3D5]/15 px-2 py-0.5 text-[11px] font-medium text-[#9CC8E4]">
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                <span>Offline</span>
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 font-mono-nums text-xs text-[#9D94B4]">
                            {cut.durationLabel ? `${cut.durationLabel} · ` : ''}
                            {saved
                              ? `${formatBytes(saved.sizeBytes)} stored`
                              : `~${formatBytes(estSize)}`}
                          </p>
                        </div>

                        {saved ? (
                          <button
                            type="button"
                            onClick={() => onRemoveDownload(key)}
                            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#100E1B] px-3 py-1.5 text-xs font-medium text-[#C9C1DC] hover:border-[#E087A8]/45 hover:text-[#F2A7C3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Remove</span>
                          </button>
                        ) : job && (job.status === 'downloading' || job.status === 'queued') ? (
                          <button
                            type="button"
                            onClick={() => onCancelDownload(key)}
                            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[#7FB3D5]/35 bg-[#7FB3D5]/12 px-3 py-1.5 text-xs font-medium text-[#9CC8E4] hover:border-[#E3C578]/50 hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5]"
                          >
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>
                              {job.status === 'queued'
                                ? 'Queued'
                                : `${Math.round(job.progress * 100)}%`}
                            </span>
                            <X className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDownloadEpisodeCut(cut)}
                            className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] ${
                              isStory
                                ? 'bg-[#E3C578] text-[#0B0914] hover:bg-[#EDD493]'
                                : 'bg-[#7FB3D5] text-[#07101A] hover:bg-[#9CC8E4]'
                            }`}
                          >
                            <ArrowDownToLine className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </button>
                        )}
                      </div>

                      {job && job.status === 'downloading' && (
                        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1C1730]">
                          <div
                            className="h-full rounded-full bg-[#7FB3D5] transition-[width] duration-150"
                            style={{ width: `${Math.max(4, Math.round(job.progress * 100))}%` }}
                          />
                        </div>
                      )}

                      {job && job.status === 'error' && (
                        <p className="mt-2 flex items-center gap-1.5 text-xs text-[#E3C578]">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>{job.error || 'Download failed. Try again.'}</span>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {isFirstTimePrompt && (
                <div className="space-y-2 rounded-xl border border-[#B6A5E0]/10 bg-[#0B0914]/70 p-3 text-xs text-[#C9C1DC]">
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={rememberChoice}
                      onChange={(e) => setRememberChoice(e.target.checked)}
                      className="h-4 w-4 rounded border-[#B6A5E0]/30 bg-[#100E1B] accent-[#7FB3D5]"
                    />
                    <span>Always download this version (1-tap on future episodes)</span>
                  </label>
                  {rememberChoice && (
                    <label className="flex cursor-pointer items-center gap-2.5 text-[#9D94B4]">
                      <input
                        type="checkbox"
                        checked={fallbackToOther}
                        onChange={(e) => setFallbackToOther(e.target.checked)}
                        className="h-4 w-4 rounded border-[#B6A5E0]/30 bg-[#100E1B] accent-[#7FB3D5]"
                      />
                      <span>Use the other cut automatically if my preferred cut isn&apos;t available</span>
                    </label>
                  )}
                </div>
              )}
            </div>
          );
        })()
      ) : (
        /* BULK SEASON / SERIES DOWNLOAD SHEET */
        <div className="space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#9CC8E4]">
                Offline {activeTarget.scopeKind === 'season' ? 'Season' : 'Series'}
              </p>
              <h2
                id="offline-sheet-title"
                className="mt-0.5 font-display text-lg font-semibold leading-snug text-[#E4DFF0]"
              >
                {activeTarget.scopeLabel}
              </h2>
              <p className="mt-0.5 font-mono-nums text-xs text-[#9D94B4]">
                {activeTarget.episodes.length} episode{activeTarget.episodes.length === 1 ? '' : 's'}
                {bulkStats && bulkStats.downloadedEpisodes > 0
                  ? ` · ${bulkStats.downloadedEpisodes} already offline (${formatBytes(bulkStats.totalBytes)})`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close bulk download sheet"
              className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#9D94B4] hover:bg-[#1B162D] hover:text-[#E4DFF0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Step 1: Version picker */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#C9C1DC]">Audio Version</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={selectedCutPref === 'full'}
                onClick={() => setSelectedCutPref('full')}
                className={`rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${
                  selectedCutPref === 'full'
                    ? 'border-[#A288D9]/70 bg-[#A288D9]/15 text-[#E4DFF0]'
                    : 'border-[#B6A5E0]/12 bg-[#0B0914] text-[#9D94B4] hover:border-[#B6A5E0]/30 hover:text-[#E4DFF0]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-sm font-semibold">Full Episodes</span>
                  {selectedCutPref === 'full' && <Check className="h-4 w-4 text-[#B8A3E3]" />}
                </div>
                <p className="mt-1 font-mono-nums text-[11px] opacity-85">
                  {bulkFullPreview
                    ? bulkFullPreview.targets.length > 0
                      ? `${bulkFullPreview.targets.length} new · ~${formatBytes(bulkFullPreview.estimatedBytes)}`
                      : 'Already saved'
                    : ''}
                </p>
              </button>

              <button
                type="button"
                aria-pressed={selectedCutPref === 'story'}
                onClick={() => setSelectedCutPref('story')}
                className={`rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E3C578] ${
                  selectedCutPref === 'story'
                    ? 'border-[#E3C578]/70 bg-[#E3C578]/14 text-[#F2DFAA]'
                    : 'border-[#B6A5E0]/12 bg-[#0B0914] text-[#9D94B4] hover:border-[#B6A5E0]/30 hover:text-[#E4DFF0]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 text-sm font-semibold">
                    <Sparkles className="h-3.5 w-3.5 text-[#E3C578]" aria-hidden="true" />
                    <span>Story Only</span>
                  </span>
                  {selectedCutPref === 'story' && <Check className="h-4 w-4 text-[#E3C578]" />}
                </div>
                <p className="mt-1 font-mono-nums text-[11px] opacity-85">
                  {bulkStoryPreview
                    ? bulkStoryPreview.targets.length > 0
                      ? `${bulkStoryPreview.targets.length} new · ~${formatBytes(bulkStoryPreview.estimatedBytes)}`
                      : bulkStoryPreview.alreadyDownloadedCount > 0
                        ? 'Already saved'
                        : 'No story cuts'
                    : ''}
                </p>
              </button>
            </div>

            {selectedCutPref === 'story' && bulkStoryStrictMissing > 0 && (
              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#B6A5E0]/10 bg-[#0B0914]/70 px-3 py-2.5 text-xs text-[#C9C1DC]">
                <input
                  type="checkbox"
                  checked={fallbackToOther}
                  onChange={(e) => setFallbackToOther(e.target.checked)}
                  className="h-4 w-4 rounded border-[#B6A5E0]/30 bg-[#100E1B] accent-[#E3C578]"
                />
                <span>
                  {fallbackToOther
                    ? `${bulkStoryStrictMissing} episode${bulkStoryStrictMissing === 1 ? '' : 's'} only have Full — including Full for those`
                    : 'Include Full cut for episodes without Story Only'}
                </span>
              </label>
            )}
          </div>

          {/* Step 2: Scope picker */}
          {bulkPlan && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#C9C1DC]">Which Episodes</p>
              <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#B6A5E0]/12 bg-[#0B0914] p-1">
                {bulkPlan.unplayedCount > 0 && bulkPlan.unplayedCount < activeTarget.episodes.length && (
                  <button
                    type="button"
                    aria-pressed={scope === 'unplayed'}
                    onClick={() => setScope('unplayed')}
                    className={`min-h-[38px] flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${
                      scope === 'unplayed'
                        ? 'bg-[#7FB3D5]/20 text-[#9CC8E4]'
                        : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                    }`}
                  >
                    Unplayed ({bulkPlan.unplayedCount})
                  </button>
                )}

                {activeTarget.episodes.length > 5 && (
                  <button
                    type="button"
                    aria-pressed={scope === 'next_5'}
                    onClick={() => setScope('next_5')}
                    className={`min-h-[38px] flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${
                      scope === 'next_5'
                        ? 'bg-[#7FB3D5]/20 text-[#9CC8E4]'
                        : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                    }`}
                  >
                    Next 5
                  </button>
                )}

                <button
                  type="button"
                  aria-pressed={scope === 'all'}
                  onClick={() => setScope('all')}
                  className={`min-h-[38px] flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${
                    scope === 'all'
                      ? 'bg-[#7FB3D5]/20 text-[#9CC8E4]'
                      : 'text-[#9D94B4] hover:text-[#E4DFF0]'
                  }`}
                >
                  All ({activeTarget.episodes.length})
                </button>
              </div>
            </div>
          )}

          {/* Storage preview */}
          {bulkPlan && (
            <div className="rounded-xl border border-[#B6A5E0]/10 bg-[#0B0914] px-3.5 py-2.5 text-xs text-[#9D94B4]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[#C9C1DC]">
                  <HardDrive className="h-3.5 w-3.5 text-[#7FB3D5]" aria-hidden="true" />
                  <span>
                    {bulkPlan.targets.length > 0
                      ? `Est. download: ~${formatBytes(bulkPlan.estimatedBytes)}`
                      : 'Nothing new to download in this selection'}
                  </span>
                </span>
                {availableQuotaBytes !== null && (
                  <span className="font-mono-nums text-[11px] text-[#8C82A6]">
                    ~{formatBytes(availableQuotaBytes)} free
                  </span>
                )}
              </div>
              {bulkPlan.alreadyDownloadedCount > 0 && (
                <p className="mt-1 text-[11px] text-[#7D7496]">
                  {bulkPlan.alreadyDownloadedCount} episode
                  {bulkPlan.alreadyDownloadedCount === 1 ? '' : 's'} already downloaded (skipped)
                </p>
              )}
              {availableQuotaBytes !== null && bulkPlan.estimatedBytes > availableQuotaBytes && (
                <p className="mt-1 text-[11px] text-[#E3C578]">
                  This selection may exceed your browser&apos;s available offline space. Consider
                  downloading a smaller batch or Next 5.
                </p>
              )}
            </div>
          )}

          {/* Primary & Secondary Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              {bulkStats && bulkStats.activeCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onCancelDownloadKeys(bulkStats.activeKeys);
                    onClose();
                  }}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#E3C578]/35 bg-[#E3C578]/10 px-3 py-2 text-xs font-medium text-[#E3C578] hover:border-[#E3C578]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E3C578]"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Cancel ({bulkStats.activeCount})</span>
                </button>
              )}

              {bulkStats && bulkStats.downloadedKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onRemoveDownloadKeys(bulkStats.downloadedKeys);
                    onClose();
                  }}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#B6A5E0]/15 bg-[#07060D] px-3 py-2 text-xs font-medium text-[#C9C1DC] hover:border-[#E087A8]/45 hover:text-[#F2A7C3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove {bulkStats.downloadedEpisodes}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={!bulkPlan || bulkPlan.targets.length === 0}
              onClick={() => {
                if (!bulkPlan || bulkPlan.targets.length === 0) return;
                onUpdatePreferences({
                  preferredCut: selectedCutPref,
                  fallbackToOtherCut: fallbackToOther,
                  hasChosenPreference: true,
                });
                onEnqueueBatch(bulkPlan.targets.map((t) => ({ episode: t.episode, cut: t.cut })));
                onClose();
              }}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#7FB3D5] px-5 py-2.5 text-sm font-semibold text-[#07101A] transition-colors hover:bg-[#9CC8E4] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0] sm:flex-initial"
            >
              <ArrowDownToLine className="h-4 w-4" />
              <span>
                {bulkPlan && bulkPlan.targets.length > 0
                  ? `Download ${bulkPlan.targets.length} Episode${bulkPlan.targets.length === 1 ? '' : 's'}`
                  : 'All Saved Offline'}
              </span>
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  );
}
