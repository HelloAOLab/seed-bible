# SSR Host Server

The server in this directory renders Seed Bible's HTML. It has two distinct modes
selected by `NODE_ENV`:

- **production** ([index.ts](index.ts) → `startProdServer`): a single
  long-running, multi-branch host. It serves every branch's deployment from
  pre-built artifacts resolved through an [artifact store](store.ts). Per
  request it resolves the branch's live build, then either server-side renders
  it or returns its pre-rendered HTML (see [SSR whitelisting](#ssr-whitelisting)).
- **development** (`startDevServer`): an Express + Vite middleware server with
  HMR. The SSR entry is loaded fresh from source on every request via
  `vite.ssrLoadModule`, so there is no build step. None of the production host
  code runs in this mode.

## Running

```bash
# Development (Vite + HMR), no build required
pnpm dev                       # → bun server/index.ts

# Production build, then run
pnpm build                     # builds client, SSR bundle, and server/dist/index.js
NODE_ENV=production bun run server/dist/index.js
```

## Routes (production)

| Route                                             | Behaviour                                         |
| ------------------------------------------------- | ------------------------------------------------- |
| `GET /`                                           | The root branch (`ROOT_BRANCH`).                  |
| `GET /?pattern=<branch>`                          | That branch's live deployment.                    |
| `GET /?pattern=<branch>&patternVersion=<buildId>` | A pinned build (skips the pointer lookup).        |
| `GET /healthz`                                    | Liveness probe (returns `ok`).                    |
| `POST /__invalidate?branch=<branch>`              | Drops the cached pointer + builds for one branch. |
| `POST /__invalidate`                              | Drops every cached pointer.                       |
| `GET /api/notifications/config`                   | Whether push is on, and the notifier account.     |
| `POST /api/notifications/friend-request`          | Pushes a just-sent friend request to its target.  |
| `POST /api/customization-analytics`               | A Custom Branding's visitor numbers (see below).  |
| `GET /api/tls-allowed?domain=<host>`              | Certificate check for the HTTPS proxy (below).    |
| `GET /branch-sw.js`                               | The root branch's own service worker (alpha).     |
| `GET /branch-manifest.webmanifest`                | The root branch's own web app manifest (alpha).   |

The two `/api/notifications/*` routes are the push relay
([notifications.ts](notifications.ts)); the dev server answers them too. What
they take and answer is in
[docs/notifications.md §7.2](../docs/notifications.md#72-how-a-push-travels).
They also answer the CORS preflight (`OPTIONS`) from the iOS and Android apps,
whose pages run on `capacitor://localhost` and `https://localhost`, so whatever
sits in front of the host must let `OPTIONS` through to them as well
([§7.6](../docs/notifications.md#76-in-the-ios-and-android-apps)).

Hashed assets are **not** served here. Each deployment's chunks are namespaced
per branch/build (`branches/<name>/<buildId>/assets/...`) and referenced at the
absolute asset host, so the client loads them straight from the CDN. The asset
proxy only backstops same-origin requests for root-scoped files such as the PWA
shell (`sw.js`, `registerSW.js`, `manifest.webmanifest`), which are produced by
the `main` build and live at the bucket root; for that, point `ASSET_HOST` at
the bucket/CDN root.

## Configuration

All configuration is via environment variables. Defaults are applied at startup.

For the dev server, put them in a `.env` file at the repo root: copy
[`.env.example`](../.env.example) and uncomment what you need. Bun reads it when
the server starts (restart to pick up a change), along with `.env.development`
and `.env.local` if they exist. A variable set in your shell wins over all of
them, and `.env.local` wins over `.env`. The dev server's first lines say which
files it read. These files are ignored by git, so they can hold your own keys.
Production never reads them: its image is started with `--no-env-file` and
takes its settings from the real environment only.

### Server

| Variable                    | Default             | Description                                                                                                                                                                      |
| --------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                  | _(unset)_           | `production` selects the multi-branch host; anything else runs the Vite dev server.                                                                                              |
| `PORT`                      | `3002`              | Port the server listens on.                                                                                                                                                      |
| `ROOT_BRANCH`               | `main`              | Branch served for `GET /` (no `pattern`). Also the default value of `ALLOWED_SSR_BRANCHES`.                                                                                      |
| `ASSET_HOST`                | `""`                | Absolute host prepended to hashed asset URLs in rendered HTML (e.g. `https://cdn.example.com`).                                                                                  |
| `POINTER_TTL_MS`            | `10000`             | How long (ms) a branch → buildId pointer is cached before re-reading from the store.                                                                                             |
| `MODULE_CACHE_MAX`          | `20`                | Max entries in the LRU cache of pre-rendered HTML for non-SSR branches.                                                                                                          |
| `SSR_WORKERS_MAX`           | `4`                 | Max builds with a live SSR worker at once (see [SSR workers](#ssr-workers)). Each costs roughly 70 MB.                                                                           |
| `SSR_RENDER_TIMEOUT_MS`     | `15000`             | Limit on loading an SSR bundle and on each render. A render that runs over falls back to the unrendered HTML.                                                                    |
| `SSR_LOAD_FAILURE_TTL_MS`   | `30000`             | How long a build that failed to load is remembered. Until then, requests for it fail fast instead of each starting a new worker. `POST /__invalidate` clears it.                 |
| `INVALIDATION_SECRET`       | `""`                | Shared secret required in the `x-invalidation-secret` header on `POST /__invalidate`. **When empty the endpoint is unauthenticated.**                                            |
| `SHUTDOWN_GRACE_MS`         | `5000`              | How long to wait for in-flight requests on `SIGTERM`/`SIGINT` before flushing telemetry and exiting.                                                                             |
| `NATIVE_APP_ID`             | `org.seedbible.app` | Bundle id / package name of the iOS and Android apps in `mobile/`, named in the two app-link files below.                                                                        |
| `APPLE_TEAM_ID`             | `""`                | Apple Developer team id. When set, serves `/.well-known/apple-app-site-association` so iOS opens seedbible.org links in the app.                                                 |
| `ANDROID_CERT_FINGERPRINTS` | `""`                | Comma-separated SHA-256 fingerprints of the Android app's signing certificates. When set, serves `/.well-known/assetlinks.json` so Android opens seedbible.org links in the app. |

### Push notification relay

Off until all three `NOTIFIER_` settings are set. Both modes read these.

| Variable                       | Default                                | Description                                                                                                                                                        |
| ------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NOTIFIER_USER_ID`             | _(unset — relay off)_                  | User id of the CasualOS service account that sends pushes. Made once with `script/create-notifier-account.ts`.                                                     |
| `NOTIFIER_SERVICE_KEY_ID`      | _(unset — relay off)_                  | `keyId` of the account's key in CasualOS's `serviceAccounts.keys`.                                                                                                 |
| `NOTIFIER_SERVICE_PRIVATE_KEY` | _(unset — relay off)_                  | That key's private half: base64 of a 32-byte Ed25519 seed. A secret: keep it out of the repository.                                                                |
| `CASUALOS_SERVICE_AUDIENCE`    | the origin of `CASUALOS_AUTH_ENDPOINT` | Must match CasualOS's `serviceAccounts.audience`.                                                                                                                  |
| `CASUALOS_AUTH_ENDPOINT`       | `https://auth.seedbible.org`           | The CasualOS records server the relay calls.                                                                                                                       |
| `NOTIFICATIONS_SITE_ORIGIN`    | `https://seedbible.org`                | Where tapping a push goes (`<origin>/?notifications=open`), and the `Origin` sent to CasualOS, which must allow it. Must be the origin the service worker runs on. |

A value that can't be used turns the relay off with an error in the log; the
startup line ends with `push relay: on` or `off`, and when it's on, another line
says whether CasualOS gave the relay a session. What has to be set up on the
CasualOS side first is in
[docs/notifications.md §7.4](../docs/notifications.md#74-server-configuration).

### Custom Branding analytics

`POST /api/customization-analytics` ([customizationAnalytics.ts](customizationAnalytics.ts))
gives the people who can edit a Custom Branding its page views, unique users and
average session length for the period, and the same three numbers for each day
of it, read from PostHog. The browser can't ask PostHog itself:
reading data back needs a personal API key, which can read the whole project.
So the server checks the caller's CasualOS session key first (they must own the
Custom Branding or belong to its studio), then calls the PostHog endpoint with
the key.

The query itself is a PostHog [endpoint](https://posthog.com/docs/endpoints)
named `customization_analytics`, kept in PostHog rather than in this repo. The
server pins it to one version (`POSTHOG_ENDPOINT_VERSION`), so editing the query
in PostHog, which makes a new version, changes nothing here until that constant
is bumped. Its variables are `customization_id`, `previous_customization_id`
(the address before a move into a studio, or empty), `lookback_days` and
`time_zone` (the viewer's, so days start at their midnight). It returns one row
per day that had visits, with columns `day`, `page_views`, `unique_users`,
`sessions` and `average_session_seconds`, plus a totals row whose `day` is
empty. The totals come from their own row because unique users can't be added
up across days: someone who visits on Monday and Tuesday is one visitor, not
two. The server fills days without visits with zeros. Version 1 of the endpoint
(totals only) is kept for servers deployed before the daily numbers. PostHog
caches each result for 15 minutes, and the server keeps it for another 5.

A second PostHog endpoint, `customization_reading`, says what visitors read. It
takes the same variables, is pinned the same way
(`POSTHOG_READING_ENDPOINT_VERSION`), and returns up to two rows with columns
`kind`, `id` and `amount`:

- `book`: the book visitors spent the most time in, and its total seconds. The
  app sends a `user_reading_time` event with the `seconds` a chapter was on
  screen each time a reader leaves the chapter or the page. The query counts at
  most an hour of any one event, so a chapter left open doesn't win.
- `translation`: the translation the most people read a chapter in for 30
  seconds or more (`user_chapter_read`), and how many people that is. It counts
  people rather than chapters so that one keen reader doesn't decide it.

A third, `customization_content`, lists the 10 library items the most people
opened, with columns `id`, `title`, `kind`, `opened_by`, `opens`, `watched_by`
and `watched_seconds`. It reads two events: `content_opened`, sent when a visitor
opens an item from Discover, the reader's featured block or Today, and
`content_watched`, sent with the `seconds` a video really played when its player
closes or the page is hidden. An item that opens another website counts as
opened; what happens there can't be seen.

If either of these endpoints is missing or fails, the server logs a warning and
the Analytics screen shows the other numbers without its part.

| Variable                   | Default                      | Description                                                                                                                                               |
| -------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POSTHOG_PERSONAL_API_KEY` | `""`                         | PostHog personal API key with the `endpoint:read` scope. **Until it and the project ID are set, the endpoint answers 503.**                               |
| `POSTHOG_PROJECT_ID`       | `""`                         | The PostHog project the app sends events to.                                                                                                              |
| `POSTHOG_API_HOST`         | `https://us.posthog.com`     | PostHog's API host (not the `i.seedbible.org` ingestion proxy).                                                                                           |
| `RECORDS_ENDPOINT`         | `https://auth.seedbible.org` | The CasualOS records server that checks the caller's session key.                                                                                         |
| `RECORDS_ORIGIN`           | `https://seedbible.org`      | The site the server says its CasualOS requests come from. CasualOS refuses signed-in requests that name no site it trusts, so this must be one it allows. |

### Custom domains

For the full setup, from the CasualOS plan to the HTTPS proxy and the asset
CDN, and the steps Managers follow, see
[docs/custom-domains.md](../docs/custom-domains.md). This section covers how
this server takes part.

A Custom Branding can have its own address, such as `bible.church.org`
([customDomains.ts](customDomains.ts)). The branding's CasualOS studio owns the
domain: CasualOS checks the studio controls it (a DNS TXT record) and stores a
small public `appConfig` on it, `{ "customization": "<studioId>.<id>" }`, naming
the branding the domain shows. The branding must live in that studio's own
record, so a studio can't put another studio's branding on its domain.

Each request's `Host` is one of three things:

- **One of `PRIMARY_HOSTS`:** served as before.
- **A verified domain whose `appConfig` names a branding:** always the root
  branch, with the branding passed to the app as `customDomain` in its config.
  The web app manifest is renamed after the branding and lists the app icons
  saved on it (`appIcons`; see below). A
  `?customization=` link for the domain's own branding drops the parameter; one
  for another branding redirects to that branding's verified domain if it has
  one (saved on the branding as `customDomain`, and checked with CasualOS),
  otherwise to the same page on `PUBLIC_ORIGIN`. Branch previews
  (`/b/<branch>`), `/__invalidate` and the native app-link files aren't
  available there.
- **Anything else:** a "This site isn't set up" page (404), or 503 while
  CasualOS can't be reached and nothing is cached for the host. That includes
  domains still waiting for verification and domains CasualOS has unverified
  after failed checks.

In the app, `customDomain` fixes the branding in place of a `?customization=`
link, signs people in to the accounts of the studio that owns the domain
(separate from their seedbible.org account), sends "Create → Custom Branding"
to `PUBLIC_ORIGIN`, reads Bible text from the Free Use Bible API (`bible.helloao.org`)
rather than the private one, and repeats the `?customization=` redirect itself for pages
the service worker answers without asking this server. The service worker saves
the branded manifest when it installs, so a later change to the branding's name
or logo reaches installed copies with the next deploy.

Lookups are cached for `CUSTOM_DOMAIN_CACHE_TTL_MS`, and a domain stays served
from the cache while CasualOS is down. Host names that aren't branded domains
are remembered for as long in a cache of their own, so requests with made-up
Host headers can't push real domains out.

**App icons.** An installable app needs square PNG icons, which a branding's
logo rarely is. When a branding's logo is set, the editor or the MCP server
posts its address to `POST /api/branding-icons`
([brandingIcons.ts](brandingIcons.ts)) on any host this server answers. The
server downloads the logo, trims its margins, centres it on the logo's own
background colour (or white, or near-black for a light logo), and sends back
the PNGs `app/brandingIcons.ts` lists, as base64. It keeps nothing: the caller
uploads them to the branding's files and saves their addresses on the branding
as `appIcons`, which the branded manifest then lists.

The endpoint draws at most two logos at once, with up to eight requests
waiting, and answers 503 to the rest. Because anyone can call it, it only
downloads from the hosts in `BRANDING_LOGO_HOSTS` (by default the S3 buckets
CasualOS stores files in), only over `https`, only when every address the name
leads to is a public one (so a name can't be pointed at the server's own
network), without redirects, and stops reading past 5 MB. The server needs
outbound HTTPS to those hosts. The native apps call the public site's endpoint, which allows their
origins. It uses [sharp](https://sharp.pixelplumbing.com/), a native image
library, which is why `build:server` and the `Dockerfile` keep it out of the
bundle and it ships in `node_modules`.

**Setting one up.** Managers of a shared branding set up its domain on the
branding editor's Domain screen, on Seed Bible's own site (CasualOS refuses
domain changes made from a custom domain). The app calls CasualOS directly with
the signed-in Manager's session; this server takes no part. The screen shows
CasualOS's TXT record and, in place of CasualOS's own CNAME, one pointing at
`CUSTOM_DOMAIN_TARGET`, which this server passes to the app as
`customDomainTarget` on `PRIMARY_HOSTS`. The screen is hidden until it's set.
CasualOS only hands out a domain's records once, so the app keeps a copy in a
private record in the branding's studio. The branding's studio needs a CasualOS
plan that includes custom domains; without one, the screen says so.
Once CasualOS accepts a domain, the app also gives the studio a comID equal to
its studio ID, if it has none yet; nobody chooses or sees it.

**HTTPS.** Custom domains need a proxy in front of this server that gets
certificates on demand, such as Caddy. Point its `ask` check at
`/api/tls-allowed`, which allows `PRIMARY_HOSTS` and verified branding domains
only, so nobody can make it request certificates for names that merely point
here:

```caddy
{
    on_demand_tls {
        ask http://seed-bible-host:3002/api/tls-allowed
    }
}
https:// {
    tls {
        on_demand
    }
    reverse_proxy seed-bible-host:3002
}
```

| Variable                     | Default                      | Description                                                                                                                                                                                                                          |
| ---------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PRIMARY_HOSTS`              | `""`                         | Comma-separated host names that are Seed Bible itself, e.g. `seedbible.org,www.seedbible.org`. **Custom domains are off until this is set**, and every host is served as before.                                                     |
| `PUBLIC_ORIGIN`              | `https://seedbible.org`      | Where visitors go from a custom domain for anything it doesn't serve.                                                                                                                                                                |
| `RECORDS_ENDPOINT`           | `https://auth.seedbible.org` | The CasualOS records server that owns the domains (shared with analytics above).                                                                                                                                                     |
| `CUSTOM_DOMAIN_CACHE_TTL_MS` | `60000`                      | How long a domain or branding lookup is cached.                                                                                                                                                                                      |
| `CUSTOM_DOMAIN_TARGET`       | `""`                         | The host name branding domains point their CNAME record at to reach this server (through the HTTPS proxy), e.g. `domains.seedbible.org`. Without it, Managers aren't offered the Domain screen; domains already set up keep working. |
| `CUSTOM_DOMAIN_OVERRIDES`    | `""`                         | Dev server only. `host=<recordName>.<id>` pairs, comma-separated, that act as branded domains without CasualOS, e.g. `bible.localhost=<studioId>.customization_<uuid>`.                                                              |
| `BRANDING_LOGO_HOSTS`        | `.s3.amazonaws.com`          | Comma-separated hosts `POST /api/branding-icons` may download logos from. A name starting with a dot allows every host under it. Set it if brandings' logos are stored anywhere other than CasualOS's S3 buckets.                    |

To try a branded domain locally, run the dev server with
`PRIMARY_HOSTS=localhost` and `CUSTOM_DOMAIN_OVERRIDES=bible.localhost=<locator>`
(in your shell or your `.env`),
then open `http://bible.localhost:3002` (browsers send `*.localhost` to your own
machine).

### SSR workers

Each SSR build runs in its own worker thread ([buildWorker.ts](buildWorker.ts),
[ssrWorker.ts](ssrWorker.ts)), not on the main thread. An imported ES module can
never be unloaded, so a bundle imported on the main thread would stay in memory
for the life of the process, and every deploy would add another ~30 MB copy.
When a build leaves the cache (over `SSR_WORKERS_MAX`, or on
`POST /__invalidate`), its worker is terminated once no request is using it
(a request holds its build from the moment it gets it until its page is
rendered), which releases the whole bundle. A request that never finishes is
cut off after twice `SSR_RENDER_TIMEOUT_MS`. A worker that crashes is dropped
from the cache, and the next request for that build starts a fresh one. So is
a worker stuck in a loop: after a render times out, the worker is pinged, and
if it doesn't answer within 2 seconds it's stopped. A render that is merely slow
(waiting on the network) leaves its worker answering, so that worker is kept.

If a whitelisted branch's latest build fails to load (a bad deploy), its own
URLs answer 500 as before, but pinned links to its older builds
(`/b/<branch>/<old buildId>`) still work: they get that build's pre-rendered
HTML as-is, without SSR.

`ssrWorker.ts` is a second `bun build` entry point, emitted next to `index.js`
in `server/dist/`.

### SSR whitelisting

For security, only **trusted** branches have their SSR bundle imported and
executed. Other branches still work — their bundle is just never downloaded or
imported.

| Variable               | Default       | Description                                                                         |
| ---------------------- | ------------- | ----------------------------------------------------------------------------------- |
| `ALLOWED_SSR_BRANCHES` | `ROOT_BRANCH` | Comma-separated branches rendered by **their own** SSR bundle. e.g. `main,staging`. |
| `DEFAULT_SSR_BRANCH`   | `""`          | Optional trusted branch used to render any **non-whitelisted** branch. See below.   |

How a request for branch `B` is handled:

1. **`B` is in `ALLOWED_SSR_BRANCHES`** → load `B`'s **latest** SSR bundle and
   render the requested build's pre-rendered HTML with it. A pinned older build
   (`/b/<B>/<buildId>` where `buildId` isn't the live one) only contributes its
   HTML; its own bundle is never imported, so old build IDs can't each claim a
   worker. The client's hydration gate notices the build mismatch and renders
   fresh instead of hydrating. If `B` has no live pointer, its pinned HTML is
   handled as in 2–3 below.
2. **`B` is not whitelisted, and `DEFAULT_SSR_BRANCH` is set** → fetch only
   `B`'s pre-rendered HTML, then render it through `DEFAULT_SSR_BRANCH`'s
   bundle. `B`'s own bundle is never imported, so none of its code runs. (If
   `DEFAULT_SSR_BRANCH` has no live deployment, this falls back to step 3 and
   logs a warning.)
3. **Otherwise** → return `B`'s pre-rendered HTML verbatim. No SSR module is
   imported and no build code runs.

> Note: `DEFAULT_SSR_BRANCH`'s render logic runs against another branch's
> pre-rendered HTML, so it must be compatible with the HTML shape those branches
> produce.

### Store

The store ([store.ts](store.ts)) resolves branch pointers and artifacts. The
backend is selected by `STORE_BACKEND`; when unset it defaults to `local` in
production and `dev` otherwise.

| Variable        | Default                                     | Description                                                         |
| --------------- | ------------------------------------------- | ------------------------------------------------------------------- |
| `STORE_BACKEND` | `local` (prod) / `dev` (non-prod)           | One of `s3`, `local`, `dev`.                                        |
| `S3_BUCKET`     | _(none)_                                    | **Required** when `STORE_BACKEND=s3`. Bucket holding the artifacts. |
| `STORE_DIR`     | `dist/.deploy-store` (local) / `dist` (dev) | Root directory for the `local` and `dev` backends.                  |

**Backends:**

- **`s3`** — production. Reads pointers and artifacts from an S3 bucket. The AWS
  SDK (`@aws-sdk/client-s3`) is imported lazily, so it is only needed for this
  backend. Standard AWS credential resolution applies.
- **`local`** — reads the same layout from a directory on disk (CI smoke tests,
  local production runs).
- **`dev`** — serves the local Vite build output directly (`dist/client`,
  `dist/server`); used implicitly by `pnpm dev`.

**Artifact layout** (shared by the `s3` and `local` backends):

```
branches/<name>/current.json            → { "buildId": "<id>", "commit": "...", "deployedAt": "..." }
branches/<name>/<buildId>/server.mjs    → SSR bundle (exports render())
branches/<name>/<buildId>/index.html    → pre-rendered HTML
branches/<name>/<buildId>/assets/...    → this build's content-hashed chunks
branches/develop/<buildId>/sw.js        → alpha's service worker, served at /branch-sw.js
branches/develop/<buildId>/branch-manifest.webmanifest → alpha's web app manifest
sw.js, registerSW.js, manifest.webmanifest → root-scoped PWA shell (main build only)
```

### Telemetry (OpenTelemetry)

The server emits **traces and metrics** over OTLP. It is **off unless
`OTEL_EXPORTER_OTLP_ENDPOINT` is set** — with no endpoint configured nothing is
registered and no spans are allocated, so local development is unaffected.

| Variable                              | Default          | Description                                                                         |
| ------------------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| `OTEL_EXPORTER_OTLP_ENDPOINT`         | _(unset)_        | **Enables telemetry.** Base OTLP/HTTP URL, e.g. `http://collector:4318`.            |
| `OTEL_EXPORTER_OTLP_HEADERS`          | _(unset)_        | Extra headers for the exporter, e.g. `x-api-key=…`. Used for backend auth.          |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`  | _(derived)_      | Overrides the traces endpoint only.                                                 |
| `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` | _(derived)_      | Overrides the metrics endpoint only.                                                |
| `OTEL_SERVICE_NAME`                   | `seed-bible-ssr` | `service.name` reported on every span and metric.                                   |
| `OTEL_RESOURCE_ATTRIBUTES`            | _(unset)_        | Extra resource attributes, e.g. `deployment.environment.name=staging`.              |
| `OTEL_TRACES_SAMPLER`                 | parent-based     | Standard sampler selection, e.g. `parentbased_traceidratio`.                        |
| `OTEL_TRACES_SAMPLER_ARG`             | _(unset)_        | Sampler argument, e.g. `0.1` for 10% of traces.                                     |
| `OTEL_METRIC_EXPORT_INTERVAL`         | `60000`          | Metric push interval (ms).                                                          |
| `OTEL_SDK_DISABLED`                   | `false`          | Hard off switch, even when an endpoint is set.                                      |
| `OTEL_DEBUG_CONSOLE`                  | `false`          | Also print spans to stdout — lets you check span shape without running a collector. |

**Spans.** Each request produces a `SERVER` span named `<METHOD> <route>`, where
the route is a bounded label (`/`, `/healthz`, `/__invalidate`, `/b/:branch`,
`/b/:branch/:buildId`, `asset-proxy`, and the two `/api/notifications/*`
paths). Nested under it, as applicable:
`store.readPointer`, `store.fetchArtifacts`, `store.fetchHtml`, `build.import`
(evaluating a branch's SSR bundle — the cold-start cost), `ssr.render`, and
`asset.proxy`. Inside `ssr.render`, each thing the render waits on before it
can produce HTML gets its own span — `ssr.wait.i18n`, `ssr.wait.chapter`,
`ssr.wait.playlistPage`, `ssr.wait.readingPlanPage`, `ssr.wait.customization`,
`ssr.wait.playlistPlayback` (only the ones that apply to that page) — followed
by `ssr.renderToString` for turning the app into HTML. The render runs in a
worker thread with no tracer of its own, so it records plain start/end times
(`standalone/ssrRenderTimings.ts`) and returns them with its HTML; the host
turns them into spans (`recordRenderTimings`). A build made before this was
added returns no timings, so its `ssr.render` has no children. If `render()`
throws, its timings are lost with it. An inbound `traceparent` header is honoured, so a trace started
by a CDN or load balancer continues here. `GET /healthz` is deliberately **not**
traced: it fires constantly and would drown out real traffic.

**Metrics.** `http.server.request.duration`, `seedbible.ssr.render.duration`,
`seedbible.ssr.render.failures`, `seedbible.cache.lookups` (pointer/module/HTML,
hit vs miss), `seedbible.store.operation.duration`,
`seedbible.asset_proxy.duration`, and `seedbible.process.memory`.

**Watch `seedbible.ssr.render.failures`.** When `render()` throws, the server
logs it and serves the un-rendered HTML with a **200 OK** — so from the outside
the site looks healthy while visitors get a page with no server-rendered
content. Those requests carry `seedbible.ssr.degraded=true` on the request span.
This counter is the only cheap alarm for that state.

**Cardinality note.** Metric attributes use a clamped branch label: branches in
`ALLOWED_SSR_BRANCHES` appear by name, everything else collapses to `other`.
Any branch can be deployed and requested, so the raw name would be unbounded
cardinality. Spans are not aggregated and keep the real branch name.

**Why it is instrumented by hand.** Production runs under Bun from a single
pre-bundled file. `@opentelemetry/auto-instrumentations-node` works by patching
modules as they load, which Bun does not support and a pre-bundled file leaves
no opportunity for — so it would silently produce nothing. Every span is created
explicitly in [telemetry.ts](telemetry.ts) instead.

## Example configurations

Production host on S3, SSR'ing only `main` and `staging`, rendering all other
branches (e.g. preview deploys) through `main`'s bundle:

```bash
NODE_ENV=production \
STORE_BACKEND=s3 \
S3_BUCKET=seed-bible-artifacts \
ASSET_HOST=https://cdn.seedbible.example \
ALLOWED_SSR_BRANCHES=main,staging \
DEFAULT_SSR_BRANCH=main \
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318 \
OTEL_SERVICE_NAME=seed-bible-ssr \
node server/dist/index.js
```

Local production-mode run against an on-disk store (smoke testing a build):

```bash
NODE_ENV=production \
STORE_BACKEND=local \
STORE_DIR=./dist/.deploy-store \
node server/dist/index.js
```
