# Sleep With Me Player

A calm, dark-mode Progressive Web App (PWA) player for the [Sleep With Me](https://www.sleepwithmepodcast.com/) podcast.

Browse episodes by show, book, or format; track multi-lap listening progress across seasons; switch effortlessly between **Full**, **Remastered (From the Vault)**, **Original**, and **Story-Only** cuts; and fall asleep with a gentle 15-second fade-out sleep timer and **Bedside Dim** mode.

## Features

- **Works out of the box with free public feeds** — automatically loads the public Sleep With Me Full and Story-Only RSS feeds, with optional one-time setup for private **Sleep With Me Plus (Supercast)** feeds (Full, Bonus, Story-Only, All Intro / All Nights, Snore Trek TNG, and GBBO).
- **Private feeds stay in your browser** — Supercast URLs are stored only in `localStorage` and fetched directly from Supercast; they are never sent to or stored by the server.
- **Unified multi-cut episodes** — pairs Story-Only cuts and Vault remasters directly under their matching original episodes so every cut lives in one place.
- **Hierarchical Series Catalog & Re-Listen Laps** — browse by format, series, sub-series, and season accordions with per-lap progress tracking (`Lap 2+`) and unplayed filtering.
- **Continue Listening** — pin liked series and jump straight into the next chronological episode or resume where you drifted off.
- **Bedtime Audio Experience** — lockscreen/headphone Media Session controls, Auto Play (series or latest), playback speed, 15s fade sleep timer, Bedside Dim overlay, and offline-capable PWA install.

## Architecture

```text
├── server.ts                  # Thin Express entrypoint (API routes, static dist, Vite dev middleware)
├── server/
│   ├── mappingStore.ts        # Append-only JSONL mapping loader & serialized local writer
│   ├── mappingFormat.ts       # Pure JSONL parser, serializer, merger & CatalogMappingFile assembler
│   ├── githubMappingSync.ts   # Read-only GitHub cold-start & 5-min sync for catalog-updates.jsonl
│   ├── syncCatalogMapping.ts  # CLI runner used by the hourly GitHub Action to classify new episodes
│   ├── compactMapping.ts      # One-command compaction of catalog-updates.jsonl into catalog-episodes.jsonl
│   ├── geminiClassifier.ts    # Gemini classifier for newly published RSS episodes
│   └── publicFeedProxy.ts     # Cached proxy for public Sleep With Me RSS feeds
├── data/
│   ├── catalog-taxonomy.json  # Canonical categories, series & sub-series seed
│   ├── catalog-episodes.jsonl # Base curated episode mapping (1 JSON object per line)
│   └── catalog-updates.jsonl  # Append-only log of newly classified episodes (identical JSONL format)
├── src/
│   ├── types/podcast.ts       # Shared domain, routing, filter, and player types
│   ├── lib/
│   │   ├── catalog/           # RSS parser, taxonomy rules, title cleaning, builder pipeline & client
│   │   ├── catalogCache.ts    # IndexedDB catalog cache
│   │   ├── episodeProgress.ts # Progress keys, lap stats, chronological sorting
│   │   ├── continueSeries.ts  # Continue-tab series & up-next recommendations
│   │   ├── autoPlay.ts        # Series & Latest auto-play track resolution
│   │   ├── feedConfig.ts      # Feed URL config, storage, and private #hash bookmark links
│   │   ├── format.ts          # Shared date, duration, timecode, and cut-label formatters
│   │   ├── routing.ts         # URL parsing, serialization, and deep-link resolution
│   │   └── seriesArtwork.ts   # Curated local WebP series/sub-series artwork registry
│   ├── hooks/
│   │   ├── useBedtimePlayer.ts# HTMLAudioElement orchestrator
│   │   ├── usePlayerLibrary.ts# Validated localStorage persistence for progress & preferences
│   │   ├── useSleepTimer.ts   # Wall-clock bedtime sleep timer & 15-second fade-out
│   │   ├── useMediaSession.ts # Lockscreen & headphone Media Session sync
│   │   ├── useCatalog.ts      # Abortable feed loading & IndexedDB caching
│   │   ├── useAppRouting.ts   # Bidirectional History API sync
│   │   └── usePwaInstall.ts   # PWA install prompt & iOS Home Screen detection
│   └── components/            # Modular React UI components & accessible ModalDialog/ErrorBoundary
└── tests/                     # Unit tests (Node built-in test runner via tsx)
```

## Getting Started

### Prerequisites

- **Node.js >= 22**

### Local Development

```bash
npm install
cp .env.example .env.local   # optional: configure dev feed URLs or GEMINI_API_KEY for sync-mapping
npm run dev
```

The server starts on `http://localhost:3000` with Vite middleware in development mode.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run Express + Vite dev server (`tsx server.ts`) |
| `npm run lint` | Strict TypeScript typecheck (`tsc --noEmit`) |
| `npm test` | Run unit tests (`tsx --test tests/*.test.ts`) |
| `npm run build` | Build production client bundle to `dist/` |
| `npm start` | Serve production `dist/` + API routes (`NODE_ENV=production tsx server.ts`) |
| `npm run sync-mapping` | Fetch configured RSS feeds, classify unmapped episodes via Gemini, and append to `data/catalog-updates.jsonl` |
| `npm run compact-mapping` | Merge `data/catalog-updates.jsonl` into `data/catalog-episodes.jsonl` and refresh taxonomy |

## Environment Variables

See [`.env.example`](./.env.example):

- `PORT` — Server listen port (default `3000`, `8080` in Docker / Cloud Run).
- `GEMINI_API_KEY` *(GitHub Actions Secret / local CLI)* — Used by `.github/workflows/update-catalog-mapping.yml` (`npm run sync-mapping`) to classify newly published RSS episodes into `data/catalog-updates.jsonl`. Not required on Cloud Run.
- `GEMINI_MODEL` *(optional)* — Override the Gemini model name used for episode classification.
- `SWM_FULL_FEED_URL`, `SWM_BONUS_FEED_URL`, `SWM_STORY_FEED_URL`, `SWM_ALLNIGHT_FEED_URL`, `SWM_SNORETREK_FEED_URL`, `SWM_GBBO_FEED_URL` *(GitHub Actions Secrets / optional local dev)* — Feed URLs read by the hourly `update-catalog-mapping.yml` workflow (never bundled into production builds or exposed to browsers).

## Deployment

A root [`Dockerfile`](./Dockerfile) is included for containerized deployments (e.g. Google Cloud Run):

```bash
docker build -t sleep-with-me-player .
docker run -p 8080:8080 sleep-with-me-player
```

## Note on Content & Artwork

This is an unofficial, fan-built podcast player. All podcast audio and show content belong to **Sleep With Me Podcast** / Drew Ackerman. Please support the show via [Sleep With Me Plus](https://www.sleepwithmepodcast.com/plus/).
