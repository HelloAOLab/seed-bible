## 1. PR 1 - Registry and release loading

- [x] 1.1 Agree on the static catalog, release and bundle paths with the publisher. Document hosting, trust, size limits and rollback.
- [x] 1.2 Define strict versioned listing, release and editorial schemas. Test invalid entries, unknown versions and duplicate identities.
- [x] 1.3 Add anonymous HTTPS reads and a complete catalog cache. Test partial failure, empty refresh, disabled configuration and offline startup.
- [x] 1.4 Merge bundled, installed and approved identities. Verify hidden entries cannot appear in discovery and unlisted installs remain removable.
- [x] 1.5 Resolve immutable approved manifests and verify bundle integrity. Test changed publisher URLs, mismatched bytes and blocked new installs with stale data.
- [x] 1.6 Persist store provenance and release references through local storage and profile sync. Test restart, second-device restore, direct-install coexistence and rollback without mutable fallback.
- [x] 1.7 Reuse sandbox consent for approved updates. Verify declined permissions and failed downloads retain the working version.

## 2. PR 2 - Public submissions and admin moderation

- [x] 2.1 Define authenticated in-app submission forms and author guidance.
- [x] 2.2 Verify publisher control and protect existing identities.
- [x] 2.3 Validate reviewed releases, media, integrity and size limits without execution.
- [x] 2.4 Report actionable validation failures privately in My submissions.
- [x] 2.5 Require authorized review of the exact release and permission changes.
- [x] 2.6 Commit approved artifacts and catalog visibility together on the existing host and preserve earlier versions.
- [x] 2.7 Support category, feature, localized copy, artwork and release-specific review metadata.
- [ ] 2.8 On a staging deployment, rehearse initial publication, updates, rejection, rollback and unlisting against the reader.

## 3. PR 3 - Desktop and mobile storefront

- [x] 3.1 Share built-in metadata with the static catalog publisher. Honor the catalog’s featured order and copy. Test featured ordering, hidden picks, missing artwork and the specified initials fallback.
- [x] 3.2 Connect search, categories, installation filters, counts and reset. Verify localized matching, empty results and retained selections after returning from details.
- [x] 3.3 Connect details, verification, media, consent and explicit direct-to-store switching. Test that browsing runs no extension code and direct links cannot replace a store install silently.
- [x] 3.4 Provide loading, cached, offline and retry states. Test cold and warm starts with the registry unavailable.
- [x] 3.5 Remove manual link entry from both interfaces and update CLI output, generated hosting pages and developer documentation. Verify no instructions reference the removed control and direct developer links still offer consent.
- [x] 3.6 Check keyboard navigation, screen-reader announcements, touch interaction, RTL and theme support. Capture desktop and mobile screenshots of discovery, filtered results and details.
- [x] 3.7 Verify the reader with an unconfigured URL, empty or stale catalog, and unavailable release artifacts. Keep saved installations removable and document the fallback behavior.

- [x] 3.8 Integrate My submissions in desktop and mobile discovery. Check same-origin gating, sign-in, private requests, back navigation, screenshots and authoritative empty catalogs.

## 4. Separate Bible Atlas integration

- [ ] 4.1 Reconcile draft PR #1796 with the current extension API. Verify its manifest and tests and record the auto-install decision independently of featuring.
- [ ] 4.2 Add Atlas icon, screenshots, localized listing copy and promotional artwork. Verify asset validation and preview the listing on desktop and mobile.
- [ ] 4.3 Feature Atlas once available. Verify it opens the correct details, appears under Visual guides and can be removed from featured placement without changing installation state.
