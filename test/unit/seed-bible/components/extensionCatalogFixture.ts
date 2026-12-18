import type { ExtensionListEntry } from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import type { RegistryCatalogEntry } from "@packages/seed-bible/seed-bible/managers/registryCatalog";

/** Local rows supplied by the desktop and Settings view tests. */
export function localCatalog(
  entries: ExtensionListEntry[],
  availability: (id: string) => string
): RegistryCatalogEntry[] {
  return entries.flatMap((entry) => {
    const discoverable = availability(entry.id) !== "hidden";
    if (!discoverable && !entry.installed) return [];
    return [
      {
        id: entry.id,
        entry,
        listing: null,
        pin: null,
        installed: entry.installed,
        hidden: !discoverable,
        discoverable,
      },
    ];
  });
}
