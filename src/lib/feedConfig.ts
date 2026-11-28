export interface FeedConfig {
  fullUrl: string;
  bonusUrl: string;
  storyUrl: string;
}

export const FREE_PUBLIC_FULL_URL = 'https://feed.sleepwithmepodcast.com/';
export const FREE_PUBLIC_STORY_URL = 'https://bedtimestories.feed.sleepwithmepodcast.com/';

export const FREE_PUBLIC_FEEDS: FeedConfig = {
  fullUrl: FREE_PUBLIC_FULL_URL,
  bonusUrl: '',
  storyUrl: FREE_PUBLIC_STORY_URL,
};

const STORAGE_FEEDS_KEY = 'swm_feed_urls_v1';

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeComparableUrl(value: string): string {
  return value.trim().replace(/\/+$/, '').toLowerCase();
}

export function getPublicFeedProxyPath(url: string): string | null {
  const norm = normalizeComparableUrl(url);
  if (norm === normalizeComparableUrl(FREE_PUBLIC_FULL_URL)) {
    return '/api/public-feed/full';
  }
  if (norm === normalizeComparableUrl(FREE_PUBLIC_STORY_URL)) {
    return '/api/public-feed/story';
  }
  return null;
}

export function isUsingFreeFeeds(config: FeedConfig): boolean {
  const normFull = normalizeComparableUrl(config.fullUrl);
  const normBonus = normalizeComparableUrl(config.bonusUrl);
  const normStory = normalizeComparableUrl(config.storyUrl);
  return (
    normFull === normalizeComparableUrl(FREE_PUBLIC_FULL_URL) &&
    normBonus === '' &&
    (normStory === '' || normStory === normalizeComparableUrl(FREE_PUBLIC_STORY_URL))
  );
}

export function normalizeFeedConfig(input: Partial<FeedConfig>): FeedConfig {
  return {
    fullUrl: (input.fullUrl ?? '').trim(),
    bonusUrl: (input.bonusUrl ?? '').trim(),
    storyUrl: (input.storyUrl ?? '').trim(),
  };
}

export function hasAnyFeedConfigured(config: FeedConfig): boolean {
  return (
    isValidHttpUrl(config.fullUrl) ||
    isValidHttpUrl(config.bonusUrl) ||
    isValidHttpUrl(config.storyUrl)
  );
}

export function getFeedSignature(config: FeedConfig): string {
  return `${config.fullUrl}|${config.bonusUrl}|${config.storyUrl}`;
}

export function readHashFeedConfig(): FeedConfig | null {
  if (typeof window === 'undefined' || !window.location.hash) return null;
  const rawHash = window.location.hash.replace(/^#/, '');
  if (!rawHash.includes('full=') && !rawHash.includes('bonus=') && !rawHash.includes('story=')) {
    return null;
  }
  const params = new URLSearchParams(rawHash);
  const parsed = normalizeFeedConfig({
    fullUrl: params.get('full') ?? '',
    bonusUrl: params.get('bonus') ?? '',
    storyUrl: params.get('story') ?? '',
  });
  if (!hasAnyFeedConfigured(parsed)) return null;

  // Save locally and scrub hash from address bar immediately
  saveFeedConfig(parsed);
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    // ignore
  }
  return parsed;
}

export function loadFeedConfig(): FeedConfig {
  // 1. Check URL fragment (#full=...&bonus=...&story=...) first
  const fromHash = readHashFeedConfig();
  if (fromHash) return fromHash;

  // 2. Check browser localStorage (saved paid/custom feeds)
  try {
    const raw = localStorage.getItem(STORAGE_FEEDS_KEY);
    if (raw) {
      const parsed = normalizeFeedConfig(JSON.parse(raw) as Partial<FeedConfig>);
      if (hasAnyFeedConfigured(parsed)) return parsed;
    }
  } catch {
    // ignore storage read error
  }

  // 3. Check dev-preview-only injected secrets (never present in production static builds)
  if (typeof __DEV_SWM_FEEDS__ !== 'undefined' && __DEV_SWM_FEEDS__) {
    const devFeeds = normalizeFeedConfig(__DEV_SWM_FEEDS__);
    if (hasAnyFeedConfigured(devFeeds)) return devFeeds;
  }

  // 4. Default to the free public Sleep With Me RSS feeds
  return { ...FREE_PUBLIC_FEEDS };
}

export function saveFeedConfig(config: FeedConfig): void {
  const clean = normalizeFeedConfig(config);
  try {
    if (isUsingFreeFeeds(clean)) {
      localStorage.removeItem(STORAGE_FEEDS_KEY);
    } else {
      localStorage.setItem(STORAGE_FEEDS_KEY, JSON.stringify(clean));
    }
  } catch {
    // ignore
  }
}

export function clearFeedConfig(): void {
  try {
    localStorage.removeItem(STORAGE_FEEDS_KEY);
  } catch {
    // ignore
  }
}

export function buildBookmarkHashUrl(config: FeedConfig): string {
  const params = new URLSearchParams();
  if (config.fullUrl) params.set('full', config.fullUrl.trim());
  if (config.bonusUrl) params.set('bonus', config.bonusUrl.trim());
  if (config.storyUrl) params.set('story', config.storyUrl.trim());
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#${params.toString()}`;
}
