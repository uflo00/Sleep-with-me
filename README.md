# Sleep With Me Player

A calm, dark-mode Progressive Web App (PWA) player for the [Sleep With Me](https://www.sleepwithmepodcast.com/) podcast.

**Live Demo:** [sleep-with-me-player.pages.dev](https://sleep-with-me-player.pages.dev)

Browse episodes by show, book, or format; download episodes and whole seasons for offline bedtime listening; switch effortlessly between **Full**, **Remastered (From the Vault)**, **Original**, and **Story-Only** cuts; subscribe to per-series RSS feeds or export OPML to your favorite podcast app; and fall asleep with a gentle 15-second fade-out sleep timer.

## Features

- **Works out of the box with free public feeds** — automatically loads the public Sleep With Me Full and Story-Only RSS feeds, with optional one-time setup for private **Sleep With Me Plus (Supercast)** feeds (Full, Bonus, Story-Only, All Intro / All Nights, Snore Trek TNG, and GBBO).
- **Transparent privacy model for private feeds** —
  - *In-browser playback*: Private Sleep With Me Plus (Supercast) URLs are stored only in browser `localStorage` and fetched directly from Supercast — never stored on the server.
  - *Opt-in SWM+ per-series podcast-app feeds* (`/feeds/plus/<slug>.xml?f=...&b=...&s=...&a=...`): Subscribing to a Plus series feed in an external podcast app passes your Supercast bearer token(s) as URL query parameters to the stateless hydrator (`functions/feeds/plus/[[path]].ts` on Cloudflare Pages or Express `/feeds/plus/:fileName`) to fill pre-built, token-scrubbed templates on the fly without persisting them. See [`SECURITY.md`](./SECURITY.md) for privacy details and self-hoster proxy/CDN access-log redaction guidance.
- **Per-Series Podcast Feeds & OPML Export** — browse the Feeds directory for free static per-series RSS feeds (`/feeds/<slug>.xml` and Story-Only variants), opt-in SWM+ hydrated series feeds (`/feeds/plus/<slug>.xml`), one-tap podcast app deep links (Apple Podcasts, Pocket Casts, Overcast, Castro, AntennaPod, Podcast Addict), and bulk OPML export.
- **Unified multi-cut episodes** — pairs Story-Only cuts and Vault remasters directly under their matching original episodes so every cut lives in one place.
- **Hierarchical Series Catalog** — browse by format, series, sub-series, and season accordions with listened progress tracking and unplayed filtering.
- **Offline Bedtime Downloads** — save individual cuts, seasons, or entire series in OPFS/IndexedDB with background downloads and zero-interruption offline playback.
- **Continue Listening** — pin liked series and jump straight into the next chronological episode or resume where you drifted off.
- **Bedtime Audio Experience** — lockscreen/headphone Media Session controls, Auto Play (series or latest), playback speed, 15s fade sleep timer, and offline-capable PWA install.

## Architecture

```text
├── functions/
│   └── feeds/plus/[[path]].ts # Cloudflare Pages Function stateless SWM+ RSS hydrator (blocks _templates/* with 404)
├── public/                    # Static PWA assets (_headers, sw.js, manifest.webmanifest, icons/, artwork/series/)
├── server.ts                  # Express entrypoint (pre-gzipped static/API/feeds, /feeds/plus/:fileName hydrator, security headers, 127.0.0.1 dev default)
├── server/
│   ├── buildStaticApi.ts      # Static API, public RSS snapshot & per-series feed builder (--skip-feeds, --skip-plus-templates, --strict-plus-templates)
│   ├── seriesFeedsBuilder.ts  # Generates public /feeds/*.xml, /feeds/manifest.json & token-scrubbed /feeds/plus/_templates/*.xml
│   ├── checkPublicFeedsChanged.ts # Compares upstream PRX RSS ETags against deployed /api/public-feed/meta.json
│   ├── classifier.ts          # Pluggable EpisodeClassifier interface (default: Gemini Helium)
│   ├── geminiClassifier.ts    # Gemini classifier & response sanitizer for newly published RSS episodes
│   ├── evalCatalogClassifier.ts # Offline recall & accuracy harness for the episode classifier
│   ├── httpCompression.ts     # Built-in zlib pre-compression & ETag/304 negotiation helpers
│   ├── mappingStore.ts        # Pre-compressed in-memory JSONL mapping cache & serialized local writer
│   ├── mappingFormat.ts       # Pure JSONL parser, serializer, merger & CatalogMappingFile assembler
│   ├── githubMappingSync.ts   # Optional opt-in remote raw GitHub reader for catalog-updates.jsonl
│   ├── validateCatalog.ts     # Schema & integrity validator for data/ catalog files (CI + PR gate)
│   ├── syncCatalogMapping.ts  # CLI runner used by the scheduled (30-min) GitHub Action to classify new episodes
│   ├── compactMapping.ts      # One-command atomic compaction of catalog-updates.jsonl into catalog-episodes.jsonl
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
│   │   ├── opfsWriterWorker.ts# Dedicated Web Worker for high-throughput OPFS writes
│   │   ├── podcastFeeds.ts    # Pure RSS template hydrator, feed URL builders & OPML generator
│   │   ├── podcastFeedsClient.ts # Browser client for fetching /feeds/manifest.json & OPML downloads
│   │   ├── routing.ts         # URL parsing, serialization, and deep-link resolution
│   │   ├── seriesArtwork.ts   # Series/sub-series artwork resolution with live RSS fallback
│   │   ├── sleepTimer.ts      # Pure wall-clock sleep timer & fade-curve helpers
│   │   └── viewTransitions.ts # Monotonic View Transitions API wrapper
│   ├── hooks/
│   │   ├── player/            # Managed audio helpers, seek queue & OPFS/Blob next-track preloader
│   │   ├── useBedtimePlayer.ts# HTMLAudioElement orchestrator
│   │   ├── usePlayerLibrary.ts# Validated localStorage persistence for progress & preferences
│   │   ├── useOfflineLibrary.ts# Download queue, OPFS persistence & storage quota state
│   │   ├── usePodcastFeeds.ts # Feed manifest loader & per-series subscription state
│   │   ├── useSleepTimer.ts   # Wall-clock bedtime sleep timer & 15-second fade-out
│   │   ├── useMediaSession.ts # Lockscreen & headphone Media Session sync
│   │   ├── useCatalog.ts      # Abortable feed loading & IndexedDB caching
│   │   ├── useAppRouting.ts   # Bidirectional History API sync
│   │   └── usePwaInstall.ts   # PWA install prompt & iOS Home Screen detection
│   └── components/            # Modular React UI components (`series/`, modals, player, views)
└── tests/                     # Unit & E2E tests (Node built-in test runner via tsx)
```

## Getting Started

### Prerequisites

- **Node.js >= 22** (pinned in `.nvmrc`)

### Local Development (No Secrets Required)

```bash
npm ci
cp .env.example .env.local   # optional: configure dev feed URLs or GEMINI_API_KEY for sync-mapping
npm run dev
```

The dev server binds to `http://127.0.0.1:3000` by default (set `HOST=0.0.0.0` in `.env.local` if you want to access it from another device on your LAN) with Vite middleware in development mode and loads the free public Sleep With Me RSS feeds automatically.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run Express + Vite dev server on `127.0.0.1:3000` (`tsx server.ts`) |
| `npm run lint` | Strict TypeScript typecheck for both client (`tsconfig.json`) and Node server (`tsconfig.server.json`) |
| `npm run validate-catalog` | Validate `data/catalog-taxonomy.json` and JSONL episode files (schema, IDs, cycles, season names) |
| `npm test` | Run unit tests (`tsx --test tests/*.test.ts`) |
| `npm run build` | Build production client bundle to `dist/` |
| `npm run build:static-api` | Generate static API snapshots (`dist/api/*`), public per-series feeds (`dist/feeds/*.xml`, `manifest.json`), and optional scrubbed SWM+ templates (`dist/feeds/plus/_templates/*.xml`). Supports `--skip-feeds`, `--skip-plus-templates`, and `--strict-plus-templates` |
| `npm run build:static` | Run `vite build` followed by `tsx server/buildStaticApi.ts` |
| `npm run build:server` | Bundle Express server to `dist-server/server.mjs` for slim runtime containers |
| `npm start` | Cross-platform production server launcher serving built `dist/` + API & `/feeds/*` routes |
| `npm run preview` | Preview the built Vite bundle locally via `vite preview` |
| `npm run clean` | Cross-platform cleanup removing `dist/` and `dist-server/` |
| `npm run check-public-feeds` | Compare upstream public RSS ETags against `STATIC_SITE_URL/api/public-feed/meta.json` |
| `npm run sync-mapping` | Fetch configured RSS feeds, classify unmapped episodes (default: `gemini-helium`), and append to `data/catalog-updates.jsonl` |
| `npm run compact-mapping` | Atomically merge `data/catalog-updates.jsonl` into `data/catalog-episodes.jsonl` and refresh taxonomy |
| `npm run eval-classifier` | Run the offline evaluation harness against classifier fixtures |

## Environment Variables

See [`.env.example`](./.env.example):

- `PORT` — Server listen port (default `3000`, `8080` in Docker / Cloud Run).
- `HOST` — Server and Vite dev listen host (defaults to `127.0.0.1` in development; defaults to `0.0.0.0` when `NODE_ENV=production` or `K_SERVICE` is set).
- `DISABLE_HMR` *(optional)* — Set to `true` to disable Vite Hot Module Replacement in development.
- `STATIC_SITE_URL` *(optional)* — Canonical public site origin (e.g., `https://sleep-with-me-player.pages.dev`) used by `build:static-api` for RSS `<atom:link>`/manifest URLs, by Express `server.ts` as the canonical origin for `/feeds/plus/*`, and by `check-public-feeds`.
- `GEMINI_API_KEY` *(GitHub Actions Secret / local CLI)* — Used by `.github/workflows/update-catalog-mapping.yml` (`npm run sync-mapping`) to classify newly published RSS episodes into `data/catalog-updates.jsonl`. Not required to run the web app or Cloud Run.
- `GEMINI_MODEL` *(optional)* — Override the Gemini model used for episode classification (defaults to `gemini-helium`).
- `GITHUB_MAPPING_SYNC_ENABLED`, `GITHUB_MAPPING_REPO`, `GITHUB_MAPPING_BRANCH` *(optional)* — Opt-in read-only remote GitHub reader for `data/catalog-updates.jsonl` (disabled by default).
- `SWM_FULL_FEED_URL`, `SWM_BONUS_FEED_URL`, `SWM_STORY_FEED_URL`, `SWM_ALLNIGHT_FEED_URL`, `SWM_SNORETREK_FEED_URL`, `SWM_GBBO_FEED_URL` *(GitHub Actions Secrets / optional local dev)* —
  - All 6 are read by `update-catalog-mapping.yml` (`npm run sync-mapping`) to classify new episodes.
  - The first 4 (`FULL`, `BONUS`, `STORY`, `ALLNIGHT`) are optionally read by `npm run build:static-api` to emit token-scrubbed SWM+ templates (`dist/feeds/plus/_templates/*.xml`, zero secrets in output).
  - In `.env.local`, all 6 pre-populate dev preview feeds during `vite serve` (never bundled into production builds).

## Self-Hosting & Deployment

### Option 1: Free 100% Static CDN (Cloudflare Pages — $0/month)

The app requires **no backend server** when built with `npm run build:static`, which emits `dist/api/mapping.json`, `dist/api/mapping-meta.json`, `dist/api/public-feed/{full,story}.xml`, public per-series feeds (`dist/feeds/*.xml`, `dist/feeds/manifest.json`), and optional token-scrubbed SWM+ templates alongside `public/_headers` security/cache rules and `functions/feeds/plus/[[path]].ts` (which hydrates `/feeds/plus/<slug>.xml` on the fly and blocks direct access to `/feeds/plus/_templates/*` with HTTP 404).

To enable automatic static deploys via [`.github/workflows/deploy-static.yml`](./.github/workflows/deploy-static.yml):

1. Create a Cloudflare Pages project (direct upload, production branch `production`).
2. Add GitHub Secrets: `CLOUDFLARE_API_TOKEN` (Cloudflare Pages: Edit) and `CLOUDFLARE_ACCOUNT_ID`.
3. Add GitHub Variables: `CLOUDFLARE_PAGES_PROJECT` (e.g. `sleep-with-me-player`) and `STATIC_SITE_URL` (e.g. `https://sleep-with-me-player.pages.dev` or your custom domain) to enable fast ETag short-circuiting so deploys only run when episodes or feeds actually change.

> **Non-Cloudflare Static Hosts (GitHub Pages, S3/CloudFront, Netlify, plain Nginx):** Static hosts without `functions/feeds/plus/[[path]].ts` cannot execute the stateless SWM+ hydrator or block `_templates/*`. Build with:
>
> ```bash
> npm run build && npm run build:static-api -- --skip-plus-templates
> ```
>
> This publishes the full SPA, static API, and all free per-series `/feeds/*.xml` + OPML feeds while omitting `_templates/` cleanly.

> **Reverse Proxy / CDN Access-Log Privacy:** If you self-host `/feeds/plus/*` hydration behind a reverse proxy, CDN, or cloud load balancer, configure it to **omit or redact query strings** in access logs on `/feeds/plus/*` so user Supercast tokens are not recorded. See [`SECURITY.md`](./SECURITY.md) for details.

[`.github/workflows/update-catalog-mapping.yml`](./.github/workflows/update-catalog-mapping.yml) runs every **30 minutes** (`17,47 * * * *`) while private — switch to **15 minutes** (`7,22,37,52 * * * *`) once the repository is public (unlimited GitHub Actions minutes).

### Option 2: Local Container Build / Cloud Run

A hardened 2-stage [`Dockerfile`](./Dockerfile) builds the client (`dist/`), static API snapshots and free per-series feeds (`npm run build:static-api -- --skip-plus-templates`, zero secrets baked into image layers), and server bundle (`dist-server/server.mjs`), then runs as non-root `node` on port `8080` with only production dependencies (`express`, `dotenv`), `dist/`, `dist-server/`, and `data/`. Set `STATIC_SITE_URL` at runtime if serving behind a custom domain so `/feeds/plus/*` emits canonical `<atom:link>` URLs:

```bash
docker build -t sleep-with-me-player .
docker run -p 8080:8080 sleep-with-me-player
```

### CI/CD Workflows (Fork-Safe)

All Cloud Run and Cloudflare Pages deployment workflows skip gracefully when their secrets are not configured, scheduled catalog syncs are guarded against running on forks, third-party actions are pinned to verified commit SHAs, and dependency/action updates are tracked weekly via [`.github/dependabot.yml`](./.github/dependabot.yml):

| Branch | Environment | Workflow |
| --- | --- | --- |
| PRs / `main`, `production` | **CI** (`lint`, `validate-catalog`, `test`, `build`, `build:static-api -- --skip-feeds`, `build:server`) | [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) |
| `main` | **Staging** (Cloudflare Pages preview `main.<project>.pages.dev` + fail-fast smoke checks) | [`.github/workflows/deploy-staging.yml`](./.github/workflows/deploy-staging.yml) |
| `production` | **Production Cloud Run** (`sleepwithme`, optional `vars.PROD_PUBLIC_URL`, `/feeds/manifest.json` + endpoint smoke checks) | [`.github/workflows/deploy-production.yml`](./.github/workflows/deploy-production.yml) |
| `production` | **Production Static CDN** (Cloudflare Pages, opt-in + fail-fast smoke checks) | [`.github/workflows/deploy-static.yml`](./.github/workflows/deploy-static.yml) |

- **Pushing code to `main`** deploys Staging only; Production stays untouched until promoted (`git push origin main:production`).
- **Automated Episode & Public Feed Sync** ([`update-catalog-mapping.yml`](./.github/workflows/update-catalog-mapping.yml)) runs every 30 minutes (guarded on forks), classifies newly published episodes into `data/catalog-updates.jsonl` on `main`, validates with `npm run validate-catalog` before committing, checks public PRX feed ETags, and triggers downstream deploys with explicit minimal secrets (no `secrets: inherit`) to overlay `data/` onto Production without merging unreleased `main` code.

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, fixing miscategorized episodes in `data/`, and PR guidelines. Please follow our [Code of Conduct](./CODE_OF_CONDUCT.md) and report security issues via [SECURITY.md](./SECURITY.md).

## License & Content Notice

Source code is licensed under the [MIT License](./LICENSE).

This is an unofficial, fan-built podcast player. All podcast audio, episode metadata, and externally linked show artwork remain the property of their respective copyright holders (including **Sleep With Me Podcast** / Drew Ackerman) and are **excluded** from the MIT License — see [NOTICE](./NOTICE) for details. Please support the show via [Sleep With Me Plus](https://www.sleepwithmepodcast.com/plus/).
