export interface FeedConfig {
  fullUrl: string;
  bonusUrl: string;
  storyUrl: string;
}

const STORAGE_FEEDS_KEY = 'swm_feed_urls_v1';

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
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

  // 2. Check browser localStorage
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

  return { fullUrl: '', bonusUrl: '', storyUrl: '' };
}

export function saveFeedConfig(config: FeedConfig): void {
  const clean = normalizeFeedConfig(config);
  try {
    localStorage.setItem(STORAGE_FEEDS_KEY, JSON.stringify(clean));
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
