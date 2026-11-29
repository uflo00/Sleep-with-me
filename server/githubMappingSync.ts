const DEFAULT_GITHUB_REPO = 'uflo00/Sleep-with-me';
const DEFAULT_GITHUB_BRANCH = 'main';
const UPDATES_REPO_PATH = 'data/catalog-updates.jsonl';
const REMOTE_FETCH_TIMEOUT_MS = 6_000;

export interface GitHubMappingSyncConfig {
  repo: string;
  branch: string;
  readEnabled: boolean;
}

export function getGitHubMappingSyncConfig(): GitHubMappingSyncConfig {
  const repo = process.env.GITHUB_MAPPING_REPO?.trim() || DEFAULT_GITHUB_REPO;
  const branch = process.env.GITHUB_MAPPING_BRANCH?.trim() || DEFAULT_GITHUB_BRANCH;
  const explicitFlag = process.env.GITHUB_MAPPING_SYNC_ENABLED?.trim().toLowerCase();

  const readEnabled =
    explicitFlag === 'false' || explicitFlag === '0'
      ? false
      : explicitFlag === 'true' || explicitFlag === '1'
        ? true
        : process.env.NODE_ENV === 'production';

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
  config: GitHubMappingSyncConfig = getGitHubMappingSyncConfig()
): Promise<string | null> {
  if (!config.readEnabled) return null;

  const url = `https://raw.githubusercontent.com/${config.repo}/${encodeURIComponent(config.branch)}/${UPDATES_REPO_PATH}`;

  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'text/plain',
        'User-Agent': 'SleepWithMePlayer-MappingSync/1.0',
      },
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
