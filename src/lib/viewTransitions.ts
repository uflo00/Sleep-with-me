import { flushSync } from 'react-dom';
import type { NavTab, SeriesHierarchyPath } from '../types/podcast';
import { slugify } from './format';

export type ViewTransitionDirection =
  | 'tab-left'
  | 'tab-right'
  | 'nav-forward'
  | 'nav-back'
  | 'crossfade';

export interface AppViewTransitionOptions {
  direction?: ViewTransitionDirection;
  /**
   * Optional shared-element identifier matching a `[data-vt-key="..."]` DOM node
   * present in both the old and new views (e.g. `ep:<id>` or `series:<slug>`).
   */
  morphKey?: string | null;
}

interface ViewTransitionLike {
  finished: Promise<void>;
  ready: Promise<void>;
  updateCallbackDone: Promise<void>;
  skipTransition?: () => void;
}

type StartViewTransitionFn = (
  arg:
    | (() => void | Promise<void>)
    | { update: () => void | Promise<void>; types?: string[] }
) => ViewTransitionLike;

const TAB_ORDER: Record<NavTab, number> = {
  home: 0,
  series: 1,
  continue: 2,
  downloads: 3,
  feeds: 4,
};

export function getTabTransitionDirection(from: NavTab, to: NavTab): ViewTransitionDirection {
  if (from === to) return 'crossfade';
  return TAB_ORDER[to] > TAB_ORDER[from] ? 'tab-left' : 'tab-right';
}

export function getSeriesPathDepth(path: SeriesHierarchyPath): number {
  let depth = 0;
  if (path.categoryId) depth += 1;
  if (path.seriesName) depth += 1;
  if (path.subSeriesName) depth += 1;
  if (path.showAllEpisodes) depth += 1;
  return depth;
}

export function makeEpisodeMorphKey(episodeId: string): string {
  return `ep:${episodeId}`;
}

export function makeSeriesMorphKey(seriesName: string, subSeriesName?: string | null): string {
  return subSeriesName
    ? `subseries:${slugify(seriesName)}--${slugify(subSeriesName)}`
    : `series:${slugify(seriesName)}`;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function findVisibleElementByAttr(attr: string, value: string): HTMLElement | null {
  if (typeof document === 'undefined' || !value) return null;
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(value)
      : value.replace(/["\\]/g, '\\$&');
  const candidates = document.querySelectorAll<HTMLElement>(`[${attr}="${escaped}"]`);
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

const activeMorphEls: HTMLElement[] = [];
let activeTransitionId = 0;

function registerMorphEl(el: HTMLElement | null, name: string): HTMLElement | null {
  if (!el) return null;
  el.style.viewTransitionName = name;
  activeMorphEls.push(el);
  return el;
}

function clearActiveMorphs(): void {
  while (activeMorphEls.length > 0) {
    const el = activeMorphEls.pop();
    if (el) el.style.viewTransitionName = '';
  }
}

/**
 * Runs a React state update inside the browser's native View Transitions API
 * (`document.startViewTransition`) with directional transition types and optional
 * single-target shared-element morphing (`shared-artwork` + `shared-card`).
 *
 * Gracefully degrades to a synchronous update when unsupported or when the user
 * prefers reduced motion.
 */
export function startAppViewTransition(
  update: () => void,
  options: AppViewTransitionOptions = {}
): void {
  if (typeof document === 'undefined' || prefersReducedMotion()) {
    update();
    return;
  }

  const doc = document as Document & { startViewTransition?: StartViewTransitionFn };
  if (typeof doc.startViewTransition !== 'function') {
    update();
    return;
  }

  const direction = options.direction ?? 'crossfade';
  const morphKey = options.morphKey ?? null;
  const transitionId = ++activeTransitionId;

  clearActiveMorphs();

  // Tag only the single visible source element(s) right before the old-state snapshot
  let sourceArtEl: HTMLElement | null = null;
  let sourceCardEl: HTMLElement | null = null;
  if (morphKey) {
    sourceArtEl = registerMorphEl(
      findVisibleElementByAttr('data-vt-key', morphKey),
      'shared-artwork'
    );
    sourceCardEl = registerMorphEl(
      findVisibleElementByAttr('data-vt-card', morphKey),
      'shared-card'
    );
  }

  const root = document.documentElement;
  root.dataset.vtDirection = direction;

  const performUpdate = () => {
    flushSync(update);

    // If superseded by a newer transition, preserve the React state update above
    // without mutating morph elements that now belong to the newer transition.
    if (transitionId !== activeTransitionId) return;

    // Clear old names before tagging the destination elements
    clearActiveMorphs();

    if (morphKey) {
      if (sourceArtEl) {
        registerMorphEl(findVisibleElementByAttr('data-vt-key', morphKey), 'shared-artwork');
      }
      if (sourceCardEl) {
        registerMorphEl(findVisibleElementByAttr('data-vt-card', morphKey), 'shared-card');
      }
    }
  };

  let transition: ViewTransitionLike | undefined;
  try {
    // Prefer modern View Transition Types ({ update, types }) when supported
    transition = doc.startViewTransition({
      update: performUpdate,
      types: [direction],
    });
  } catch {
    try {
      transition = doc.startViewTransition(performUpdate);
    } catch {
      if (transitionId === activeTransitionId) {
        clearActiveMorphs();
        delete root.dataset.vtDirection;
      }
      update();
      return;
    }
  }

  transition.finished
    .catch(() => {
      // Aborted/skipped transitions are expected during rapid clicks
    })
    .finally(() => {
      if (transitionId !== activeTransitionId) return;
      clearActiveMorphs();
      delete root.dataset.vtDirection;
    });
}
