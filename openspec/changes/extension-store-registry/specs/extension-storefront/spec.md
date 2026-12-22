## Purpose

Help readers discover, compare and install extensions from the same searchable storefront on desktop and mobile.

## ADDED Requirements

### Requirement: Featured discovery

The storefront SHALL display eligible featured picks above the unfiltered catalog, respect the active customization and omit empty featured sections. Browsing MUST NOT execute or install extensions.

#### Scenario: Published editorial choices

- **WHEN** a valid public catalog is available, including from cache
- **THEN** only eligible listings with a feature appear in ascending rank with localized copy and promotional artwork
- **AND** a listing without a feature cannot regain placement from bundled defaults
- **AND** placement does not imply release verification

#### Scenario: Hidden featured item

- **WHEN** a customization hides a featured extension
- **THEN** it is omitted from recommendations, discovery results and discovery counts while any existing installation remains manageable

#### Scenario: Mobile discovery

- **WHEN** a reader opens Extensions from Settings on a phone
- **THEN** the reader can browse every featured pick and open its detail page without horizontal page overflow

### Requirement: Combined search and filters

Readers SHALL be able to combine localized title or description search with category and installation filters, see matching counts and clear all criteria. Returning from details SHALL preserve the current criteria.

#### Scenario: Search within a category

- **WHEN** a reader selects Visual guides, filters for available extensions and enters a search
- **THEN** only matching available visual guides appear and featured picks are hidden

#### Scenario: Searching saved installations

- **WHEN** a reader searches All for an installed direct or unlisted extension
- **THEN** matching installations appear in the results and counts
- **AND** customization-hidden matches remain manageable through Installed only

#### Scenario: The selected extension disappears

- **WHEN** uninstalling removes the selected entry from the catalog
- **THEN** desktop and mobile clear the selection and return to the list
- **AND** a later listing does not reopen the detail page

#### Scenario: Empty search

- **WHEN** no extension matches and the reader clears filters
- **THEN** the search and filters reset and eligible featured picks return

### Requirement: Details and installation

The storefront SHALL expose source, verification, installation state, descriptions, permissions and existing icon and screenshot behavior. Hosted installations and permission increases MUST use the existing consent flow.

#### Scenario: Decline additional permissions

- **WHEN** a reader declines the new permissions of an approved update
- **THEN** the prior working release remains installed and no additional permission is granted

#### Scenario: Direct installation matches a listing

- **WHEN** a reader already has a direct installation matching a store listing
- **THEN** its origin is visible and switching to the approved release requires an explicit choice

### Requirement: Retire manual link entry

The store and Settings SHALL omit manual link entry. Existing direct installs and developer links SHALL continue to work independently of public listing.

#### Scenario: Open a developer install link

- **WHEN** a reader follows a valid direct install link for an unlisted extension
- **THEN** the app offers installation with consent without publicly listing it or implying store approval

### Requirement: Static catalog availability

Readers SHALL be able to browse built-ins and manage installed extensions independently of catalog availability. Only the registry client can confirm a new install or update.

#### Scenario: No configured URL

- **WHEN** the registry URL is unset
- **THEN** the storefront uses the bundled built-in metadata and shows no remote offers or retry warning

#### Scenario: Administrators remove all listings

- **WHEN** a successful response or valid cache contains no listings
- **THEN** the reader shows no registry offers or bundled picks, including during revalidation
- **AND** installed extensions remain manageable

#### Scenario: Initial catalog request

- **WHEN** no catalog has been received and the first request has yet to complete
- **THEN** local built-ins remain available without flashing bundled promotions or a premature empty message
- **AND** unresolved deep links wait for the catalog

#### Scenario: Refresh fails

- **WHEN** a catalog request is pending or fails
- **THEN** the reader can continue browsing while the storefront announces loading or offers a retry
- **AND** the last valid catalog remains available with a stale notice, falling back to bundled entries if there is no cache

#### Scenario: Saved release unavailable

- **WHEN** the saved release cannot be fetched or belongs to another registry base URL
- **THEN** the reader can remove the installation without loading a publisher bundle or substituting a newer release's details

### Requirement: Publisher access from discovery

The desktop and mobile storefront SHALL offer My submissions as a secondary action only for the same-origin management service. Discovery MUST NOT request private submission data.

#### Scenario: Publisher opens the panel

- **WHEN** a publisher opens My submissions
- **THEN** the panel offers sign-in or loads that account’s history and upload form
- **AND** returning restores discovery filters and keyboard focus

#### Scenario: Reader uses a remote mirror

- **WHEN** the registry base does not match the same-origin management path
- **THEN** the reader can browse without exposing submission controls
