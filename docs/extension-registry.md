# Extension registry reader

See the [publisher and maintainer guide](https://github.com/HelloAOLab/seed-bible/pull/2448) for submission, review, deployment and recovery.

Set the build variable `EXTENSION_REGISTRY_URL` to a public HTTPS directory such as
`https://seedbible.org/extension-registry/v1/`. The deployment workflow reads
the repository variable of the same name. Rebuild the reader after changing it.
Omit it to disable remote discovery. A relative URL, credentials, query string or
fragment also disables the client. Use the final URL because redirects are rejected.

The host must allow anonymous GET requests from reader origins through CORS.
Requests omit credentials and referrer information. No GitHub API access, server
process, database or registry key is required in the reader.

## Publishing from the storefront

Desktop Extensions and mobile Settings → Extensions show **My submissions**
only when the configured directory is the current origin’s `/extension-registry/v1/`.
Browsing stays anonymous. Opening the panel uses the existing Seed Bible sign-in
and requests only that publisher’s submissions. Sign-out clears the private view.
Administrators review releases and control category, placement, artwork and
unlisting in **Admin → Extension submissions**. Featuring grants no verification.

The last valid catalog controls discovery, even when it contains no listings.
A cold failure or disabled registry leaves bundled picks available. Installed
extensions remain manageable under **Installed** after unlisting.

## Anonymous registry files

| Path under the base URL     | Contents                                                | Decoded limit |
| --------------------------- | ------------------------------------------------------- | ------------- |
| `catalog.json`              | Latest complete catalog, revalidated on each refresh    | 4 MiB         |
| `releases/<releaseId>.json` | Immutable release with inline manifest and translations | 1 MiB         |
| `bundles/<digest>.js`       | Immutable UTF-8 sandbox code                            | 10 MiB        |

The reader aborts a request after 15 seconds without headers or new bytes.
Downloads can take longer while data keeps arriving. The reader stores the last
validated catalog in the browser Cache API, keyed by catalog URL. If that cache
is unavailable, the current session can still browse live results. Cached
listings never authorize a new installation.

A minimal valid catalog with one built-in listing looks like this.

```json
{
  "schemaVersion": 1,
  "listings": [
    {
      "schemaVersion": 1,
      "kind": "builtin",
      "id": "guide",
      "editorial": { "category": "study" }
    }
  ]
}
```

A hosted listing also carries a sourced ID, publisher ID, version, translations,
release ID and optional icon. The catalog contains presentation data and release
references. A built-in listing only decorates an extension supplied by the app.
Duplicate IDs or invalid entries invalidate the entire document. The reader
accepts an empty listings array to withdraw all offers.

Use the shared [v1 schemas and digest helpers](../packages/seed-bible/seed-bible/managers/extensionRegistrySchema.ts)
in the publisher and reader. A release contains `schemaVersion`, `id`, `publisherId`,
`extension` and `releaseId`. Compute `releaseId` with `registryReleaseId`, the lowercase
SHA-256 of stable-key JSON of the other four fields. This covers the original
publisher URL and all manifest metadata, including permissions and bundle integrity.
For external websites, the digest includes `embed:external` and the original
`embedOrigins` array. Compare normalized origins for consent and review, but
never rewrite the stored manifest. Leave the field absent on older releases
so that their IDs stay valid. The bundle digest changes only when its bytes do.
Do not hash the formatted JSON file. The original URL determines identity and
consent provenance. Only the registry copy supplies executable store code.

Derive the bundle filename with `registryBundlePath(extension.meta.integrity)`.
Decode the base64 SRI digest and encode every byte as two lowercase hex digits.
The sandbox checks the downloaded bytes using the declared SHA-256, SHA-384 or
SHA-512 algorithm before decoding and executing the code.

## Publication and recovery

Reviewers approve stored snapshots from Admin. The MCP worker validates each file,
then commits the public catalog and archive references together. Unlisting
retains prior releases. See the [operations guide](https://github.com/HelloAOLab/seed-bible/pull/2448)
for hosting and recovery.

The configured origin and approved publication workflow are trusted to choose the
catalog. Digests detect mismatched files. They cannot authenticate a replacement
catalog controlled by an attacker. Protect merge and deployment permissions.

To roll back a bad listing, restore the previous approved release in Admin.
To pause new installations, unlist the affected releases. Removing the
build variable also stops registry restores until the same base is configured
again. Pins are preserved and never redirect to another host automatically.
An unlisting is not a remote kill switch. Offline browsing can use the last
validated catalog, but execution still needs the verified artifacts to be available
from the host or HTTP cache.
