export type FeedMode = 'free' | 'paid';

export interface FeedConfig {
  fullUrl: string;
  bonusUrl: string;
  storyUrl: string;
  allIntroAllNightUrl: string;
  snoreTrekUrl: string;
  gbboUrl: string;
}

export const EMPTY_FEED_CONFIG: FeedConfig = {
  fullUrl: '',
  bonusUrl: '',
  storyUrl: '',
  allIntroAllNightUrl: '',
  snoreTrekUrl: '',
  gbboUrl: '',
};

export const FREE_PUBLIC_FULL_URL = 'https://feed.sleepwithmepodcast.com/';
export const FREE_PUBLIC_STORY_URL = 'https://bedtimestories.feed.sleepwithmepodcast.com/';

export const FREE_PUBLIC_FEEDS: FeedConfig = {
  ...EMPTY_FEED_CONFIG,
  fullUrl: FREE_PUBLIC_FULL_URL,
  storyUrl: FREE_PUBLIC_STORY_URL,
};

const STORAGE_FEEDS_KEY = 'swm_feed_urls_v1';
const STORAGE_FEED_MODE_KEY = 'swm_feed_mode_v1';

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
  const normAllNight = normalizeComparableUrl(config.allIntroAllNightUrl);
  const normSnoreTrek = normalizeComparableUrl(config.snoreTrekUrl);
  const normGbbo = normalizeComparableUrl(config.gbboUrl);
  return (
    normFull === normalizeComparableUrl(FREE_PUBLIC_FULL_URL) &&
    normBonus === '' &&
    normAllNight === '' &&
    normSnoreTrek === '' &&
    normGbbo === '' &&
    (normStory === '' || normStory === normalizeComparableUrl(FREE_PUBLIC_STORY_URL))
  );
}

export function normalizeFeedConfig(input: Partial<FeedConfig>): FeedConfig {
  return {
    fullUrl: (input.fullUrl ?? '').trim(),
    bonusUrl: (input.bonusUrl ?? '').trim(),
    storyUrl: (input.storyUrl ?? '').trim(),
    allIntroAllNightUrl: (input.allIntroAllNightUrl ?? '').trim(),
    snoreTrekUrl: (input.snoreTrekUrl ?? '').trim(),
    gbboUrl: (input.gbboUrl ?? '').trim(),
  };
}

export function hasAnyFeedConfigured(config: FeedConfig): boolean {
  return (
    isValidHttpUrl(config.fullUrl) ||
    isValidHttpUrl(config.bonusUrl) ||
    isValidHttpUrl(config.storyUrl) ||
    isValidHttpUrl(config.allIntroAllNightUrl) ||
    isValidHttpUrl(config.snoreTrekUrl) ||
    isValidHttpUrl(config.gbboUrl)
  );
}

export function getFeedSignature(config: FeedConfig): string {
  return [
    config.fullUrl,
    config.bonusUrl,
    config.storyUrl,
    config.allIntroAllNightUrl,
    config.snoreTrekUrl,
    config.gbboUrl,
  ].join('|');
}

export function loadSavedPaidFeeds(): FeedConfig {
  try {
    const raw = localStorage.getItem(STORAGE_FEEDS_KEY);
    if (raw) {
      const parsed = normalizeFeedConfig(JSON.parse(raw) as Partial<FeedConfig>);
      if (hasAnyFeedConfigured(parsed) && !isUsingFreeFeeds(parsed)) {
        return parsed;
      }
    }
  } catch {
    // ignore storage read error
  }

  if (typeof __DEV_SWM_FEEDS__ !== 'undefined' && __DEV_SWM_FEEDS__) {
    const devFeeds = normalizeFeedConfig(__DEV_SWM_FEEDS__);
    if (hasAnyFeedConfigured(devFeeds) && !isUsingFreeFeeds(devFeeds)) {
      return devFeeds;
    }
  }

  return { ...EMPTY_FEED_CONFIG };
}

export function savePaidFeeds(config: FeedConfig, activatePaid = true): void {
  const clean = normalizeFeedConfig(config);
  try {
    if (hasAnyFeedConfigured(clean) && !isUsingFreeFeeds(clean)) {
      localStorage.setItem(STORAGE_FEEDS_KEY, JSON.stringify(clean));
      if (activatePaid) {
        localStorage.setItem(STORAGE_FEED_MODE_KEY, 'paid');
      }
    }
  } catch {
    // ignore
  }
}

export function setFeedMode(mode: FeedMode): void {
  try {
    localStorage.setItem(STORAGE_FEED_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export function clearSavedPaidFeeds(): void {
  try {
    localStorage.removeItem(STORAGE_FEEDS_KEY);
    localStorage.setItem(STORAGE_FEED_MODE_KEY, 'free');
  } catch {
    // ignore
  }
}

export function readHashFeedConfig(): FeedConfig | null {
  if (typeof window === 'undefined' || !window.location.hash) return null;
  const rawHash = window.location.hash.replace(/^#/, '');
  if (
    !rawHash.includes('full=') &&
    !rawHash.includes('bonus=') &&
    !rawHash.includes('story=') &&
    !rawHash.includes('allnight=') &&
    !rawHash.includes('tng=') &&
    !rawHash.includes('gbbo=')
  ) {
    return null;
  }
  const params = new URLSearchParams(rawHash);
  const parsed = normalizeFeedConfig({
    fullUrl: params.get('full') ?? '',
    bonusUrl: params.get('bonus') ?? '',
    storyUrl: params.get('story') ?? '',
    allIntroAllNightUrl: params.get('allnight') ?? '',
    snoreTrekUrl: params.get('tng') ?? '',
    gbboUrl: params.get('gbbo') ?? '',
  });
  if (!hasAnyFeedConfigured(parsed)) return null;

  // Save locally as paid feeds, activate paid mode, and scrub hash immediately
  savePaidFeeds(parsed, true);
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    // ignore
  }
  return parsed;
}

export function loadFeedState(): {
  mode: FeedMode;
  paidFeeds: FeedConfig;
  activeConfig: FeedConfig;
} {
  // 1. Check URL fragment (#full=...&bonus=...&story=...&allnight=...&tng=...&gbbo=...)
  const fromHash = readHashFeedConfig();
  if (fromHash) {
    return {
      mode: 'paid',
      paidFeeds: fromHash,
      activeConfig: fromHash,
    };
  }

  const savedPaid = loadSavedPaidFeeds();
  const hasPaid = hasAnyFeedConfigured(savedPaid);

  let storedMode: FeedMode | null = null;
  try {
    const rawMode = localStorage.getItem(STORAGE_FEED_MODE_KEY);
    if (rawMode === 'free' || rawMode === 'paid') {
      storedMode = rawMode;
    }
  } catch {
    // ignore
  }

  // Respect explicit mode choice; if none stored yet, default to paid when paid URLs exist, else free
  const mode: FeedMode =
    storedMode === 'free' ? 'free' : storedMode === 'paid' && hasPaid ? 'paid' : hasPaid ? 'paid' : 'free';

  return {
    mode,
    paidFeeds: savedPaid,
    activeConfig: mode === 'paid' && hasPaid ? savedPaid : { ...FREE_PUBLIC_FEEDS },
  };
}

export function loadFeedConfig(): FeedConfig {
  return loadFeedState().activeConfig;
}

export function saveFeedConfig(config: FeedConfig): void {
  const clean = normalizeFeedConfig(config);
  if (isUsingFreeFeeds(clean)) {
    setFeedMode('free');
  } else {
    savePaidFeeds(clean, true);
  }
}

export function buildBookmarkHashUrl(config: FeedConfig): string {
  const params = new URLSearchParams();
  if (config.fullUrl) params.set('full', config.fullUrl.trim());
  if (config.bonusUrl) params.set('bonus', config.bonusUrl.trim());
  if (config.storyUrl) params.set('story', config.storyUrl.trim());
  if (config.allIntroAllNightUrl) params.set('allnight', config.allIntroAllNightUrl.trim());
  if (config.snoreTrekUrl) params.set('tng', config.snoreTrekUrl.trim());
  if (config.gbboUrl) params.set('gbbo', config.gbboUrl.trim());
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#${params.toString()}`;
}
