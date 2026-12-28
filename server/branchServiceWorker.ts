/**
 * The address a host's own service worker is served from when its root branch
 * isn't `main` (alpha, whose root branch is `develop`).
 *
 * `/sw.js` can't be used there: every host reads its root files from the same
 * bucket, so `/sw.js` on alpha is production's worker. This address is
 * answered from the root branch's live build instead, so the worker always
 * matches the page being served. A host that doesn't have one answers with an
 * error, so opening `/b/develop` on another host installs nothing there.
 */
export const BRANCH_SERVICE_WORKER_PATH = "/branch-sw.js";

/** Where a build's own service worker is on the asset host. */
export function branchServiceWorkerAssetPath(
  branch: string,
  buildId: string
): string {
  return `/branches/${encodeURIComponent(branch)}/${encodeURIComponent(buildId)}/sw.js`;
}
