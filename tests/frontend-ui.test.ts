import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import React, { StrictMode, act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { BedtimePlayerSheet } from '../src/components/BedtimePlayerSheet.tsx';
import { CatalogSeasonList, type SeasonGroup } from '../src/components/CatalogSeasonList.tsx';
import { ContinueSeriesView } from '../src/components/ContinueSeriesView.tsx';
import { DownloadsView } from '../src/components/DownloadsView.tsx';
import { EpisodeDetailView } from '../src/components/EpisodeDetailView.tsx';
import { FeedsDirectoryView } from '../src/components/FeedsDirectoryView.tsx';
import { InstallPromoBanner } from '../src/components/InstallPromoBanner.tsx';
import {
  acquireBodyScrollLock,
  getBodyScrollLockCount,
  ModalDialog,
  releaseBodyScrollLock,
} from '../src/components/ModalDialog.tsx';
import { OfflineDownloadSheet } from '../src/components/OfflineDownloadSheet.tsx';
import { PlayerDock } from '../src/components/PlayerDock.tsx';
import { SeriesDirectory } from '../src/components/SeriesDirectory.tsx';
import { SeriesRssSplitButton } from '../src/components/SeriesRssSplitButton.tsx';
import { SettingsModal } from '../src/components/SettingsModal.tsx';
import { TopNav } from '../src/components/TopNav.tsx';
import { SeriesNavBar } from '../src/components/series/SeriesNavBar.tsx';
import { useAppRouting } from '../src/hooks/useAppRouting.ts';
import type { ContinueSeriesItem } from '../src/lib/continueSeries.ts';
import { EMPTY_FEED_CONFIG } from '../src/lib/feedConfig.ts';
import {
  PODCAST_APPS,
  type FeedsManifest,
} from '../src/lib/podcastFeeds.ts';
import type {
  AudioCut,
  CutKind,
  DownloadJobState,
  ProgressEntry,
  SeriesCategorySummary,
  SeriesSummary,
  UnifiedEpisode,
} from '../src/types/podcast.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function makeCut(overrides?: Partial<AudioCut>): AudioCut {
  return {
    kind: 'full',
    feed: 'full',
    title: 'Full Episode',
    audioUrl: 'https://cdn.example.com/ep.mp3',
    durationSec: 3600,
    durationLabel: '60m',
    pubDate: '2025-01-15T00:00:00Z',
    guid: 'guid-full-1',
    ...overrides,
  };
}

function makeEpisode(overrides?: Partial<UnifiedEpisode>): UnifiedEpisode {
  const fullCut = makeCut();
  const storyCut = makeCut({
    kind: 'story',
    feed: 'story',
    title: 'Story Only',
    audioUrl: 'https://cdn.example.com/ep-story.mp3',
    durationSec: 2100,
    durationLabel: '35m',
    guid: 'guid-story-1',
  });
  return {
    id: 'ep-snore-1',
    title: 'Encounter at Farpoint',
    displayTitle: 'Encounter at Farpoint',
    description: 'A gentle bedtime recap.',
    episodeNumber: '101',
    vaultNumber: null,
    seasonOrder: 1,
    episodeOrder: 1,
    episodeOrderEnd: null,
    series: 'Snore Trek',
    subSeries: 'The Next Generation',
    season: 'Season 1',
    category: 'tv-film',
    categoryLabel: 'TV & Film Recaps',
    episodeType: 'main',
    feedOrigin: 'full',
    tags: [],
    pubDate: '2025-01-15T00:00:00Z',
    timestamp: Date.parse('2025-01-15T00:00:00Z'),
    artworkUrl: '/artwork/series/snore-trek.jpg',
    fallbackArtwork: '/artwork/default-cover.svg',
    fullCut,
    storyCut,
    originalCut: null,
    ...overrides,
  };
}

function makeManifest(): FeedsManifest {
  return {
    version: 1,
    builtAt: '2026-01-01T00:00:00Z',
    mappingUpdatedAt: '2026-01-01T00:00:00Z',
    hasFreeFeeds: true,
    hasPlusTemplates: true,
    plusDefaultPrefixes: {},
    entries: [
      {
        slug: 'snore-trek',
        title: 'Snore Trek',
        series: 'Snore Trek',
        subSeries: null,
        category: 'tv-film',
        categoryLabel: 'TV & Film Recaps',
        isSerial: true,
        artworkUrl: '/artwork/series/snore-trek.jpg',
        freeFullCount: 12,
        freeStoryCount: 10,
        plusFullCount: 40,
        plusStoryCount: 38,
        plusFullSlots: ['full'],
        plusStorySlots: ['story'],
      },
    ],
  };
}

// ============================================================================
// Lightweight in-memory DOM harness for React 19 createRoot + act tests
// ============================================================================

type ListenerFn = (event: FakeEvent) => void;

interface FakeEvent {
  type: string;
  target: FakeNode | null;
  currentTarget: FakeNode | null;
  bubbles: boolean;
  defaultPrevented: boolean;
  cancelBubble: boolean;
  button?: number;
  clientX?: number;
  clientY?: number;
  key?: string;
  touches?: Array<{ clientX: number; clientY: number }>;
  preventDefault: () => void;
  stopPropagation: () => void;
}

function createFakeEvent(type: string, init: Partial<FakeEvent> = {}): FakeEvent {
  const ev: FakeEvent = {
    type,
    target: null,
    currentTarget: null,
    bubbles: init.bubbles ?? true,
    defaultPrevented: false,
    cancelBubble: false,
    button: init.button,
    clientX: init.clientX,
    clientY: init.clientY,
    key: init.key,
    touches: init.touches,
    preventDefault() {
      ev.defaultPrevented = true;
    },
    stopPropagation() {
      ev.cancelBubble = true;
    },
  };
  return ev;
}

class FakeStyle {
  private map = new Map<string, string>();
  overflow = '';
  transform = '';
  background = '';
  display = '';
  width = '';

  setProperty(name: string, value: string) {
    this.map.set(name, String(value));
  }
  getPropertyValue(name: string): string {
    return this.map.get(name) ?? '';
  }
  removeProperty(name: string) {
    this.map.delete(name);
  }
}

class FakeNode {
  nodeType: number;
  nodeName: string;
  tagName: string;
  ownerDocument: FakeDocument;
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  private listeners = new Map<string, Set<ListenerFn>>();
  private attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  style = new FakeStyle();
  className = '';
  id = '';
  type = '';
  open = false;
  scrollTop = 0;
  offsetHeight = 500;
  focused = false;
  private _value = '';
  private _textContent = '';

  constructor(nodeType: number, nodeName: string, ownerDocument: FakeDocument) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.tagName = nodeType === 1 ? nodeName.toUpperCase() : '';
    this.ownerDocument = ownerDocument;
  }

  get parentElement(): FakeNode | null {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentNode.childNodes.length
      ? this.parentNode.childNodes[idx + 1]
      : null;
  }

  get value(): string {
    return this._value;
  }

  set value(v: string) {
    this._value = String(v);
  }

  get nodeValue(): string {
    return this._textContent;
  }

  set nodeValue(v: string) {
    this._textContent = String(v ?? '');
  }

  get textContent(): string {
    if (this.nodeType === 3) return this._textContent;
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(v: string) {
    if (this.nodeType === 3) {
      this._textContent = String(v ?? '');
    } else {
      this.childNodes = [];
      if (v) {
        this.appendChild(this.ownerDocument.createTextNode(String(v)));
      }
    }
  }

  appendChild(child: FakeNode): FakeNode {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore(child: FakeNode, ref: FakeNode | null): FakeNode {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const idx = ref ? this.childNodes.indexOf(ref) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, child);
    else this.childNodes.push(child);
    return child;
  }

  removeChild(child: FakeNode): FakeNode {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(name: string, value: string) {
    const str = String(value);
    this.attrs.set(name, str);
    if (name === 'class') this.className = str;
    if (name === 'id') this.id = str;
    if (name === 'type') this.type = str;
    if (name === 'value') this._value = str;
    if (name === 'open') this.open = true;
    if (name.startsWith('data-')) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[key] = str;
    }
  }

  getAttribute(name: string): string | null {
    if (name === 'class') return this.className || this.attrs.get('class') || null;
    if (name === 'id') return this.id || this.attrs.get('id') || null;
    if (name === 'type') return this.type || this.attrs.get('type') || null;
    if (name.startsWith('data-')) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      if (key in this.dataset) return this.dataset[key];
    }
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name === 'open') this.open = false;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name) || (name === 'open' && this.open);
  }

  showModal() {
    this.open = true;
    this.attrs.set('open', '');
  }

  close() {
    this.open = false;
    this.attrs.delete('open');
  }

  focus() {
    this.focused = true;
    this.ownerDocument.activeElement = this;
  }

  contains(other: FakeNode | null): boolean {
    let cur: FakeNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  matchesSelector(selector: string): boolean {
    const parts = selector.split(',').map((s) => s.trim());
    return parts.some((part) => {
      if (part.startsWith('[') && part.endsWith(']')) {
        const inner = part.slice(1, -1);
        const eqIdx = inner.indexOf('=');
        if (eqIdx === -1) return this.hasAttribute(inner);
        const k = inner.slice(0, eqIdx);
        const v = inner.slice(eqIdx + 1).replace(/^["']|["']$/g, '');
        return this.getAttribute(k) === v;
      }
      return this.tagName.toLowerCase() === part.toLowerCase();
    });
  }

  closest(selector: string): FakeNode | null {
    let cur: FakeNode | null = this;
    while (cur) {
      if (cur.nodeType === 1 && cur.matchesSelector(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  addEventListener(type: string, fn: ListenerFn) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: ListenerFn) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(ev: FakeEvent): boolean {
    if (!ev.target) ev.target = this;
    let cur: FakeNode | null = this;
    while (cur) {
      ev.currentTarget = cur;
      for (const fn of Array.from(cur.listeners.get(ev.type) ?? [])) {
        fn(ev);
      }
      if (!ev.bubbles || ev.cancelBubble) break;
      cur = cur.parentNode;
    }
    if (ev.bubbles && !ev.cancelBubble) {
      this.ownerDocument.dispatchEvent(ev);
    }
    return !ev.defaultPrevented;
  }

  findAll(predicate: (node: FakeNode) => boolean): FakeNode[] {
    const out: FakeNode[] = [];
    const walk = (n: FakeNode) => {
      if (predicate(n)) out.push(n);
      for (const c of n.childNodes) walk(c);
    };
    walk(this);
    return out;
  }

  findOne(predicate: (node: FakeNode) => boolean): FakeNode | null {
    return this.findAll(predicate)[0] ?? null;
  }
}

class FakeDocument {
  nodeType = 9;
  documentElement: FakeNode;
  body: FakeNode;
  activeElement: FakeNode | null = null;
  private listeners = new Map<string, Set<ListenerFn>>();
  defaultView: FakeWindow | null = null;

  constructor() {
    this.documentElement = new FakeNode(1, 'HTML', this);
    this.body = new FakeNode(1, 'BODY', this);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): FakeNode {
    return new FakeNode(1, tag.toUpperCase(), this);
  }

  createElementNS(_ns: string, tag: string): FakeNode {
    return new FakeNode(1, tag.toUpperCase(), this);
  }

  createTextNode(text: string): FakeNode {
    const n = new FakeNode(3, '#text', this);
    n.nodeValue = text;
    // Real DOM Text nodes inherit from CharacterData/Node (not Element) and have no .closest()
    Object.defineProperty(n, 'closest', { value: undefined, configurable: true });
    return n;
  }

  createComment(text: string): FakeNode {
    const n = new FakeNode(8, '#comment', this);
    n.nodeValue = text;
    return n;
  }

  addEventListener(type: string, fn: ListenerFn) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: ListenerFn) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(ev: FakeEvent): boolean {
    ev.currentTarget = this as unknown as FakeNode;
    for (const fn of Array.from(this.listeners.get(ev.type) ?? [])) {
      fn(ev);
    }
    if (ev.bubbles && !ev.cancelBubble && this.defaultView) {
      this.defaultView.dispatchEvent(ev);
    }
    return !ev.defaultPrevented;
  }
}

class FakeWindow {
  document: FakeDocument;
  innerHeight = 800;
  Element = FakeNode;
  HTMLElement = FakeNode;
  HTMLInputElement = FakeNode;
  HTMLIFrameElement = class FakeIFrameElement {};
  Node = FakeNode;
  location = { origin: 'https://sleep-with-me-player.pages.dev', href: 'https://sleep-with-me-player.pages.dev/', pathname: '/', search: '', hash: '' };
  history = {
    state: null as unknown,
    pushState: () => {},
    replaceState: () => {},
    back: () => {},
  };
  private listeners = new Map<string, Set<ListenerFn>>();
  private nextTimerId = 1;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();

  constructor(doc: FakeDocument) {
    this.document = doc;
    doc.defaultView = this;
  }

  matchMedia() {
    return { matches: true };
  }

  getComputedStyle() {
    return { transform: 'none' };
  }

  requestAnimationFrame(cb: () => void): number {
    cb();
    return 1;
  }

  cancelAnimationFrame(_id: number) {}

  scrollTo() {}

  setTimeout(fn: () => void, ms = 0): number {
    const id = this.nextTimerId++;
    const handle = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.set(id, handle);
    return id;
  }

  clearTimeout(id: number) {
    const handle = this.timers.get(id);
    if (handle) {
      clearTimeout(handle);
      this.timers.delete(id);
    }
  }

  addEventListener(type: string, fn: ListenerFn) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: ListenerFn) {
    this.listeners.get(type)?.delete(fn);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  dispatchEvent(ev: FakeEvent): boolean {
    for (const fn of Array.from(this.listeners.get(ev.type) ?? [])) {
      fn(ev);
    }
    return !ev.defaultPrevented;
  }
}

function getReactProps(node: FakeNode): Record<string, unknown> {
  const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'));
  return key ? ((node as unknown as Record<string, unknown>)[key] as Record<string, unknown>) : {};
}

async function withDomEnv(
  run: (env: { doc: FakeDocument; win: FakeWindow; container: FakeNode }) => Promise<void>
): Promise<void> {
  const doc = new FakeDocument();
  const win = new FakeWindow(doc);
  const container = doc.createElement('div');
  doc.body.appendChild(container);

  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origElem = Object.getOwnPropertyDescriptor(globalThis, 'Element');
  const origHtmlElem = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');
  const origAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');

  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Element', { value: FakeNode, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: FakeNode, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    value: true,
    configurable: true,
    writable: true,
  });

  try {
    await run({ doc, win, container });
  } finally {
    if (origWin) Object.defineProperty(globalThis, 'window', origWin);
    else delete (globalThis as Record<string, unknown>).window;
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc);
    else delete (globalThis as Record<string, unknown>).document;
    if (origElem) Object.defineProperty(globalThis, 'Element', origElem);
    else delete (globalThis as Record<string, unknown>).Element;
    if (origHtmlElem) Object.defineProperty(globalThis, 'HTMLElement', origHtmlElem);
    else delete (globalThis as Record<string, unknown>).HTMLElement;
    if (origAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', origAct);
    else delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ============================================================================
// 1. FE P1-2: TopNav safe-area-inset-top
// ============================================================================

describe('FE P1-2: TopNav iOS standalone safe area', () => {
  it('renders pt-[env(safe-area-inset-top)] on the sticky header', () => {
    const html = renderToStaticMarkup(
      React.createElement(TopNav, {
        activeTab: 'home',
        onSelectTab: () => {},
      })
    );
    assert.match(html, /<header[^>]*pt-\[env\(safe-area-inset-top\)\]/);
  });
});

// ============================================================================
// 2. FE P1-5: Unplayed filter toggle persistence & empty-state CTA
// ============================================================================

describe('FE P1-5: Unplayed filter dead-end prevention', () => {
  const ep1 = makeEpisode({ id: 'ep-1', displayTitle: 'Episode One', episodeOrder: 1 });
  const ep2 = makeEpisode({ id: 'ep-2', displayTitle: 'Episode Two', episodeOrder: 2 });

  it('keeps the Unplayed toggle visible in SeriesNavBar when hideListened is true even if isAllListened is true', () => {
    const category: SeriesCategorySummary = {
      id: 'tv-film',
      label: 'TV & Film Recaps',
      description: 'Recaps',
      seriesCount: 1,
      episodeCount: 2,
      storyCutCount: 2,
    };

    const htmlActiveAllListened = renderToStaticMarkup(
      React.createElement(SeriesNavBar, {
        path: {
          categoryId: 'tv-film',
          seriesName: 'Snore Trek',
          subSeriesName: null,
          seasonName: null,
          showAllEpisodes: false,
        },
        currentLevel: 'seasons',
        selectedCategory: category,
        selectedSeriesObj: null,
        selectedSubSeriesObj: null,
        backLabel: 'TV & Film Recaps',
        scopeEpisodeCount: 2,
        seasonCount: 2,
        allSeasonsExpanded: false,
        activeScopeListenStats: {
          total: 2,
          listenedCount: 2,
          inProgressCount: 0,
          isAllListened: true,
          hasActivity: true,
        },
        hideListened: true,
        sortMode: 'chronological',
        onBack: () => {},
        onNavigate: () => {},
        onToggleExpandAllSeasons: () => {},
        onToggleHideListened: () => {},
        onToggleSortMode: () => {},
      })
    );
    assert.match(htmlActiveAllListened, /Unplayed/);
    assert.match(htmlActiveAllListened, /aria-pressed="true"/);

    // When hideListened is false and all episodes are listened, toggle stays hidden
    const htmlInactiveAllListened = renderToStaticMarkup(
      React.createElement(SeriesNavBar, {
        path: {
          categoryId: 'tv-film',
          seriesName: 'Snore Trek',
          subSeriesName: null,
          seasonName: null,
          showAllEpisodes: false,
        },
        currentLevel: 'seasons',
        selectedCategory: category,
        selectedSeriesObj: null,
        selectedSubSeriesObj: null,
        backLabel: 'TV & Film Recaps',
        scopeEpisodeCount: 2,
        seasonCount: 2,
        allSeasonsExpanded: false,
        activeScopeListenStats: {
          total: 2,
          listenedCount: 2,
          inProgressCount: 0,
          isAllListened: true,
          hasActivity: true,
        },
        hideListened: false,
        sortMode: 'chronological',
        onBack: () => {},
        onNavigate: () => {},
        onToggleExpandAllSeasons: () => {},
        onToggleHideListened: () => {},
        onToggleSortMode: () => {},
      })
    );
    assert.doesNotMatch(htmlInactiveAllListened, /Unplayed/);
  });

  it('renders an explicit empty-state card and invokes onShowAll in CatalogSeasonList when all seasons are filtered out', async () => {
    const groups: SeasonGroup[] = [
      {
        key: 'Season 1',
        label: 'Season 1',
        episodes: [ep1],
        visibleEpisodes: [],
        latestTimestamp: ep1.timestamp,
        listenStats: {
          total: 1,
          listenedCount: 1,
          inProgressCount: 0,
          isAllListened: true,
          hasActivity: true,
        },
      },
    ];

    // Backwards-compatible standalone SSR without onShowAll
    const ssrNoCb = renderToStaticMarkup(
      React.createElement(CatalogSeasonList, {
        seasonGroups: groups,
        expandedSeasons: new Set(['Season 1']),
        hideListened: true,
        activeEpisodeId: null,
        activeCutKind: 'full',
        isPlaying: false,
        progressMap: {},
        onToggleSeason: () => {},
        onPlayCut: () => {},
      })
    );
    assert.match(ssrNoCb, /All episodes listened/);

    // Interactive click with onShowAll
    let showAllCalls = 0;
    await withDomEnv(async ({ container }) => {
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          React.createElement(CatalogSeasonList, {
            seasonGroups: groups,
            expandedSeasons: new Set(['Season 1']),
            hideListened: true,
            activeEpisodeId: null,
            activeCutKind: 'full',
            isPlaying: false,
            progressMap: {},
            onToggleSeason: () => {},
            onPlayCut: () => {},
            onShowAll: () => {
              showAllCalls += 1;
            },
          })
        );
      });

      const cta = container.findOne(
        (n) => n.tagName === 'BUTTON' && n.textContent.includes('Show all episodes')
      );
      assert.ok(cta, 'Expected Show all episodes CTA button');
      await act(async () => {
        (getReactProps(cta).onClick as () => void)();
      });
      assert.equal(showAllCalls, 1);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('recovers from all-listened empty state at episodes level in SeriesDirectory when clicking Show all episodes', async () => {
    const category: SeriesCategorySummary = {
      id: 'tv-film',
      label: 'TV & Film Recaps',
      description: 'Recaps',
      seriesCount: 1,
      episodeCount: 2,
      storyCutCount: 2,
    };
    const seriesSummary: SeriesSummary = {
      name: 'Snore Trek',
      slug: 'snore-trek',
      category: 'tv-film',
      categoryLabel: 'TV & Film Recaps',
      count: 2,
      withStoryCutCount: 2,
      latestTimestamp: ep2.timestamp,
      types: ['main'],
      sampleArtwork: ep1.artworkUrl,
      subSeries: [],
      seasons: [],
    };
    const pathLeaf = {
      categoryId: 'tv-film' as const,
      seriesName: 'Snore Trek',
      subSeriesName: null,
      seasonName: null,
      showAllEpisodes: false,
    };
    const oneListened: Record<string, ProgressEntry> = {
      'ep-1::full': {
        positionSec: 3600,
        durationSec: 3600,
        updatedAt: 1000,
        completed: true,
        playCount: 1,
      },
    };
    const bothListened: Record<string, ProgressEntry> = {
      ...oneListened,
      'ep-2::full': {
        positionSec: 3600,
        durationSec: 3600,
        updatedAt: 2000,
        completed: true,
        playCount: 1,
      },
    };

    await withDomEnv(async ({ container }) => {
      const root = createRoot(container as unknown as Element);
      const renderDir = (progressMap: Record<string, ProgressEntry>) =>
        React.createElement(SeriesDirectory, {
          categories: [category],
          series: [seriesSummary],
          episodes: [ep1, ep2],
          path: pathLeaf,
          onChangePath: () => {},
          activeEpisodeId: null,
          activeCutKind: 'full',
          isPlaying: false,
          likedSeries: {},
          progressMap,
          onPlayCut: () => {},
          onToggleLikeSeries: () => {},
        });

      await act(async () => {
        root.render(renderDir(oneListened));
      });

      const unplayedBtn = container.findOne(
        (n) => n.tagName === 'BUTTON' && n.textContent.includes('Unplayed')
      );
      assert.ok(unplayedBtn, 'Expected Unplayed toggle when 1 of 2 episodes listened');

      // Enable hideListened
      await act(async () => {
        (getReactProps(unplayedBtn).onClick as () => void)();
      });
      assert.match(container.textContent, /1 unplayed/);

      // Now finish the last remaining episode while hideListened is still true
      await act(async () => {
        root.render(renderDir(bothListened));
      });

      assert.match(container.textContent, /All episodes listened/);
      assert.match(container.textContent, /0 unplayed/);
      const stillVisibleToggle = container.findOne(
        (n) => n.tagName === 'BUTTON' && n.textContent.includes('Unplayed')
      );
      assert.ok(stillVisibleToggle, 'Unplayed toggle must remain visible while active');

      // Click "Show all episodes" CTA to recover
      const showAllBtn = container.findOne(
        (n) => n.tagName === 'BUTTON' && n.textContent.includes('Show all episodes')
      );
      assert.ok(showAllBtn, 'Expected Show all episodes CTA button');
      await act(async () => {
        (getReactProps(showAllBtn).onClick as () => void)();
      });

      assert.match(container.textContent, /Episode One/);
      assert.match(container.textContent, /Episode Two/);
      assert.doesNotMatch(container.textContent, /All episodes listened/);

      await act(async () => {
        root.unmount();
      });
    });
  });
});

// ============================================================================
// 3. FE P2-6 & F-02 & P3-1: FeedsDirectoryView sticky bar, privacy & focus rings
// ============================================================================

describe('FE P2-6 & F-02 & FE P3-1: FeedsDirectoryView', () => {
  it('uses responsive safe-area sticky offsets, accurate privacy copy, and focus rings', () => {
    const htmlWithSupercast = renderToStaticMarkup(
      React.createElement(FeedsDirectoryView, {
        manifest: makeManifest(),
        manifestLoading: false,
        usingFreeFeeds: false,
        savedPaidFeeds: {
          ...EMPTY_FEED_CONFIG,
          fullUrl: 'https://feeds.supercast.com/feeds/example-demo',
        },
        detectedPrefixes: {},
        likedSeries: { 'snore trek': Date.now() },
        preferredApp: 'apple',
        orderedApps: [...PODCAST_APPS],
        onSelectApp: () => {},
        onSavePaidFeeds: () => {},
        onBackToCatalog: () => {},
        onOpenSettings: () => {},
      })
    );

    // Sticky offset clears mobile 2-row TopNav (118px) and desktop TopNav (73px) + safe-area
    assert.match(htmlWithSupercast, /top-\[calc\(118px\+env\(safe-area-inset-top\)\)\]/);
    assert.match(htmlWithSupercast, /md:top-\[calc\(73px\+env\(safe-area-inset-top\)\)\]/);
    assert.doesNotMatch(htmlWithSupercast, /\bsticky\s+top-\[62px\]/);

    // Accurate F-02 privacy copy
    assert.doesNotMatch(htmlWithSupercast, /never stored or logged/i);
    assert.doesNotMatch(htmlWithSupercast, /without storing or logging/i);
    assert.match(htmlWithSupercast, /query string/i);
    assert.match(htmlWithSupercast, /access logs/i);

    // Placeholder uses ink-subtle token instead of low-contrast #6C6384
    assert.match(htmlWithSupercast, /placeholder:text-ink-subtle/);
    assert.doesNotMatch(htmlWithSupercast, /6C6384/i);

    // Verify rendered interactive buttons include focus-visible:ring
    const buttonTags = htmlWithSupercast.match(/<button\b[^>]*>/g) ?? [];
    assert.ok(buttonTags.length > 5, 'Expected multiple buttons in FeedsDirectoryView');
    for (const tag of buttonTags) {
      assert.match(
        tag,
        /focus-visible:ring-/,
        `Button missing focus-visible ring: ${tag}`
      );
    }
  });
});

// ============================================================================
// 4. FE P2-7: ContinueSeriesView & OfflineDownloadSheet sheet safe areas
// ============================================================================

describe('FE P2-7: Mobile sheet safe areas and viewport bounds', () => {
  it('renders OfflineDownloadSheet with explicit variant="sheet", max-h-[90dvh], overflow-y-auto, and safe-area-inset-bottom', () => {
    const ep = makeEpisode();
    const html = renderToStaticMarkup(
      React.createElement(OfflineDownloadSheet, {
        target: { kind: 'episode', episode: ep },
        onClose: () => {},
        downloadedMap: {},
        jobs: {},
        progressMap: {},
        preferences: {
          preferredCut: 'full',
          fallbackToOtherCut: true,
          hasChosenPreference: false,
        },
        storageEstimate: null,
        onUpdatePreferences: () => {},
        onDownloadCut: () => {},
        onEnqueueBatch: () => {},
        onCancelDownload: () => {},
        onCancelDownloadKeys: () => {},
        onRemoveDownload: () => {},
        onRemoveDownloadKeys: () => {},
      })
    );

    assert.match(html, /data-dialog-variant="sheet"/);
    assert.match(html, /max-h-\[90dvh\]/);
    assert.match(html, /overflow-y-auto/);
    assert.match(html, /pb-\[calc\(1\.5rem\+env\(safe-area-inset-bottom\)\)\]/);
    assert.doesNotMatch(html, /max-h-\[90vh\]/);
  });

  it('opens ContinueSeriesView action sheet with variant="sheet", max-h-[90dvh], overflow-y-auto, and safe-area-inset-bottom', async () => {
    const ep = makeEpisode();
    const item: ContinueSeriesItem = {
      scopeKey: 'snore trek::the next generation',
      series: ep.series,
      subSeries: ep.subSeries,
      likeTargetSeries: ep.series,
      likeTargetSubSeries: ep.subSeries,
      isLiked: true,
      hasPlayHistory: true,
      isCurrentInProgress: true,
      currentEpisode: ep,
      currentCutKind: 'full',
      currentProgress: {
        positionSec: 600,
        durationSec: 3600,
        updatedAt: Date.now(),
        completed: false,
        playCount: 0,
      },
      currentListenCount: 0,
      isLivePlaying: false,
      likedAt: Date.now(),
      nextEpisode: null,
      nextPreferredCut: null,
      nextLabel: null,
      nextStoryEpisode: null,
      nextFullEpisode: null,
      listenStats: {
        total: 2,
        listenedCount: 0,
        inProgressCount: 1,
        isAllListened: false,
        hasActivity: true,
      },
      lastPlayedAt: Date.now(),
    };

    await withDomEnv(async ({ container }) => {
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          React.createElement(ContinueSeriesView, {
            items: [item],
            activeEpisodeId: null,
            activeCutKind: 'full',
            isPlaying: false,
            onPlayCut: () => {},
            onRestartCut: () => {},
            onMarkFinished: () => {},
            onDismissProgress: () => {},
            onRemoveSeries: () => {},
            onToggleLikeSeries: () => {},
            onOpenEpisode: () => {},
            onSelectSeries: () => {},
            onBrowseSeries: () => {},
            onBrowseHome: () => {},
          })
        );
      });

      const moreBtn = container.findOne(
        (n) =>
          n.tagName === 'BUTTON' &&
          Boolean(
            n.getAttribute('aria-label')?.toLowerCase().includes('more') ||
              n.getAttribute('aria-label')?.toLowerCase().includes('options')
          )
      );
      assert.ok(moreBtn, 'Expected overflow options button on ContinueSeriesCard');
      await act(async () => {
        (getReactProps(moreBtn).onClick as () => void)();
      });

      const sheetDialog = container.findOne(
        (n) =>
          n.tagName === 'DIALOG' &&
          n.getAttribute('aria-labelledby') === 'continue-actions-sheet-title'
      );
      assert.ok(sheetDialog, 'Expected ContinueSeriesView action sheet dialog to mount');
      assert.equal(sheetDialog.getAttribute('data-dialog-variant'), 'sheet');

      const panel = sheetDialog.childNodes[0];
      assert.ok(panel, 'Expected sheet panel');
      assert.match(panel.className, /max-h-\[90dvh\]/);
      assert.match(panel.className, /overflow-y-auto/);
      assert.match(panel.className, /pb-\[calc\(1\.5rem\+env\(safe-area-inset-bottom\)\)\]/);

      const removeSublabel = panel.findOne(
        (n) =>
          n.tagName === 'SPAN' &&
          n.childNodes.every((c) => c.nodeType === 3) &&
          n.textContent.includes('keeps listening history')
      );
      assert.ok(removeSublabel, 'Expected Remove from Continue sublabel');
      assert.match(removeSublabel.className, /text-\[#E087A8\]\/85/);
      assert.doesNotMatch(removeSublabel.className, /text-\[#E087A8\]\/75/);

      await act(async () => {
        root.unmount();
      });
    });
  });
});

// ============================================================================
// 5. FE P2-8: BedtimePlayerSheet scrubber drag-preview buffering
// ============================================================================

describe('FE P2-8: BedtimePlayerSheet local scrubber preview buffering', () => {
  it('buffers pointer drags locally with 0 onSeek calls, commits once on window release, commits keyboard changes immediately, and discards stale preview on episode change', async () => {
    const ep1 = makeEpisode({ id: 'ep-scrub-1', displayTitle: 'Episode A' });
    const ep2 = makeEpisode({ id: 'ep-scrub-2', displayTitle: 'Episode B' });
    const seekCalls: number[] = [];

    await withDomEnv(async ({ win, container }) => {
      const root = createRoot(container as unknown as Element);

      const renderSheet = (overrides?: Partial<React.ComponentProps<typeof BedtimePlayerSheet>>) =>
        React.createElement(BedtimePlayerSheet, {
          isOpen: true,
          onClose: () => {},
          episode: ep1,
          cutKind: 'full',
          hasRemaster: false,
          hasMultipleCuts: true,
          isPlaying: true,
          isBuffering: false,
          audioError: null,
          currentTime: 120,
          duration: 3600,
          progressPercent: (120 / 3600) * 100,
          playbackRate: 1,
          sleepTimerMode: 'off',
          sleepRemainingSec: null,
          autoPlay: false,
          nextAutoPlay: null,
          isEpisodeDone: false,
          nextSameType: null,
          onTogglePlayPause: () => {},
          onSeek: (sec: number) => seekCalls.push(sec),
          onSkip: () => {},
          onSwitchCut: () => {},
          onChangeRate: () => {},
          onChangeSleepTimer: () => {},
          onToggleAutoPlay: () => {},
          onPlayNext: () => {},
          onPlayNextSameType: () => {},
          ...overrides,
        });

      await act(async () => {
        root.render(renderSheet());
      });

      const getRange = () =>
        container.findOne(
          (n) =>
            n.tagName === 'INPUT' &&
            n.getAttribute('aria-label') === 'Seek audio position'
        );

      const range = getRange();
      assert.ok(range, 'Expected range scrubber input');
      assert.equal(range.getAttribute('type'), 'range');

      // 1. Pointer drag: 3 rapid moves update UI preview with 0 onSeek calls
      await act(async () => {
        (getReactProps(range).onPointerDown as () => void)();
      });
      for (const sec of [300, 600, 900]) {
        await act(async () => {
          (getReactProps(range).onChange as (e: { target: { value: string } }) => void)({
            target: { value: String(sec) },
          });
        });
      }
      assert.deepEqual(seekCalls, [], 'onSeek must NOT fire during live pointer drag');
      assert.equal(range.value, '900');
      assert.match(range.getAttribute('aria-valuetext') ?? '', /^15:00 of /);
      assert.match(container.textContent, /15:00/);
      assert.match(container.textContent, /-45:00/);
      assert.match(range.style.background, /25%/);

      // Release outside the input (on window) -> commits final value once
      await act(async () => {
        win.dispatchEvent(createFakeEvent('pointerup'));
      });
      assert.deepEqual(seekCalls, [900], 'onSeek must commit once on pointer release');

      // 2. Keyboard / non-pointer change commits immediately
      await act(async () => {
        (getReactProps(range).onChange as (e: { target: { value: string } }) => void)({
          target: { value: '1200' },
        });
      });
      assert.deepEqual(seekCalls, [900, 1200], 'Keyboard/non-pointer onChange must commit immediately');

      // 3. Episode switch mid-drag discards stale preview without committing
      await act(async () => {
        (getReactProps(range).onPointerDown as () => void)();
        (getReactProps(range).onChange as (e: { target: { value: string } }) => void)({
          target: { value: '2500' },
        });
      });
      assert.equal(range.value, '2500');

      await act(async () => {
        root.render(renderSheet({ episode: ep2, currentTime: 30, progressPercent: (30 / 3600) * 100 }));
      });
      // Release after episode switch should NOT commit stale 2500s onto ep2
      await act(async () => {
        win.dispatchEvent(createFakeEvent('pointerup'));
      });
      assert.deepEqual(seekCalls, [900, 1200], 'Stale drag preview must be discarded on episode switch');
      assert.equal(getRange()?.value, '30');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('ignores non-primary mouse buttons (e.g. right-click button: 2) on the range input without arming a stuck scrub', async () => {
    const ep = makeEpisode({ id: 'ep-scrub-rclick', displayTitle: 'Episode RClick' });
    const seekCalls: number[] = [];

    await withDomEnv(async ({ win, container }) => {
      const root = createRoot(container as unknown as Element);

      await act(async () => {
        root.render(
          React.createElement(BedtimePlayerSheet, {
            isOpen: true,
            onClose: () => {},
            episode: ep,
            cutKind: 'full',
            hasRemaster: false,
            hasMultipleCuts: true,
            isPlaying: true,
            isBuffering: false,
            audioError: null,
            currentTime: 120,
            duration: 3600,
            progressPercent: (120 / 3600) * 100,
            playbackRate: 1,
            sleepTimerMode: 'off',
            sleepRemainingSec: null,
            autoPlay: false,
            nextAutoPlay: null,
            isEpisodeDone: false,
            nextSameType: null,
            onTogglePlayPause: () => {},
            onSeek: (sec: number) => seekCalls.push(sec),
            onSkip: () => {},
            onSwitchCut: () => {},
            onChangeRate: () => {},
            onChangeSleepTimer: () => {},
            onToggleAutoPlay: () => {},
            onPlayNext: () => {},
            onPlayNextSameType: () => {},
          })
        );
      });

      const range = container.findOne(
        (n) =>
          n.tagName === 'INPUT' &&
          n.getAttribute('aria-label') === 'Seek audio position'
      );
      assert.ok(range, 'Expected range scrubber input');

      // Right-click (button: 2) on pointerdown and mousedown must be ignored
      await act(async () => {
        (getReactProps(range).onPointerDown as (e: { button: number }) => void)({ button: 2 });
        (getReactProps(range).onMouseDown as (e: { button: number }) => void)({ button: 2 });
      });
      assert.equal(
        win.listenerCount('pointerup'),
        0,
        'Right-click must not arm window pointerup scrub listeners'
      );

      // Because scrubbing was NOT armed, a keyboard/programmatic change commits immediately
      await act(async () => {
        (getReactProps(range).onChange as (e: { target: { value: string } }) => void)({
          target: { value: '1500' },
        });
      });
      assert.deepEqual(
        seekCalls,
        [1500],
        'Subsequent non-pointer change must commit immediately after ignored right-click'
      );

      // Primary button (button: 0) still arms pointer scrub normally
      await act(async () => {
        (getReactProps(range).onPointerDown as (e: { button: number }) => void)({ button: 0 });
        (getReactProps(range).onChange as (e: { target: { value: string } }) => void)({
          target: { value: '1800' },
        });
      });
      assert.equal(win.listenerCount('pointerup'), 1);
      assert.deepEqual(seekCalls, [1500], 'Primary button drag must buffer locally');

      await act(async () => {
        win.dispatchEvent(createFakeEvent('pointerup'));
      });
      assert.deepEqual(seekCalls, [1500, 1800]);
      assert.equal(win.listenerCount('pointerup'), 0);

      await act(async () => {
        root.unmount();
      });
    });
  });
});

// ============================================================================
// 6. FE P2-9: PlayerDock drag isolation/cleanup & ModalDialog ref-counted lock
// ============================================================================

describe('FE P2-9: PlayerDock drag & ModalDialog multi-modal scroll lock', () => {
  it('marks transport/cut controls data-no-drag and removes role-less span aria-label="Offline"', () => {
    const ep = makeEpisode();
    const html = renderToStaticMarkup(
      React.createElement(PlayerDock, {
        episode: ep,
        cut: ep.fullCut,
        cutKind: 'full',
        isPlaying: true,
        isBuffering: false,
        isPlayingOffline: true,
        audioError: null,
        currentTime: 60,
        duration: 3600,
        playbackRate: 1,
        sleepTimerMode: 'off',
        sleepRemainingSec: null,
        autoPlay: false,
        nextAutoPlay: null,
        isEpisodeDone: false,
        nextSameType: null,
        onTogglePlayPause: () => {},
        onSeek: () => {},
        onSkip: () => {},
        onSwitchCut: () => {},
        onChangeRate: () => {},
        onChangeSleepTimer: () => {},
        onToggleAutoPlay: () => {},
        onPlayNext: () => {},
        onPlayNextSameType: () => {},
      })
    );

    const noDragMatches = html.match(/data-no-drag="true"/g) ?? [];
    assert.equal(noDragMatches.length, 2, 'Expected data-no-drag on both quick cut toggle and transport controls');
    assert.doesNotMatch(html, /<span(?![^>]*\brole=)[^>]*\baria-label="Offline"/i);
    assert.match(html, /Open player controls for Encounter at Farpoint \(playing offline\)/);
  });

  it('ignores drag starts inside [data-no-drag] and settles active drags cleanly on unmount', async () => {
    const ep = makeEpisode();
    await withDomEnv(async ({ doc, win, container }) => {
      const root = createRoot(container as unknown as Element);

      const renderDock = (episode: UnifiedEpisode | null) =>
        React.createElement(PlayerDock, {
          episode,
          cut: episode?.fullCut ?? null,
          cutKind: 'full',
          isPlaying: true,
          isBuffering: false,
          isPlayingOffline: false,
          audioError: null,
          currentTime: 60,
          duration: 3600,
          playbackRate: 1,
          sleepTimerMode: 'off',
          sleepRemainingSec: null,
          autoPlay: false,
          nextAutoPlay: null,
          isEpisodeDone: false,
          nextSameType: null,
          onTogglePlayPause: () => {},
          onSeek: () => {},
          onSkip: () => {},
          onSwitchCut: () => {},
          onChangeRate: () => {},
          onChangeSleepTimer: () => {},
          onToggleAutoPlay: () => {},
          onPlayNext: () => {},
          onPlayNextSameType: () => {},
        });

      await act(async () => {
        root.render(renderDock(ep));
      });

      const dialog = container.findOne((n) => n.tagName === 'DIALOG');
      const pauseBtn = container.findOne(
        (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Pause'
      );
      const trackBtn = container.findOne(
        (n) =>
          n.tagName === 'BUTTON' &&
          (n.getAttribute('aria-label') ?? '').startsWith('Open player controls for ')
      );
      assert.ok(dialog && pauseBtn && trackBtn);

      // 1. Drag starting on Pause button (inside data-no-drag) must NOT engage sheet drag
      await act(async () => {
        pauseBtn.dispatchEvent(createFakeEvent('mousedown', { button: 0, clientX: 200, clientY: 700 }));
        win.dispatchEvent(createFakeEvent('mousemove', { clientX: 200, clientY: 600 }));
      });
      assert.notEqual(dialog.dataset.dragging, 'true', 'Dragging on transport button must be ignored');

      // 1b. Touchstart landing on a #text node inside a [data-no-drag] button (WebKit behavior) must also be ignored
      const noDragText = pauseBtn.appendChild(doc.createTextNode('Pause'));
      assert.equal(
        typeof (noDragText as unknown as { closest?: unknown }).closest,
        'undefined',
        'Text node must not expose .closest()'
      );
      assert.equal(noDragText.parentElement, pauseBtn);
      await act(async () => {
        noDragText.dispatchEvent(
          createFakeEvent('touchstart', {
            touches: [{ clientX: 200, clientY: 700 }],
          })
        );
        noDragText.dispatchEvent(
          createFakeEvent('touchmove', {
            touches: [{ clientX: 200, clientY: 600 }],
          })
        );
      });
      assert.notEqual(
        dialog.dataset.dragging,
        'true',
        'Touch drag starting on a #text node inside [data-no-drag] must be ignored'
      );
      assert.equal(dialog.open, false);

      // 2. Drag starting on left track-info button DOES engage sheet drag
      await act(async () => {
        trackBtn.dispatchEvent(createFakeEvent('mousedown', { button: 0, clientX: 80, clientY: 700 }));
        win.dispatchEvent(createFakeEvent('mousemove', { clientX: 80, clientY: 620 }));
      });
      assert.equal(dialog.dataset.dragging, 'true', 'Dragging on track-info button must engage sheet drag');
      assert.equal(doc.body.style.overflow, 'hidden');

      // 3. Clearing active track mid-drag runs cleanup -> settles drag & releases body scroll lock
      await act(async () => {
        root.render(renderDock(null));
      });
      assert.equal(getBodyScrollLockCount(), 0, 'Scroll lock count must return to 0 after teardown');
      assert.equal(doc.body.style.overflow, '', 'Body overflow must be restored after teardown');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('ref-counts body scroll lock across overlapping modals closing out of order', async () => {
    await withDomEnv(async ({ doc, container }) => {
      doc.body.style.overflow = 'auto';
      assert.equal(getBodyScrollLockCount(), 0);

      // Direct helper check: acquire A & B -> release A (stays hidden) -> release B (restores 'auto')
      acquireBodyScrollLock();
      assert.equal(getBodyScrollLockCount(), 1);
      assert.equal(doc.body.style.overflow, 'hidden');

      acquireBodyScrollLock();
      assert.equal(getBodyScrollLockCount(), 2);
      assert.equal(doc.body.style.overflow, 'hidden');

      releaseBodyScrollLock();
      assert.equal(getBodyScrollLockCount(), 1);
      assert.equal(doc.body.style.overflow, 'hidden');

      releaseBodyScrollLock();
      assert.equal(getBodyScrollLockCount(), 0);
      assert.equal(doc.body.style.overflow, 'auto');

      // Extra release is a safe no-op
      releaseBodyScrollLock();
      assert.equal(getBodyScrollLockCount(), 0);
      assert.equal(doc.body.style.overflow, 'auto');

      // Mounted two-modal out-of-order close check
      const root = createRoot(container as unknown as Element);
      const renderPair = (openA: boolean, openB: boolean) =>
        React.createElement(
          React.Fragment,
          null,
          React.createElement(ModalDialog, {
            isOpen: openA,
            ariaLabel: 'Modal A',
            onClose: () => {},
            children: React.createElement('p', null, 'A'),
          }),
          React.createElement(ModalDialog, {
            isOpen: openB,
            ariaLabel: 'Modal B',
            onClose: () => {},
            children: React.createElement('p', null, 'B'),
          })
        );

      await act(async () => {
        root.render(renderPair(true, false));
      });
      assert.equal(getBodyScrollLockCount(), 1);
      assert.equal(doc.body.style.overflow, 'hidden');

      await act(async () => {
        root.render(renderPair(true, true));
      });
      assert.equal(getBodyScrollLockCount(), 2);
      assert.equal(doc.body.style.overflow, 'hidden');

      // Close A first while B stays open
      await act(async () => {
        root.render(renderPair(false, true));
      });
      assert.equal(getBodyScrollLockCount(), 1);
      assert.equal(doc.body.style.overflow, 'hidden');

      // Now close B -> restores original 'auto'
      await act(async () => {
        root.render(renderPair(false, false));
      });
      assert.equal(getBodyScrollLockCount(), 0);
      assert.equal(doc.body.style.overflow, 'auto');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('preserves body scroll lock and completes open rAF transition under React <StrictMode> initial mount with isOpen=true', async () => {
    await withDomEnv(async ({ doc, win, container }) => {
      doc.body.style.overflow = 'auto';
      win.matchMedia = () => ({ matches: false });

      let nextRafId = 1;
      const pendingRafs = new Map<number, () => void>();
      win.requestAnimationFrame = (cb: () => void) => {
        const id = nextRafId++;
        pendingRafs.set(id, cb);
        return id;
      };
      win.cancelAnimationFrame = (id: number) => {
        pendingRafs.delete(id);
      };

      const flushOneRafFrame = () => {
        const batch = Array.from(pendingRafs.entries());
        pendingRafs.clear();
        for (const [, cb] of batch) cb();
      };

      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          React.createElement(
            StrictMode,
            null,
            React.createElement(ModalDialog, {
              isOpen: true,
              ariaLabel: 'StrictMode Dialog',
              onClose: () => {},
              children: React.createElement('p', null, 'StrictMode body'),
            })
          )
        );
      });

      const dialog = container.findOne((n) => n.tagName === 'DIALOG');
      assert.ok(dialog, 'Expected dialog element mounted under StrictMode');
      assert.equal(
        pendingRafs.size,
        1,
        'StrictMode remount must re-schedule opening rAF after simulated unmount cancels mount 1 rAF'
      );

      // Flush the two opening animation frames (raf1 -> raf2 -> dataset.open = 'true')
      await act(async () => {
        flushOneRafFrame();
        flushOneRafFrame();
      });

      assert.equal(getBodyScrollLockCount(), 1, 'Body scroll lock count must be 1 after StrictMode mount');
      assert.equal(doc.body.style.overflow, 'hidden', 'Body overflow must remain locked after StrictMode mount');
      assert.equal(dialog.open, true, 'Native dialog must be open');
      assert.equal(dialog.dataset.open, 'true', 'Dialog open transition must complete (dataset.open="true")');

      await act(async () => {
        root.unmount();
      });
      assert.equal(getBodyScrollLockCount(), 0, 'Body scroll lock count must return to 0 on unmount');
      assert.equal(doc.body.style.overflow, 'auto', 'Body overflow must restore to initial value on unmount');

      // Also verify StrictMode initial mount with prefersReducedMotion() === true
      win.matchMedia = () => ({ matches: true });
      const reducedRoot = createRoot(container as unknown as Element);
      await act(async () => {
        reducedRoot.render(
          React.createElement(
            StrictMode,
            null,
            React.createElement(ModalDialog, {
              isOpen: true,
              ariaLabel: 'StrictMode Reduced Dialog',
              onClose: () => {},
              children: React.createElement('p', null, 'Reduced motion body'),
            })
          )
        );
      });
      const reducedDialog = container.findOne((n) => n.tagName === 'DIALOG');
      assert.ok(reducedDialog, 'Expected reduced-motion dialog under StrictMode');
      assert.equal(getBodyScrollLockCount(), 1);
      assert.equal(doc.body.style.overflow, 'hidden');
      assert.equal(reducedDialog.open, true);
      assert.equal(reducedDialog.dataset.open, 'true');

      await act(async () => {
        reducedRoot.unmount();
      });
      assert.equal(getBodyScrollLockCount(), 0);
      assert.equal(doc.body.style.overflow, 'auto');
    });
  });
});

// ============================================================================
// 7. FE P2-10 & P2-11: EpisodeDetailView "Reset history" & App/Routing wiring
// ============================================================================

describe('FE P2-10 & FE P2-11: EpisodeDetailView reset all cuts & routing cleanup', () => {
  it('clears progress across all cuts (full, story, original) when clicking Reset history', async () => {
    const ep = makeEpisode({
      originalCut: makeCut({
        kind: 'original',
        feed: 'full',
        title: 'Original',
        guid: 'guid-orig-1',
      }),
    });
    const progressMap: Record<string, ProgressEntry> = {
      [`${ep.id}::full`]: {
        positionSec: 3600,
        durationSec: 3600,
        updatedAt: 1000,
        completed: true,
        playCount: 1,
      },
      [`${ep.id}::story`]: {
        positionSec: 500,
        durationSec: 2100,
        updatedAt: 2000,
        completed: false,
        playCount: 0,
      },
      [`${ep.id}::original`]: {
        positionSec: 3600,
        durationSec: 3600,
        updatedAt: 500,
        completed: true,
        playCount: 1,
      },
    };
    const dismissed: Array<[string, CutKind]> = [];

    await withDomEnv(async ({ container }) => {
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          React.createElement(EpisodeDetailView, {
            episode: ep,
            activeEpisodeId: ep.id,
            activeCutKind: 'story',
            isPlaying: false,
            isSeriesLiked: false,
            progressMap,
            onPlayCut: () => {},
            onDismissProgress: (id, cut) => dismissed.push([id, cut]),
            onToggleLikeSeries: () => {},
            onBack: () => {},
            onNavigateSeries: () => {},
          })
        );
      });

      const resetBtn = container.findOne(
        (n) => n.tagName === 'BUTTON' && n.textContent.includes('Reset history')
      );
      assert.ok(resetBtn, 'Expected Reset history button');
      await act(async () => {
        (getReactProps(resetBtn).onClick as () => void)();
      });

      assert.deepEqual(
        dismissed.sort((a, b) => a[1].localeCompare(b[1])),
        [
          [ep.id, 'full'],
          [ep.id, 'original'],
          [ep.id, 'story'],
        ]
      );

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('removes deprecated setSelectedSeries from useAppRouting and wires allPlayableEpisodes without double transitions in App.tsx', async () => {
    let routingResult: Record<string, unknown> = {};
    await withDomEnv(async ({ container }) => {
      const root = createRoot(container as unknown as Element);
      function Probe() {
        routingResult = useAppRouting(null, []) as unknown as Record<string, unknown>;
        return null;
      }
      await act(async () => {
        root.render(React.createElement(Probe));
      });
      assert.equal('setSelectedSeries' in routingResult, false);
      await act(async () => {
        root.unmount();
      });
    });

    const appSrc = await fs.readFile(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.match(appSrc, /useAppRouting\(catalog,\s*player\.allPlayableEpisodes\)/);
    assert.doesNotMatch(appSrc, /setSelectedSeries/);
    assert.doesNotMatch(appSrc, /setSeriesPath\(EMPTY_SERIES_PATH\)/);
  });
});

// ============================================================================
// 8. F-02: SettingsModal privacy copy
// ============================================================================

describe('F-02: SettingsModal privacy disclosure copy', () => {
  it('distinguishes direct in-browser Supercast fetches from opt-in query-string feed links', () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsModal, {
        isOpen: true,
        usingFreeFeeds: false,
        savedPaidFeeds: EMPTY_FEED_CONFIG,
        canClose: false,
        onClose: () => {},
        onSavePaidFeeds: () => {},
        onSwitchToFree: () => {},
        onSwitchToPaid: () => {},
        onClearPaidFeeds: () => {},
      })
    );

    assert.doesNotMatch(html, /without storing or logging/i);
    assert.doesNotMatch(html, /never stored or logged/i);
    assert.match(html, /fetched directly from Supercast/i);
    assert.match(html, /query string/i);
    assert.match(html, /access logs/i);
  });
});

// ============================================================================
// 9. FE P3-1: WCAG 2.1 AA contrast, SeriesRssSplitButton ARIA, DownloadsView
// ============================================================================

describe('FE P3-1: WCAG 2.1 AA contrast, ARIA dialog popover, focus rings & touch targets', () => {
  it('sets --color-ink-subtle >= 4.5:1 across all dark theme surfaces and eliminates #7D7496 and #6C6384 across src/', async () => {
    const css = await fs.readFile(path.join(REPO_ROOT, 'src/index.css'), 'utf8');
    const match = css.match(/--color-ink-subtle:\s*(#[0-9a-fA-F]{3,6})/);
    assert.ok(match, 'Expected --color-ink-subtle in src/index.css');
    const subtleHex = match[1];

    const surfaces = ['#07060D', '#0B0914', '#100E1B', '#161226', '#1D1830', '#221B3B'];
    for (const bg of surfaces) {
      const ratio = contrastRatio(subtleHex, bg);
      assert.ok(
        ratio >= 4.5,
        `Expected --color-ink-subtle (${subtleHex}) on ${bg} to be >= 4.5:1, got ${ratio.toFixed(2)}:1`
      );
    }

    // Walk src/ to ensure zero hardcoded #7D7496 or #6C6384 remain
    const offenders: string[] = [];
    async function walk(dir: string) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
          const content = await fs.readFile(full, 'utf8');
          if (/7d7496|6c6384/i.test(content)) {
            offenders.push(path.relative(REPO_ROOT, full));
          }
        }
      }
    }
    await walk(path.join(REPO_ROOT, 'src'));
    assert.deepEqual(offenders, [], `Found forbidden low-contrast hexes in: ${offenders.join(', ')}`);
  });

  it('implements ARIA dialog semantics, aria-pressed pills, pointerdown dismiss, Escape focus return & F-02 copy in SeriesRssSplitButton', async () => {
    await withDomEnv(async ({ doc, container }) => {
      const root = createRoot(container as unknown as Element);
      const outsideNode = doc.createElement('div');
      doc.body.appendChild(outsideNode);

      await act(async () => {
        root.render(
          React.createElement(SeriesRssSplitButton, {
            seriesName: 'Snore Trek',
            manifest: makeManifest(),
            usingFreeFeeds: false,
            savedPaidFeeds: {
              ...EMPTY_FEED_CONFIG,
              fullUrl: 'https://feeds.supercast.com/feeds/example-demo',
              storyUrl: 'https://feeds.supercast.com/feeds/example-story',
            },
            detectedPrefixes: {},
            preferredApp: 'apple',
            orderedApps: [...PODCAST_APPS],
            onSelectApp: () => {},
            onOpenFeedsDirectory: () => {},
          })
        );
      });

      const trigger = container.findOne(
        (n) =>
          n.tagName === 'BUTTON' &&
          (n.getAttribute('aria-label') ?? '').startsWith('More podcast app options')
      );
      assert.ok(trigger, 'Expected split-button popover trigger');
      assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog');
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(trigger.getAttribute('aria-controls'), null);

      // Open popover
      await act(async () => {
        (getReactProps(trigger).onClick as () => void)();
      });

      const popover = container.findOne((n) => n.getAttribute('role') === 'dialog');
      assert.ok(popover, 'Expected role="dialog" popover');
      assert.ok(popover.id, 'Expected popover id');
      assert.equal(trigger.getAttribute('aria-controls'), popover.id);
      assert.equal(trigger.getAttribute('aria-expanded'), 'true');

      // Zero role="menu" or role="menuitem"
      assert.equal(container.findOne((n) => n.getAttribute('role') === 'menu'), null);
      assert.equal(container.findOne((n) => n.getAttribute('role') === 'menuitem'), null);

      // Cut & Source pill groups have role="group", aria-pressed, and focus-visible:ring-2
      const groups = popover.findAll((n) => n.getAttribute('role') === 'group');
      assert.equal(groups.length, 2, 'Expected Episode cut and Feed source groups');
      const pills = groups.flatMap((g) => g.findAll((n) => n.tagName === 'BUTTON'));
      assert.equal(pills.length, 4);
      for (const pill of pills) {
        const pressed = pill.getAttribute('aria-pressed');
        assert.ok(pressed === 'true' || pressed === 'false', 'Pill must set aria-pressed');
        assert.match(pill.className, /focus-visible:ring-2/);
      }

      // F-02 privacy copy inside popover
      assert.doesNotMatch(popover.textContent, /never stored or logged/i);
      assert.match(popover.textContent, /query string/i);
      assert.match(popover.textContent, /access logs/i);

      // Escape closes popover and restores focus to trigger
      trigger.focused = false;
      await act(async () => {
        doc.dispatchEvent(createFakeEvent('keydown', { key: 'Escape' }));
      });
      assert.equal(container.findOne((n) => n.getAttribute('role') === 'dialog'), null);
      assert.equal(trigger.focused, true, 'Escape must restore focus to trigger button');

      // Re-open and verify pointerdown outside dismisses popover
      await act(async () => {
        (getReactProps(trigger).onClick as () => void)();
      });
      assert.ok(container.findOne((n) => n.getAttribute('role') === 'dialog'));
      await act(async () => {
        outsideNode.dispatchEvent(createFakeEvent('pointerdown', { bubbles: true }));
      });
      assert.equal(container.findOne((n) => n.getAttribute('role') === 'dialog'), null);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('shows the SWM+ query-string/access-log privacy notice on a SWM+-only single-cut series (canUseFree=false, storyCount=0)', async () => {
    const plusOnlySingleCutManifest: FeedsManifest = {
      version: 1,
      builtAt: '2026-01-01T00:00:00Z',
      mappingUpdatedAt: '2026-01-01T00:00:00Z',
      hasFreeFeeds: true,
      hasPlusTemplates: true,
      plusDefaultPrefixes: {},
      entries: [
        {
          slug: 'bonus-chronicles',
          title: 'Bonus Chronicles',
          series: 'Bonus Chronicles',
          subSeries: null,
          category: 'bonus-editions',
          categoryLabel: 'Bonus & Special Editions',
          isSerial: false,
          artworkUrl: '/artwork/default-cover.svg',
          freeFullCount: 0,
          freeStoryCount: 0,
          plusFullCount: 15,
          plusStoryCount: 0,
          plusFullSlots: ['bonus'],
          plusStorySlots: [],
        },
      ],
    };

    await withDomEnv(async ({ container }) => {
      const root = createRoot(container as unknown as Element);

      await act(async () => {
        root.render(
          React.createElement(SeriesRssSplitButton, {
            seriesName: 'Bonus Chronicles',
            manifest: plusOnlySingleCutManifest,
            usingFreeFeeds: false,
            savedPaidFeeds: {
              ...EMPTY_FEED_CONFIG,
              bonusUrl: 'https://feeds.supercast.com/feeds/example-bonus',
            },
            detectedPrefixes: {},
            preferredApp: 'apple',
            orderedApps: [...PODCAST_APPS],
            onSelectApp: () => {},
            onOpenFeedsDirectory: () => {},
          })
        );
      });

      const trigger = container.findOne(
        (n) =>
          n.tagName === 'BUTTON' &&
          (n.getAttribute('aria-label') ?? '').startsWith('More podcast app options')
      );
      assert.ok(trigger, 'Expected split-button popover trigger for SWM+-only single-cut series');

      await act(async () => {
        (getReactProps(trigger).onClick as () => void)();
      });

      const popover = container.findOne((n) => n.getAttribute('role') === 'dialog');
      assert.ok(popover, 'Expected role="dialog" popover');
      assert.equal(
        popover.findAll((n) => n.getAttribute('role') === 'group').length,
        0,
        'Single-cut SWM+-only series should not render cut/source toggle groups'
      );
      assert.match(popover.textContent, /query string/i);
      assert.match(popover.textContent, /access logs/i);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('gives DownloadsView dismiss-error button a 40x40px touch target and adds focus rings to all missing controls', async () => {
    const ep = makeEpisode();
    const failedJob: DownloadJobState = {
      key: `${ep.id}::full`,
      episodeId: ep.id,
      episodeTitle: ep.displayTitle,
      series: ep.series,
      cutKind: 'full',
      status: 'error',
      progress: 0,
      receivedBytes: 0,
      totalBytes: 0,
      error: 'Network timeout',
    };
    const meta = {
      key: `${ep.id}::full`,
      episodeId: ep.id,
      cutKind: 'full' as CutKind,
      audioUrl: ep.fullCut!.audioUrl,
      durationSec: 3600,
      sizeBytes: 12_000_000,
      mimeType: 'audio/mpeg',
      downloadedAt: Date.now(),
      storageBackend: 'idb' as const,
      episodeSnapshot: ep,
    };

    await withDomEnv(async ({ container }) => {
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          React.createElement(DownloadsView, {
            isOnline: true,
            downloadedMap: { [meta.key]: meta },
            downloadedMetaList: [meta],
            downloadedEpisodeCount: 1,
            totalDownloadedBytes: meta.sizeBytes,
            activeJobsList: [],
            failedJobsList: [failedJob],
            preferences: {
              preferredCut: 'full',
              fallbackToOtherCut: true,
              hasChosenPreference: true,
            },
            storageEstimate: { usageBytes: meta.sizeBytes, quotaBytes: 1_000_000_000, persisted: false },
            catalogEpisodesById: new Map([[ep.id, ep]]),
            progressMap: {},
            activeEpisodeId: null,
            activeCutKind: 'full',
            isPlaying: false,
            canInstallApp: true,
            isIos: false,
            onInstallApp: () => {},
            onUpdatePreferences: () => {},
            onPlayCut: () => {},
            onCancelDownload: () => {},
            onCancelAllDownloads: () => {},
            onDismissJobError: () => {},
            onClearFailedJobs: () => {},
            onRemoveDownload: () => {},
            onRemoveDownloadKeys: () => {},
            onClearAllDownloads: () => {},
            onOpenEpisode: () => {},
            onSelectSeries: () => {},
            onBrowseSeries: () => {},
            onBrowseHome: () => {},
          })
        );
      });

      const dismissBtn = container.findOne(
        (n) =>
          n.tagName === 'BUTTON' &&
          (n.getAttribute('aria-label') ?? '').startsWith('Dismiss error for ')
      );
      assert.ok(dismissBtn, 'Expected dismiss error button');
      assert.match(dismissBtn.className, /\bh-10\b/);
      assert.match(dismissBtn.className, /\bw-10\b/);
      assert.match(dismissBtn.className, /focus-visible:ring-2/);

      const fallbackCheckbox = container.findOne(
        (n) => n.tagName === 'INPUT' && n.getAttribute('type') === 'checkbox'
      );
      assert.ok(fallbackCheckbox, 'Expected fallback cut checkbox');
      assert.match(fallbackCheckbox.className, /focus-visible:ring-2/);

      // Reveal delete-all confirmation ("Yes" / "Cancel") and verify focus rings
      const removeAllBtn = container.findOne(
        (n) => n.tagName === 'BUTTON' && n.textContent.includes('Remove all')
      );
      assert.ok(removeAllBtn, 'Expected Remove all button');
      await act(async () => {
        (getReactProps(removeAllBtn).onClick as () => void)();
      });

      const yesBtn = container.findOne((n) => n.tagName === 'BUTTON' && n.textContent === 'Yes');
      const cancelBtn = container.findOne(
        (n) => n.tagName === 'BUTTON' && n.textContent === 'Cancel'
      );
      assert.ok(yesBtn && cancelBtn, 'Expected Yes and Cancel confirm buttons');
      assert.match(yesBtn.className, /focus-visible:ring-2/);
      assert.match(cancelBtn.className, /focus-visible:ring-2/);

      await act(async () => {
        root.unmount();
      });
    });
  });
});

// ============================================================================
// 10. FE P3-2 & F-08: index.html, manifest.webmanifest & InstallPromoBanner
// ============================================================================

describe('FE P3-2 & F-08: Meta tags, manifest shortcut & simplified InstallPromoBanner', () => {
  it('updates index.html descriptions for free feeds and includes Open Graph / Twitter image tags', async () => {
    const html = await fs.readFile(path.join(REPO_ROOT, 'index.html'), 'utf8');
    assert.match(html, /<meta\s+name="description"\s+content="[^"]*free public feeds[^"]*"/i);
    assert.match(html, /<meta\s+property="og:description"\s+content="[^"]*free public feeds[^"]*"/i);
    assert.match(html, /<meta\s+property="og:image"\s+content="https:\/\/sleep-with-me-player\.pages\.dev\/icons\/icon-512\.png"/);
    assert.match(html, /<meta\s+property="og:image:width"\s+content="512"/);
    assert.match(html, /<meta\s+property="og:image:height"\s+content="512"/);
    assert.match(html, /<meta\s+property="og:image:alt"\s+content="[^"]+"/);
    assert.match(html, /<meta\s+name="twitter:card"\s+content="summary"/);
    assert.match(html, /<meta\s+name="twitter:title"\s+content="Sleep With Me Player"/);
    assert.match(html, /<meta\s+name="twitter:description"\s+content="[^"]*free public feeds[^"]*"/i);
    assert.match(html, /<meta\s+name="twitter:image"\s+content="https:\/\/sleep-with-me-player\.pages\.dev\/icons\/icon-512\.png"/);
  });

  it('renames the first manifest shortcut to Current Episodes / Current', async () => {
    const raw = await fs.readFile(path.join(REPO_ROOT, 'public/manifest.webmanifest'), 'utf8');
    const manifest = JSON.parse(raw) as {
      shortcuts: Array<{ name: string; short_name: string; url: string }>;
    };
    assert.equal(manifest.shortcuts[0].name, 'Current Episodes');
    assert.equal(manifest.shortcuts[0].short_name, 'Current');
    assert.equal(manifest.shortcuts[0].url, '/');
  });

  it('renders InstallPromoBanner cleanly without the removed global variant prop', () => {
    const html = renderToStaticMarkup(
      React.createElement(InstallPromoBanner, {
        isIos: true,
        downloadedEpisodeCount: 0,
        onInstall: () => {},
      })
    );
    assert.match(html, /Add to Home Screen to protect your downloads/);
    assert.match(html, /How to Install/);
  });
});
