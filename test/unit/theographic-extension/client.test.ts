import type { Mock } from "vitest";
import {
  createTheographicClient,
  isTheographicNotFound,
} from "@packages/theographic-extension/ext_theographic/provider";
import { createBibleDataManager } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import { FreeUseBibleAPI } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import {
  DATASET_CACHE_TTL_MS,
  DATASET_DB_OPEN_TIMEOUT_MS,
  DATASET_NOT_FOUND_TTL_MS,
  createInMemoryDatasetStore,
  type OfflineDatasetStore,
} from "@packages/seed-bible/seed-bible/managers/OfflineDatasetStore";
import { createResponse } from "../seed-bible/managers/testUtils/mockBibleApiData";

const ENDPOINT = "https://bible.example/";
const CHAPTER_URL = "https://bible.example/api/d/theographic/GEN/1.json";
const DAY_MS = 24 * 60 * 60 * 1000;

let fetchMock: Mock;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  fetchMock = vi.fn(() => Promise.reject(new Error("No network in tests")));
  globalThis.fetch = fetchMock;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-01T00:00:00Z"));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Answers the URLs given; every other URL is a 404, like the real API. */
function serve(files: Record<string, unknown>) {
  fetchMock.mockImplementation((url: string) =>
    Promise.resolve(
      url in files
        ? createResponse(files[url])
        : createResponse(null, 404, "Not Found")
    )
  );
}

function goOffline() {
  fetchMock.mockImplementation(() =>
    Promise.reject(new TypeError("Failed to fetch"))
  );
}

function chapter(name: string) {
  return {
    chapter: {
      number: 1,
      people: [{ id: name, name, apiLink: "", verses: [1] }],
      places: [],
      events: [],
    },
  };
}

/**
 * The extension as one page load sees it: a fresh app data manager, so
 * nothing is remembered in memory from an earlier "visit", over `store`.
 */
function visit(store: OfflineDatasetStore | null) {
  return createTheographicClient(
    createBibleDataManager(new FreeUseBibleAPI(ENDPOINT), {
      datasetStore: store,
    })
  );
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

describe("createTheographicClient", () => {
  it("reads a chapter from the app's configured endpoint", async () => {
    serve({ [CHAPTER_URL]: chapter("Adam") });

    await expect(visit(null).getChapter("GEN", 1)).resolves.toEqual(
      chapter("Adam")
    );
    expect(fetchMock.mock.calls[0]?.[0]).toBe(CHAPTER_URL);
  });

  it("encodes the book and chapter", async () => {
    serve({});

    await rejection(visit(null).getChapter("1 John", "1:2"));

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://bible.example/api/d/theographic/1%20John/1%3A2.json"
    );
  });

  it("resolves an entity's apiLink against the endpoint", async () => {
    const person = { person: { id: "aaron_1", name: "Aaron" } };
    serve({
      "https://bible.example/api/d/theographic/people/aaron_1.json": person,
    });

    await expect(
      visit(null).getEntity("/api/d/theographic/people/aaron_1.json")
    ).resolves.toEqual(person);
  });

  it("fetches another site's file as given", async () => {
    const url = "https://raw.githubusercontent.com/o/r/main/Erech.geojson";
    serve({ [url]: { type: "Feature" } });

    await expect(visit(null).getResource(url)).resolves.toEqual({
      type: "Feature",
    });
  });

  it("reports a 404 as 'not found', which the provider treats as 'nothing here'", async () => {
    serve({});

    const error = await rejection(visit(null).getChapter("PRO", 27));

    expect(isTheographicNotFound(error)).toBe(true);
  });

  it("doesn't report a server error as 'not found'", async () => {
    fetchMock.mockResolvedValue(createResponse(null, 500, "Server Error"));

    const error = await rejection(visit(null).getChapter("GEN", 1));

    expect(isTheographicNotFound(error)).toBe(false);
  });

  it("shares one request between simultaneous callers", async () => {
    serve({ [CHAPTER_URL]: chapter("Adam") });
    const client = visit(createInMemoryDatasetStore());

    const [a, b] = await Promise.all([
      client.getChapter("GEN", 1),
      client.getChapter("GEN", 1),
    ]);

    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves entities and other sites' files to the device, not memory", async () => {
    const entity = "/api/d/theographic/people/aaron_1.json";
    const geojson = "https://maps.example/Erech.geojson";
    serve({
      [`${ENDPOINT}api/d/theographic/people/aaron_1.json`]: { id: "aaron_1" },
      [geojson]: { type: "FeatureCollection" },
    });
    const api = new FreeUseBibleAPI(ENDPOINT);
    const client = createTheographicClient(
      createBibleDataManager(api, {
        datasetStore: createInMemoryDatasetStore(),
      })
    );

    await client.getEntity(entity);
    await client.getResource(geojson);

    expect(api.snapshotResponseCache()).toEqual({});
  });

  describe("kept on the device", () => {
    it("serves a later visit without the network while the copy is fresh", async () => {
      serve({ [CHAPTER_URL]: chapter("Adam") });
      const store = createInMemoryDatasetStore();
      await visit(store).getChapter("GEN", 1);
      goOffline();
      fetchMock.mockClear();

      await expect(visit(store).getChapter("GEN", 1)).resolves.toEqual(
        chapter("Adam")
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("keeps entities and other sites' files too", async () => {
      const entity = "/api/d/theographic/people/aaron_1.json";
      const geojson =
        "https://raw.githubusercontent.com/o/r/main/Erech.geojson";
      serve({
        [`https://bible.example${entity}`]: { person: { id: "aaron_1" } },
        [geojson]: { type: "Feature" },
      });
      const store = createInMemoryDatasetStore();
      await visit(store).getEntity(entity);
      await visit(store).getResource(geojson);
      goOffline();

      await expect(visit(store).getEntity(entity)).resolves.toEqual({
        person: { id: "aaron_1" },
      });
      await expect(visit(store).getResource(geojson)).resolves.toEqual({
        type: "Feature",
      });
    });

    it("fetches a chapter again once the saved copy is past 30 days", async () => {
      serve({ [CHAPTER_URL]: chapter("Adam") });
      const store = createInMemoryDatasetStore();
      await visit(store).getChapter("GEN", 1);

      vi.setSystemTime(Date.now() + DATASET_CACHE_TTL_MS + DAY_MS);
      serve({ [CHAPTER_URL]: chapter("Corrected") });

      await expect(visit(store).getChapter("GEN", 1)).resolves.toEqual(
        chapter("Corrected")
      );
    });

    it("shows an out-of-date chapter instead of an error when offline", async () => {
      serve({ [CHAPTER_URL]: chapter("Adam") });
      const store = createInMemoryDatasetStore();
      await visit(store).getChapter("GEN", 1);

      vi.setSystemTime(Date.now() + DATASET_CACHE_TTL_MS + DAY_MS);
      goOffline();

      await expect(visit(store).getChapter("GEN", 1)).resolves.toEqual(
        chapter("Adam")
      );
    });

    it("remembers a missing chapter for a day, then asks again", async () => {
      serve({});
      const store = createInMemoryDatasetStore();
      await rejection(visit(store).getChapter("GEN", 1));
      fetchMock.mockClear();

      const remembered = await rejection(visit(store).getChapter("GEN", 1));
      expect(isTheographicNotFound(remembered)).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();

      vi.setSystemTime(Date.now() + DATASET_NOT_FOUND_TTL_MS + 1000);
      serve({ [CHAPTER_URL]: chapter("Added") });

      await expect(visit(store).getChapter("GEN", 1)).resolves.toEqual(
        chapter("Added")
      );
    });

    it("doesn't remember a server error, so the next read tries again", async () => {
      fetchMock.mockResolvedValueOnce(createResponse(null, 500, "Error"));
      const store = createInMemoryDatasetStore();
      await rejection(visit(store).getChapter("GEN", 1));
      serve({ [CHAPTER_URL]: chapter("Adam") });

      await expect(visit(store).getChapter("GEN", 1)).resolves.toEqual(
        chapter("Adam")
      );
    });

    it("uses the network, without hanging, when the database never opens", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      // An open request whose success or error never fires, as some iOS
      // Safari versions leave it.
      vi.stubGlobal("indexedDB", { open: () => ({}) });
      serve({ [CHAPTER_URL]: chapter("Adam") });
      const client = createTheographicClient(
        createBibleDataManager(new FreeUseBibleAPI(ENDPOINT))
      );

      const read = client.getChapter("GEN", 1);
      await vi.advanceTimersByTimeAsync(DATASET_DB_OPEN_TIMEOUT_MS);

      await expect(read).resolves.toEqual(chapter("Adam"));
    });
  });
});
