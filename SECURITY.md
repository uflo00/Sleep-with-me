# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, use GitHub's **Private Vulnerability Reporting** ("Report a vulnerability" under the repository's **Security** tab) to share details privately with the maintainers.

Include:
- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal proof of concept
- Any suggested remediation

## Privacy & Secret Handling Notes

- **In-browser playback (direct Supercast fetch):** Private **Sleep With Me Plus (Supercast)** RSS URLs contain bearer tokens. During normal web playback, this application stores your Supercast URLs exclusively in your browser (`localStorage`) and fetches feeds directly from Supercast — they are never stored or persisted server-side.
- **Opt-in SWM+ per-series podcast-app feeds (`/feeds/plus/<slug>.xml?f=...&b=...&s=...&a=...`):** If you choose to subscribe to a per-series Sleep With Me Plus feed in an external podcast app, the generated feed URL carries your Supercast bearer token(s) in URL query-string parameters (`f`, `b`, `s`, `a`, plus optional prefix parameters `pf`, `pb`, `ps`, `pa`) to a stateless hydrator (`functions/feeds/plus/[[path]].ts` on Cloudflare Pages or Express `/feeds/plus/:fileName` in `server.ts`). The hydrator substitutes your token(s) in memory into pre-built, token-scrubbed XML templates without storing or intentionally logging them, responds with `Cache-Control: private, max-age=1800`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex, nofollow`, and blocks direct access to `/feeds/plus/_templates/*` with HTTP 404.
- **Self-hoster HTTP access-log & query-string guidance:** Reverse proxies, CDNs, load balancers, and cloud request loggers (such as Nginx, Cloud Run / Cloud Logging, or Cloudflare Logpush) may log full request URLs including query strings by default. Self-hosters exposing `/feeds/plus/*` **must** configure their proxy/CDN/platform to disable or redact query strings in access logs for `/feeds/plus/*` (or build with `npm run build:static-api -- --skip-plus-templates` to serve free public feeds only).
- **Build & CI token hygiene:** Build-time `SWM_*_FEED_URL` secrets are scrubbed to placeholders before writing `_templates/*` and are never emitted into client bundles or Docker images. If you accidentally commit a Supercast feed URL, personal `/feeds/plus/*` link, or Gemini API key in a PR or fork, rotate/regenerate the token immediately in Supercast or Google AI Studio.
