import type { ExtensionListEntry } from "./ExtensionManager";
import type { RegistryListing } from "./extensionRegistrySchema";

import {
  isRegistrySource,
  parseRegistrySource,
  type RegistryPin,
} from "./extensionSources";

export interface RegistryCatalogEntry {
  id: string;
  entry: ExtensionListEntry | null;
  listing: RegistryListing | null;
  pin: RegistryPin | null;
  unsupportedPin?: boolean;
  installed: boolean;
  discoverable: boolean;
  /** Hidden by the active customization, independently of listing status. */
  hidden?: boolean;
}

/** A remote listing is display metadata only. Never synthesize a runnable
 * extension from the public index, or let it replace a direct installation. */
export function mergeRegistryCatalog(
  entries: readonly ExtensionListEntry[],
  listings: readonly RegistryListing[],
  sources: Record<string, string>,
  hidden: (id: string) => boolean,
  privateChoices: ReadonlySet<string> = new Set()
): RegistryCatalogEntry[] {
  const local = new Map(entries.map((entry) => [entry.id, entry]));
  const approved = new Map(listings.map((listing) => [listing.id, listing]));
  const pinned = new Set(
    Object.keys(sources).filter(
      (id) => id.includes("#") && isRegistrySource(sources[id])
    )
  );
  const ids = new Set([...local.keys(), ...approved.keys(), ...pinned]);
  const result: RegistryCatalogEntry[] = [];
  for (const id of ids) {
    const entry = local.get(id) ?? null;
    const listing = approved.get(id) ?? null;
    const builtIn = !!entry?.extension && !("url" in entry.extension);
    if (listing?.kind === "builtin" && !builtIn) continue;
    // Unsupported pins cannot run, but readers still need to remove them.
    const pin = pinned.has(id) ? parseRegistrySource(sources[id]) : null;
    const installed = !!entry?.installed || pinned.has(id);
    const privateChoice = !!entry?.extension && privateChoices.has(id);
    const isHidden = hidden(id);
    const discoverable =
      !isHidden && (builtIn || privateChoice || listing?.kind === "hosted");
    if (!discoverable && !installed) continue;
    result.push({
      id,
      entry,
      listing: discoverable ? listing : null,
      pin,
      unsupportedPin: pinned.has(id) && !pin,
      installed,
      hidden: isHidden,
      discoverable,
    });
  }
  return result;
}
