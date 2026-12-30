import type { FeedKind } from '../types/podcast';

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

export interface FeedDefinition {
  key: FeedConfigKey;
  envVar: string;
  label: string;
  tier: 'borebuds' | 'supporter';
  feedKind: FeedKind;
  /** When set, items from this curated feed are merged across full/story/all_night with this series hint. */
  curatedSeriesHint?: string;
}

/**
 * Single declarative registry of supported podcast feed slots.
 * Pure runtime-agnostic module shared by browser settings, catalog client, and Node sync scripts.
 */
export const FEED_DEFINITIONS: readonly FeedDefinition[] = [
  {
    key: 'fullUrl',
    envVar: 'SWM_FULL_FEED_URL',
    label: 'Full Episodes',
    tier: 'borebuds',
    feedKind: 'full',
  },
  {
    key: 'bonusUrl',
    envVar: 'SWM_BONUS_FEED_URL',
    label: 'Bonus Episodes',
    tier: 'borebuds',
    feedKind: 'bonus',
  },
  {
    key: 'storyUrl',
    envVar: 'SWM_STORY_FEED_URL',
    label: 'Story Only',
    tier: 'borebuds',
    feedKind: 'story',
  },
  {
    key: 'allIntroAllNightUrl',
    envVar: 'SWM_ALLNIGHT_FEED_URL',
    label: 'All Intro / All Nights',
    tier: 'supporter',
    feedKind: 'all_night',
  },
  {
    key: 'snoreTrekUrl',
    envVar: 'SWM_SNORETREK_FEED_URL',
    label: 'Snore Trek TNG',
    tier: 'supporter',
    feedKind: 'full',
    curatedSeriesHint: 'Star Trek',
  },
  {
    key: 'gbboUrl',
    envVar: 'SWM_GBBO_FEED_URL',
    label: 'Great British Bake You Off to Sleep',
    tier: 'supporter',
    feedKind: 'full',
    curatedSeriesHint: 'Great British Bake Off to Sleep',
  },
] as const;

export const FEED_CONFIG_KEYS: readonly FeedConfigKey[] = FEED_DEFINITIONS.map((d) => d.key);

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
