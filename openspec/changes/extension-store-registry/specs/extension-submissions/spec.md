## Purpose

Allow publishers to propose releases for private review without granting publication access.

## ADDED Requirements

### Requirement: Public submission by publishers

Developers SHALL be able to propose an extension from Extensions using their existing CasualOS identity. A submission alone MUST NOT change the public catalog.

#### Scenario: First submission

- **WHEN** a developer proposes a release
- **THEN** reviewers see the source, publisher, version, permissions and integrity data before publication

#### Scenario: Unauthorized replacement

- **WHEN** a publisher cannot establish control of the source or existing listing
- **THEN** publication is blocked and the existing release remains unchanged

### Requirement: Reproducible submission

Validation SHALL check the exact release without executing submitted code. Private feedback SHALL be available only to the publisher and authorized reviewers.

#### Scenario: Website declaration changes without new code

- **WHEN** a signed-in publisher changes only the exact HTTPS origins of a release requiring `embed:external`
- **THEN** the server validates the declaration, binds any hosted challenge to the new manifest and keeps the new release private until approval
- **AND** the previously approved release remains available under its original digest

#### Scenario: Invalid release

- **WHEN** a proposed release fails validation
- **THEN** the publisher sees actionable feedback and can submit a correction for review

#### Scenario: Private project submits a public build

- **WHEN** a developer uploads compiled files or proves control of a hosted release
- **THEN** a private snapshot can be reviewed without private repository access or source code

#### Scenario: Publisher bytes change after review

- **WHEN** the external source changes after submission
- **THEN** approval and installation use only the stored snapshot

#### Scenario: Another publisher requests feedback

- **WHEN** a different account lists submissions
- **THEN** the response omits the original publisher's release and feedback
