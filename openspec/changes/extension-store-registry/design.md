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
unlisting and a catalog rollback. See the [deployment guide in #2448](https://github.com/HelloAOLab/seed-bible/pull/2448) for cache policy and
rollback. The storefront and Bible Atlas promotion follow separately.
