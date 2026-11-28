# Project Agent Instructions — Sleep With Me Player

## Required Post-Change Workflow

Whenever you make code changes in this project (`uflo00/Sleep-with-me`), **always do all three of the following**:

1. **Give the user the normal update/summary** of the changes and verification results, while running steps 2 and 3 asynchronously (e.g., launching a background subagent or daemon/async tasks so the user gets their update promptly without unnecessary blocking).
2. **Commit and push changes directly to `main`** (`git push origin main`) after verifying `npm run lint` (`tsc --noEmit`) and `npm run build`.
   - Note: If `node_modules` is missing in a fresh VM, install with `npm install --legacy-peer-deps` and do not commit an untracked `package-lock.json` unless intentionally added.
   - If pushing directly to `main` is blocked by sandbox policy (`HTTP 403`), report the exact error clearly to the user.
3. **Ensure a live staging preview environment is running** so the user can test the changes right away:
   - Start (or confirm running) the Express + Vite server (`npm run dev`, listening on port `3000`) as a daemon (`IsDaemon: true` in `run_command`).
   - Verify `http://localhost:3000` and `http://localhost:3000/api/mapping/meta` respond with HTTP `200`.
   - Create or update a `UserFacing: true` `.url.json` artifact pointing to `http://localhost:3000` (e.g., `Sleep With Me Staging.url.json`) so the Preview pane / conversation card opens the staging app directly.
