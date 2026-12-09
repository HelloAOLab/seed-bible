## Why

Seed Bible maintains chapter parsing, rendering and reference data that overlap with the published Bible Core package. The existing draft PR proves a small integration; this change tests whether broader adoption can reduce the code Seed Bible maintains while preserving its reader experience.

## What Changes

- Extend [draft PR #2327](https://github.com/HelloAOLab/seed-bible/pull/2327) to use Bible Core v0.1.0 wherever it provides equivalent behavior, including Free Use Bible chapter conversion and passage rendering.
- Preserve reader interactions, existing decorations and persisted data, offline behavior, translation coverage, accessibility, and Seed Bible's public extension contracts.
- Retain application-specific logic and behavior that the published package does not support, including translation-aware navigation and human-readable, localized references.
- Measure the net change in maintained production code, including copied renderer source and compatibility code, and report the result in the draft PR.
- Document the dependency's pre-release distribution and verse-count data provenance for review.

## Capabilities

### New Capabilities

- `bible-reader-compatibility`: The existing Bible reader behavior and integration contracts that must remain intact while its chapter representation and renderer change.

### Modified Capabilities

None.

## Impact

The Seed Bible Preact chapter reader, its Free Use Bible conversion and styles, chapter-bound utilities, related tests, and the `@bible-atlas/bible-core` Git dependency are affected. Bible Core's React renderer is distributed as copy-in source and requires an explicit Preact and styling compatibility assessment. Data fetching, offline storage, reading state, extensions, sessions, and application-specific features remain Seed Bible responsibilities. Changes to the Bible Core repository or a new release are outside this proposal.
