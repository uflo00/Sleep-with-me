# Sleep With Me Player

A calm, dark-mode Progressive Web App (PWA) player for the [Sleep With Me](https://www.sleepwithmepodcast.com/) podcast.

Browse episodes by show, book, or format; download episodes and whole seasons for offline bedtime listening; switch effortlessly between **Full**, **Remastered (From the Vault)**, **Original**, and **Story-Only** cuts; and fall asleep with a gentle 15-second fade-out sleep timer and **Bedside Dim** mode.

## Features

- **Works out of the box with free public feeds** — automatically loads the public Sleep With Me Full and Story-Only RSS feeds, with optional one-time setup for private **Sleep With Me Plus (Supercast)** feeds (Full, Bonus, Story-Only, All Intro / All Nights, Snore Trek TNG, and GBBO).
- **Private feeds stay in your browser** — Supercast URLs are stored only in `localStorage` and fetched directly from Supercast; they are never sent to or stored by the server.
- **Unified multi-cut episodes** — pairs Story-Only cuts and Vault remasters directly under their matching original episodes so every cut lives in one place.
- **Hierarchical Series Catalog** — browse by format, series, sub-series, and season accordions with listened progress tracking and unplayed filtering.
- **Offline Bedtime Downloads** — save individual cuts, seasons, or entire series in OPFS/IndexedDB with background downloads and zero-interruption offline playback.
- **Continue Listening** — pin liked series and jump straight into the next chronological episode or resume where you drifted off.
- **Bedtime Audio Experience** — lockscreen/headphone Media Session controls, Auto Play (series or latest), playback speed, 15s fade sleep timer, Bedside Dim overlay, and offline-capable PWA install.

## Architecture

```text
├── server.ts                  # Thin Express entrypoint (pre-gzipped API/static serving, Vite dev middleware)
├── server/
│   ├── classifier.ts          # Pluggable EpisodeClassifier interface (default: Gemini Helium)
│   ├── geminiClassifier.ts    # Gemini classifier & response sanitizer for newly published RSS episodes
│   ├── httpCompression.ts     # Built-in zlib pre-compression & ETag/304 negotiation helpers
│   ├── mappingStore.ts        # Pre-compressed in-memory JSONL mapping cache & serialized local writer
│   ├── mappingFormat.ts       # Pure JSONL parser, serializer, merger & CatalogMappingFile assembler
│   ├── githubMappingSync.ts   # Optional opt-in remote raw GitHub reader for catalog-updates.jsonl
│   ├── validateCatalog.ts     # Schema & integrity validator for data/ catalog files (CI + PR gate)
│   ├── syncCatalogMapping.ts  # CLI runner used by the hourly GitHub Action to classify new episodes
│   ├── compactMapping.ts      # One-command compaction of catalog-updates.jsonl into catalog-episodes.jsonl
│   └── publicFeedProxy.ts     # Cached, gzipped, ETag-revalidated proxy for public Sleep With Me RSS feeds
├── data/
│   ├── catalog-taxonomy.json  # Canonical categories, series & sub-series seed
│   ├── catalog-episodes.jsonl # Base curated episode mapping (1 JSON object per line)
│   └── catalog-updates.jsonl  # Append-only log of newly classified episodes (identical JSONL format)
├── src/
│   ├── types/podcast.ts       # Shared domain, routing, filter, and player types
│   ├── context/               # Domain contexts (Catalog, OfflineLibrary, split PlayerState/PlayerClock)
│   ├── lib/
│   │   ├── catalog/           # RSS parser, taxonomy rules, title cleaning, modular builder stages & client
│   │   │   └── stages/        # mappingIndex, linkStoryCuts, foldVaultRemasters, deduplicateEpisodes, aggregateSummaries
│   │   ├── catalogCache.ts    # IndexedDB catalog cache
│   │   ├── episodeProgress.ts # Progress keys, listen stats, chronological sorting
│   │   ├── continueSeries.ts  # Continue-tab series & up-next recommendations
│   │   ├── autoPlay.ts        # Series & Latest auto-play track resolution
│   │   ├── feedRegistry.ts    # Pure declarative feed definitions shared by client & Node sync
│   │   ├── feedConfig.ts      # Browser localStorage feed configuration & sanitization
│   │   ├── format.ts          # Shared date, duration, timecode, and cut-label formatters
│   │   ├── offlinePlanner.ts  # Offline cut selection & bulk season/series download planning
│   │   ├── offlineStorage.ts  # OPFS / IndexedDB audio storage engine
│   │   ├── routing.ts         # URL parsing, serialization, and deep-link resolution
│   │   └── seriesArtwork.ts   # Series/sub-series artwork resolution with live RSS fallback
│   ├── hooks/
│   │   ├── player/            # Managed audio helpers, seek queue & OPFS/Blob next-track preloader
│   │   ├── useBedtimePlayer.ts# HTMLAudioElement orchestrator
│   │   ├── usePlayerLibrary.ts# Validated localStorage persistence for progress & preferences
│   │   ├── useOfflineLibrary.ts# Download queue, OPFS persistence & storage quota state
│   │   ├── useSleepTimer.ts   # Wall-clock bedtime sleep timer & 15-second fade-out
│   │   ├── useMediaSession.ts # Lockscreen & headphone Media Session sync
│   │   ├── useCatalog.ts      # Abortable feed loading & IndexedDB caching
│   │   ├── useAppRouting.ts   # Bidirectional History API sync
│   │   └── usePwaInstall.ts   # PWA install prompt & iOS Home Screen detection
│   └── components/            # Modular React UI components (`series/`, modals, player, views)
└── tests/                     # Unit tests (Node built-in test runner via tsx)
```

## Getting Started

### Prerequisites

- **Node.js >= 22**

### Local Development (No Secrets Required)

```bash
npm ci
cp .env.example .env.local   # optional: configure dev feed URLs or GEMINI_API_KEY for sync-mapping
npm run dev
```

The server starts on `http://localhost:3000` with Vite middleware in development mode and loads the free public Sleep With Me RSS feeds automatically.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run Express + Vite dev server (`tsx server.ts`) |
| `npm run lint` | Strict TypeScript typecheck for both client (`tsconfig.json`) and Node server (`tsconfig.server.json`) |
| `npm run validate-catalog` | Validate `data/catalog-taxonomy.json` and JSONL episode files (schema, IDs, cycles) |
| `npm test` | Run unit tests (`tsx --test tests/*.test.ts`) |
| `npm run build` | Build production client bundle to `dist/` |
| `npm run build:static` | Build client bundle + static CDN API snapshots (`dist/api/mapping.json`, `mapping-meta.json`, `public-feed/{full,story}.xml`) |
| `npm run build:server` | Bundle Express server to `dist-server/server.mjs` for slim runtime containers |
| `npm start` | Serve production `dist/` + API routes (`NODE_ENV=production tsx server.ts`) |
| `npm run check-public-feeds` | Compare upstream public RSS ETags against `STATIC_SITE_URL/api/public-feed/meta.json` |
| `npm run sync-mapping` | Fetch configured RSS feeds, classify unmapped episodes (default: `gemini-helium`), and append to `data/catalog-updates.jsonl` |
| `npm run compact-mapping` | Merge `data/catalog-updates.jsonl` into `data/catalog-episodes.jsonl` and refresh taxonomy |

## Environment Variables

See [`.env.example`](./.env.example):

- `PORT` — Server listen port (default `3000`, `8080` in Docker / Cloud Run).
- `GEMINI_API_KEY` *(GitHub Actions Secret / local CLI)* — Used by `.github/workflows/update-catalog-mapping.yml` (`npm run sync-mapping`) to classify newly published RSS episodes into `data/catalog-updates.jsonl`. Not required to run the web app or Cloud Run.
- `GEMINI_MODEL` *(optional)* — Override the Gemini model used for episode classification (defaults to `gemini-helium`).
- `SWM_FULL_FEED_URL`, `SWM_BONUS_FEED_URL`, `SWM_STORY_FEED_URL`, `SWM_ALLNIGHT_FEED_URL`, `SWM_SNORETREK_FEED_URL`, `SWM_GBBO_FEED_URL` *(GitHub Actions Secrets / optional local dev)* — Feed URLs read by the scheduled `update-catalog-mapping.yml` workflow (never bundled into production builds or exposed to browsers).

## Self-Hosting & Deployment

### Option 1: Free 100% Static CDN (Cloudflare Workers Static Assets — $0/month)

The app requires **no backend server** when built with `npm run build:static`, which emits `dist/api/mapping.json`, `dist/api/mapping-meta.json`, and `dist/api/public-feed/{full,story}.xml` alongside `public/_headers` cache rules and [`wrangler.jsonc`](./wrangler.jsonc) (`not_found_handling: "single-page-application"`, no Worker script — **0 billable Worker requests**, unlimited static asset requests & bandwidth).

To enable automatic static deploys via [`.github/workflows/deploy-static.yml`](./.github/workflows/deploy-static.yml):

1. Add GitHub Secrets: `CLOUDFLARE_API_TOKEN` (created with Cloudflare's **Edit Cloudflare Workers** template) and `CLOUDFLARE_ACCOUNT_ID`.
2. *(Optional)* Add GitHub Variables: `CLOUDFLARE_WORKER_NAME` (overrides `name` in `wrangler.jsonc`, default `sleep-with-me`) and `STATIC_SITE_URL` (e.g. `https://sleep-with-me.<subdomain>.workers.dev` or your custom domain) to enable fast ETag short-circuiting so deploys only run when episodes or feeds actually change.

[`.github/workflows/update-catalog-mapping.yml`](./.github/workflows/update-catalog-mapping.yml) runs every **30 minutes** (`17,47 * * * *`) while private — switch to **15 minutes** (`7,22,37,52 * * * *`) once the repository is public (unlimited GitHub Actions minutes).

### Option 2: Local Container Build / Cloud Run

A hardened 2-stage [`Dockerfile`](./Dockerfile) builds the client (`dist/`) and server bundle (`dist-server/server.mjs`), then runs as non-root `node` with only production dependencies (`express`, `dotenv`), `dist/`, `dist-server/`, and `data/`:

```bash
docker build -t sleep-with-me-player .
docker run -p 8080:8080 sleep-with-me-player
```

### CI/CD Workflows (Fork-Safe)

All Cloud Run and Cloudflare Workers deployment workflows skip gracefully when their secrets are not configured, so forks will not hit failing deploy jobs:

| Branch | Environment | Workflow |
| --- | --- | --- |
| PRs / `main` | **CI** (`lint`, `validate-catalog`, `test`, `build`, `build:static-api`) | [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) |
| `main` | **Staging** (`sleep-with-me-staging`) | [`.github/workflows/deploy-staging.yml`](./.github/workflows/deploy-staging.yml) |
| `production` | **Production Cloud Run** (`sleepwithme`, optional `vars.PROD_PUBLIC_URL`) | [`.github/workflows/deploy-production.yml`](./.github/workflows/deploy-production.yml) |
| `production` | **Production Static CDN** (Cloudflare Workers Static Assets, opt-in) | [`.github/workflows/deploy-static.yml`](./.github/workflows/deploy-static.yml) |

- **Pushing code to `main`** deploys Staging only; Production stays untouched until promoted (`git push origin main:production`).
- **Automated Episode & Public Feed Sync** ([`update-catalog-mapping.yml`](./.github/workflows/update-catalog-mapping.yml)) classifies newly published episodes into `data/catalog-updates.jsonl` on `main`, checks public PRX feed ETags, and overlays `data/` onto Production without merging unreleased `main` code.

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, fixing miscategorized episodes in `data/`, and PR guidelines. Please follow our [Code of Conduct](./CODE_OF_CONDUCT.md) and report security issues via [SECURITY.md](./SECURITY.md).

## License & Content Notice

Source code is licensed under the [MIT License](./LICENSE).

This is an unofficial, fan-built podcast player. All podcast audio, episode metadata, and third-party artwork under `public/artwork/` remain the property of their respective copyright holders (including **Sleep With Me Podcast** / Drew Ackerman) and are **excluded** from the MIT License — see [NOTICE](./NOTICE) for details. Please support the show via [Sleep With Me Plus](https://www.sleepwithmepodcast.com/plus/).
