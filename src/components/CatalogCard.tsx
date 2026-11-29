import { memo } from 'react';
import { Check, CheckCircle2, ChevronRight, Heart } from 'lucide-react';
import type { ScopeLapStats } from '../lib/episodeProgress';
import { ArtworkImage } from './ArtworkImage';

interface CatalogCardProps {
  title: string;
  artworkSrc: string;
  fallbackArtworkSrc: string;
  metaItems: string[];
  stats?: ScopeLapStats;
  offlineCount?: number;
  liked: boolean;
  onSelect: () => void;
  onToggleLike: () => void;
}

/**
 * Unified 2-up illustrated card for both Series (Level 2) and Sub-Series (Level 3)
 * in the SeriesDirectory catalog view.
 */
export const CatalogCard = memo(function CatalogCard({
  title,
  artworkSrc,
  fallbackArtworkSrc,
  metaItems,
  stats,
  offlineCount = 0,
  liked,
  onSelect,
  onToggleLike,
}: CatalogCardProps) {
  const ratio = stats && stats.total > 0 ? Math.min(1, stats.doneThisLap / stats.total) : 0;

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-2xl border border-[#B6A5E0]/14 bg-[#100E1B] transition-all hover:border-[#A288D9]/50 hover:bg-[#161224]">
      <button
        type="button"
        onClick={onSelect}
        className="flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A288D9]"
      >
        {/* Illustrated Cover */}
        <span className="relative block aspect-square w-full overflow-hidden bg-[#181428]">
          <ArtworkImage
            src={artworkSrc}
            fallbackSrc={fallbackArtworkSrc}
            alt={`${title} artwork`}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#100E1B]/80 via-[#100E1B]/20 to-transparent"
          />

          {stats && stats.hasActivity && (
            <span
              className={`pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono-nums text-[10px] font-medium backdrop-blur-md sm:text-[11px] ${
                stats.isAllCaughtUpOnLap
                  ? 'border-[#7EC8B0]/45 bg-[#0C1917]/85 text-[#8ED6BE]'
                  : stats.currentLap >= 2
                    ? 'border-[#E3C578]/45 bg-[#1B150B]/85 text-[#E3C578]'
                    : 'border-[#A288D9]/40 bg-[#120D1E]/85 text-[#D0C1F0]'
              }`}
            >
              {stats.isAllCaughtUpOnLap && (
                <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              <span>
                {stats.isAllCaughtUpOnLap
                  ? stats.completedLaps >= 2
                    ? `${stats.completedLaps} laps`
                    : 'Finished'
                  : stats.currentLap >= 2
                    ? `Lap ${stats.currentLap} · ${stats.doneThisLap}/${stats.total}`
                    : `${stats.doneThisLap}/${stats.total} listened`}
              </span>
            </span>
          )}

          {offlineCount > 0 && (
            <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full border border-[#7FB3D5]/45 bg-[#0A141E]/85 px-2 py-0.5 font-mono-nums text-[10px] font-medium text-[#9CC8E4] backdrop-blur-md sm:text-[11px]">
              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                {stats && stats.total > 0 && offlineCount >= stats.total
                  ? 'Offline'
                  : `${offlineCount} offline`}
              </span>
            </span>
          )}
        </span>

        {/* Card Body */}
        <span className="flex flex-1 flex-col justify-between p-3 sm:p-3.5">
          <span className="flex items-start justify-between gap-1.5">
            <span className="line-clamp-2 font-display text-sm font-semibold leading-snug text-[#E4DFF0] group-hover:text-white sm:text-[15px]">
              {title}
            </span>
            <ChevronRight
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-[#6C6384] transition-transform group-hover:translate-x-0.5 group-hover:text-[#A288D9]"
            />
          </span>

          <span className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono-nums text-[11px] text-[#9D94B4] sm:text-xs">
            {metaItems.map((meta, idx) => (
              <span key={`${meta}-${idx}`} className="inline-flex items-center gap-1.5">
                {idx > 0 && <span aria-hidden="true">·</span>}
                <span>{meta}</span>
              </span>
            ))}
          </span>
        </span>
      </button>

      <button
        type="button"
        onClick={onToggleLike}
        aria-pressed={liked}
        aria-label={liked ? `Unlike ${title}` : `Like ${title}`}
        title={liked ? 'Liked · pinned on Continue' : 'Like series'}
        className={`absolute right-2 top-2 z-10 flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A288D9] ${
          liked
            ? 'border-[#E087A8]/55 bg-[#120D1E]/85 text-[#E087A8]'
            : 'border-white/15 bg-[#090711]/65 text-[#E4DFF0]/80 hover:bg-[#120D1E]/85 hover:text-white'
        }`}
      >
        <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
      </button>

      {stats && stats.hasActivity && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-[#1C1730]">
          <div
            className={`h-full ${
              stats.isAllCaughtUpOnLap
                ? 'bg-[#7EC8B0]/85'
                : stats.currentLap >= 2
                  ? 'bg-[#E3C578]'
                  : 'bg-[#A288D9]'
            }`}
            style={{ width: `${Math.max(8, Math.round(ratio * 100))}%` }}
          />
        </div>
      )}
    </div>
  );
});
