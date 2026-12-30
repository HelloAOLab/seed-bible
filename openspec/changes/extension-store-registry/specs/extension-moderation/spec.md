## Purpose

Let administrators review specific releases, manage public visibility and choose featured extensions independently of verification.

## ADDED Requirements

### Requirement: Administrator review

Reviews SHALL take place in the Seed Bible Admin pane. Only authorized administrators SHALL be able to approve publication, unlist or curate listings. Reviewers SHALL see publisher identity, source, version, integrity, description, media, permissions, network access and changes from the live release.

#### Scenario: Inspect an update

- **WHEN** a reviewer opens an update requesting additional access
- **THEN** the reviewer sees the previous and proposed permissions and the exact release awaiting a decision

#### Scenario: Review website changes

- **WHEN** an administrator opens a candidate that adds, retains or removes website access
- **THEN** Admin shows the effective changes against the live release and preserves both original manifests without contacting any declared site

#### Scenario: Unauthorized decision

- **WHEN** a publisher or former administrator attempts to approve a submission or set featured placement directly
- **THEN** publication is blocked and the public catalog stays unchanged

### Requirement: Auditable release decisions

Approval SHALL promote only the reviewed snapshot. Decisions SHALL record reviewer, time, submission and outcome. Rejection SHALL include publisher feedback. Pending, rejected or failed updates MUST leave the live release unchanged.

#### Scenario: First approval

- **WHEN** an administrator approves a pending first release
- **THEN** the reviewed release becomes publicly listed and the publisher sees the approval

#### Scenario: Reject an update

- **WHEN** an administrator rejects version two while version one is live
- **THEN** version one remains available and the publisher sees the rejection reason

#### Scenario: Conflicting decisions

- **WHEN** two administrators act on the same pending revision
- **THEN** only one decision takes effect and the other reviewer is informed of the current state

#### Scenario: Promotion fails

- **WHEN** a promotion cannot complete
- **THEN** no incomplete release is offered and retrying the decision cannot publish it twice

### Requirement: Independent editorial controls

Administrators SHALL be able to assign categories, order featured picks and supply localized promotional copy and artwork for eligible built-ins and approved listings. Hosted release verification SHALL require a separate matching review.

#### Scenario: Featuring an approved release

- **WHEN** an administrator features an approved but unverified extension
- **THEN** it appears in the chosen position without gaining verification or installing automatically

#### Scenario: Release changes

- **WHEN** a new hosted release replaces a verified release
- **THEN** the previous verification does not transfer to the new release without a matching review

### Requirement: Safe catalog promotion

Publication SHALL verify its submission revision and file digests, retain immutable files and commit the catalog last through a single writer.

#### Scenario: Competing promotions

- **WHEN** a newer catalog replaces the one observed by a publisher
- **THEN** the writer rejects the stale revision and leaves the newer catalog intact

#### Scenario: Archived rollback

- **WHEN** administrators restore a previously approved revision and its archived bytes are intact
- **THEN** review and publication can reuse that exact release even if the original site is offline
