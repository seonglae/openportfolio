# site

`openportfolio.app` and `www.openportfolio.app` serve the homepage and docs
directly from this directory. There is no `public/` directory or required site
build step. `index.html` is hand-written; `build-docs.py` generates `docs/*.html`
and the sitemap. The demo is a separate, committed browser build in `demo/`.

```bash
pnpm install
pnpm site:docs
pnpm --filter openportfolio-site test
pnpm --filter openportfolio-site typecheck
```

The deployment script runs Pages from `site/` with `.` as the upload directory
so it includes `functions/api/track.ts`. A direct upload from the repository
root must likewise set the working directory to `site/` for Functions discovery.

## Visit analytics

The homepage and all published docs send first-party events to `/api/track`.
Each tab and page pair counts as one visit. Page IDs are `/`, `/docs/`, and the
docs filenames under `/docs/`, including `.html`. The beacon maps Cloudflare's
extensionless URLs to the same IDs. Tests compare the browser and backend
allowlists with the actual HTML files and check every page's beacon.

Records include the page path and title, timestamps, referrer, UTM tags,
language, device class, viewport, scroll depth, sections reached, active time,
control labels and selectors, outbound links and copy lengths. Cloudflare
supplies the IP address, country, region, city, time zone, network and edge
location. Sessions and events expire after 90 days. The tracker skips all of
`/demo/` and framed pages, collects no form values or copied text, and does no
download tracking.

Analytics sets no cookies. A random `openportfolio.visitor` ID persists in
`localStorage` until cleared. A random `openportfolio.session` ID lives in
`sessionStorage` for the tab. If storage is unavailable, IDs last for the page.
Open the homepage or a docs page once with `?owner=1` to set
`openportfolio.owner` in that browser's `localStorage` and stop counting its
visits, including that first visit. `?owner=0` clears the marker and resumes
tracking. Both controls remove `owner` from the URL while preserving other
parameters and the fragment. The marker is specific to the browser and origin;
set it separately on each hostname you visit. It does not authenticate anyone
to the backend. The demo does not load the beacon, so use the homepage to set it.

The tracker respects Global Privacy Control and skips detected bots. Reports
exclude known crawler networks and short, empty visits by default. The owner
can exclude IP rules or visitor IDs retroactively. Localhost tracking is off
unless the URL includes `?openportfoliotrack=1`.

The site has its own Convex backend under `site/convex/`, selected by
`site/convex.json`. The repository root `convex/` belongs to the self-hosted app.
Any site backend administration must run from `site/` against a separately
provisioned site deployment. Configure these variables outside source control:

- **Site Convex deployment:** `INGEST_KEY`, `REPORT_SECRET`, `CLERK_ISSUER_URL`,
  and at least one of `SEONGLAND_OWNER_EMAIL` or `SEONGLAND_OWNER_USER_ID`.
- **Cloudflare Pages:** `CONVEX_URL` for the site deployment and the matching
  `INGEST_KEY`.

Owner identity comes only from those environment variables. An unconfigured
owner or issuer fails closed. The browser receives neither secret. The Pages
Function requires same-origin JSON requests, filters bots, bounds input, and
forwards edge attribution with the ingest credential. The backend applies
transactional quotas and a five-minute cleanup cron.

The owner dashboard at `seongland.com/admin` can use the unchanged `stats:*`
contracts: `whoami`, `getExclusions`, `setExclusions`, `addIpExclusions`,
`visitorProfile`, `overview`, `articleDetail`, `journey`, `sessionJourney`,
`flow`, `recentSessions`, and `periodReport`. Only `whoami` is ungated and it
describes the caller, not visitor data. All other reads and exclusion changes
require Clerk ownership, except `periodReport`, which also accepts the matching
`REPORT_SECRET` as `secret`. It takes `since` (inclusive) and `until` (exclusive)
in Unix milliseconds, or `days`, and returns aggregates only.

From `site/`, a deployment administrator can run
`pnpm exec convex run stats:summary '{"days":7}'` against the site deployment.
This internal query cannot be called by a public browser client. The separate
site deployment and Cloudflare environment must be configured before visits
can be stored; running the local tests or typecheck provisions nothing.
