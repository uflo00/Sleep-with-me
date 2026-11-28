# Project Agent Instructions — Sleep With Me Player

## Required Post-Change Workflow

Whenever you make code changes in this project (`uflo00/Sleep-with-me`), **always do all three of the following**:

1. **Give the user the normal update/summary** of the changes and verification results, while running steps 2 and 3 asynchronously (e.g., launching a background subagent or async task so the user gets their update promptly without unnecessary blocking).
2. **Commit and push changes directly to `main`** (`git push origin main`) after verifying `npm run lint` (`tsc --noEmit`) and `npm run build`.
   - Note: If `node_modules` is missing in a fresh VM, install with `npm install --legacy-peer-deps` and do not commit an untracked `package-lock.json` unless intentionally added.
   - If pushing directly to `main` is blocked by sandbox policy (`HTTP 403`), report the exact error clearly to the user.
3. **Ensure the Cloud Run staging environment is updated and reachable** (never rely on `localhost` inside the remote VM, since the user cannot reach it from their browser):
   - Pushing to `main` triggers `.github/workflows/deploy-staging.yml` (and/or Cloud Run's connected GitHub trigger using the root `Dockerfile`) to deploy to the Cloud Run staging service (`sleep-with-me-staging`, separate from production `sleepwithme.ai.studio`).
   - Check the GitHub Actions run (`gh run list -R uflo00/Sleep-with-me --workflow deploy-staging.yml --limit 3`) and read the deployed Cloud Run staging HTTPS URL from the run output (or use the user's configured Cloud Run staging URL once recorded here).
   - Bookmark the live HTTPS Cloud Run staging URL with a `UserFacing: true` `.url.json` artifact so the user can open and test it directly in their browser.
   - If Cloud Run staging secrets (`GCP_PROJECT_ID`, `GCP_SA_KEY` or Workload Identity Federation) have not been added yet, note that clearly instead of linking `localhost`.
