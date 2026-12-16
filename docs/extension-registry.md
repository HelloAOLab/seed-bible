# Static extension registry

Set the build variable `EXTENSION_REGISTRY_URL` to a public HTTPS directory such as
`https://assets.example.org/extension-registry/v1/`. The deployment workflow reads
the repository variable of the same name. Rebuild the reader after changing it.
Omit it to disable remote discovery. A relative URL, credentials, query string or
fragment also disables the client. Use the final URL because redirects are rejected.

The host must allow anonymous GET requests from reader origins through CORS.
Requests omit credentials and referrer information. No GitHub API access, server
process, database or registry key is required in the reader.

## Files published by GitHub Actions

| Path under the base URL     | Contents                                                | Decoded limit |
| --------------------------- | ------------------------------------------------------- | ------------- |
| `catalog.json`              | Latest complete catalog, revalidated on each refresh    | 4 MiB         |
| `releases/<releaseId>.json` | Immutable release with inline manifest and translations | 1 MiB         |
| `bundles/<digest>.js`       | Immutable UTF-8 sandbox code                            | 10 MiB        |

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
Do not hash the formatted JSON file. The original URL determines identity and
consent provenance. Only the registry copy supplies executable store code.

Derive the bundle filename with `registryBundlePath(extension.meta.integrity)`.
Decode the base64 SRI digest and encode every byte as two lowercase hex digits.
The sandbox checks the downloaded bytes using the declared SHA-256, SHA-384 or
SHA-512 algorithm before decoding and executing the code.

## Publication and recovery

1. Have maintainers review the publisher's submission and exact release in GitHub.
2. From the approved revision, validate the files and publish immutable bundles
   and manifests first. Preserve old paths through every deployment and unlisting.
3. Replace the complete catalog last. Serve it with revalidation and an ETag.
   Use long-lived immutable caching for digest paths. Avoid caching error responses.
4. Verify an anonymous install, then remove the listing and verify that a new
   install fails while an existing installation can reload its pinned release.

The configured origin and approved publication workflow are trusted to choose the
catalog. Digests detect mismatched files. They cannot authenticate a replacement
catalog controlled by an attacker. Protect merge and deployment permissions.

To roll back a bad listing, republish the previous catalog with its retained
artifacts. To pause new installations, publish an empty catalog. Removing the
build variable also stops registry restores until the same base is configured
again. Pins are preserved and never redirect to another host automatically.
An unlisting is not a remote kill switch. Offline browsing can use the last
validated catalog, but execution still needs the verified artifacts to be available
from the host or HTTP cache.
