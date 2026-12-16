## Purpose

Allow publishers to propose releases for public review without granting publication access.

## ADDED Requirements

### Requirement: Public submission by publishers

Developers SHALL be able to propose an extension through a GitHub pull request. A submission alone MUST NOT change the public catalog.

#### Scenario: First submission

- **WHEN** a developer proposes a release
- **THEN** reviewers see the source, publisher, version, permissions and integrity data before publication

#### Scenario: Unauthorized replacement

- **WHEN** a publisher cannot establish control of the source or existing listing
- **THEN** publication is blocked and the existing release remains unchanged

### Requirement: Reproducible submission

Validation SHALL check the exact release without executing submitted code. Public review feedback SHALL remain available through the pull request.

#### Scenario: Invalid release

- **WHEN** a proposed release fails validation
- **THEN** the publisher sees actionable feedback and can submit a correction for review
