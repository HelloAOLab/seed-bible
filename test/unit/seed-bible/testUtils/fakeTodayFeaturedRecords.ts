import {
  createReadingPlan,
  type ReadingPlanStatus,
} from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import {
  TODAY_FEATURED_ADDRESS,
  TODAY_FEATURED_RECORD,
  type createTodayFeaturedManager,
  type TodayFeaturedEntry,
} from "@packages/seed-bible/seed-bible/managers/TodayFeaturedManager";

type FeaturedOs = Parameters<typeof createTodayFeaturedManager>[0];

export const PSALMS_LINK =
  "https://seedbible.org/en/playlist/ann.playlist_psalms/psalms-of-hope";
export const GOSPELS_LINK =
  "https://seedbible.org/en/reading-plan/ann.plan_gospels/the-gospels";

export function playlistRecord(id: string, changes: object = {}) {
  return {
    id,
    recordName: "ann",
    authorUserId: "ann",
    title: "Psalms of hope",
    description: "Seven psalms for a hard week.",
    heroImageUrl: "https://example.com/psalms.jpg",
    items: [],
    createdAtMs: 1,
    updatedAtMs: 1,
    ...changes,
  };
}

export function planRecord(id: string, status: ReadingPlanStatus = "complete") {
  return createReadingPlan("ann", "ann", id, 1, {
    title: "The Gospels",
    status,
  });
}

/** CasualOS records in memory: Ann's playlist and plan, and what's featured. */
export function fakeTodayFeaturedRecords(featured?: unknown[]) {
  const featuredKey = `${TODAY_FEATURED_RECORD}/${TODAY_FEATURED_ADDRESS}`;
  const data = new Map<string, unknown>([
    ["ann/playlist_psalms", playlistRecord("playlist_psalms")],
    ["ann/plan_gospels", planRecord("plan_gospels")],
  ]);
  if (featured) {
    data.set(featuredKey, { entries: featured });
  }
  const markers = new Map<string, unknown>();
  const getData = vi.fn(async (recordName: string, address: string) => {
    const key = `${recordName}/${address}`;
    return data.has(key)
      ? { success: true, data: data.get(key) }
      : { success: false, errorCode: "data_not_found", errorMessage: "" };
  });
  const recordData = vi.fn(
    async (
      recordName: string,
      address: string,
      value: unknown,
      options: { marker?: unknown }
    ) => {
      data.set(`${recordName}/${address}`, value);
      markers.set(`${recordName}/${address}`, options.marker);
      return { success: true } as { success: boolean; errorCode?: string };
    }
  );
  return {
    os: { getData, recordData } as unknown as FeaturedOs,
    getData,
    recordData,
    data,
    storedLocators: () =>
      (
        data.get(featuredKey) as { entries: TodayFeaturedEntry[] } | undefined
      )?.entries.map((entry) => entry.locator),
    storedMarker: () => markers.get(featuredKey),
    /** Another admin's change, made without this page knowing. */
    storeFeatured: (entries: unknown[]) => data.set(featuredKey, { entries }),
  };
}
