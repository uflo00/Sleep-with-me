import { memo } from 'react';
import { AlertCircle, ArrowDownToLine, CheckCircle2, Loader2, X } from 'lucide-react';
import type { DownloadJobState, OfflineDownloadMeta, UnifiedEpisode } from '../types/podcast';
import { makeOfflineKey } from '../lib/offlinePlanner';

interface OfflineDownloadButtonProps {
  episode: UnifiedEpisode;
  downloadedMap: Record<string, OfflineDownloadMeta>;
  jobs: Record<string, DownloadJobState>;
  onRequestEpisodeDownload: (episode: UnifiedEpisode) => void;
  onManageEpisodeDownloads: (episode: UnifiedEpisode) => void;
  onCancelDownload: (key: string) => void;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

export const OfflineDownloadButton = memo(function OfflineDownloadButton({
  episode,
  downloadedMap,
  jobs,
  onRequestEpisodeDownload,
  onManageEpisodeDownloads,
  onCancelDownload,
  size = 'sm',
  className = '',
}: OfflineDownloadButtonProps) {
  const keys = [
    makeOfflineKey(episode.id, 'full'),
    makeOfflineKey(episode.id, 'story'),
    makeOfflineKey(episode.id, 'original'),
  ];

  const savedMetas = keys.map((k) => downloadedMap[k]).filter(Boolean);
  const activeJob = keys
    .map((k) => jobs[k])
    .find((j) => j && (j.status === 'downloading' || j.status === 'queued'));
  const errorJob = keys.map((k) => jobs[k]).find((j) => j && j.status === 'error');

  const btnDims =
    size === 'md'
      ? 'min-h-[40px] min-w-[40px]'
      : size === 'xs'
        ? 'min-h-[30px] min-w-[30px]'
        : 'min-h-[36px] min-w-[36px]';
  const iconDims = size === 'xs' ? 'h-3.5 w-3.5' : 'h-4 w-4';

  if (activeJob) {
    const pct = Math.round(activeJob.progress * 100);
    const radius = 8;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - Math.max(0.06, activeJob.progress));

    return (
      <button
        type="button"
        onClick={() => onCancelDownload(activeJob.key)}
        aria-label={`Cancel offline download for ${episode.displayTitle} (${pct}%)`}
        title={
          activeJob.status === 'queued'
            ? 'Queued for offline · tap to cancel'
            : `Downloading offline (${pct}%) · tap to cancel`
        }
        className={`group relative inline-flex ${btnDims} shrink-0 items-center justify-center rounded-lg border border-[#7FB3D5]/40 bg-[#7FB3D5]/12 text-[#9CC8E4] transition-colors hover:border-[#E3C578]/50 hover:bg-[#E3C578]/12 hover:text-[#E3C578] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${className}`}
      >
        {activeJob.status === 'queued' || activeJob.progress <= 0 ? (
          <Loader2 className={`${iconDims} animate-spin group-hover:hidden`} aria-hidden="true" />
        ) : (
          <svg
            viewBox="0 0 22 22"
            className={`${iconDims} -rotate-90 group-hover:hidden`}
            aria-hidden="true"
          >
            <circle
              cx="11"
              cy="11"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="2.2"
            />
            <circle
              cx="11"
              cy="11"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
        )}
        <X className={`hidden ${iconDims} group-hover:block`} aria-hidden="true" />
      </button>
    );
  }

  if (savedMetas.length > 0) {
    const cutNames = savedMetas
      .map((m) => (m.cutKind === 'story' ? 'Story Only' : m.cutKind === 'original' ? 'Original' : 'Full'))
      .join(' & ');

    return (
      <button
        type="button"
        onClick={() => onManageEpisodeDownloads(episode)}
        aria-label={`Saved offline (${cutNames}) — manage offline cuts for ${episode.displayTitle}`}
        title={`Saved offline (${cutNames}) · tap to manage`}
        className={`inline-flex ${btnDims} shrink-0 items-center justify-center rounded-lg border border-[#7FB3D5]/35 bg-[#7FB3D5]/14 text-[#9CC8E4] transition-colors hover:border-[#7FB3D5]/65 hover:bg-[#7FB3D5]/22 hover:text-[#CBE3F4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${className}`}
      >
        <CheckCircle2 className={iconDims} aria-hidden="true" />
      </button>
    );
  }

  if (errorJob) {
    return (
      <button
        type="button"
        onClick={() => onManageEpisodeDownloads(episode)}
        aria-label={`Download failed for ${episode.displayTitle}: ${errorJob.error ?? 'Error'}. Tap to retry.`}
        title={errorJob.error || 'Download failed · tap to retry'}
        className={`inline-flex ${btnDims} shrink-0 items-center justify-center rounded-lg border border-[#E3C578]/40 bg-[#E3C578]/12 text-[#E3C578] transition-colors hover:border-[#E3C578]/70 hover:bg-[#E3C578]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E3C578] ${className}`}
      >
        <AlertCircle className={iconDims} aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onRequestEpisodeDownload(episode)}
      aria-label={`Download ${episode.displayTitle} for offline listening`}
      title="Save for offline listening"
      className={`inline-flex ${btnDims} shrink-0 items-center justify-center rounded-lg border border-[#B6A5E0]/12 bg-[#0B0914] text-[#9D94B4] transition-colors hover:border-[#7FB3D5]/45 hover:bg-[#141A2B] hover:text-[#9CC8E4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7FB3D5] ${className}`}
    >
      <ArrowDownToLine className={iconDims} aria-hidden="true" />
    </button>
  );
});
