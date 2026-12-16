## Context

The first reader release needs a small curated catalog. GitHub already provides
publisher submissions, maintainer review, history and Actions. Serving reviewed
files from static hosting avoids a separate service, registry database and reader
credentials. Existing CasualOS profile sync, developer links and reviews remain
independent.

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

GitHub pull requests carry proposed changes. Authorized maintainers review the
publisher identity, source control and exact bytes. GitHub Actions publishes
immutable artifacts before replacing the catalog. Readers trust the configured
HTTPS origin for approvals and check content hashes for consistency. The publisher
workflow and reviewer policy belong to the submissions change.

```mermaid
flowchart LR
  PR[Public pull request] --> Review[Maintainer review]
  Review --> Actions[GitHub Actions]
  Actions -->|Publish first| Files[Immutable manifests and bundles]
  Actions -->|Publish last| Catalog[catalog.json]
  Catalog -->|Anonymous revalidation| Reader[Registry client]
  Reader --> Cache[Last validated catalog]
  Files -->|Verify release ID and bundle integrity| Reader
  Reader --> Consent[Sandbox consent]
  Consent --> Session[Provisional session]
  Session -->|Ready| Pin[Local pin and profile sync]
  Session -->|Failure| Prior[Restore working session]
```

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

### Rollout

Ship with discovery disabled until publication, CORS and retained artifact paths
are verified. Test signed-out access, a second-device restore, failed updates,
unlisting and a catalog rollback. See the deployment guide for cache policy and
rollback. The storefront and Bible Atlas promotion follow separately.
