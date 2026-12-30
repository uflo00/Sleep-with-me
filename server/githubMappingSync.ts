const DEFAULT_GITHUB_BRANCH = 'main';
const UPDATES_REPO_PATH = 'data/catalog-updates.jsonl';
const REMOTE_FETCH_TIMEOUT_MS = 6_000;
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface GitHubMappingSyncConfig {
  repo: string;
  branch: string;
  readEnabled: boolean;
}

export function isValidGitHubRepo(repo: string): boolean {
  if (!GITHUB_REPO_RE.test(repo)) return false;
  const [owner, name] = repo.split('/');
  return owner !== '.' && owner !== '..' && name !== '.' && name !== '..';
}

export function encodeGitHubBranchPath(branch: string): string | null {
  const trimmed = branch.trim();
  if (!trimmed) return null;
  const segments = trimmed.split('/');
  const encoded: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') return null;
    encoded.push(encodeURIComponent(segment));
  }
  return encoded.join('/');
}

export function getGitHubMappingSyncConfig(): GitHubMappingSyncConfig {
  const rawRepo =
    process.env.GITHUB_MAPPING_REPO?.trim() || process.env.GITHUB_REPOSITORY?.trim() || '';
  const repo = isValidGitHubRepo(rawRepo) ? rawRepo : '';
  const rawBranch = process.env.GITHUB_MAPPING_BRANCH?.trim() || DEFAULT_GITHUB_BRANCH;
  const validBranch = encodeGitHubBranchPath(rawBranch) !== null;
  const branch = validBranch ? rawBranch : '';
  const explicitFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED?.trim().toLowerCase();

  const readEnabled =
    (explicitFlag === 'true' || explicitFlag === '1') && repo.length > 0 && validBranch;

  return {
    repo,
    branch,
    readEnabled,
  };
}

/**
 * Fetches the latest append-only `data/catalog-updates.jsonl` committed by the
 * scheduled GitHub Action so Cloud Run containers stay up to date without redeploys.
 */
export async function fetchRemoteUpdatesJsonl(
  config: GitHubMappingSyncConfig = getGitHubMappingSyncConfig(),
  fetcher: typeof fetch = fetch
): Promise<string | null> {
  if (!config.readEnabled) return null;
  if (!isValidGitHubRepo(config.repo)) return null;
  const encodedBranch = encodeGitHubBranchPath(config.branch);
  if (!encodedBranch) return null;

  const url = `https://raw.githubusercontent.com/${config.repo}/${encodedBranch}/${UPDATES_REPO_PATH}`;

  try {
    const res = await fetcher(url, {
      headers: {
        Accept: 'text/plain',
        'Cache-Control': 'no-cache',
        'User-Agent': 'SleepWithMePlayer-MappingSync/1.0',
      },
      signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS),
    });
    if (res.status === 404) return '';
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}
