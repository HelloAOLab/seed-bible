/**
 * The service worker and web app manifest of a host whose root branch isn't
 * `main` (alpha, whose root branch is `develop`).
 *
 * They can't use `/sw.js` and `/manifest.webmanifest`: every host reads its
 * root files from the same bucket, so on alpha those are production's. These
 * addresses are answered from the root branch's live build instead, so they
 * always match the page being served. A host that doesn't have them answers
 * with an error, so opening `/b/develop` on another host installs nothing
 * there.
 */
export const BRANCH_SERVICE_WORKER_PATH = "/branch-sw.js";
export const BRANCH_MANIFEST_PATH = "/branch-manifest.webmanifest";

/** Each address, and the file it is in the build's folder on the asset host. */
const BRANCH_APP_FILES = new Map([
  [BRANCH_SERVICE_WORKER_PATH, "sw.js"],
  [BRANCH_MANIFEST_PATH, "branch-manifest.webmanifest"],
]);

export function isBranchAppFile(pathname: string): boolean {
  return BRANCH_APP_FILES.has(pathname);
}

/** Where a build's own copy of `pathname` is on the asset host. */
export function branchAppFileAssetPath(
  pathname: string,
  branch: string,
  buildId: string
): string {
  const file = BRANCH_APP_FILES.get(pathname);
  return `/branches/${encodeURIComponent(branch)}/${encodeURIComponent(buildId)}/${file}`;
}
