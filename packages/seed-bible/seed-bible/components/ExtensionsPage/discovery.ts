import type { RegistryCatalogEntry } from "../../managers/registryCatalog";
import type { RegistryEditorial } from "../../managers/extensionRegistrySchema";
import builtins from "../../registry/builtins.json";

export const categories = {
  study: { icon: "menu_book", label: "extensions-category-study" },
  visual: { icon: "layers", label: "extensions-category-visual" },
  games: { icon: "sports_esports", label: "extensions-category-games" },
  media: { icon: "headphones", label: "extensions-category-media" },
  tools: { icon: "build", label: "extensions-category-tools" },
  other: { icon: "category", label: "extensions-category-other" },
} as const;

export type Category = keyof typeof categories;

const artwork = import.meta.glob("../../registry/artwork/*.svg", {
  eager: true,
}) as Record<string, { default: string }>;
const bundled = new Map<string, RegistryEditorial>(
  builtins.map(({ id, editorial }) => {
    const { category, feature } = editorial;
    return [
      id,
      {
        category: category as Category,
        feature: feature && {
          ...feature,
          artwork:
            artwork["../../registry/artwork/" + feature.artwork]?.default ?? "",
        },
      },
    ];
  })
);

export function isBuiltIn(item: RegistryCatalogEntry) {
  return !!item.entry?.extension && !("url" in item.entry.extension);
}

export type FeaturedListing = {
  item: RegistryCatalogEntry;
  feature: NonNullable<RegistryEditorial["feature"]>;
};
export type Filter = "all" | "installed" | "available" | "built-in" | "linked";

interface DiscoveryOptions {
  category: Category | "all";
  filter: Filter;
  query: string;
  language: string;
  hasCatalog: boolean;
  loading: boolean;
  nameOf: (id: string) => string;
  descriptionOf: (id: string) => string;
}

/** Both layouts use one result set. The server catalog owns placement,
 * even when every featured item is hidden in this customization. */
export function discover(
  items: RegistryCatalogEntry[],
  options: DiscoveryOptions
) {
  const { filter, category, hasCatalog, language, nameOf, descriptionOf } =
    options;
  const locale = language?.replace("_", "-") || "en";
  const fold = (text: string) => text.normalize().toLocaleLowerCase(locale);
  const query = fold(options.query.trim());
  const picks: FeaturedListing[] = [];
  const present = new Set<Category>();
  const rows = items.map((item) => {
    const builtIn = isBuiltIn(item);
    const local = builtIn ? bundled.get(item.id) : undefined;
    const key = item.listing?.editorial.category ?? local?.category ?? "other";
    const visible =
      item.discoverable && !(hasCatalog && local && !item.listing);
    if (visible) {
      present.add(key);
      // Keep local rows usable on cold start without flashing withdrawn picks.
      const feature =
        hasCatalog || options.loading
          ? item.listing?.editorial.feature
          : local?.feature;
      if (feature) picks.push({ item, feature });
    }
    return { item, key, builtIn, visible };
  });
  const selected: Category | "all" =
    category !== "all" && present.has(category) ? category : "all";
  const browsing = !query && selected === "all" && filter === "all";
  const counts: Record<Filter, number> = {
    all: 0,
    available: 0,
    installed: 0,
    "built-in": 0,
    linked: 0,
  };
  const installed: RegistryCatalogEntry[] = [];
  const available: RegistryCatalogEntry[] = [];
  for (const { item, key, builtIn, visible } of rows) {
    if (selected !== "all" && selected !== key) continue;
    if (
      query &&
      !fold(nameOf(item.id)).includes(query) &&
      !fold(descriptionOf(item.id)).includes(query)
    )
      continue;
    // Management includes saved installs that are absent from discovery.
    if (item.installed) counts.installed++;
    if (!visible) {
      if (!item.installed) continue;
      if (!item.hidden) counts.all++;
      if (
        filter === "installed" ||
        (filter === "all" && (!item.hidden || browsing))
      )
        installed.push(item);
      continue;
    }
    const source = builtIn ? "built-in" : "linked";
    counts.all++;
    counts[source]++;
    if (!item.installed) counts.available++;
    if (
      filter === "all" ||
      filter === source ||
      filter === (item.installed ? "installed" : "available")
    ) {
      (item.installed ? installed : available).push(item);
    }
  }
  return {
    selected,
    browsing,
    counts,
    installed,
    available,
    options: (Object.keys(categories) as Category[]).filter((key) =>
      present.has(key)
    ),
    showSources:
      filter === "linked" ||
      filter === "built-in" ||
      rows.some(({ visible, builtIn }) => visible && !builtIn),
    picks: browsing
      ? picks.sort(
          (a, b) =>
            a.feature.rank - b.feature.rank ||
            a.item.id.localeCompare(b.item.id)
        )
      : [],
  };
}
