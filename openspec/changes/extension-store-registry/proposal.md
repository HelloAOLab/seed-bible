## Why

Readers currently need a link to discover independently published extensions. A public registry lets any developer submit a release for admin approval and lets readers discover approved releases alongside built-in tools.

## What Changes

- Accept public submissions and feedback through GitHub pull requests. Publishing alone leaves a release unlisted.
- Use maintainer reviews and GitHub Actions to publish a static catalog and immutable artifacts. Curate categories, featured picks and unlisting through reviewed changes.
- Keep the last approved release available during update review. Keep listing approval, verification and featuring separate.
- Show featured picks above a searchable catalog with category and installation filters on desktop and mobile.
- **BREAKING** Remove manual link entry from the store and Settings. Preserve existing installations, developer testing and direct install links with consent.

## Capabilities

### New Capabilities

- `extension-registry` defines public listings, release identity, discovery and availability.
- `extension-submissions` covers publisher authorization, submission, status and resubmission.
- `extension-moderation` covers admin decisions, release promotion and curation.
- `extension-storefront` covers browsing, filtering, details and installation.

### Modified Capabilities

None. Preserve the existing icon and screenshot requirements, including the initials fallback.

## Impact

Seed Bible owns the static reader, publication workflow and storefront. Existing CasualOS features continue to handle profile sync and developer installations. The store can ship independently of Bible Atlas.
