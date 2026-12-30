import type { AppConfig } from "./appConfig";
import { readInjectedJsonObject } from "./injectedJson";

/**
 * The showcase read the host server injected (see `entry-ssr.tsx`'s
 * `<!-- SHOWCASE_JSON -->` placeholder), so `ShowcaseManager` starts from the
 * page the server drew. Only when this very build rendered the page: another
 * build parsed the record with its own schema, which drops fields it doesn't
 * know (see `readTrustedSharedPageSeeds`). `ShowcaseManager` validates it.
 */
export function readTrustedShowcaseSeed(
  config: Pick<AppConfig, "renderedByCommit">,
  clientCommit: string
): unknown {
  return config.renderedByCommit === clientCommit
    ? readInjectedJsonObject<unknown>("app-showcase-seed")
    : undefined;
}
