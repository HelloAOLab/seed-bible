# Content import worker

Runs content-library imports and publishing for Custom Branding on Cloudflare
Workers. Design: [`docs/custom-content-database.md`](../../docs/custom-content-database.md) §5.8.

- **HTTP API** (`src/api.ts`, `src/siteImports.ts`): start an import, check on it, cancel, resume, publish, and look a website up in Common Crawl then import the pages the owner picks. Every call carries the owner's CasualOS session key and is checked with CasualOS (`getUserInfo`) first; the worker only ever acts as that owner.
- **Queue** (`src/consumer.ts`): an import keeps one message per slot (3) on the queue, not one per link. Each message takes the next link that's ready, fills in its details (CasualOS `getLinkPreview`), saves it to the library for review, then sends one message to carry on with the next. Queuing a message per link had every link waiting for a slot re-sent every 10 seconds, which used up the queue's daily operations limit (10,000 on Cloudflare's free plan; every message costs about 3: send, read, delete). A link that fails for a passing reason waits longer before each retry, while the import carries on with other links; after 5 attempts it's marked failed. Those counts live on the link's D1 row, since the next message may take a different link.
- **D1** (`migrations/`, `src/jobs.ts`): imports and their links, with the owner's session key encrypted (AES-GCM) and erased when the import stops.
- **Feeds** (`src/feeds/`): RSS and Atom feeds libraries follow, checked by the Cron Trigger about hourly, ten feeds to a queue message. Unlike an import, a feed keeps the encrypted session key of whoever added it while it exists, refreshed by their app; see the design doc §5.7.2.
- **`LibraryWriter` Durable Object** (`src/libraryWriter.ts`): the one writer of a library's chapter records.
- **Common Crawl** (`src/siteImports.ts`, `src/commonCrawl/`): website imports read Common Crawl's index files and saved pages from `data.commoncrawl.org` with range requests: a binary search of each crawl's `cluster.idx` finds the blocks that hold the site. The worker never fetches the owner's site, and never uses `index.commoncrawl.org`, which wasn't reachable from Cloudflare.
- **Samples** (`src/samples.ts`, `migrations/0008_samples.sql`): a sample is a Custom Branding prepared for a ministry before they've asked for one. When the MCP server makes one (`POST /samples`, as its maker, who must be a studio admin), the worker makes the studio's service account an **admin** of the studio and remembers the sample's email domain. Claiming is signed out: `POST /samples/claims` emails a sign-in code, but only to an address at exactly that domain, and `POST /samples/claims/:id/complete` checks the code. The worker sends the code itself, rather than the app signing in on its own, because that's how it knows the address really is at the domain. Then, as the service account, it makes the claimer an admin, takes the `sample` field off the branding, and takes the maker off the team, and answers with the claimer's new session so the app can sign them in. A claim ends 5 minutes after it starts, or after 5 wrong codes, and a sample takes at most 10 claims an hour. There's no limit on how many samples one person can make. Samples need studio service accounts (below); without them, `POST /samples` answers `importer_not_configured`. To hear about claims in Discord, set the optional secret `SAMPLE_CLAIMED_WEBHOOK_URL` to a channel's webhook address (`wrangler secret put SAMPLE_CLAIMED_WEBHOOK_URL --env alpha`): each claim posts the branding's name, who it was prepared for, the claimer's email address and a link to it. The post never holds up a claim; if Discord can't be reached, the worker logs it and carries on.
- **Showcases** (`src/showcases.ts`, `migrations/0009_showcases.sql`, `0010_showcase_playlist.sql`, `0011_showcase_contact_user.sql`, `0013_showcase_contact_signature.sql`, `0014_showcase_note_heading.sql`, `0015_showcase_reading_plan.sql`): a sample's showcase page, which its maker sends the ministry. A studio admin makes one with `POST /samples/:studioId/showcase`, changes it with `PATCH` (null clears a field). Its fields are a note heading (with one, the page opens as a letter), a note, a contact (name, email, title, the address of an image of their signature, and the Seed Bible user ID whose profile picture the page shows), a passage, and the `{recordName}.{address}` locators of a featured playlist and reading plan, which the page reads itself, and reads it with `GET`; there's one per sample, and none once it's claimed. Each has a random token. Anyone with it can read the page signed out (`GET /showcases/:token`, which also says whether the sample was claimed) and turn the sample down (`POST /showcases/:token/remove`): the service account deletes the branding, and the sample, its waiting claims and its showcase are forgotten. A claimed sample can't be removed this way, and a removal holds the sample (`samples.removing_at`, migration `0012_sample_removing.sql`) so a claim finishing at the same moment can't take over a branding that's being deleted. A removal that stops partway lets go of the sample at once, or after two minutes if the worker itself stopped. Removals are posted to `SAMPLE_CLAIMED_WEBHOOK_URL` too, so the maker hears about them. Deleting a sample (`DELETE /samples/:studioId`) deletes its showcase.
- **Cron** (`src/cleanup.ts`): every 15 minutes, re-queues links whose consumer died, restarts an import that has links waiting but hasn't started one in 20 minutes (its messages were lost, say because the queue refused sends), ends imports older than 7 days, offers what it found for a website lookup still listing pages a day after it started, and deletes old rows. A website lookup waiting for the owner to pick pages never expires: it holds no session key, and the owner can pick or cancel whenever they come back.

It has no npm dependencies of its own: it bundles `zod` and the shared code in `packages/seed-bible/seed-bible/managers/customContent/` from the repo. The Cloudflare APIs it uses are described in `src/platform.ts` rather than with `@cloudflare/workers-types`, whose globals clash with the DOM types the rest of the repo is type-checked against.

## Environments

There are two separate deployments, each with its own D1 database, queues and `SESSION_KEY_SECRET`, so testing on alpha never touches production data:

| Environment  | Deployed from | Worker                            | Used by                                                                                 |
| ------------ | ------------- | --------------------------------- | --------------------------------------------------------------------------------------- |
| `alpha`      | `develop`     | `seed-bible-content-import-alpha` | `alpha.seedbible.org`: `develop` and every other branch's preview (under `/b/<branch>`) |
| `production` | `main`        | `seed-bible-content-import`       | `seedbible.org` and `prod.seedbible.org`                                                |

A feature branch's preview therefore talks to the alpha worker, which runs `develop`'s worker code. Worker changes on a branch take effect on alpha once they're merged into `develop`. Every `wrangler` command takes `--env alpha` or `--env production`.

## One-time setup

With a Cloudflare account and `wrangler` (the version pinned in `.github/workflows/cd.yml`), create each environment's resources:

```bash
cd workers/content-import

# alpha
wrangler d1 create seed-bible-content-import-alpha    # note the database_id it prints
wrangler queues create seed-bible-content-import-alpha
wrangler queues create seed-bible-content-import-alpha-dlq
# 32 random bytes, base64. Keep a copy: losing it stops running imports.
openssl rand -base64 32 | wrangler secret put SESSION_KEY_SECRET --env alpha

# production
wrangler d1 create seed-bible-content-import          # note the database_id it prints
wrangler queues create seed-bible-content-import
wrangler queues create seed-bible-content-import-dlq
openssl rand -base64 32 | wrangler secret put SESSION_KEY_SECRET --env production
```

Use a different `SESSION_KEY_SECRET` for each. If the worker doesn't exist yet when you run `secret put`, wrangler offers to create it.

**YouTube playlist import (optional).** Listing a playlist's videos uses the YouTube Data API, which needs an API key. Without one, the editor's "YouTube playlist" tab answers that playlist import isn't set up; everything else works. To turn it on, create a key in the Google Cloud console (enable "YouTube Data API v3", then Credentials → Create credentials → API key, and restrict the key to that API), then give it to each worker:

```bash
wrangler secret put YOUTUBE_API_KEY --env alpha
wrangler secret put YOUTUBE_API_KEY --env production
```

Each page of 50 videos costs one unit of the key's free daily quota of 10,000, and looking up those 50 videos' languages costs one more, so even a 1,000-video playlist costs 41 units.

**Studio service accounts (optional).** Without this, every import and feed runs with the session key of the person who started it. That key expires after two weeks, so a long import pauses and a feed stops until that person signs in again. With it, work in a studio's library runs as the studio's own CasualOS account instead. The worker makes one account per studio the first time someone there imports, and adds it to the studio as a member when that person is a studio admin. It then asks CasualOS for a session for that account whenever it needs one; each lasts about an hour. If a studio admin takes the account out of the studio, its imports and feeds pause and the worker won't add it back by itself. The app then shows a warning on the content library and People screens, with a button for Managers that adds it back and restarts what paused.

CasualOS takes those requests only when they're signed with a key whose public half is in its config (`serviceAccounts.keys`; casual-simulation/casualos#940). The private half stays with the worker; CasualOS never sees it. Make a key for each environment with:

```bash
pnpm tsx workers/content-import/scripts/generateServiceKey.ts seed-bible-alpha-2026-12 seed-bible-alpha
```

The first argument is the key's id; use a new one each time you make a key. The second is the service id, which owns the studio accounts the worker makes: a key can only get sessions for accounts made under its own service id. Two rules for it:

- **Give each environment its own service id and its own key** (`seed-bible-alpha`, `seed-bible-production`). Alpha and production share one CasualOS server, so with a shared id, alpha's key could act as every production studio's account, and a leaked alpha key would reach production libraries.
- **Never change an environment's service id once it's in use.** The studio accounts belong to the id, not the key, so a new id can't get sessions for them; every studio would need a new account added. To rotate, make a new key with the same service id (below).

It prints the two `wrangler secret put` commands to run (`SERVICE_KEY_ID`, `SERVICE_PRIVATE_KEY`) and the entry to add to that environment's CasualOS config. Signatures name an audience, which must match the config's `serviceAccounts.audience`; the worker uses the origin of `CASUALOS_ENDPOINT` unless `CASUALOS_SERVICE_AUDIENCE` says otherwise.

Until both sides have the key, the worker uses the starter's key as before, so the order doesn't matter. To shut the worker out (a leaked key, say), take its entry out of CasualOS's config: requests and sessions under it stop at once, and the worker's studio imports pause until their starters continue them with their own sign-in. To change keys without a gap, add the new key's entry with the same `serviceId`, switch the worker's secrets, then remove the old entry; accounts belong to the service, not the key, so nothing has to be made again.

Then in the GitHub repository settings:

| Kind     | Name                                  | Value                                                                                        |
| -------- | ------------------------------------- | -------------------------------------------------------------------------------------------- |
| Secret   | `CLOUDFLARE_API_TOKEN`                | API token with Workers, D1 and Queues edit access                                            |
| Secret   | `CLOUDFLARE_ACCOUNT_ID`               | The account id                                                                               |
| Variable | `CONTENT_IMPORT_ALPHA_D1_DATABASE_ID` | The alpha `database_id` from `wrangler d1 create`                                            |
| Variable | `CONTENT_IMPORT_D1_DATABASE_ID`       | The production `database_id`                                                                 |
| Variable | `CONTENT_IMPORT_ALPHA_URL`            | The alpha worker's URL, e.g. `https://seed-bible-content-import-alpha.<account>.workers.dev` |
| Variable | `CONTENT_IMPORT_URL`                  | The production worker's URL, e.g. `https://seed-bible-content-import.<account>.workers.dev`  |

Once the secrets exist, CD deploys the alpha worker on pushes to `develop` and the production worker on pushes to `main`, applying that environment's D1 migrations first. It builds `main` with `VITE_CONTENT_IMPORT_URL` set from `CONTENT_IMPORT_URL`, and every other branch from `CONTENT_IMPORT_ALPHA_URL`. Without the URL variable, a build still works: bulk import is hidden and publishing happens in the browser.

Each environment's `ALLOWED_ORIGINS` in `wrangler.toml` lists the origins its app is served from. Add any other host the app is served from, or its calls will be refused.

`CASUALOS_ORIGIN` is the origin the worker gives when it calls CasualOS. CasualOS refuses calls that don't come from one of its allowed origins. A browser sends its page's origin automatically, but the worker has to name one. It's `https://alpha.seedbible.org` for alpha and `https://seedbible.org` for production. If CasualOS ever stops accepting it, every call fails, and the API answers `worker_misconfigured`.

## Logs

Workers Logs (`[observability]` in `wrangler.toml`) is on for both workers. Their console output and every request are under each worker's **Observability** tab in the Cloudflare dashboard. When CasualOS refuses a call, the log line includes CasualOS's own error code.

## Tests

`test/unit/content-import-worker/` runs the worker's handlers against real SQLite (Node's `node:sqlite`, through the same D1 interface), an in-memory CasualOS, and an in-memory Common Crawl (index answers and gzipped WARC records built in the test).
