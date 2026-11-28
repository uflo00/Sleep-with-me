# Project Agent Instructions — Sleep With Me Player

## Required Post-Change Workflow

Whenever you make code changes in this project (`uflo00/Sleep-with-me`), **always do all three of the following**:

1. **Give the user the normal update/summary** of the changes and verification results, while running steps 2 and 3 asynchronously (e.g., launching a background subagent or async task so the user gets their update promptly without unnecessary blocking).
2. **Commit and push changes directly to `main`** (`git push origin main`) after verifying `npm run lint` (`tsc --noEmit`) and `npm run build`.
   - Note: If `node_modules` is missing in a fresh VM, install with `npm install --legacy-peer-deps` and do not commit an untracked `package-lock.json` unless intentionally added.
   - If pushing directly to `main` is blocked by sandbox policy (`HTTP 403`), report the exact error clearly to the user.
3. **Ensure the Cloud Run staging environment is updated and verified** (never rely on `localhost` inside the remote VM, since the user cannot reach it from their browser):
   - **Live Staging URL**: `https://sleep-with-me-staging-ywiawvsxka-uw.a.run.app` (Cloud Run service `sleep-with-me-staging` in `us-west1`, separate from production `sleepwithme.ai.studio`).
   - Pushing to `main` automatically triggers `.github/workflows/deploy-staging.yml`, which builds the root `Dockerfile`, deploys to `sleep-with-me-staging`, and runs live HTTP smoke checks (`/`, `/series`, `/api/mapping/meta`).
   - Watch the run asynchronously (`gh run list -R uflo00/Sleep-with-me --workflow deploy-staging.yml --limit 2` → `gh run watch <run-id> -R uflo00/Sleep-with-me --exit-status`). If it fails, read the full error logs directly via `gh run view <run-id> -R uflo00/Sleep-with-me --log-failed` and fix it without asking the user to copy/paste logs.
   - Bookmark the live HTTPS staging URL (`https://sleep-with-me-staging-ywiawvsxka-uw.a.run.app`) with a `UserFacing: true` `.url.json` artifact so the user can open and test it directly in their browser.
