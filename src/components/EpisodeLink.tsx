import type { MouseEvent, ReactNode } from 'react';
import type { UnifiedEpisode } from '../types/podcast';

interface EpisodeLinkProps {
  episode: UnifiedEpisode;
  onOpenEpisode?: (episode: UnifiedEpisode) => void;
  className?: string;
  ariaLabel?: string;
  dataVtKey?: string;
  children: ReactNode;
}

/**
 * Permalink anchor to an episode detail page that opens via client-side navigation on normal
 * click while preserving native browser new-tab/window behavior on modifier clicks.
 */
export function EpisodeLink({
  episode,
  onOpenEpisode,
  className,
  ariaLabel,
  dataVtKey,
  children,
}: EpisodeLinkProps) {
  const href = `/episode/${encodeURIComponent(episode.id)}`;

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!onOpenEpisode) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onOpenEpisode(episode);
  };

  return (
    <a
      href={href}
      onClick={handleClick}
      aria-label={ariaLabel}
      data-vt-key={dataVtKey}
      className={className}
    >
      {children}
    </a>
  );
}
