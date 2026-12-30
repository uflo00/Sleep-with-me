import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import net, { type AddressInfo, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { FeedsManifest, PlusFeedSlot } from '../../../src/lib/podcastFeeds.ts';
import type { UnifiedEpisode } from '../../../src/types/podcast.ts';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
export const TSX_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'tsx');

const SENSITIVE_ENV_KEYS = [
  'SWM_FULL_FEED_URL',
  'SWM_BONUS_FEED_URL',
  'SWM_STORY_FEED_URL',
  'SWM_ALLNIGHT_FEED_URL',
  'SWM_SNORETREK_FEED_URL',
  'SWM_GBBO_FEED_URL',
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'GCP_SA_KEY',
  'GCP_ADMIN_SA_JSON',
  'RENDER_API_KEY',
  'STITCH_API_KEY',
  'STITCH_MCP_API_KEY',
  'GITHUB_MAPPING_SYNC_ENABLED',
  'GITHUB_MAPPING_REPO',
  'GITHUB_MAPPING_BRANCH',
  'GITHUB_REPOSITORY',
  'STATIC_SITE_URL',
  'HOST',
  'K_SERVICE',
] as const;

export function sanitizeEnv(
  overrides: Record<string, string | undefined> = {}
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...process.env };
  for (const key of SENSITIVE_ENV_KEYS) {
    delete clean[key];
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete clean[key];
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export interface CommandResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

export async function runCommand(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
  } = {}
): Promise<CommandResult> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  return new Promise<CommandResult>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? REPO_ROOT,
      env: options.env ?? sanitizeEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(
        new Error(
          `Command timed out after ${timeoutMs}ms: ${command} ${args.join(' ')}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`
        )
      );
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, signal, stdout, stderr });
    });
  });
}

async function getMtimeMs(filePath: string): Promise<number | null> {
  try {
    const stat = await fs.stat(filePath);
    return stat.mtimeMs;
  } catch {
    return null;
  }
}

async function newestMtimeMsRecursive(relPaths: string[]): Promise<number> {
  let newest = 0;

  async function walk(absPath: string): Promise<void> {
    let stat;
    try {
      stat = await fs.stat(absPath);
    } catch {
      return;
    }
    if (stat.isFile()) {
      if (stat.mtimeMs > newest) newest = stat.mtimeMs;
      return;
    }
    if (stat.isDirectory()) {
      let entries;
      try {
        entries = await fs.readdir(absPath, { withFileTypes: true });
      } catch {
        return;
      }
      await Promise.all(entries.map((entry) => walk(path.join(absPath, entry.name))));
    }
  }

  await Promise.all(relPaths.map((rel) => walk(path.join(REPO_ROOT, rel))));
  return newest;
}

const SPA_SOURCE_ROOTS = ['src', 'public', 'index.html', 'vite.config.ts'];
const SERVER_SOURCE_ROOTS = ['server.ts', 'server', 'src/lib'];
const DIST_REQUIRED_REL = [
  path.join('dist', 'index.html'),
  path.join('dist', 'sw.js'),
  path.join('dist', 'manifest.webmanifest'),
];
const SERVER_OUT_REL = path.join('dist-server', 'server.mjs');

async function checkArtifactsStaleness(): Promise<{
  needsSpaBuild: boolean;
  needsServerBuild: boolean;
}> {
  const distMtimes = await Promise.all(
    DIST_REQUIRED_REL.map((rel) => getMtimeMs(path.join(REPO_ROOT, rel)))
  );
  const oldestDist = distMtimes.every((m) => m !== null)
    ? Math.min(...(distMtimes as number[]))
    : 0;
  const newestSpaSrc = await newestMtimeMsRecursive(SPA_SOURCE_ROOTS);

  const serverMtime = (await getMtimeMs(path.join(REPO_ROOT, SERVER_OUT_REL))) ?? 0;
  const newestServerSrc = await newestMtimeMsRecursive(SERVER_SOURCE_ROOTS);

  return {
    needsSpaBuild: oldestDist === 0 || newestSpaSrc > oldestDist,
    needsServerBuild: serverMtime === 0 || newestServerSrc > serverMtime,
  };
}

/**
 * Node one-liner executed *inside* `flock /tmp/swm-build.lock` so concurrent E2E
 * processes re-check staleness after acquiring the lock and never wipe `dist/`
 * while another process is reading it.
 */
const LOCKED_BUILD_RECHECK_SCRIPT = `
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = process.cwd();
function mtime(p) {
  try { return fs.statSync(p).mtimeMs; } catch { return null; }
}
function newestRecursive(relList) {
  let max = 0;
  function walk(abs) {
    let st;
    try { st = fs.statSync(abs); } catch { return; }
    if (st.isFile()) { if (st.mtimeMs > max) max = st.mtimeMs; return; }
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        walk(path.join(abs, e.name));
      }
    }
  }
  for (const rel of relList) walk(path.join(root, rel));
  return max;
}

const distMtimes = ['dist/index.html', 'dist/sw.js', 'dist/manifest.webmanifest'].map((r) => mtime(path.join(root, r)));
const oldestDist = distMtimes.every((m) => m !== null) ? Math.min(...distMtimes) : 0;
const newestSpa = newestRecursive(${JSON.stringify(SPA_SOURCE_ROOTS)});
if (oldestDist === 0 || newestSpa > oldestDist) {
  execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
}

const serverMtime = mtime(path.join(root, 'dist-server/server.mjs')) ?? 0;
const newestServer = newestRecursive(${JSON.stringify(SERVER_SOURCE_ROOTS)});
if (serverMtime === 0 || newestServer > serverMtime) {
  execFileSync('npm', ['run', 'build:server'], { cwd: root, stdio: 'inherit' });
}
`.trim();

let buildArtifactsPromise: Promise<void> | null = null;

/**
 * Ensures `dist/` (SPA + SW + manifest) and `dist-server/server.mjs` exist and are
 * newer than all recursive source trees. Performs a fast unlocked check first, then
 * re-checks staleness *inside* `flock /tmp/swm-build.lock` so concurrent processes
 * wait for any in-flight build and never redundantly wipe `dist/`.
 */
export function ensureBuiltArtifacts(): Promise<void> {
  if (!buildArtifactsPromise) {
    buildArtifactsPromise = (async () => {
      const { needsSpaBuild, needsServerBuild } = await checkArtifactsStaleness();
      if (!needsSpaBuild && !needsServerBuild) {
        return;
      }

      const res = await runCommand(
        'flock',
        ['/tmp/swm-build.lock', process.execPath, '-e', LOCKED_BUILD_RECHECK_SCRIPT],
        { cwd: REPO_ROOT, env: sanitizeEnv(), timeoutMs: 180_000 }
      );
      if (res.exitCode !== 0) {
        throw new Error(
          `Locked artifact build failed (exit ${res.exitCode}):\n${res.stdout}\n${res.stderr}`
        );
      }
    })().catch((err) => {
      buildArtifactsPromise = null;
      throw err;
    });
  }
  return buildArtifactsPromise;
}

export async function allocateEphemeralPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as AddressInfo | null;
      if (!addr || typeof addr.port !== 'number') {
        srv.close();
        reject(new Error('Failed to allocate ephemeral TCP port'));
        return;
      }
      const { port } = addr;
      srv.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

export interface FixtureHttpServer {
  url: string;
  port: number;
  server: Server;
  close(): Promise<void>;
}

export async function startFixtureHttpServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
): Promise<FixtureHttpServer> {
  const sockets = new Set<Socket>();
  const server = http.createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end(String(err));
      } else {
        res.end();
      }
    });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const port = addr.port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    server,
    async close() {
      for (const s of sockets) {
        s.destroy();
      }
      sockets.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export interface ProductionServerOptions {
  /** Extra files to write inside the isolated `dist/` directory (relative paths like `feeds/manifest.json`). */
  extraDistFiles?: Record<string, string | Buffer>;
  /** Copy the built repo `dist/` into the isolated workspace (default: true). */
  copyBuiltDist?: boolean;
  /** Omit `data/` from the isolated workspace (useful for testing 500 error handling). */
  omitDataDir?: boolean;
  /** Extra environment variables to inject into the server process. */
  env?: Record<string, string | undefined>;
  /** Skip calling `ensureBuiltArtifacts()` before spawn. */
  skipBuildCheck?: boolean;
  /** Timeout for readiness stdout match in ms (default: 15_000). */
  readyTimeoutMs?: number;
}

export interface ProductionServerHandle {
  baseUrl: string;
  port: number;
  tmpDir: string;
  child: ChildProcess;
  getStdout(): string;
  getStderr(): string;
  isAlive(): boolean;
  close(): Promise<void>;
}

export async function startProductionServer(
  options: ProductionServerOptions = {}
): Promise<ProductionServerHandle> {
  if (!options.skipBuildCheck) {
    await ensureBuiltArtifacts();
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'swm-e2e-srv-'));
  let child: ChildProcess | null = null;
  let closed = false;

  const cleanup = async () => {
    if (closed) return;
    closed = true;
    if (child && child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const killTimer = setTimeout(() => {
          if (
            child &&
            child.pid !== undefined &&
            child.exitCode === null &&
            child.signalCode === null
          ) {
            child.kill('SIGKILL');
          }
          resolve();
        }, 3_000);
        killTimer.unref?.();
        child?.once('exit', () => {
          clearTimeout(killTimer);
          resolve();
        });
      });
    }
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  };

  try {
    const tmpDist = path.join(tmpDir, 'dist');
    if (options.copyBuiltDist !== false) {
      const cpRes = await runCommand(
        'flock',
        ['-s', '/tmp/swm-build.lock', 'cp', '-a', path.join(REPO_ROOT, 'dist'), tmpDist],
        { cwd: REPO_ROOT, env: sanitizeEnv(), timeoutMs: 30_000 }
      );
      if (cpRes.exitCode !== 0) {
        throw new Error(
          `Shared-locked copy of dist/ failed (exit ${cpRes.exitCode}):\n${cpRes.stdout}\n${cpRes.stderr}`
        );
      }
    } else {
      await fs.mkdir(tmpDist, { recursive: true });
    }

    if (options.extraDistFiles) {
      for (const [relPath, content] of Object.entries(options.extraDistFiles)) {
        const dest = path.join(tmpDist, relPath);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.writeFile(dest, content);
      }
    }

    if (!options.omitDataDir) {
      await fs.symlink(path.join(REPO_ROOT, 'data'), path.join(tmpDir, 'data'), 'dir');
    }

    const port = await allocateEphemeralPort();
    const serverEntry = path.join(REPO_ROOT, 'dist-server', 'server.mjs');
    const env = sanitizeEnv({
      NODE_ENV: 'production',
      PORT: String(port),
      GITHUB_MAPPING_SYNC_ENABLED: 'false',
      STATIC_SITE_URL: `http://127.0.0.1:${port}`,
      ...options.env,
    });

    child = spawn(process.execPath, [serverEntry], {
      cwd: tmpDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    const readyRe = /Sleep With Me server listening on http:\/\/[^:\s]+:\d+/;
    const readyTimeoutMs = options.readyTimeoutMs ?? 15_000;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(
          new Error(
            `Server failed to become ready within ${readyTimeoutMs}ms.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`
          )
        );
      }, readyTimeoutMs);

      const onData = (chunk: Buffer | string) => {
        stdout += chunk.toString();
        if (!settled && readyRe.test(stdout)) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      };

      child?.stdout?.on('data', onData);
      child?.stderr?.on('data', (chunk: Buffer | string) => {
        stderr += chunk.toString();
      });
      child?.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      child?.once('exit', (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(
            `Server exited before becoming ready (code=${code}, signal=${signal}).\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`
          )
        );
      });
    });

    const liveChild = child;
    return {
      baseUrl: `http://127.0.0.1:${port}`,
      port,
      tmpDir,
      child: liveChild,
      getStdout: () => stdout,
      getStderr: () => stderr,
      isAlive: () => liveChild.exitCode === null && liveChild.signalCode === null,
      close: cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

export async function rawHttpRequest(
  port: number,
  options: {
    method?: string;
    path: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  }
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
}> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            text: body.toString('utf8'),
          });
        });
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(
        new Error(
          `rawHttpRequest timed out after ${timeoutMs}ms: ${options.method ?? 'GET'} ${options.path}`
        )
      );
    });
    req.on('error', reject);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Service Worker VM Harness (executes real built `dist/sw.js` in `node:vm`)
// ---------------------------------------------------------------------------

interface MockSwCacheEntry {
  response: Response;
}

class MockSwCache {
  private readonly store = new Map<string, MockSwCacheEntry>();
  private readonly origin: string;
  private readonly fetcher: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

  constructor(
    origin: string,
    fetcher: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  ) {
    this.origin = origin;
    this.fetcher = fetcher;
  }

  private normalizeKey(request: RequestInfo | URL): string {
    const urlStr =
      typeof request === 'string'
        ? request
        : request instanceof URL
          ? request.toString()
          : request.url;
    return new URL(urlStr, this.origin).toString();
  }

  async add(request: RequestInfo | URL): Promise<void> {
    const res = await this.fetcher(request);
    if (!res.ok) {
      throw new Error(`Cache.add failed (${res.status}) for ${String(request)}`);
    }
    await this.put(request, res);
  }

  async addAll(requests: Iterable<RequestInfo | URL>): Promise<void> {
    for (const req of requests) {
      await this.add(req);
    }
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = this.normalizeKey(request);
    this.store.set(key, { response: response.clone() });
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const key = this.normalizeKey(request);
    const hit = this.store.get(key);
    return hit ? hit.response.clone() : undefined;
  }

  async delete(request: RequestInfo | URL): Promise<boolean> {
    const key = this.normalizeKey(request);
    return this.store.delete(key);
  }

  async keys(): Promise<Request[]> {
    return Array.from(this.store.keys()).map((u) => new Request(u));
  }

  listUrls(): string[] {
    return Array.from(this.store.keys());
  }
}

export interface ServiceWorkerHarness {
  dispatchInstall(): Promise<{ waitUntilCount: number }>;
  dispatchActivate(): Promise<{ waitUntilCount: number; claimed: boolean }>;
  dispatchFetch(
    request: Request,
    options?: { mode?: string }
  ): Promise<{
    responded: boolean;
    response: Response | null;
    waitUntilPromises: Promise<unknown>[];
    awaitWaitUntil(): Promise<void>;
  }>;
  setFetchHandler(
    fn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  ): void;
  getCacheNames(): string[];
  getCachedPathnames(): string[];
  seedCache(cacheName: string, url: string, response: Response): Promise<void>;
}

export function createServiceWorkerHarness(
  swSource: string,
  options: {
    origin?: string;
    fetchHandler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  }
): ServiceWorkerHarness {
  const origin = options.origin ?? 'https://swm.example.test';
  let currentFetch = options.fetchHandler;
  const cacheStorage = new Map<string, MockSwCache>();
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  let claimed = false;

  function asBasicResponse(res: Response): Response {
    if (res.type !== 'default') return res;
    return new Proxy(res, {
      get(target, prop, receiver) {
        if (prop === 'type') return 'basic';
        if (prop === 'clone') {
          return () => asBasicResponse(target.clone());
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  const fetchWrapper = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const targetOrigin = new URL(rawUrl, origin).origin;
    const res = await currentFetch(input, init);
    return targetOrigin === origin ? asBasicResponse(res) : res;
  };

  const cachesApi = {
    async open(name: string): Promise<MockSwCache> {
      let cache = cacheStorage.get(name);
      if (!cache) {
        cache = new MockSwCache(origin, fetchWrapper);
        cacheStorage.set(name, cache);
      }
      return cache;
    },
    async keys(): Promise<string[]> {
      return Array.from(cacheStorage.keys());
    },
    async delete(name: string): Promise<boolean> {
      return cacheStorage.delete(name);
    },
    async match(request: RequestInfo | URL): Promise<Response | undefined> {
      for (const cache of cacheStorage.values()) {
        const hit = await cache.match(request);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  const sandbox: Record<string, unknown> = {
    location: new URL(origin),
    caches: cachesApi,
    fetch: fetchWrapper,
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    Promise,
    Set,
    Map,
    Array,
    Object,
    RegExp,
    Error,
    TypeError,
    console,
    setTimeout,
    clearTimeout,
    addEventListener(type: string, fn: (event: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    skipWaiting() {
      return Promise.resolve();
    },
    clients: {
      claim() {
        claimed = true;
        return Promise.resolve();
      },
    },
  };
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const context = vm.createContext(sandbox);
  vm.runInContext(swSource, context, { filename: 'dist/sw.js' });

  return {
    async dispatchInstall() {
      const pending: Promise<unknown>[] = [];
      const event = {
        waitUntil(p: Promise<unknown>) {
          pending.push(Promise.resolve(p));
        },
      };
      for (const fn of listeners.get('install') ?? []) {
        fn(event);
      }
      await Promise.all(pending);
      return { waitUntilCount: pending.length };
    },

    async dispatchActivate() {
      const pending: Promise<unknown>[] = [];
      const event = {
        waitUntil(p: Promise<unknown>) {
          pending.push(Promise.resolve(p));
        },
      };
      for (const fn of listeners.get('activate') ?? []) {
        fn(event);
      }
      await Promise.all(pending);
      return { waitUntilCount: pending.length, claimed };
    },

    async dispatchFetch(request: Request, fetchOpts?: { mode?: string }) {
      const waitUntilPromises: Promise<unknown>[] = [];
      let respondPromise: Promise<Response> | null = null;
      let responded = false;

      // Node's undici Request.mode defaults to 'cors' and is read-only; allow simulating 'navigate'.
      const requestProxy = fetchOpts?.mode
        ? new Proxy(request, {
            get(target, prop, receiver) {
              if (prop === 'mode') return fetchOpts.mode;
              const value = Reflect.get(target, prop, receiver);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          })
        : request;

      const event = {
        request: requestProxy,
        respondWith(p: Promise<Response> | Response) {
          responded = true;
          respondPromise = Promise.resolve(p);
        },
        waitUntil(p: Promise<unknown>) {
          waitUntilPromises.push(Promise.resolve(p));
        },
      };

      for (const fn of listeners.get('fetch') ?? []) {
        fn(event);
      }

      const response = respondPromise ? await respondPromise : null;
      return {
        responded,
        response,
        waitUntilPromises,
        async awaitWaitUntil() {
          await Promise.all(waitUntilPromises);
        },
      };
    },

    setFetchHandler(fn) {
      currentFetch = fn;
    },

    getCacheNames() {
      return Array.from(cacheStorage.keys());
    },

    getCachedPathnames() {
      const paths = new Set<string>();
      for (const cache of cacheStorage.values()) {
        for (const fullUrl of cache.listUrls()) {
          paths.add(new URL(fullUrl).pathname);
        }
      }
      return Array.from(paths).sort();
    },

    async seedCache(cacheName: string, url: string, response: Response) {
      const cache = await cachesApi.open(cacheName);
      await cache.put(url, response);
    },
  };
}

// ---------------------------------------------------------------------------
// WCAG 2.1 Color Contrast Math
// ---------------------------------------------------------------------------

function parseHexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = Number.parseInt(cleaned[0] + cleaned[0], 16);
    const g = Number.parseInt(cleaned[1] + cleaned[1], 16);
    const b = Number.parseInt(cleaned[2] + cleaned[2], 16);
    return [r, g, b];
  }
  if (cleaned.length === 6) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    return [r, g, b];
  }
  throw new Error(`Invalid hex color: ${hex}`);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function wcagContrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

// ---------------------------------------------------------------------------
// Workflow Smoke-Check Script Extractor
// ---------------------------------------------------------------------------

export interface ExtractedWorkflowSmokeStep {
  stepName: string;
  envLines: string[];
  script: string;
}

export function extractWorkflowSmokeScript(yamlText: string): ExtractedWorkflowSmokeStep {
  const lines = yamlText.split(/\r?\n/);
  const stepIdx = lines.findIndex((line) => /^\s*-\s+name:\s*Verify live\b/i.test(line));
  if (stepIdx === -1) {
    throw new Error('Could not find a "Verify live ..." step in workflow YAML');
  }

  const stepIndent = lines[stepIdx].match(/^(\s*)/)?.[1].length ?? 0;
  const stepName = lines[stepIdx].replace(/^\s*-\s+name:\s*/, '').trim();

  const envLines: string[] = [];
  let inEnv = false;
  let envIndent = 0;
  let runIdx = -1;

  for (let i = stepIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== '' && (line.match(/^(\s*)/)?.[1].length ?? 0) <= stepIndent && /^\s*-\s+/.test(line)) {
      break;
    }
    if (/^\s*env:\s*$/.test(line)) {
      inEnv = true;
      envIndent = line.match(/^(\s*)/)?.[1].length ?? 0;
      continue;
    }
    if (/^\s*run:\s*\|/.test(line)) {
      inEnv = false;
      runIdx = i;
      break;
    }
    if (inEnv) {
      const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
      if (line.trim() !== '' && indent <= envIndent) {
        inEnv = false;
      } else if (line.trim() !== '') {
        envLines.push(line.trim());
      }
    }
  }

  if (runIdx === -1) {
    throw new Error(`Could not find "run: |" block in step "${stepName}"`);
  }

  const runIndent = lines[runIdx].match(/^(\s*)/)?.[1].length ?? 0;
  const scriptLines: string[] = [];
  let bodyIndent: number | null = null;

  for (let i = runIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') {
      scriptLines.push('');
      continue;
    }
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
    if (indent <= runIndent) break;
    if (bodyIndent === null) bodyIndent = indent;
    scriptLines.push(line.slice(Math.min(bodyIndent, indent)));
  }

  return {
    stepName,
    envLines,
    script: scriptLines.join('\n').trimEnd() + '\n',
  };
}

// ---------------------------------------------------------------------------
// Synthetic RSS & Supercast Fixture Generators
// ---------------------------------------------------------------------------

export interface SyntheticRssItemInput {
  guid: string;
  title: string;
  pubDate?: string;
  audioUrl: string;
  audioLength?: number;
  duration?: string;
  description?: string;
  imageUrl?: string;
}

export function buildSampleRssFeedXml(
  channelTitle: string,
  items: SyntheticRssItemInput[],
  channelArtwork = 'https://cdn.example.test/cover.jpg'
): string {
  const itemBlocks = items.map(
    (item) => `    <item>
      <title>${item.title}</title>
      <guid isPermaLink="false">${item.guid}</guid>
      <pubDate>${item.pubDate ?? 'Mon, 01 Dec 2025 04:00:00 GMT'}</pubDate>
      <description><![CDATA[${item.description ?? 'A calm bedtime story.'}]]></description>
      <itunes:duration>${item.duration ?? '01:05:00'}</itunes:duration>
      <enclosure url="${item.audioUrl}" length="${item.audioLength ?? 32000000}" type="audio/mpeg" />
      ${item.imageUrl ? `<itunes:image href="${item.imageUrl}" />` : ''}
    </item>`
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>${channelTitle}</title>
    <link>https://example.test/</link>
    <description>Synthetic E2E RSS feed</description>
    <itunes:image href="${channelArtwork}" />
${itemBlocks.join('\n')}
  </channel>
</rss>
`;
}

export function buildSamplePlusTemplateXml(options: {
  hash?: string;
  prefixes?: Partial<Record<PlusFeedSlot, string>>;
  title?: string;
  items?: Array<{
    slot: PlusFeedSlot;
    guid: string;
    title: string;
    description?: string;
    audioFile?: string;
  }>;
} = {}): string {
  const hash = options.hash ?? 'abc123def456';
  const prefixes: Partial<Record<PlusFeedSlot, string>> = options.prefixes ?? {
    full: 'prefFull1',
    bonus: 'prefBonus1',
    story: 'prefStory1',
  };
  const prefixSpec = Object.entries(prefixes)
    .map(([k, v]) => `${k}=${v}`)
    .join(',');

  const items = options.items ?? [
    {
      slot: 'full',
      guid: 'supercast-full-1',
      title: 'Star Trek TNG: Encounter at Farpoint',
      description: 'Bedtime recap of the pilot episode.',
      audioFile: 'ep1.mp3',
    },
    {
      slot: 'bonus',
      guid: 'supercast-bonus-1',
      title: 'Bonus Trek Tangents',
      description: 'Extra rambling.',
      audioFile: 'bonus1.mp3',
    },
  ];

  const itemBlocks = items.map((item) => {
    const slotUpper = item.slot.toUpperCase();
    return `    <!--swm:slot=${item.slot}-->
    <item>
      <title>${item.title}</title>
      <guid isPermaLink="false">${item.guid}</guid>
      <pubDate>Mon, 01 Dec 2025 04:00:00 GMT</pubDate>
      <description>${item.description ?? 'Synthetic description.'}</description>
      <enclosure url="https://feeds.supercast.com/{{PREFIX_${slotUpper}}}/${item.audioFile ?? 'audio.mp3'}?key={{TOKEN_${slotUpper}}}&amp;v=1" length="12345678" type="audio/mpeg" />
    </item>
    <!--/swm-->`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <!--swm:meta hash=${hash} prefixes=${prefixSpec}-->
    <title>${options.title ?? 'Star Trek (SWM+)'}</title>
    <atom:link href="{{SELF_URL}}" rel="self" type="application/rss+xml" />
    <description>Synthetic SWM+ series template.</description>
${itemBlocks.join('\n')}
  </channel>
</rss>
`;
}

export function makeSampleEpisode(overrides: Partial<UnifiedEpisode> = {}): UnifiedEpisode {
  return {
    id: 'full-ep-1',
    title: 'Star Trek TNG S1E1: Encounter at Farpoint',
    displayTitle: 'Encounter at Farpoint',
    episodeNumber: '42',
    vaultNumber: null,
    category: 'tv-film',
    categoryLabel: 'TV & Film Recaps',
    series: 'Star Trek',
    subSeries: 'The Next Generation',
    season: 'Season 1',
    seasonOrder: 1,
    episodeOrder: 1,
    episodeOrderEnd: null,
    tags: [],
    feedOrigin: 'full',
    episodeType: 'main',
    pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
    timestamp: Date.parse('2025-12-01T04:00:00Z'),
    description: 'A gentle sleepy recap of Farpoint Station.',
    artworkUrl: '/artwork/default-cover.svg',
    fallbackArtwork: '/artwork/default-cover.svg',
    fullCut: {
      kind: 'full',
      feed: 'full',
      title: 'Star Trek TNG S1E1: Encounter at Farpoint',
      audioUrl: 'https://cdn.example.test/farpoint.mp3',
      durationSec: 4200,
      durationLabel: '1h 10m',
      pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
      guid: 'guid-ep-1',
    },
    storyCut: {
      kind: 'story',
      feed: 'story',
      title: 'Encounter at Farpoint (Story Only)',
      audioUrl: 'https://cdn.example.test/farpoint-story.mp3',
      durationSec: 2700,
      durationLabel: '45m',
      pubDate: 'Mon, 01 Dec 2025 04:00:00 GMT',
      guid: 'guid-ep-1-story',
    },
    originalCut: null,
    ...overrides,
  };
}

export function makeSampleManifest(overrides: Partial<FeedsManifest> = {}): FeedsManifest {
  return {
    version: 1,
    builtAt: '2026-12-30T00:00:00.000Z',
    mappingUpdatedAt: '2026-12-29T23:41:13.398Z',
    hasFreeFeeds: true,
    hasPlusTemplates: true,
    plusDefaultPrefixes: { full: 'prefFull1', story: 'prefStory1' },
    entries: [
      {
        slug: 'star-trek',
        series: 'Star Trek',
        subSeries: null,
        category: 'tv-film',
        categoryLabel: 'TV & Film Recaps',
        title: 'Star Trek',
        isSerial: true,
        freeFullCount: 12,
        freeStoryCount: 10,
        plusFullCount: 42,
        plusStoryCount: 40,
        plusFullSlots: ['full', 'bonus'],
        plusStorySlots: ['story'],
        artworkUrl: '/artwork/series/star-trek.webp',
      },
    ],
    ...overrides,
  };
}
