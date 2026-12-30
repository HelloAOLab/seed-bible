# Seed Bible extension marketplace

## Run the marketplace locally

Install Bun, pnpm and mkcert. Run `mkcert -install` once to trust its local CA
if you have not already done so. From the repository root run `pnpm install`
and `pnpm dev:registry`. Open https://127.0.0.1:8443 in a fresh browser profile.
No AWS credentials, CasualOS account or proxy are needed.

1. Open **Extensions → My submissions**. Leave **Local registry identity** on
   **Publisher**. Select both files in `~/.seed-bible/dev-registry/samples/1.0.0/`
   and submit. The pending demo should be absent from public discovery.
2. Choose **Administrator** in the same panel. Reject with feedback, switch
   back to **Publisher** to read it and resubmit, then approve as administrator.
3. Choose **Anonymous reader** and open the [public catalog](https://127.0.0.1:8443/extension-registry/v1/catalog.json).
   Find **Registry demo** and check its version and release ID.
4. Submit and approve `2.0.0/`. Refresh the catalog to check the new release ID.
   Try unlisting and restoring a release from the review queue.

Installing from **Extensions** requires the storefront in #2449. With that
change, install 1.0.0 before step 4 and open its star tool to see the version.
Then check the reading position permission prompt when updating to 2.0.0.

Only registry requests use these simulated identities. The selector opens the
same review queue as Admin without granting studio access. Direct uploads use
a synthetic `registry.invalid` identity. Hosted proof still needs a real public
HTTPS source. Use test files only. Anyone on this machine can act as reviewer.
The server binds to loopback. Do not expose it through a tunnel.

Stop the server and run `pnpm dev:registry:reset` to remove local submissions,
artifacts and journal entries under `~/.seed-bible/dev-registry/data/` across
checkouts. Restart to seed the built-ins. Clear site data separately for a
clean reader install. Real roles, service signing and private file access need staging.

## Submit a release

1. Sign in to the main Seed Bible website. Open **Extensions → My submissions**.
2. In your sandboxed extension project run `npm run package`. Inspect the output
   for secrets, source maps and proprietary material. Approved JavaScript is
   downloadable. Your project and build pipeline can stay private.
3. Select `extension-set.json`, its compiled JavaScript and any referenced
   images together from `dist/site/`. Leave out HTML, headers, source files
   and credentials. Choose a category and submit.
4. Check **My submissions** for private feedback. Withdraw a pending release
   or submit a corrected package after rejection. For an update, keep the
   same account, source and declared ID, bump the version and repeat.

No source repository, GitHub account, CLI login or public hosting is required.
A direct upload gets a source directory derived from the authenticated account.
That URL identifies the publisher namespace. It is never fetched for execution.
An upload cannot claim an existing external identity.

To retain an existing independent HTTPS source, supply the URL ending in
`/extension-set.json` and select **Request proof**. Save the returned token in
`seed-bible-verification.txt` beside that exact release. Submit within 15 minutes.
The challenge binds the account, URL, manifest and media hashes. A new challenge
replaces your previous one. Serve direct HTTP 200 responses without forced
compression or redirects on a directory you control. Keep the manifest, media
and bundle unchanged until submission completes. Remove the proof afterward.
Changes at that URL cannot affect the stored snapshot.

Use one UTF-8 JavaScript file up to 10 MiB with SHA-384 integrity, a manifest
up to 256 KiB, a local icon under 256 KiB and up to eight screenshots under
1 MiB each. PNG, JPEG and WebP must be static and at most 16 megapixels.
Use simple relative filenames. Up to five pending submissions per account.

## Review and curate

In **Admin → Extension submissions**, studio administrators can inspect the
candidate and current manifest, source, publisher ID, permissions, network
declarations, integrity and images. Download the bundle as text for inspection.
Never execute submitted code. Review publisher claims, rights and privacy.
Approval requires another administrator for your own release.

For releases using `embed:external`, **External websites** compares the candidate
against the current published release. Check added and removed origins, including
non-default ports. Equivalent host spelling and an explicit HTTPS default port
count as retained. Compare the original `embedOrigins` values under **Release
details and permissions**. Reviewing a submission makes no request to these
websites. Their content can change independently of the approved bundle.

Reject with private feedback or approve the exact candidate. Feedback is
visible to the publisher and authorized administrators. Staff identities and
audit events stay private. Refresh after a conflict and inspect the current
release before deciding again. An approved update retains the existing placement.

Under **Store placement**, edit category and visibility independently of approval.
To feature a release, enter a unique rank, localized copy such as `en=Explore the story`
(one locale per line, English required) and a PNG up to 1 MiB. Clear the rank to
remove featuring. The bundled metadata seeds a new registry once. Further
placement changes use Admin. Release-specific verification stays in the existing
extension review controls and requires its own record permissions.

Unlisting removes discovery and keeps approved files for existing installations.
Restore an approved revision from history to roll back. Restoring preserves the
listing's visibility. Account transfers and automatic migration of legacy direct
installations are outside this workflow.

## Hosting and operations

The Seed Bible MCP worker serves the [v1 reader contract](../docs/extension-registry.md)
and handles submissions and moderation. The app sends its existing CasualOS
session to the same-origin management route. OAuth clients use the signed-in
`extensionRegistry` tool on `/account/mcp`, for example with
`{"command":{"action":"mine"}}`. Both adapters check the current studio role.
The SSR deployment needs no registry credentials.

- Use one dedicated private CasualOS record per environment. Only the registry
  service account should have write access. Enable data and file operations,
  confirm signed downloads work and verify anonymous direct file reads fail.
  Check the record's storage, file size and data item limits before launch.
- Set the repository variable `EXTENSION_REGISTRY_ALPHA_ENABLED=true` for
  develop or `EXTENSION_REGISTRY_ENABLED=true` for main. CD runs
  `node registry/configure.mjs alpha` or `production` from the MCP worker
  directory. It renders the bundled artwork and adds the RegistryWriter Durable
  Object and Cloudflare Images bindings to the deployment config. Enable Images
  on the account. Keep the writer binding and migration on subsequent deploys.
- RegistryWriter orders changes across worker instances. It stores no registry
  data. Never run two writer deployments against the same service record.
  The worker initializes the catalog on first use. Back up the private index,
  audit events, file references and files together.
- Use a distinct CasualOS service identity for the registry.
  Configure a separate Ed25519 key and service ID as described in the
  [service-account guide](../workers/content-import/README.md). Provision a user
  with `createServiceAccount` for that service. Give it a private personal record
  with data and file writes enabled, no shared keys and no studio membership. Set
  `REGISTRY_KEY_ID`, `REGISTRY_SIGNING_KEY` (base64 32-byte seed) and
  `REGISTRY_SERVICE_USER` (user ID) as MCP worker secrets. Set `REGISTRY_AUDIENCE`
  if different from the Records origin. The signing key obtains short-lived
  sessions. Never reuse the importer identity or expose credentials to clients.
- Keep the worker's existing `SEED_BIBLE_RECORDS_ENDPOINT`, `SEED_BIBLE_ORIGIN`
  and OAuth `AUTH_SECRET`. Route only `/extension-registry/v1/*` on the app
  domain to that environment's MCP worker. Set the reader build variable
  `EXTENSION_REGISTRY_URL` to that origin plus `/extension-registry/v1/`.
  Keep the base stable for pins. Allow no private network bindings for hosted
  package downloads. Keep `global_fetch_strictly_public` enabled.
- Enable proxy request limits, per-account and IP rate limits, timeouts and a
  26 MiB maximum JSON request. Never log authorization headers, submissions or
  feedback. Bypass caches for management and errors. Serve direct GET responses
  with CORS, nosniff, revalidation for the catalog and immutable digest paths.
  The first read seeds bundled listings. Test signed-out discovery, concurrent
  review, private feedback, withdrawal, restore and unlisting before launch.

The worker stores release bytes in private CasualOS File Records and the
file names, sizes and digests in private Data Records under `registry/v1/`.
Signed download URLs stay inside the worker. The worker rechecks hashes
before approval. A private CasualOS event records the actor, action, release and
previous event address. Only events linked from the committed Data Record at `registry/v1/index.json` are
effective. Failed writes can leave unreferenced events or files.
The index atomically selects moderation state, listing visibility and the set
of publicly readable paths. Public requests never expose the private index.

On timeout, refresh before retrying. A failed preparation leaves the last good
catalog intact. If an archive object is missing or corrupt, restore the exact
bytes from a verified backup. Do not overwrite a digest path with a new build.
Monitor index size and revision conflicts. This design targets a small curated
catalog. Consider pagination and transactional storage before increasing volume.
