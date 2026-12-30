## Context

Publishers sign in to Seed Bible. CasualOS authenticates sessions and stores
private audit records and existing verification decisions. The Seed Bible MCP worker
owns validation and moderation. A Durable Object serializes registry changes,
including initial publication, across worker instances. Private CasualOS Data
Records hold the index, file references and audit events. Private File Records
hold release manifests, bundles and artwork. The writer holds no persistent data.

## Decisions

### One catalog per schema version

Use the [static registry contract](../../../docs/extension-registry.md). Each
refresh validates the complete v1 document and replaces the last good snapshot
only on success. A single conditional GET avoids page consistency problems and
supports local search and filtering. Concurrent restores share a refresh.

For planning, 500 listings averaging 2 KiB each would be about 1 MiB before
compression. Images, detailed manifests and executable bundles stay out of the
index. This is an estimate, not measured traffic. Monitor decoded catalog size,
parse time and storage failures. If localized listings approach the 4 MiB
limit, evaluate language-specific catalogs or partitioned indexes before
introducing a search service.

### Publication and trust

A direct upload has an account-scoped source. External publishers prove control
of their directory with an expiring one-use challenge bound to the exact release.
No source repository access is required. The MCP worker validates the manifest, origins,
permissions, media and bundle without running code. Private storage retains
the submitted snapshot. The [operations guide](https://github.com/HelloAOLab/seed-bible/pull/2448)
defines credentials, browser access and recovery.

Only the authenticated publisher and studio administrators see the submission
and feedback. A decision checks the current role, expected revision, submission
key and digest. The reviewer cannot approve their own release. Prepare the
private audit event and immutable objects before saving the index through the single
writer. The index links committed events and public paths. Conflicts require a
fresh read. Approved files remain accessible after unlisting.

```mermaid
flowchart LR
  Publisher[Extensions] --> Host[Seed Bible MCP worker]
  Reviewer[Admin] --> Host
  Host --> Records[CasualOS sessions, roles and private events]
  Host --> Writer[Registry writer]
  Writer --> Storage[CasualOS File Records]
  Writer --> Index[CasualOS Data Records]
  Index --> Public[Anonymous v1 catalog and approved files]
  Public --> Reader[Integrity, consent and sandbox]
```

### External websites

Uploads and externally hosted releases pass through the same strict release
schema. Requiring `embed:external` requires 1–20 exact HTTPS origins in
`embedOrigins`. The private snapshot, release digest and hosted challenge bind
the original declarations. An origin-only change requires a new review even
if the JavaScript digest stays the same. Existing snapshots remain unchanged.
Admin compares normalized origins with the live approval without loading sites.

The reader checks the same manifest for direct and catalog installs. Readers
approve origins at install and additions on update. Skipping the prompt is a
separate preference per extension source and site, revocable in Permissions.
Removing a site drops its preference. Declining an update preserves the prior pin.

The host checks `sb.embeds.open` against the grant and shared pane quota.
Only a current reader interaction can use a saved preference. An isolated
wrapper limits website navigation to the selected origin. The website has
no SDK channel. See the [website compatibility guide](../../../docs/developer-guide.md#website-compatibility).

### Installation and recovery

The registry client owns network access and cache validation. The catalog merge
combines approved, installed and bundled identities under customization rules.
The installer resolves a fresh offer, checks publisher continuity and coordinates
activation. Source storage syncs the configured directory, publisher and release ID.
The extension manager keeps permission prompts and sandbox frame ownership.
The original sourced ID remains stable across deployments and direct installations.

A cached listing never authorizes a new installation. A known pin can restore its
exact verified artifacts after an unlisting or failed update. Never substitute
the publisher's live code. Direct links continue through their existing sandbox path
and cannot silently replace a pin. The previous session stays active during download
and consent. Provisional writes remain isolated until startup succeeds. Failure
discards the writes and restarts the previous code. An unavailable artifact leaves
the pin manageable for retry. A customization can cancel a pending installation.

### Reader storefront

The Extensions pane and mobile Settings use one catalog and discovery model.
The published catalog owns featured placement. Readers see only eligible picks in
rank order, with localized promotional copy and artwork. An empty catalog withdraws all registry offers.
If the registry is unconfigured or the first refresh fails, the reader uses the publisher’s
bundled built-in metadata. A failed refresh with cached data preserves the last
valid choices and offers a retry.

A secondary **My submissions** action opens the existing RegistryPanel only on
the matching origin. It uses the current account and defers private requests
until opened. Returning restores the publisher trigger and search filters.
Admin owns review, category, placement, verification and unlisting.

Only listed extensions qualify for server promotions. Search under **All**
includes installed direct and unlisted extensions. Extensions hidden by a
customization remain manageable under **Installed** and stay out of search
results under **All**. A cold load keeps local rows available while withholding
bundled promotions. An empty cached catalog keeps withdrawals in effect during
refresh.

Returning from details restores the query, filters and keyboard
focus. A direct installation opens its own management page first, even when a
reviewed release shares its ID. Selecting the store version previews its immutable
manifest. Switching requires a separate action and the usual permission checks.
A customization saves release choices separately from the default profile.

### Rollout

Ship with discovery disabled until publication, CORS and retained artifact paths
are verified. Test signed-out access, a second-device restore, failed updates,
unlisting and a catalog rollback. See the [deployment guide](../../../registry/README.md) for cache policy and
rollback. Bible Atlas promotion is a separate editorial change.
