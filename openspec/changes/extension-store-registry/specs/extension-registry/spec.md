## Purpose

Give readers a public catalog of approved extension releases that remains usable when a publisher changes a release or the registry is unavailable.

## ADDED Requirements

### Requirement: Public catalog visibility

The registry SHALL expose approved, listed releases to signed-out and signed-in readers. Readers MUST NOT receive pending submissions, rejection feedback or internal notes through the public catalog.

#### Scenario: Browse anonymously

- **WHEN** a signed-out reader requests the versioned catalog.json over HTTPS without credentials
- **THEN** each listed identity appears once with its approved version, publisher, category and public display metadata

#### Scenario: Unlist a release

- **WHEN** an administrator unlists an installed extension and the reader refreshes
- **THEN** it disappears from public discovery and featured picks but remains manageable and removable by its existing users

### Requirement: Stable release identity

The registry SHALL distinguish built-ins and different sources that declare the same ID. Store installations MUST resolve only approved releases for their identity on every device and verify bundle integrity before execution.

#### Scenario: Same declared ID from two sources

- **WHEN** two publishers use the same declared ID as a built-in extension
- **THEN** each source has an independent identity, installation state and review history

#### Scenario: Publisher updates a mutable link

- **WHEN** a publisher replaces the source manifest while version one is approved and a reader restores the store install on another device
- **THEN** the restored release is approved version one with its reviewed permissions

#### Scenario: Bundle bytes differ

- **WHEN** downloaded bytes fail the approved release's integrity check
- **THEN** the app refuses to run them, reports the failure and preserves any working installation

### Requirement: External website consent

The reader SHALL verify the immutable manifest before offering access. Website panes SHALL require `embed:external` and a matching approved HTTPS origin. Automatic loading SHALL require a per-site opt-in and recent reader interaction.

#### Scenario: Decline a new site

- **WHEN** an update adds an origin to `embedOrigins` and the reader declines
- **THEN** the existing release keeps its previous grants and cannot open the added site

#### Scenario: Revoke automatic loading

- **WHEN** a reader turns off automatic loading for a website in Permissions
- **THEN** the next pane for that site waits for confirmation without restarting the extension

### Requirement: Reliable refresh

The store SHALL retain its last complete catalog on a failed refresh, identify stale results and offer retry. New hosted installs MUST confirm current listing status.

#### Scenario: Incomplete or invalid refresh

- **WHEN** the reader receives a truncated, malformed, oversized or duplicate-filled document
- **THEN** the previous complete catalog remains visible with an offline or refresh warning and new hosted installs wait for confirmation

#### Scenario: First use without a registry

- **WHEN** no cached catalog exists and the registry is unavailable
- **THEN** readers can still browse built-ins and manage installed extensions

#### Scenario: Successful empty refresh

- **WHEN** the registry returns a complete result with no listings
- **THEN** previous remote listings disappear from public discovery

### Requirement: Static artifacts

The reader MUST use the configured HTTPS directory and verify the canonical release digest and bundle integrity before executing hosted code. The reader MUST NOT use the publisher URL for registry execution.

#### Scenario: Missing configuration

- **WHEN** the registry URL is absent or invalid
- **THEN** remote discovery makes no requests and existing developer links remain independent

#### Scenario: Update fails during startup

- **WHEN** a replacement fails to start or its pin cannot be persisted
- **THEN** staged writes are discarded and the previous working session is restored

#### Scenario: Unlisted installation on a second device

- **WHEN** a reader syncs a pin for an unlisted release at the configured base
- **THEN** the reader can restore that verified release without listing it publicly
