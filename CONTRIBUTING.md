# Contributing to Sleep With Me Player

Thanks for your interest in contributing! Whether you're fixing a miscategorized episode, improving bedtime UX, or refactoring internals, contributions are welcome.

## Quick Local Setup (No Secrets Required)

You do **not** need private Sleep With Me Plus (Supercast) URLs or a Gemini API key to develop or test the app:

```bash
git clone https://github.com/uflo00/Sleep-with-me.git
cd Sleep-with-me
npm ci
npm run dev
```

Open `http://localhost:3000`. The app automatically loads the free public Sleep With Me Full and Story-Only RSS feeds through the local server proxy.

If you are a Sleep With Me Plus subscriber, you can paste your personal Supercast RSS URLs in **Settings** in the browser (stored only in `localStorage`) or configure `.env.local` from `.env.example` during local dev. **Never commit or share personal Supercast feed URLs, generated `/feeds/plus/*` URLs (which contain bearer tokens), or API keys in issues or PRs.**

## Useful Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Express + Vite dev server on `127.0.0.1:3000` |
| `npm run lint` | Run TypeScript strict typecheck (client + server) |
| `npm test` | Run unit tests (`tsx --test tests/*.test.ts`) |
| `npm run validate-catalog` | Validate `data/catalog-taxonomy.json`, `catalog-episodes.jsonl`, and `catalog-updates.jsonl` |
| `npm run build` | Build production client bundle (`dist/`) |
| `npm run build:static-api -- --skip-feeds` | Build offline static API mapping snapshots (`dist/api/mapping*.json`) |
| `npm run build:static` | Build client bundle + full static API snapshots and per-series RSS feeds |
| `npm run build:server` | Bundle Express server (`dist-server/server.mjs`) |
| `npm run sync-mapping` | Classify unmapped RSS episodes (requires `GEMINI_API_KEY` + feed URLs) |
| `npm run compact-mapping` | Compact `data/catalog-updates.jsonl` into `data/catalog-episodes.jsonl` |
| `npm run eval-classifier` | Run offline evaluation fixtures for the episode classifier |

## Fixing a Miscategorized Episode (Easy First PR!)

Catalog metadata lives in plain JSONL files under `data/`:

- `data/catalog-taxonomy.json` — canonical categories, series, and sub-series.
- `data/catalog-episodes.jsonl` — base curated episode entries (1 JSON object per line).
- `data/catalog-updates.jsonl` — append-only updates (last-write-wins by `id`).

To fix an episode's series, season, order, or title:

1. Find the episode's line in `data/catalog-episodes.jsonl` or `data/catalog-updates.jsonl`.
2. Edit the JSON fields (`displayTitle`, `category`, `series`, `subSeries`, `season`, `seasonOrder`, `episodeOrder`, `linkedToFullId`, etc.) on that single line.
3. Run `npm run validate-catalog && npm test`.
4. Open a Pull Request describing the episode and why the change is needed.

## Pull Request Guidelines

- Keep PRs focused and run `npm run lint`, `npm run validate-catalog`, `npm test`, `npm run build`, `npm run build:static-api -- --skip-feeds`, and `npm run build:server` before submitting.
- Add or update unit tests in `tests/` for behavioral changes in `src/lib/` or `server/`.
- Never commit secrets, personal Supercast URLs, or copyrighted third-party media assets.
- Respect the [Code of Conduct](./CODE_OF_CONDUCT.md).
