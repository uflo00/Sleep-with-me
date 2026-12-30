import type { CutKind, UnifiedEpisode } from '../types/podcast';

const DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const YEAR_MONTH_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  year: 'numeric',
});

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'other'
  );
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDurationLabel(totalSec: number): string {
  const safe = Number.isFinite(totalSec) ? Math.max(0, Math.floor(totalSec)) : 0;
  if (safe <= 0) return '';
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function formatEpisodeOrderLabel(
  episodeOrder: number | null | undefined,
  episodeOrderEnd?: number | null
): string | null {
  if (episodeOrder == null) return null;
  if (episodeOrderEnd != null && episodeOrderEnd > episodeOrder) {
    return `Ep ${episodeOrder}–${episodeOrderEnd}`;
  }
  return `Ep ${episodeOrder}`;
}

export function formatCompactSeasonLabel(season: string | null | undefined): string | null {
  const trimmed = season?.trim();
  if (!trimmed) return null;
  const seasonOrSeries = /^(?:Season|Series)\s+(\d+)\b/i.exec(trimmed);
  if (seasonOrSeries) return `S${seasonOrSeries[1]}`;
  const collection = /^Collection\s+(\d+)\b/i.exec(trimmed);
  if (collection) return `C${collection[1]}`;
  return trimmed;
}

export function formatCompactSeasonEpisodeLabel(
  season: string | null | undefined,
  episodeOrder: number | null | undefined,
  episodeOrderEnd?: number | null
): string | null {
  const compactSeason = formatCompactSeasonLabel(season);
  const epLabel = formatEpisodeOrderLabel(episodeOrder, episodeOrderEnd);
  if (compactSeason && epLabel) return `${compactSeason} ${epLabel}`;
  return compactSeason || epLabel;
}

export function formatDate(pubDate: string): string {
  if (!pubDate) return '';
  const ts = Date.parse(pubDate);
  if (Number.isNaN(ts)) return '';
  return DATE_FORMATTER.format(new Date(ts));
}

export function formatYearMonth(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  return YEAR_MONTH_FORMATTER.format(new Date(ts));
}

export function feedTypeLabel(ep: UnifiedEpisode): string {
  if (ep.episodeType === 'announcement') return 'Update';
  if (ep.feedOrigin === 'all_night' || ep.episodeType === 'all_night') {
    return ep.series === 'All Intros Compilations' ? 'All Intros' : 'All-Night';
  }
  if (ep.feedOrigin === 'bonus') return 'Bonus';
  if (ep.feedOrigin === 'story_exclusive') return 'Story Exclusive';
  return 'Main Feed';
}

export interface SpecialFeedBadge {
  label: string;
  tone: 'gold' | 'blue' | 'purple' | 'muted';
}

/**
 * Returns a concise badge only for non-default feeds or remasters (omitting
 * standard Main Feed episodes to reduce visual noise on cards).
 */
export function getSpecialFeedBadge(ep: UnifiedEpisode): SpecialFeedBadge | null {
  if (ep.remasterInfo || (ep.originalCut && ep.fullCut?.isRemaster)) {
    return { label: 'Remaster', tone: 'gold' };
  }
  if (ep.episodeType === 'announcement') {
    return { label: 'Update', tone: 'muted' };
  }
  if (ep.feedOrigin === 'bonus') {
    return { label: 'Bonus', tone: 'blue' };
  }
  if (ep.feedOrigin === 'all_night' || ep.episodeType === 'all_night') {
    return {
      label: ep.series === 'All Intros Compilations' ? 'All Intros' : 'All-Night',
      tone: 'purple',
    };
  }
  if (ep.feedOrigin === 'story_exclusive') {
    return { label: 'Story', tone: 'gold' };
  }
  return null;
}

/**
 * Returns the single most recent publication date string for an episode
 * (remastered release date when available, otherwise original pubDate).
 */
export function getLatestEpisodeDate(ep: UnifiedEpisode): string {
  return ep.remasterInfo?.remasteredPubDate || ep.pubDate || '';
}

export function getCutLabel(
  episode: UnifiedEpisode,
  cutKind: CutKind,
  variant: 'short' | 'full' = 'short'
): string {
  if (cutKind === 'story') {
    return episode.storyCut?.isSynthetic ? 'Story ✨' : 'Story Only';
  }
  if (cutKind === 'original') {
    return variant === 'full' ? 'Original Release' : 'Original';
  }
  if (episode.fullCut?.isRemaster) {
    return variant === 'full' ? 'Remastered Cut' : 'Remastered';
  }
  if (episode.episodeType === 'all_night') return 'All-Night';
  if (episode.fullCut?.feed === 'bonus') {
    return variant === 'full' ? 'Bonus Episode' : 'Bonus';
  }
  return variant === 'full' ? 'Full Episode' : 'Full';
}

export function getCutDurationLabel(episode: UnifiedEpisode, cutKind: CutKind): string {
  if (cutKind === 'story') return episode.storyCut?.durationLabel ?? '';
  if (cutKind === 'original') return episode.originalCut?.durationLabel ?? '';
  return episode.fullCut?.durationLabel ?? '';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (bytes >= gb) {
    return `${(bytes / gb).toFixed(bytes >= 10 * gb ? 1 : 2)} GB`;
  }
  if (bytes >= mb) {
    return `${Math.round(bytes / mb)} MB`;
  }
  if (bytes >= kb) {
    return `${Math.round(bytes / kb)} KB`;
  }
  return `${Math.round(bytes)} B`;
}
