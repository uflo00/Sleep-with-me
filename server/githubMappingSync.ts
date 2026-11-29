import type { EpisodeMappingEntry } from '../src/types/podcast.ts';
import { appendEpisodeJsonlText } from './mappingFormat.ts';

const DEFAULT_GITHUB_REPO = 'uflo00/Sleep-with-me';
const DEFAULT_GITHUB_BRANCH = 'main';
const UPDATES_REPO_PATH = 'data/catalog-updates.jsonl';
const REMOTE_FETCH_TIMEOUT_MS = 6_000;
const MAX_GITHUB_PUT_RETRIES = 3;

export interface GitHubMappingSyncConfig {
  repo: string;
  branch: string;
  token: string | null;
  readEnabled: boolean;
  writeEnabled: boolean;
}

export function getGitHubMappingSyncConfig(): GitHubMappingSyncConfig {
  const repo = process.env.GITHUB_MAPPING_REPO?.trim() || DEFAULT_GITHUB_REPO;
  const branch = process.env.GITHUB_MAPPING_BRANCH?.trim() || DEFAULT_GITHUB_BRANCH;
  const token = process.env.GITHUB_MAPPING_TOKEN?.trim() || null;
  const explicitFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED?.trim().toLowerCase();

  const readEnabled =
    explicitFlag === 'false' || explicitFlag === '0'
      ? false
      : explicitFlag === 'true' || explicitFlag === '1'
        ? true
        : process.env.NODE_ENV === 'production' || Boolean(token);

  const writeEnabled = readEnabled && Boolean(token);

  return {
    repo,
    branch,
    token,
    readEnabled,
    writeEnabled,
  };
}

interface GitHubContentsFileResponse {
  sha?: string;
  content?: string;
  encoding?: string;
}

function buildGitHubHeaders(token: string | null, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': 'SleepWithMePlayer-MappingSync/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function encodeRepoPath(filePath: string): string {
  return filePath
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

/**
 * Fetches the latest append-only `data/catalog-updates.jsonl` text from GitHub.
 * Uses the GitHub Contents API with auth token when available (zero CDN lag), or
 * raw.githubusercontent.com for read-only cold-start sync when no token is configured.
 */
export async function fetchRemoteUpdatesJsonl(
  config: GitHubMappingSyncConfig = getGitHubMappingSyncConfig()
): Promise<string | null> {
  if (!config.readEnabled) return null;

  const encodedPath = encodeRepoPath(UPDATES_REPO_PATH);
  const url = config.token
    ? `https://api.github.com/repos/${config.repo}/contents/${encodedPath}?ref=${encodeURIComponent(config.branch)}`
    : `https://raw.githubusercontent.com/${config.repo}/${encodeURIComponent(config.branch)}/${UPDATES_REPO_PATH}`;

  const accept = config.token ? 'application/vnd.github.raw+json' : 'text/plain';

  try {
    const res = await fetch(url, {
      headers: buildGitHubHeaders(config.token, accept),
      cache: 'no-store',
      signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
    });
    if (res.status === 404) return '';
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function fetchContentsMeta(
  config: GitHubMappingSyncConfig
): Promise<{ sha: string | null; text: string }> {
  const encodedPath = encodeRepoPath(UPDATES_REPO_PATH);
  const url = `https://api.github.com/repos/${config.repo}/contents/${encodedPath}?ref=${encodeURIComponent(config.branch)}`;
  const res = await fetch(url, {
    headers: buildGitHubHeaders(config.token, 'application/vnd.github+json'),
    cache: 'no-store',
    signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
  });

  if (res.status === 404) {
    return { sha: null, text: '' };
  }

  if (!res.ok) {
    throw new Error(`GitHub GET ${UPDATES_REPO_PATH} failed (HTTP ${res.status}).`);
  }

  const payload = (await res.json()) as GitHubContentsFileResponse;
  const sha = typeof payload.sha === 'string' ? payload.sha : null;
  const rawBase64 = typeof payload.content === 'string' ? payload.content.replace(/\s+/g, '') : '';
  const text = rawBase64 ? Buffer.from(rawBase64, 'base64').toString('utf8') : '';
  return { sha, text };
}

/**
 * Appends newly classified episode entries to `data/catalog-updates.jsonl` on GitHub
 * using `[skip ci]` so staging/production deploys do not loop. Retries automatically
 * on HTTP 409 SHA conflicts by re-fetching and appending onto the latest remote log.
 */
export async function pushAppendedUpdatesToGitHub(
  newEntries: readonly EpisodeMappingEntry[],
  alreadyKnownBaseIds: ReadonlySet<string>,
  config: GitHubMappingSyncConfig = getGitHubMappingSyncConfig()
): Promise<{ pushed: boolean; addedCount: number; remoteText: string | null }> {
  if (!config.writeEnabled || !config.token || newEntries.length === 0) {
    return { pushed: false, addedCount: 0, remoteText: null };
  }

  const encodedPath = encodeRepoPath(UPDATES_REPO_PATH);
  const putUrl = `https://api.github.com/repos/${config.repo}/contents/${encodedPath}`;

  for (let attempt = 1; attempt <= MAX_GITHUB_PUT_RETRIES; attempt += 1) {
    const { sha, text: remoteText } = await fetchContentsMeta(config);
    const { nextText, addedEntries } = appendEpisodeJsonlText(
      remoteText,
      newEntries,
      alreadyKnownBaseIds
    );

    if (addedEntries.length === 0) {
      return { pushed: true, addedCount: 0, remoteText };
    }

    const message = `chore(mapping): append ${addedEntries.length} classified episode${
      addedEntries.length === 1 ? '' : 's'
    } [skip ci]`;

    const res = await fetch(putUrl, {
      method: 'PUT',
      headers: {
        ...buildGitHubHeaders(config.token, 'application/vnd.github+json'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message,
        content: Buffer.from(nextText, 'utf8').toString('base64'),
        branch: config.branch,
        ...(sha ? { sha } : {}),
      }),
      signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS * 2),
    });

    if (res.ok) {
      return { pushed: true, addedCount: addedEntries.length, remoteText: nextText };
    }

    if (res.status === 409 && attempt < MAX_GITHUB_PUT_RETRIES) {
      continue;
    }

    const bodySnippet = await res.text().catch(() => '');
    throw new Error(
      `GitHub PUT ${UPDATES_REPO_PATH} failed (HTTP ${res.status}): ${bodySnippet.slice(0, 200)}`
    );
  }

  return { pushed: false, addedCount: 0, remoteText: null };
}
