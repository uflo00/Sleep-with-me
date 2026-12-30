import {
  getDefaultPodcastApp,
  getOrderedPodcastApps,
  PODCAST_APPS,
  type PodcastAppDefinition,
  type PodcastAppId,
  type PodcastPlatform,
} from './podcastFeeds';

const PREFERRED_PODCAST_APP_KEY = 'swm_preferred_podcast_app_v1';
const VALID_APP_IDS = new Set<string>(PODCAST_APPS.map((a) => a.id));

export function detectPodcastPlatform(): PodcastPlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  if (/iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) {
    return 'android';
  }
  if (/Macintosh|Mac OS X/i.test(ua)) {
    return 'macos';
  }
  return 'desktop';
}

export function loadPreferredPodcastApp(platform: PodcastPlatform): PodcastAppId {
  try {
    const raw = localStorage.getItem(PREFERRED_PODCAST_APP_KEY);
    if (raw && VALID_APP_IDS.has(raw)) {
      return raw as PodcastAppId;
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultPodcastApp(platform);
}

export function savePreferredPodcastApp(appId: PodcastAppId): void {
  try {
    localStorage.setItem(PREFERRED_PODCAST_APP_KEY, appId);
  } catch {
    // ignore storage errors
  }
}

export function getClientOrderedPodcastApps(platform: PodcastPlatform): PodcastAppDefinition[] {
  return getOrderedPodcastApps(platform);
}

export function downloadOpmlFile(opmlXml: string, filename = 'sleep-with-me-feeds.opml'): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([opmlXml], { type: 'text/x-opml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}
