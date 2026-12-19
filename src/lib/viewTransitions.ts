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

function findVisibleMorphElement(morphKey: string): HTMLElement | null {
  if (typeof document === 'undefined' || !morphKey) return null;
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(morphKey)
      : morphKey.replace(/["\\]/g, '\\$&');
  const candidates = document.querySelectorAll<HTMLElement>(`[data-vt-key="${escaped}"]`);
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

let activeMorphEl: HTMLElement | null = null;

function clearActiveMorph(): void {
  if (activeMorphEl) {
    activeMorphEl.style.viewTransitionName = '';
    activeMorphEl = null;
  }
}

/**
 * Runs a React state update inside the browser's native View Transitions API
 * (`document.startViewTransition`) with directional transition types and optional
 * single-target shared-element morphing (`view-transition-name: shared-artwork`).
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

  clearActiveMorph();

  // Tag only the single visible source element right before the old-state snapshot
  let sourceMorphEl: HTMLElement | null = null;
  if (morphKey) {
    sourceMorphEl = findVisibleMorphElement(morphKey);
    if (sourceMorphEl) {
      sourceMorphEl.style.viewTransitionName = 'shared-artwork';
      activeMorphEl = sourceMorphEl;
    }
  }

  const root = document.documentElement;
  root.dataset.vtDirection = direction;

  const performUpdate = () => {
    flushSync(update);

    // Clear the old node's name (if still mounted) and tag the destination node
    if (sourceMorphEl) {
      sourceMorphEl.style.viewTransitionName = '';
    }
    activeMorphEl = null;

    if (morphKey) {
      const targetMorphEl = findVisibleMorphElement(morphKey);
      if (targetMorphEl) {
        targetMorphEl.style.viewTransitionName = 'shared-artwork';
        activeMorphEl = targetMorphEl;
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
      clearActiveMorph();
      delete root.dataset.vtDirection;
      update();
      return;
    }
  }

  transition.finished
    .catch(() => {
      // Aborted/skipped transitions are expected during rapid clicks
    })
    .finally(() => {
      clearActiveMorph();
      if (root.dataset.vtDirection === direction) {
        delete root.dataset.vtDirection;
      }
    });
}
