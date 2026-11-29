export type FeedMode = 'free' | 'paid';

export interface FeedConfig {
  fullUrl: string;
  bonusUrl: string;
  storyUrl: string;
  allIntroAllNightUrl: string;
  snoreTrekUrl: string;
  gbboUrl: string;
}

export type FeedConfigKey = keyof FeedConfig;

interface FeedFieldDescriptor {
  key: FeedConfigKey;
  hashParam: string;
}

export const FEED_FIELD_DESCRIPTORS: readonly FeedFieldDescriptor[] = [
  { key: 'fullUrl', hashParam: 'full' },
  { key: 'bonusUrl', hashParam: 'bonus' },
  { key: 'storyUrl', hashParam: 'story' },
  { key: 'allIntroAllNightUrl', hashParam: 'allnight' },
  { key: 'snoreTrekUrl', hashParam: 'tng' },
  { key: 'gbboUrl', hashParam: 'gbbo' },
] as const;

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

export function isValidHttpUrl(value: string): boolean {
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
  const normStory = normalizeComparableUrl(config.storyUrl);
  return (
    normFull === normalizeComparableUrl(FREE_PUBLIC_FULL_URL) &&
    normalizeComparableUrl(config.bonusUrl) === '' &&
    normalizeComparableUrl(config.allIntroAllNightUrl) === '' &&
    normalizeComparableUrl(config.snoreTrekUrl) === '' &&
    normalizeComparableUrl(config.gbboUrl) === '' &&
    (normStory === '' || normStory === normalizeComparableUrl(FREE_PUBLIC_STORY_URL))
  );
}

export function normalizeFeedConfig(input: Partial<FeedConfig> | null | undefined): FeedConfig {
  const source = input && typeof input === 'object' ? input : {};
  const result = { ...EMPTY_FEED_CONFIG };
  for (const { key } of FEED_FIELD_DESCRIPTORS) {
    const val = source[key];
    result[key] = typeof val === 'string' ? val.trim() : '';
  }
  return result;
}

/** Strips any non-HTTP(S) values so invalid or unsafe URLs are never persisted. */
export function sanitizeFeedConfigUrls(
  config: Partial<FeedConfig> | null | undefined
): FeedConfig {
  const clean = normalizeFeedConfig(config);
  for (const { key } of FEED_FIELD_DESCRIPTORS) {
    if (clean[key] && !isValidHttpUrl(clean[key])) {
      clean[key] = '';
    }
  }
  return clean;
}

export function hasAnyFeedConfigured(config: FeedConfig): boolean {
  return FEED_FIELD_DESCRIPTORS.some(({ key }) => isValidHttpUrl(config[key]));
}

export function getFeedSignature(config: FeedConfig): string {
  return FEED_FIELD_DESCRIPTORS.map(({ key }) => encodeURIComponent(config[key].trim())).join('|');
}

export function loadSavedPaidFeeds(): FeedConfig {
  try {
    const raw = localStorage.getItem(STORAGE_FEEDS_KEY);
    if (raw) {
      const parsed = sanitizeFeedConfigUrls(JSON.parse(raw) as Partial<FeedConfig>);
      if (hasAnyFeedConfigured(parsed) && !isUsingFreeFeeds(parsed)) {
        return parsed;
      }
    }
  } catch {
    // ignore storage read error
  }

  if (typeof __DEV_SWM_FEEDS__ !== 'undefined' && __DEV_SWM_FEEDS__) {
    const devFeeds = sanitizeFeedConfigUrls(__DEV_SWM_FEEDS__);
    if (hasAnyFeedConfigured(devFeeds) && !isUsingFreeFeeds(devFeeds)) {
      return devFeeds;
    }
  }

  return { ...EMPTY_FEED_CONFIG };
}

export function savePaidFeeds(config: FeedConfig, activatePaid = true): void {
  const clean = sanitizeFeedConfigUrls(config);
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

/**
 * Purely parses a `#full=...&bonus=...` bookmark hash without mutating browser history or storage.
 * Call `scrubFeedHashFromLocation()` inside a `useEffect` after reading.
 */
export function parseHashFeedConfig(hash?: string): FeedConfig | null {
  const raw =
    hash !== undefined
      ? hash
      : typeof window !== 'undefined'
        ? window.location.hash
        : '';
  if (!raw) return null;

  const trimmed = raw.replace(/^#/, '');
  const hasKnownParam = FEED_FIELD_DESCRIPTORS.some(({ hashParam }) =>
    trimmed.includes(`${hashParam}=`)
  );
  if (!hasKnownParam) return null;

  const params = new URLSearchParams(trimmed);
  const candidate: Partial<FeedConfig> = {};
  for (const { key, hashParam } of FEED_FIELD_DESCRIPTORS) {
    candidate[key] = params.get(hashParam) ?? '';
  }

  const sanitized = sanitizeFeedConfigUrls(normalizeFeedConfig(candidate));
  return hasAnyFeedConfigured(sanitized) ? sanitized : null;
}

export function scrubFeedHashFromLocation(): void {
  if (typeof window === 'undefined' || !window.location.hash) return;
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    // ignore
  }
}

export function loadFeedState(): {
  mode: FeedMode;
  paidFeeds: FeedConfig;
  activeConfig: FeedConfig;
  importedFromHash: FeedConfig | null;
} {
  const fromHash = parseHashFeedConfig();
  if (fromHash) {
    if (isUsingFreeFeeds(fromHash)) {
      const savedPaid = loadSavedPaidFeeds();
      return {
        mode: 'free',
        paidFeeds: savedPaid,
        activeConfig: { ...FREE_PUBLIC_FEEDS },
        importedFromHash: fromHash,
      };
    }
    return {
      mode: 'paid',
      paidFeeds: fromHash,
      activeConfig: fromHash,
      importedFromHash: fromHash,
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
    storedMode === 'free'
      ? 'free'
      : storedMode === 'paid' && hasPaid
        ? 'paid'
        : hasPaid
          ? 'paid'
          : 'free';

  return {
    mode,
    paidFeeds: savedPaid,
    activeConfig: mode === 'paid' && hasPaid ? savedPaid : { ...FREE_PUBLIC_FEEDS },
    importedFromHash: null,
  };
}

export function buildBookmarkHashUrl(config: FeedConfig): string {
  const params = new URLSearchParams();
  for (const { key, hashParam } of FEED_FIELD_DESCRIPTORS) {
    const trimmed = config[key].trim();
    if (trimmed) params.set(hashParam, trimmed);
  }
  const base =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : '';
  return `${base}#${params.toString()}`;
}
