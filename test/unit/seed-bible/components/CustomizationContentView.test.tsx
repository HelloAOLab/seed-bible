import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { CustomizationContentView } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationContentView";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { contentChapterAddress } from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import type { ChatProvider } from "@packages/seed-bible/seed-bible/managers/ChatsManager";
import {
  CONTENT_ITEM_MARKER,
  CONTENT_PLAYLIST_DRAFT_MARKER,
  PUBLIC_PLAYLIST_MARKER,
  contentItemAddress,
  type ContentItem,
} from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import type { ContentImportService } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";
import type {
  ContentFeed,
  FeedLookup,
  ImportProgress,
  SiteImport,
} from "@packages/seed-bible/seed-bible/managers/customContent/importApi";
import {
  BRANDING_ANNOTATION_MARKER,
  getAnnotationMarker,
  type Annotation,
} from "@packages/seed-bible/seed-bible/managers/annotationSchema";
import { contentFeatures } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/contentFeatures";
import { ContentLibraryError } from "@packages/seed-bible/seed-bible/managers/customContent/publish";
import {
  createApp,
  fakeRecordsServer,
  OWNER,
  waitForCondition,
  type FakeRecordsServer,
} from "../managers/testUtils/customContentApp";

/**
 * The import service's feed calls, in memory: one feed can be looked up
 * (`lookup`), and added feeds are kept in `feeds`.
 */
function stubFeedService(
  lookup: FeedLookup = {
    url: "https://church.example/feed.xml",
    title: "Grace Sermons",
    entries: [],
  }
) {
  const feeds: ContentFeed[] = [];
  const find = (id: string) => {
    const feed = feeds.find((f) => f.id === id);
    if (!feed) {
      throw new ContentLibraryError("feed_not_found", "No such feed.");
    }
    return feed;
  };
  return {
    // Not used by the editor; there so the stub is a whole ContentImportService.
    registerSample: vi.fn(),
    forgetSample: vi.fn(),
    startSampleClaim: vi.fn(),
    completeSampleClaim: vi.fn(),
    createShowcase: vi.fn(),
    updateShowcase: vi.fn(),
    getStudioShowcase: vi.fn(),
    getShowcase: vi.fn(),
    removeShowcase: vi.fn(),
    feeds,
    lookUpFeed: vi.fn(async (_key: string, url: string) => {
      if (url !== lookup.url) {
        throw new ContentLibraryError("not_a_feed", "Not a feed.");
      }
      return lookup;
    }),
    listFeeds: vi.fn(async () => feeds.map((feed) => ({ ...feed }))),
    addFeed: vi.fn(
      async (
        _key: string,
        request: Parameters<ContentImportService["addFeed"]>[1]
      ) => {
        const feed: ContentFeed = {
          id: `feed_${feeds.length + 1}`,
          contentRecordName: request.contentRecordName,
          url: request.url,
          title: lookup.title,
          autoPublish: request.autoPublish,
          categoryId: request.categoryId ?? null,
          status: "active",
          mine: true,
          createdAt: 1,
          lastCheckedAt: null,
          nextCheckAt: 2,
          lastError: null,
          lastImport: null,
          importing: false,
        };
        feeds.push(feed);
        return { ...feed };
      }
    ),
    updateFeed: vi.fn(
      async (
        _key: string,
        id: string,
        settings: Parameters<ContentImportService["updateFeed"]>[2]
      ) => {
        const feed = find(id);
        feed.autoPublish = settings.autoPublish;
        feed.categoryId = settings.categoryId ?? null;
        feed.audience = settings.audience;
        return { ...feed };
      }
    ),
    checkFeed: vi.fn(async (_key: string, id: string) => ({ ...find(id) })),
    removeFeed: vi.fn(async (_key: string, id: string) => {
      feeds.splice(feeds.indexOf(find(id)), 1);
    }),
    updateFeedSession: vi.fn(async () => undefined),
    getStudioImporter: vi.fn(async () => ({
      status: "none" as const,
      userId: null,
    })),
    restoreStudioImporter: vi.fn(async () => ({
      status: "active" as const,
      userId: "service-1",
    })),
  };
}

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  render(null, container);
  container.remove();
  vi.restoreAllMocks();
});

/** The owner, signed in, with a Custom Branding open in the editor. */
async function renderEditor(
  server: FakeRecordsServer,
  options: {
    importService?: ContentImportService;
    chatProviders?: ChatProvider[];
    /** Seed Bible's translations, as the reader's catalog lists them. */
    translations?: Translation[];
  } = {}
) {
  const app = createApp(server, {
    userId: OWNER,
    importService: options.importService,
    importPollMs: 5,
    chatProviders: options.chatProviders,
  });
  app.os.sessionKey.value = "vSK1.owner-session";
  const created = await app.customizations.create();
  app.customizations.startEditing(created.id);
  const toast = vi.fn();
  const createLibraryPlaylist = vi.fn();
  const createLibraryReadingPlan = vi.fn();
  const createLibraryAnnotation = vi.fn();
  const editLibraryAnnotation = vi.fn();
  const deleteLibraryAnnotation = vi.fn(async () => {});
  const state = {
    customizations: app.customizations,
    customContent: app.customContent,
    app: { toast, selectedTab: signal(null) },
    createLibraryPlaylist,
    createLibraryReadingPlan,
    createLibraryAnnotation,
    editLibraryAnnotation,
    deleteLibraryAnnotation,
    bibleData: { availableTranslations: signal(options.translations ?? []) },
  } as unknown as SeedBibleState;
  await act(() => {
    render(<CustomizationContentView state={state} />, container);
  });
  return {
    ...app,
    toast,
    createLibraryPlaylist,
    createLibraryReadingPlan,
    createLibraryAnnotation,
    editLibraryAnnotation,
    deleteLibraryAnnotation,
  };
}

/** A button's visible label, without its icon's ligature name ("add"). */
function label(element: HTMLElement): string {
  const copy = element.cloneNode(true) as HTMLElement;
  copy
    .querySelectorAll(".material-symbols-outlined")
    .forEach((icon) => icon.remove());
  return copy.textContent?.trim() ?? "";
}

function button(name: string): HTMLButtonElement {
  const match = [...container.querySelectorAll("button")].find(
    (b) => label(b) === name
  );
  if (!match) {
    throw new Error(`No "${name}" button`);
  }
  return match;
}

async function click(target: HTMLElement) {
  await act(() => {
    target.click();
  });
}

async function type(label: string, value: string) {
  const labelElement = [...container.querySelectorAll("label")].find(
    (l) => l.textContent?.trim() === label
  );
  const input = container.querySelector<HTMLInputElement>(
    `#${labelElement?.htmlFor}`
  );
  if (!input) {
    throw new Error(`No field labelled "${label}"`);
  }
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Opens "Add content" and picks one of its choices, by its title. */
async function addContent(choice: string) {
  await click(button("Add content"));
  const option = [
    ...container.querySelectorAll<HTMLButtonElement>(".sb-ccl-add-option"),
  ].find(
    (b) => b.querySelector(".sb-ccl-add-option-title")?.textContent === choice
  );
  if (!option) {
    throw new Error(`No "${choice}" choice in Add content`);
  }
  await click(option);
}

async function createLibrary() {
  await click(button("Create content library"));
  await waitForCondition(() => container.textContent!.includes("Add content"));
}

describe("CustomizationContentView", () => {
  it("creates a library, then publishes an item to the chapters it covers", async () => {
    const server = fakeRecordsServer();
    const { customContent } = await renderEditor(server);

    await createLibrary();
    await addContent("Add links");
    await type("Link", "https://gracecommunity.org/sermons/the-good-shepherd");
    await type("Title", "The Good Shepherd");
    await type("Passages it covers", "John 10:1-18; Psalm 23");

    expect(container.textContent).toContain(
      "Shows on: John 10:1-18; Psalms 23"
    );
    await click(button("Publish"));
    await waitForCondition(() => container.textContent!.includes("Published"));

    expect(container.textContent).toContain("The Good Shepherd");
    const record = server.records.get(customContent.recordName.value!)!;
    expect(record.has(contentChapterAddress("JHN", 10))).toBe(true);
    expect(record.has(contentChapterAddress("PSA", 23))).toBe(true);
  });

  it("won't publish a passage it doesn't recognize, and says which one", async () => {
    const server = fakeRecordsServer();
    await renderEditor(server);

    await createLibrary();
    await addContent("Add links");
    await type("Link", "https://gracecommunity.org/sermons/x");
    await type("Title", "A sermon");
    await type("Passages it covers", "John 99");

    expect(container.textContent).toContain(
      "Not a passage we recognize: John 99"
    );
    expect(button("Publish").disabled).toBe(true);
    expect(button("Save draft").disabled).toBe(true);
  });

  it("flags an unrecognized passage on its box, tied to the hint and the explanation", async () => {
    const server = fakeRecordsServer();
    await renderEditor(server);
    await createLibrary();
    await addContent("Add links");

    const box = () =>
      container.querySelector<HTMLInputElement>("#sb-ccl-verses")!;
    const described = () =>
      box()
        .getAttribute("aria-describedby")!
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" | ");

    await type("Passages it covers", "John 3");
    expect(box().getAttribute("aria-invalid")).toBeNull();

    await type("Passages it covers", "John 99");
    expect(box().getAttribute("aria-invalid")).toBe("true");
    expect(described()).toContain("Separate passages with a semicolon");
    expect(described()).toContain("Not a passage we recognize: John 99");
  });

  it("names the item form's boxes and its category dropdown by their labels", async () => {
    const server = fakeRecordsServer();
    await renderEditor(server);
    await createLibrary();
    await addContent("Add links");

    const named = (id: string) =>
      container.querySelector<
        HTMLElement & { labels: NodeListOf<HTMLLabelElement> }
      >(`#${id}`)!;
    expect(named("sb-ccl-url").labels[0]!.textContent).toBe("Link");
    expect(named("sb-ccl-title").labels[0]!.textContent).toBe("Title");
    expect(named("sb-ccl-description").tagName).toBe("TEXTAREA");
    expect(named("sb-ccl-category").tagName).toBe("SELECT");
    expect(named("sb-ccl-category").labels[0]!.textContent).toBe("Category");
  });

  it("saves an item's language and who sees it, and shows them in the list", async () => {
    const server = fakeRecordsServer();
    const { customContent } = await renderEditor(server);
    const choose = async (id: string, value: string) => {
      const select = container.querySelector<HTMLSelectElement>(`#${id}`)!;
      await act(() => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };

    await createLibrary();
    await addContent("Add links");
    await type("Link", "https://gracecommunity.org/sermons/el-buen-pastor");
    await type("Title", "El Buen Pastor");
    await type("Passages it covers", "John 10");
    expect(container.textContent).toContain(
      "With no language set, everyone reading its passages sees it."
    );
    await choose("sb-ccl-language", "es");
    expect(container.textContent).toContain(
      "Shown only to readers whose app or Bible is in Español."
    );
    await choose("sb-ccl-filter", "always");
    await click(button("Publish"));
    await waitForCondition(() => container.textContent!.includes("Published"));

    const [item] = customContent.items.value;
    expect(item?.metadata).toEqual({ language: "es" });
    expect(item?.filter).toBe("always");
    expect(container.textContent).toContain("Español · always shown");

    await click(button("Edit"));
    expect(
      container.querySelector<HTMLSelectElement>("#sb-ccl-language")!.value
    ).toBe("es");
    expect(
      container.querySelector<HTMLSelectElement>("#sb-ccl-filter")!.value
    ).toBe("always");
  });

  it("shows an item to one translation's readers once the translation is picked", async () => {
    const server = fakeRecordsServer();
    const { customContent } = await renderEditor(server, {
      translations: [
        {
          id: "BSB",
          shortName: "BSB",
          name: "Berean Standard Bible",
          englishName: "Berean Standard Bible",
          language: "eng",
          languageName: "English",
          numberOfBooks: 66,
        },
        {
          id: "spa_rvg",
          shortName: "RVG",
          name: "Reina Valera Gómez",
          englishName: "Reina Valera Gomez",
          language: "spa",
          languageName: "Español",
          numberOfBooks: 66,
        },
      ] as Translation[],
    });
    const choose = async (id: string, value: string) => {
      const select = container.querySelector<HTMLSelectElement>(`#${id}`)!;
      await act(() => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };

    await createLibrary();
    await addContent("Add links");
    await type("Link", "https://gracecommunity.org/sermons/el-buen-pastor");
    await type("Title", "El Buen Pastor");
    await type("Passages it covers", "John 10");
    await choose("sb-ccl-filter", "translation");
    expect(container.textContent).toContain("Pick the translation it's for.");
    expect(button("Save draft").disabled).toBe(true);

    await click(
      [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
        b.textContent?.includes("Pick one")
      )!
    );
    await click(
      [
        ...document.querySelectorAll<HTMLElement>(
          ".sb-translation-list-language"
        ),
      ].find((header) => header.textContent?.includes("Español"))!
    );
    await click(
      [...document.querySelectorAll<HTMLElement>(".translation-option")].find(
        (row) => row.textContent?.includes("RVG")
      )!
    );
    expect(container.textContent).toContain(
      "Shown only to readers of the Reina Valera Gomez, whatever their language."
    );
    // The language comes from the translation when none was set.
    expect(
      container.querySelector<HTMLSelectElement>("#sb-ccl-language")!.value
    ).toBe("es");

    await click(button("Publish"));
    await waitForCondition(() => container.textContent!.includes("Published"));
    const [item] = customContent.items.value;
    expect(item?.filter).toBe("translation");
    expect(item?.metadata).toEqual({ language: "es", translation: "spa_rvg" });
    expect(container.textContent).toContain("RVG only");
  });

  it("warns when an item's translation isn't one Seed Bible offers", async () => {
    const server = fakeRecordsServer();
    const { customContent } = await renderEditor(server, {
      translations: [
        { id: "BSB", shortName: "BSB", language: "eng" },
      ] as Translation[],
    });
    await createLibrary();
    const saved = await customContent.saveItem(
      {
        url: "https://gracecommunity.org/sermons/a",
        title: "Old sermon",
        description: "",
        categoryIds: [],
        references: [],
        translation: "NIV",
        filter: "translation",
      },
      { publish: false }
    );
    expect(saved.metadata?.translation).toBe("NIV");
    await waitForCondition(() => container.textContent!.includes("Old sermon"));

    await click(button("Edit"));
    expect(container.textContent).toContain(
      "Seed Bible doesn't offer NIV, so no one would see this."
    );
  });

  it("names the new-category box by a label that's hidden on screen", async () => {
    const server = fakeRecordsServer();
    await renderEditor(server);
    await createLibrary();

    const box = container.querySelector<HTMLInputElement>(
      "#sb-ccl-new-category"
    )!;
    const label = box.labels![0]!;
    expect(label.textContent).toBe("New category");
    expect(label.classList.contains("sb-visually-hidden")).toBe(true);
  });

  it("keeps an item without passages as a draft that can't be published yet", async () => {
    const server = fakeRecordsServer();
    const { customContent } = await renderEditor(server);

    await createLibrary();
    await addContent("Add links");
    await type("Link", "https://gracecommunity.org/sermons/x");
    await type("Title", "Notes for later");
    expect(button("Publish").disabled).toBe(true);
    await click(button("Save draft"));
    await waitForCondition(() => container.textContent!.includes("Draft"));

    expect(button("Publish").disabled).toBe(true);
    expect(customContent.chapterIndex.value?.chapters).toEqual({});
  });

  it("explains a plan limit instead of creating the library", async () => {
    const server = fakeRecordsServer();
    const { customizations } = await renderEditor(server);
    server.failNextCreate.code = "subscription_limit_reached";

    await click(button("Create content library"));
    await waitForCondition(() =>
      container.textContent!.includes("Your plan doesn't allow another record")
    );
    expect(
      customizations.editingCustomization.value?.contentRecordName
    ).toBeUndefined();
  });

  it("lets items be published one after another without waiting", async () => {
    const server = fakeRecordsServer();
    const { customContent } = await renderEditor(server);
    await createLibrary();
    for (const title of ["First", "Second"]) {
      await act(async () => {
        await customContent.saveItem({
          url: `https://example.org/${title}`,
          title,
          description: "",
          categoryIds: [],
          references: [
            { book: "JHN", chapter: 10, source: "owner", confidence: 1 },
          ],
        });
      });
    }
    // Discover's chapters take a while to update.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.hooks.beforeWrite = async (address) => {
      if (address.startsWith("ch.")) {
        await held;
      }
    };
    const publishButton = (title: string) =>
      [
        ...container.querySelectorAll<HTMLButtonElement>(".sb-ccl-item button"),
      ].find(
        (b) =>
          b.closest(".sb-ccl-item")!.textContent!.includes(title) &&
          label(b) === "Publish"
      )!;

    await click(publishButton("First"));
    await waitForCondition(() =>
      container.textContent!.includes("Updating Discover")
    );
    // The first is still being added to Discover; the next can go anyway.
    expect(publishButton("Second").disabled).toBe(false);
    await click(publishButton("Second"));
    expect(customContent.items.value.map((item) => item.status)).toEqual([
      "published",
      "published",
    ]);

    release();
    await waitForCondition(() => !customContent.isPublishing.value);
    const record = server.records.get(customContent.recordName.value!)!;
    expect(
      (
        record.get(contentChapterAddress("JHN", 10))?.data as {
          entries: unknown[];
        }
      ).entries
    ).toHaveLength(2);
  });

  describe("playlists and reading plans", () => {
    it("starts a new playlist or reading plan from Add content", async () => {
      const server = fakeRecordsServer();
      const { createLibraryPlaylist, createLibraryReadingPlan } =
        await renderEditor(server);
      await createLibrary();

      await addContent("New playlist");
      expect(createLibraryPlaylist).toHaveBeenCalledTimes(1);
      await click(
        container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!
      );
      await addContent("New reading plan");
      expect(createLibraryReadingPlan).toHaveBeenCalledTimes(1);
    });

    it("starts a note for the Custom Branding from Add content", async () => {
      const server = fakeRecordsServer();
      const { createLibraryAnnotation } = await renderEditor(server);
      await createLibrary();

      await addContent("New note");

      expect(createLibraryAnnotation).toHaveBeenCalledTimes(1);
    });

    it("goes back from each Add content page to the one before", async () => {
      const server = fakeRecordsServer();
      await renderEditor(server);
      await createLibrary();

      await addContent("Add links");
      await click(button("Cancel"));
      expect(container.textContent).toContain("Add links");
      expect(container.textContent).toContain("New reading plan");
      await click(
        container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!
      );
      expect(container.querySelector(".sb-ccl-add-option")).toBeNull();
      expect(container.textContent).toContain(
        "Nothing here yet. Use Add content"
      );
    });

    it("cancels an item opened from the library back to the library, after adding one", async () => {
      const server = fakeRecordsServer();
      await renderEditor(server);
      await createLibrary();
      await addContent("Add links");
      await type(
        "Link",
        "https://gracecommunity.org/sermons/the-good-shepherd"
      );
      await type("Title", "The Good Shepherd");
      await type("Passages it covers", "John 10:1-18");
      await click(button("Publish"));
      await waitForCondition(() =>
        container.textContent!.includes("Published")
      );

      await click(button("The Good Shepherd"));
      await click(button("Cancel"));

      expect(container.querySelector(".sb-ccl-add-option")).toBeNull();
      expect(container.textContent).toContain("The Good Shepherd");
    });

    it("lists a draft playlist and publishes it from the list", async () => {
      const server = fakeRecordsServer();
      const { customContent, os } = await renderEditor(server);
      await createLibrary();
      const library = customContent.recordName.value!;
      await os.recordData(
        library,
        "playlist_easter",
        {
          id: "playlist_easter",
          recordName: library,
          authorUserId: OWNER,
          title: "Holy Week",
          description: null,
          items: [],
          draft: true,
          createdAtMs: 1,
          updatedAtMs: 1,
        },
        { marker: CONTENT_PLAYLIST_DRAFT_MARKER }
      );
      await act(() => customContent.reloadCollections());

      const row = () =>
        [...container.querySelectorAll("li")].find((li) =>
          li.textContent!.includes("Holy Week")
        )!;
      expect(row().textContent).toContain("Draft");
      await click(button("Publish"));
      await waitForCondition(() => row().textContent!.includes("Share"));

      expect(row().textContent).toContain("Published");
      expect(
        server.records.get(library)!.get("playlist_easter")!.markers
      ).toEqual(["publicRead:playlists"]);
    });

    it("shows a published playlist in Discover beside the passages it reads", async () => {
      const server = fakeRecordsServer();
      const { customContent, os } = await renderEditor(server);
      await createLibrary();
      const library = customContent.recordName.value!;
      await os.recordData(
        library,
        "playlist_shepherd",
        {
          id: "playlist_shepherd",
          recordName: library,
          authorUserId: OWNER,
          title: "The Good Shepherd",
          description: null,
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "JHN", chapter: 10, verse: 1, endVerse: 18 },
            },
          ],
          createdAtMs: 1,
          updatedAtMs: 1,
        },
        { marker: PUBLIC_PLAYLIST_MARKER }
      );
      await act(() => customContent.reloadCollections());

      await click(button("Show it in Discover beside passages"));
      await click(button("Use the passages it reads"));
      expect(container.textContent).toContain("Shows on: John 10:1-18");
      await click(button("Save"));
      await waitForCondition(() =>
        container.textContent!.includes("In Discover beside John 10:1-18")
      );

      const chapter = server.records
        .get(library)!
        .get(contentChapterAddress("JHN", 10))!.data as {
        entries: { title: string; collection?: unknown }[];
      };
      expect(chapter.entries).toEqual([
        expect.objectContaining({
          title: "The Good Shepherd",
          collection: {
            kind: "playlist",
            locator: `${library}.playlist_shepherd`,
          },
        }),
      ]);
    });

    it("won't save a passage it doesn't recognize for Discover", async () => {
      const server = fakeRecordsServer();
      const { customContent, os } = await renderEditor(server);
      await createLibrary();
      const library = customContent.recordName.value!;
      await os.recordData(
        library,
        "playlist_x",
        {
          id: "playlist_x",
          recordName: library,
          authorUserId: OWNER,
          title: "Holy Week",
          description: null,
          items: [],
          draft: true,
          createdAtMs: 1,
          updatedAtMs: 1,
        },
        { marker: CONTENT_PLAYLIST_DRAFT_MARKER }
      );
      await act(() => customContent.reloadCollections());

      await click(button("Show it in Discover beside passages"));
      await type("Passages to show it beside in Discover", "John 99");
      expect(container.textContent).toContain(
        "Not a passage we recognize: John 99"
      );
      expect(button("Save").disabled).toBe(true);

      await type("Passages to show it beside in Discover", "Psalm 23");
      expect(container.textContent).toContain(
        "Shows on Psalms 23 once it's published."
      );
    });
  });

  describe("items table", () => {
    async function saveItem(
      customContent: Awaited<ReturnType<typeof renderEditor>>["customContent"],
      title: string,
      categoryIds: string[] = []
    ) {
      let saved: ContentItem | undefined;
      await act(async () => {
        saved = await customContent.saveItem(
          {
            url: `https://example.org/${title}`,
            title,
            description: "",
            categoryIds,
            references: [
              { book: "JHN", chapter: 10, source: "owner", confidence: 1 },
            ],
          },
          { publish: true }
        );
      });
      return saved!;
    }

    const titles = () =>
      [...container.querySelectorAll(".sb-ccl-item .sb-ccl-item-title")].map(
        (cell) => cell.textContent
      );

    it("lists the newest first, and sorts by title when asked, either way", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      for (const title of ["banana", "Apple", "cherry"]) {
        await saveItem(customContent, title);
      }
      expect(titles()).toEqual(["cherry", "Apple", "banana"]);

      await click(button("Title"));
      expect(titles()).toEqual(["Apple", "banana", "cherry"]);
      expect(button("Title").closest("th")!.getAttribute("aria-sort")).toBe(
        "ascending"
      );

      await click(button("Title"));
      expect(titles()).toEqual(["cherry", "banana", "Apple"]);
      expect(button("Title").closest("th")!.getAttribute("aria-sort")).toBe(
        "descending"
      );
    });

    it("puts items that need the owner first when sorted by status", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await saveItem(customContent, "Published one");
      await act(async () => {
        await customContent.saveItem({
          url: "https://example.org/draft",
          title: "Draft one",
          description: "",
          categoryIds: [],
          references: [],
        });
      });
      expect(titles()).toEqual(["Draft one", "Published one"]);

      await click(button("Status"));
      expect(titles()).toEqual(["Draft one", "Published one"]);
      await click(button("Status"));
      expect(titles()).toEqual(["Published one", "Draft one"]);
    });

    it("files an item under a category from its row, and keeps it published", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      let sermons!: { id: string };
      let videos!: { id: string };
      await act(async () => {
        sermons = await customContent.addCategory("Sermons");
        videos = await customContent.addCategory("Videos");
      });
      const item = await saveItem(customContent, "Good Shepherd", [
        sermons.id,
        videos.id,
      ]);
      const picker = () =>
        container.querySelector<HTMLSelectElement>(
          'select[aria-label="Category for Good Shepherd"]'
        )!;
      const choose = async (value: string) => {
        await act(() => {
          picker().value = value;
          picker().dispatchEvent(new Event("change", { bubbles: true }));
        });
      };
      const stored = () =>
        server.records
          .get(customContent.recordName.value!)!
          .get(contentItemAddress(item.id))!.data as ContentItem;

      expect(picker().value).toBe(sermons.id);

      // The chosen one becomes the main category; the other stays on.
      await choose(videos.id);
      await waitForCondition(() => stored().categoryIds[0] === videos.id);
      expect(stored().categoryIds).toEqual([videos.id, sermons.id]);
      expect(stored().status).toBe("published");
      expect(picker().value).toBe(videos.id);

      await choose("");
      await waitForCondition(() => stored().categoryIds.length === 0);
      expect(stored().status).toBe("published");
      expect(picker().value).toBe("");
    });

    describe("on a narrow screen", () => {
      /** Opens an item's ⋯ menu, which sits outside the page. */
      async function openMenu(title: string) {
        const trigger = container.querySelector<HTMLButtonElement>(
          `button[aria-label="More for ${title}"]`
        );
        if (!trigger) {
          throw new Error(`No menu for "${title}"`);
        }
        await click(trigger);
        return document.body.querySelector<HTMLElement>('[role="menu"]')!;
      }

      function menuItem(menu: HTMLElement, name: string): HTMLButtonElement {
        const match = [
          ...menu.querySelectorAll<HTMLButtonElement>("button"),
        ].find((b) => label(b) === name);
        if (!match) {
          throw new Error(`No "${name}" in the menu`);
        }
        return match;
      }

      const summary = (title: string) =>
        [...container.querySelectorAll(".sb-ccl-item")]
          .find(
            (row) =>
              row.querySelector(".sb-ccl-item-title")!.textContent === title
          )!
          .querySelector(".sb-ccl-item-summary")!.textContent;

      it("sums each row up on one line: category, passages and date", async () => {
        const server = fakeRecordsServer();
        const { customContent } = await renderEditor(server);
        await createLibrary();
        let sermons!: { id: string };
        await act(async () => {
          sermons = await customContent.addCategory("Sermons");
          await customContent.saveItem({
            url: "https://example.org/shepherd",
            title: "Good Shepherd",
            description: "",
            categoryIds: [sermons.id],
            references: [
              { book: "JHN", chapter: 10, source: "owner", confidence: 1 },
              { book: "PSA", chapter: 23, source: "owner", confidence: 1 },
              { book: "EZK", chapter: 34, source: "owner", confidence: 1 },
            ],
          });
          await customContent.saveItem({
            url: "https://example.org/romans",
            title: "Reading Romans",
            description: "",
            categoryIds: [],
            references: [],
          });
        });

        expect(summary("Good Shepherd")).toMatch(/^Sermons · John 10 \+2 · /);
        expect(summary("Reading Romans")).toMatch(
          /^Other · No passages yet · /
        );
        expect(
          [...container.querySelectorAll(".sb-ccl-item-missing")].map(
            (part) => part.textContent
          )
        ).toEqual(["No passages yet"]);
      });

      it("opens an item for editing from its title", async () => {
        const server = fakeRecordsServer();
        const { customContent } = await renderEditor(server);
        await createLibrary();
        await saveItem(customContent, "Good Shepherd");

        await click(button("Good Shepherd"));

        expect(
          container.querySelector<HTMLInputElement>("#sb-ccl-title")!.value
        ).toBe("Good Shepherd");
      });

      it("unpublishes and files an item from its ⋯ menu", async () => {
        const server = fakeRecordsServer();
        const { customContent } = await renderEditor(server);
        await createLibrary();
        let sermons!: { id: string };
        await act(async () => {
          sermons = await customContent.addCategory("Sermons");
        });
        const item = await saveItem(customContent, "Good Shepherd");
        const current = () =>
          customContent.items.value.find((i) => i.id === item.id)!;

        let menu = await openMenu("Good Shepherd");
        const radios = [...menu.querySelectorAll('[role="menuitemradio"]')];
        expect(
          radios.map((r) => [
            label(r as HTMLElement),
            r.getAttribute("aria-checked"),
          ])
        ).toEqual([
          ["Sermons", "false"],
          ["Other", "true"],
        ]);
        await click(menuItem(menu, "Sermons"));
        await waitForCondition(() => current().categoryIds[0] === sermons.id);
        expect(document.body.querySelector('[role="menu"]')).toBeNull();
        expect(summary("Good Shepherd")).toMatch(/^Sermons · /);

        menu = await openMenu("Good Shepherd");
        await click(menuItem(menu, "Unpublish"));
        await waitForCondition(() => current().status !== "published");
      });

      it("won't publish an item without passages from its menu", async () => {
        const server = fakeRecordsServer();
        const { customContent } = await renderEditor(server);
        await createLibrary();
        await act(async () => {
          await customContent.saveItem({
            url: "https://example.org/romans",
            title: "Reading Romans",
            description: "",
            categoryIds: [],
            references: [],
          });
        });

        const menu = await openMenu("Reading Romans");

        expect(menuItem(menu, "Publish").disabled).toBe(true);
      });

      it("asks before deleting from the menu, and can be talked out of it", async () => {
        const server = fakeRecordsServer();
        const { customContent } = await renderEditor(server);
        await createLibrary();
        await saveItem(customContent, "Good Shepherd");

        await click(menuItem(await openMenu("Good Shepherd"), "Delete"));
        expect(customContent.items.value).toHaveLength(1);
        expect(
          container.querySelector(".sb-ccl-item-confirming")
        ).not.toBeNull();

        await click(button("Cancel"));
        expect(container.querySelector(".sb-ccl-item-confirming")).toBeNull();

        await click(menuItem(await openMenu("Good Shepherd"), "Delete"));
        await click(button("Confirm delete"));
        await waitForCondition(() => customContent.items.value.length === 0);
      });
    });

    /** Puts items in the library's record as an import would, and reopens it. */
    async function plant(
      server: FakeRecordsServer,
      customContent: Awaited<ReturnType<typeof renderEditor>>["customContent"],
      planted: ContentItem[]
    ) {
      const recordName = customContent.recordName.value!;
      for (const item of planted) {
        server.records.get(recordName)!.set(contentItemAddress(item.id), {
          data: item,
          markers: [CONTENT_ITEM_MARKER],
        });
      }
      await act(() => customContent.openLibrary(recordName));
      await waitForCondition(() =>
        planted.every((item) => container.textContent!.includes(item.title))
      );
    }

    const imported = (overrides: Partial<ContentItem>): ContentItem => ({
      id: "imported",
      url: "https://example.org/imported",
      status: "needs_review",
      title: "Imported",
      description: "",
      categoryIds: [],
      references: [
        { book: "JHN", chapter: 10, source: "explicit", confidence: 1 },
      ],
      origin: { kind: "links" },
      classification: { status: "done", at: 1 },
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    });

    it("keeps an imported item's review status and reading results when its category changes", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      let sermons!: { id: string };
      await act(async () => {
        sermons = await customContent.addCategory("Sermons");
      });
      await plant(server, customContent, [imported({})]);
      const picker = container.querySelector<HTMLSelectElement>(
        'select[aria-label="Category for Imported"]'
      )!;

      await act(() => {
        picker.value = sermons.id;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const stored = () =>
        server.records
          .get(customContent.recordName.value!)!
          .get(contentItemAddress("imported"))!.data as ContentItem;
      await waitForCondition(() => stored().categoryIds[0] === sermons.id);

      expect(stored().status).toBe("needs_review");
      expect(stored().classification).toEqual({ status: "done", at: 1 });
      expect(customContent.classifyQueue.value).toBe(0);
    });

    it("leaves items that are still importing out of group actions", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await plant(server, customContent, [
        imported({ id: "busy", title: "Still importing", status: "pending" }),
        imported({ id: "done", title: "Imported" }),
      ]);

      await tick("Select Still importing");
      await tick("Select Imported");
      await click(
        [...bar()!.querySelectorAll("button")].find(
          (b) => label(b) === "Delete"
        )!
      );
      await click(button("Delete 1 item"));
      await waitForCondition(() => customContent.items.value.length === 1);

      expect(customContent.items.value[0]!.id).toBe("busy");
    });

    it("doesn't keep the tick on an item that leaves the table and comes back", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      const item = await saveItem(customContent, "Good Shepherd");
      await click(
        [
          ...container.querySelectorAll<HTMLButtonElement>(".sb-ccl-filter"),
        ].find((b) => b.textContent!.startsWith("Published"))!
      );
      await tick("Select Good Shepherd");

      await act(() => customContent.setItemPublished(item.id, false));
      expect(container.textContent).not.toContain("Good Shepherd");
      await act(() => customContent.setItemPublished(item.id, true));

      expect(box("Select Good Shepherd").checked).toBe(false);
      expect(bar()).toBeNull();
    });

    function box(name: string): HTMLInputElement {
      const match = container.querySelector<HTMLInputElement>(
        `input[type="checkbox"][aria-label="${name}"]`
      );
      if (!match) {
        throw new Error(`No "${name}" checkbox`);
      }
      return match;
    }

    async function tick(name: string, options: { shift?: boolean } = {}) {
      await act(() => {
        box(name).dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            shiftKey: options.shift ?? false,
          })
        );
      });
    }

    const bar = () => container.querySelector(".sb-ccl-bulk");

    it("publishes the ticked items together, and says which it had to leave", async () => {
      const server = fakeRecordsServer();
      const { customContent, toast } = await renderEditor(server);
      await createLibrary();
      for (const title of ["One", "Two"]) {
        await act(async () => {
          await customContent.saveItem({
            url: `https://example.org/${title}`,
            title,
            description: "",
            categoryIds: [],
            references: [
              { book: "JHN", chapter: 10, source: "owner", confidence: 1 },
            ],
          });
        });
      }
      await act(async () => {
        await customContent.saveItem({
          url: "https://example.org/bare",
          title: "Bare",
          description: "",
          categoryIds: [],
          references: [],
        });
      });
      expect(bar()).toBeNull();

      await tick("Select One");
      await tick("Select Bare");
      expect(bar()!.textContent).toContain("2 selected");
      await click(
        [...bar()!.querySelectorAll("button")].find(
          (b) => label(b) === "Publish"
        )!
      );
      await waitForCondition(() => toast.mock.calls.length > 0);

      expect(toast).toHaveBeenCalledWith(
        "Published 1 item. 1 has no passages yet, so it was left as it is."
      );
      const status = (title: string) =>
        customContent.items.value.find((item) => item.title === title)?.status;
      expect(status("One")).toBe("published");
      expect(status("Two")).toBe("draft");
      expect(status("Bare")).toBe("draft");
      // Still ticked, for another action.
      expect(bar()!.textContent).toContain("2 selected");
    });

    it("ticks every row between two boxes on a shift-click", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      for (const title of ["A", "B", "C", "D"]) {
        await saveItem(customContent, title);
      }
      expect(titles()).toEqual(["D", "C", "B", "A"]);

      await tick("Select D");
      await tick("Select B", { shift: true });

      expect(box("Select D").checked).toBe(true);
      expect(box("Select C").checked).toBe(true);
      expect(box("Select B").checked).toBe(true);
      expect(box("Select A").checked).toBe(false);
      expect(bar()!.textContent).toContain("3 selected");
    });

    it("files the ticked items under a category", async () => {
      const server = fakeRecordsServer();
      const { customContent, toast } = await renderEditor(server);
      await createLibrary();
      let videos!: { id: string };
      await act(async () => {
        videos = await customContent.addCategory("Videos");
      });
      const one = await saveItem(customContent, "One");
      const two = await saveItem(customContent, "Two");

      await tick("Select all items shown");
      const picker = bar()!.querySelector<HTMLSelectElement>(
        'select[aria-label="Set the category of the selected items"]'
      )!;
      await act(() => {
        picker.value = videos.id;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await waitForCondition(() => toast.mock.calls.length > 0);

      expect(toast).toHaveBeenCalledWith("Filed 2 items under Videos.");
      const stored = (id: string) =>
        (
          server.records
            .get(customContent.recordName.value!)!
            .get(contentItemAddress(id))!.data as ContentItem
        ).categoryIds;
      expect(stored(one.id)).toEqual([videos.id]);
      expect(stored(two.id)).toEqual([videos.id]);
    });

    it("asks before deleting the ticked items, then deletes them", async () => {
      const server = fakeRecordsServer();
      const { customContent, toast } = await renderEditor(server);
      await createLibrary();
      await saveItem(customContent, "One");
      await saveItem(customContent, "Two");
      await saveItem(customContent, "Kept");

      await tick("Select One");
      await tick("Select Two");
      await click(
        [...bar()!.querySelectorAll("button")].find(
          (b) => label(b) === "Delete"
        )!
      );
      expect(customContent.items.value).toHaveLength(3);
      await click(button("Delete 2 items"));
      await waitForCondition(() => toast.mock.calls.length > 0);

      expect(toast).toHaveBeenCalledWith("Deleted 2 items.");
      expect(titles()).toEqual(["Kept"]);
      expect(bar()).toBeNull();
    });

    it("offers every matching item once the whole page is ticked", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      // One more than a page holds.
      await act(async () => {
        for (let i = 0; i < 101; i++) {
          await customContent.saveItem({
            url: `https://example.org/${i}`,
            title: `Item ${i}`,
            description: "",
            categoryIds: [],
            references: [],
          });
        }
      });

      await tick("Select all items shown");
      expect(bar()!.textContent).toContain("100 selected");
      await click(button("Select all 101"));
      expect(bar()!.textContent).toContain("101 selected");
      expect(container.textContent).toContain("All 101 items are selected.");

      await tick("Select all items shown");
      expect(bar()).toBeNull();
    });

    it("clears the ticks when the owner switches to another status", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await saveItem(customContent, "One");

      await tick("Select One");
      expect(bar()).not.toBeNull();
      await click(
        [
          ...container.querySelectorAll<HTMLButtonElement>(".sb-ccl-filter"),
        ].find((b) => b.textContent!.startsWith("Published"))!
      );
      expect(bar()).toBeNull();
      expect(box("Select One").checked).toBe(false);
    });

    it("says so when a category change can't be saved, and leaves the item as it was", async () => {
      const server = fakeRecordsServer();
      const { customContent, toast } = await renderEditor(server);
      await createLibrary();
      let sermons!: { id: string };
      await act(async () => {
        sermons = await customContent.addCategory("Sermons");
      });
      const item = await saveItem(customContent, "Good Shepherd");
      server.hooks.beforeWrite = async (address) => {
        if (address === contentItemAddress(item.id)) {
          throw new Error("offline");
        }
      };

      const picker = container.querySelector<HTMLSelectElement>(
        'select[aria-label="Category for Good Shepherd"]'
      )!;
      await act(() => {
        picker.value = sermons.id;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await waitForCondition(() => toast.mock.calls.length > 0);

      expect(
        customContent.items.value.find((i) => i.id === item.id)!.categoryIds
      ).toEqual([]);
      expect(
        container.querySelector<HTMLSelectElement>(
          'select[aria-label="Category for Good Shepherd"]'
        )!.value
      ).toBe("");
    });
  });

  describe("the Custom Branding's notes", () => {
    /** A note the team wrote on John 3:16, stored in the library's record. */
    async function addNote(
      server: FakeRecordsServer,
      customContent: Awaited<ReturnType<typeof renderEditor>>["customContent"],
      text: string,
      at: number
    ) {
      const note: Annotation = {
        id: `annotation_${at}`,
        bookId: "JHN",
        chapterNumber: 3,
        verseNumber: 16,
        data: {
          type: "comment",
          html: `<p>${text}</p>`,
          createdAtMs: at,
          updatedAtMs: at,
        },
      };
      server.records.get(customContent.recordName.value!)!.set(note.id, {
        data: note,
        markers: [getAnnotationMarker("JHN", 3), BRANDING_ANNOTATION_MARKER],
      });
      await act(() => customContent.refreshNotes());
      return note;
    }

    const titles = () =>
      [...container.querySelectorAll(".sb-ccl-item .sb-ccl-item-title")].map(
        (cell) => cell.textContent
      );
    const noteRow = () => container.querySelector<HTMLElement>(".sb-ccl-note")!;

    it("lists them among the items, newest added first, as published notes on their passage", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await addNote(server, customContent, "An older note", 1);
      await act(async () => {
        await customContent.saveItem(
          {
            url: "https://example.org/sermon",
            title: "A sermon",
            description: "",
            categoryIds: [],
            references: [
              { book: "JHN", chapter: 3, source: "owner", confidence: 1 },
            ],
          },
          { publish: true }
        );
      });
      await addNote(
        server,
        customContent,
        "For God so loved the world",
        Date.now() + 60_000
      );

      expect(titles()).toEqual([
        "For God so loved the world",
        "A sermon",
        "An older note",
      ]);
      const row = noteRow();
      expect(row.querySelector(".sb-ccl-status")!.textContent).toBe(
        "Published"
      );
      expect(row.querySelector(".sb-ccl-category-cell")!.textContent).toContain(
        "Note"
      );
      expect(row.querySelector(".sb-ccl-refs-cell")!.textContent).toBe(
        "John 3:16"
      );
      // Notes can't be published, filed or ticked for the group actions.
      expect(row.querySelector("input[type=checkbox]")).toBeNull();
      expect(row.querySelector("select")).toBeNull();
      expect(
        [...row.querySelectorAll("button")].map((b) => label(b))
      ).not.toContain("Publish");
    });

    it("counts them as published, not as drafts or needing review", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await addNote(server, customContent, "A note", 1);

      const tab = (name: string) =>
        [
          ...container.querySelectorAll<HTMLButtonElement>(".sb-ccl-filter"),
        ].find((b) => b.textContent!.startsWith(name))!;
      expect(tab("All").textContent).toBe("All · 1");
      expect(tab("Published").textContent).toBe("Published · 1");
      expect(tab("Drafts").textContent).toBe("Drafts · 0");

      await click(tab("Drafts"));
      expect(titles()).toEqual([]);
      await click(tab("Published"));
      expect(titles()).toEqual(["A note"]);
    });

    it("opens a note in the note editor, and deletes one once confirmed", async () => {
      const server = fakeRecordsServer();
      const { customContent, editLibraryAnnotation, deleteLibraryAnnotation } =
        await renderEditor(server);
      await createLibrary();
      const note = await addNote(server, customContent, "A note", 1);

      await click(
        noteRow().querySelector<HTMLButtonElement>(".sb-ccl-item-title")!
      );
      expect(editLibraryAnnotation).toHaveBeenCalledWith(note);

      await click(
        noteRow().querySelector<HTMLButtonElement>(
          'button[aria-label="Delete"]'
        )!
      );
      expect(deleteLibraryAnnotation).not.toHaveBeenCalled();
      await click(button("Confirm delete"));
      expect(deleteLibraryAnnotation).toHaveBeenCalledWith(note);
    });
  });

  describe("filters", () => {
    type Manager = Awaited<ReturnType<typeof renderEditor>>["customContent"];

    async function add(
      customContent: Manager,
      title: string,
      options: {
        categoryIds?: string[];
        passages?: { book: string; chapter: number }[];
      } = {}
    ) {
      await act(async () => {
        await customContent.saveItem({
          url: `https://example.org/${encodeURIComponent(title)}`,
          title,
          description: "",
          categoryIds: options.categoryIds ?? [],
          references: (options.passages ?? []).map((p) => ({
            ...p,
            source: "owner" as const,
            confidence: 1,
          })),
        });
      });
    }

    const titles = () =>
      [...container.querySelectorAll(".sb-ccl-item .sb-ccl-item-title")].map(
        (cell) => cell.textContent
      );

    function chip(name: string): HTMLButtonElement {
      const match = [
        ...container.querySelectorAll<HTMLButtonElement>(
          ".sb-ccl-filter-trigger"
        ),
      ].find((b) => label(b).startsWith(name));
      if (!match) {
        throw new Error(`No "${name}" filter`);
      }
      return match;
    }

    /** Opens a filter's panel and ticks the choice whose label starts with `choice`. */
    async function choose(filter: string, choice: string) {
      if (chip(filter).getAttribute("aria-expanded") !== "true") {
        await click(chip(filter));
      }
      const panel = document.body.querySelector(
        `[role="dialog"][aria-label="${filter}"]`
      )!;
      const box = [...panel.querySelectorAll("label")]
        .find((l) => l.textContent!.startsWith(choice))!
        .querySelector("input")!;
      await click(box);
    }

    /** Types into a box in an open filter panel, which sits outside the page. */
    async function typeInPanel(name: string, value: string) {
      const labelElement = [...document.body.querySelectorAll("label")].find(
        (l) => l.textContent?.trim() === name
      )!;
      const input = document.getElementById(
        labelElement.htmlFor
      ) as HTMLInputElement | null;
      if (!input) {
        throw new Error(`No field labelled "${name}"`);
      }
      await act(() => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }

    async function search(text: string) {
      const input = container.querySelector<HTMLInputElement>(
        'input[type="search"]'
      )!;
      await act(() => {
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }

    it("narrows the table to the chosen types, notes among them", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      for (const [title, url] of [
        ["A video", "https://www.youtube.com/watch?v=abc123"],
        ["An episode", "https://example.org/episode.mp3"],
        ["An article", "https://example.org/sermons/grace"],
      ] as const) {
        await act(async () => {
          await customContent.saveItem({
            url,
            title,
            description: "",
            categoryIds: [],
            references: [],
          });
        });
      }
      const note: Annotation = {
        id: "annotation_1",
        bookId: "JHN",
        chapterNumber: 3,
        data: { type: "comment", html: "<p>A note</p>", createdAtMs: 1 },
      };
      server.records.get(customContent.recordName.value!)!.set(note.id, {
        data: note,
        markers: [getAnnotationMarker("JHN", 3), BRANDING_ANNOTATION_MARKER],
      });
      await act(() => customContent.refreshNotes());

      await click(chip("Type"));
      const counts = [
        ...document.body.querySelectorAll(
          '[role="dialog"][aria-label="Type"] label'
        ),
      ].map((l) => l.textContent);
      expect(counts).toEqual(["Article1", "Video1", "Audio1", "Note1"]);

      await choose("Type", "Note");
      expect(titles()).toEqual(["A note"]);
      expect(label(chip("Type"))).toBe("Type: Note");

      await choose("Type", "Video");
      expect(titles().sort()).toEqual(["A note", "A video"]);

      await choose("Type", "Note");
      expect(titles()).toEqual(["A video"]);
    });

    it("narrows the table by search, and counts each status within it", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await add(customContent, "The Good Shepherd");
      await add(customContent, "Shepherd Psalm");
      await add(customContent, "Reading Romans");

      await search("shepherd");

      expect(titles()).toEqual(["Shepherd Psalm", "The Good Shepherd"]);
      expect(
        [...container.querySelectorAll(".sb-ccl-filter")].map(
          (b) => b.textContent
        )
      ).toContain("Drafts · 2");
    });

    it("filters by category, with Other for items that have none", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      let sermons!: { id: string };
      await act(async () => {
        sermons = await customContent.addCategory("Sermons");
      });
      await add(customContent, "Filed", { categoryIds: [sermons.id] });
      await add(customContent, "Loose");

      await choose("Category", "Sermons");
      expect(titles()).toEqual(["Filed"]);
      expect(label(chip("Category"))).toContain("Category: Sermons");

      await choose("Category", "Other");
      expect(titles()).toEqual(["Loose", "Filed"]);
      await choose("Category", "Sermons");
      expect(titles()).toEqual(["Loose"]);
    });

    it("filters by a typed passage, and the × turns it off", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await add(customContent, "Shepherd", {
        passages: [{ book: "JHN", chapter: 10 }],
      });
      await add(customContent, "Romans", {
        passages: [{ book: "ROM", chapter: 6 }],
      });
      await add(customContent, "Bare");

      await click(chip("Passage"));
      await typeInPanel("Shows on", "John");
      expect(titles()).toEqual(["Shepherd"]);
      expect(label(chip("Passage"))).toContain("Passage: John");

      await typeInPanel("Shows on", "Romans 5-8; Hezekiah");
      expect(titles()).toEqual(["Romans"]);
      expect(document.body.textContent).toContain(
        "Not a passage we recognize: Hezekiah"
      );

      await click(
        container.querySelector<HTMLButtonElement>(
          'button[aria-label="Remove the Passage filter"]'
        )!
      );
      expect(titles()).toEqual(["Bare", "Romans", "Shepherd"]);
    });

    it("finds items without passages", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await add(customContent, "Shepherd", {
        passages: [{ book: "JHN", chapter: 10 }],
      });
      await add(customContent, "Bare");

      await choose("Passage", "Only items with no passages yet");
      expect(titles()).toEqual(["Bare"]);
    });

    it("says when nothing matches, and clears every filter at once", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await add(customContent, "Shepherd");
      await add(customContent, "Romans");

      await choose("Source", "Website");
      await search("shepherd");
      expect(titles()).toEqual([]);
      expect(container.textContent).toContain("No items match these filters.");

      await click(button("Clear filters"));
      expect(titles()).toEqual(["Romans", "Shepherd"]);
      expect(
        container.querySelector<HTMLInputElement>('input[type="search"]')!.value
      ).toBe("");
      expect(label(chip("Source"))).toBe("Source");
    });

    it("folds the filters behind a button that counts the ones set", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      let sermons!: { id: string };
      await act(async () => {
        sermons = await customContent.addCategory("Sermons");
      });
      await add(customContent, "Good Shepherd", { categoryIds: [sermons.id] });
      const toggle = () =>
        container.querySelector<HTMLButtonElement>(".sb-ccl-filter-toggle")!;
      const chips = () =>
        document.getElementById(toggle().getAttribute("aria-controls")!)!;

      expect(label(toggle())).toBe("Filters");
      expect(toggle().getAttribute("aria-expanded")).toBe("false");
      expect(chips().contains(chip("Category"))).toBe(true);

      await click(toggle());
      expect(toggle().getAttribute("aria-expanded")).toBe("true");
      expect(chips().classList).toContain("sb-ccl-filter-chips-shown");

      // The search box has its own field, so it isn't counted.
      await search("shepherd");
      await choose("Category", "Sermons");
      expect(label(toggle())).toBe("Filters · 1");
    });

    it("doesn't show a passage filter it couldn't read as on", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await add(customContent, "Good Shepherd", {
        passages: [{ book: "JHN", chapter: 10 }],
      });

      await click(chip("Passage"));
      await typeInPanel("Shows on", "Jhn 99 zzz");

      expect(label(chip("Passage"))).toBe("Passage");
      expect(
        label(container.querySelector<HTMLElement>(".sb-ccl-filter-toggle")!)
      ).toBe("Filters");

      await typeInPanel("Shows on", "John");
      expect(label(chip("Passage"))).toBe("Passage: John");
      expect(
        label(container.querySelector<HTMLElement>(".sb-ccl-filter-toggle")!)
      ).toBe("Filters · 1");
    });

    it("clears the ticks when a filter changes", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await add(customContent, "Shepherd");
      await add(customContent, "Romans");

      await click(
        container.querySelector<HTMLInputElement>(
          'input[aria-label="Select Shepherd"]'
        )!
      );
      expect(container.querySelector(".sb-ccl-bulk")).not.toBeNull();
      await search("o");
      expect(container.querySelector(".sb-ccl-bulk")).toBeNull();
    });
  });

  it("closes the library when the owner leaves it, and opens it again on return", async () => {
    const server = fakeRecordsServer();
    const { customContent, customizations } = await renderEditor(server);
    await createLibrary();
    const recordName = customContent.recordName.value;

    await act(() => {
      render(null, container);
    });
    expect(customContent.status.value).toBe("closed");
    expect(customContent.recordName.value).toBeNull();

    const state = {
      customizations,
      customContent,
      app: { toast: vi.fn(), selectedTab: signal(null) },
    } as unknown as SeedBibleState;
    await act(() => {
      render(<CustomizationContentView state={state} />, container);
    });
    await waitForCondition(() => customContent.status.value === "ready");
    expect(customContent.recordName.value).toBe(recordName);
  });

  it("cleans the site's name off titles and says how many changed", async () => {
    const server = fakeRecordsServer();
    const { customContent, toast } = await renderEditor(server);
    await createLibrary();
    await customContent.saveItem(
      {
        url: "https://gracecommunity.org/sermons/the-good-shepherd",
        title: "The Good Shepherd | Grace Community",
        description: "",
        categoryIds: [],
        references: [],
      },
      { publish: false }
    );
    await waitForCondition(() =>
      container.textContent!.includes("The Good Shepherd | Grace Community")
    );

    await click(button("Cleanup titles"));
    await waitForCondition(() => toast.mock.calls.length > 0);

    expect(toast).toHaveBeenCalledWith("Cleaned up 1 titles");
    expect(container.textContent).toContain("The Good Shepherd");
    expect(container.textContent).not.toContain("| Grace Community");

    await click(button("Cleanup titles"));
    await waitForCondition(() => toast.mock.calls.length > 1);
    expect(toast).toHaveBeenLastCalledWith("No titles needed cleaning up");
  });

  it("shows which chapters have content, book by book", async () => {
    const server = fakeRecordsServer();
    const { customContent } = await renderEditor(server);
    await createLibrary();
    for (const [url, book, chapter] of [
      ["https://example.org/shepherd", "JHN", 10],
      ["https://example.org/jude", "JUD", 1],
    ] as const) {
      await act(async () => {
        await customContent.saveItem(
          {
            url,
            title: url,
            description: "",
            categoryIds: [],
            references: [{ book, chapter, source: "owner", confidence: 1 }],
          },
          { publish: true }
        );
      });
    }

    expect(container.textContent).toContain("Content on 2 of 1,189 chapters.");
    await click(button("Show by book"));
    const row = (name: string) =>
      [...container.querySelectorAll(".sb-ccl-coverage-book")].find(
        (li) => li.querySelector(".sb-ccl-coverage-name")?.textContent === name
      );
    expect(row("John")?.textContent).toContain("1 of 21");
    expect(
      [...row("John")!.querySelectorAll("[data-covered]")].map((square) =>
        square.getAttribute("aria-label")
      )
    ).toEqual(["John 10: 1 items"]);
    expect(row("Genesis")?.hasAttribute("data-empty")).toBe(true);

    // Jude's only chapter is covered, so it has no gaps to show.
    await click(button("Only books with gaps"));
    expect(row("Jude")).toBeUndefined();
    expect(row("John")).toBeDefined();
  });

  describe("bulk import", () => {
    /** The import worker, as far as the editor can tell: it answers like the real API. */
    function stubImportService() {
      let progress: ImportProgress | null = null;
      let lookup: SiteImport | null = null;
      const update = (patch: Partial<ImportProgress>) => {
        progress = { ...progress!, ...patch };
        return progress;
      };
      const service = {
        startImport: vi.fn(async (_key: string, request) => {
          progress = {
            id: "import-1",
            contentRecordName: request.contentRecordName,
            kind: "links",
            status: "running",
            total: request.items.length,
            queued: request.items.length,
            running: 0,
            done: 0,
            failed: 0,
            skipped: 0,
            createdAt: 1,
            updatedAt: 1,
          };
          return progress;
        }),
        getImport: vi.fn(async () => progress!),
        findActiveImport: vi.fn(async () => null),
        cancelImport: vi.fn(async () => update({ status: "cancelled" })),
        resumeImport: vi.fn(async () => update({ status: "running" })),
        publish: vi.fn(),
        startSiteImport: vi.fn(async (_key: string, request) => {
          lookup = {
            progress: {
              id: "site-1",
              contentRecordName: request.contentRecordName,
              kind: "site",
              status: "listing",
              total: 0,
              queued: 0,
              running: 0,
              done: 0,
              failed: 0,
              skipped: 0,
              createdAt: 1,
              updatedAt: 1,
            },
            site: "gracecommunity.org/",
            include: request.include ?? [],
            exclude: request.exclude ?? [],
            sourceId: "site_1",
            crawls: [{ id: "CC-MAIN-2026-38", name: "September 2026" }],
            lookups: { total: 2, done: 1, failed: 0 },
            capped: false,
          };
          progress = lookup.progress;
          return lookup;
        }),
        getSiteImport: vi.fn(async () => lookup!),
        pickSitePages: vi.fn(async (_key: string, _id: string, ids) => {
          lookup = null;
          progress = {
            ...progress!,
            status: "running",
            total: ids.length,
            queued: ids.length,
          };
          return progress;
        }),
        getPlaylist: vi.fn(async (_key: string, id: string) => ({
          id,
          title: "LUMO: The Gospel of Mark",
          description: "",
          channelTitle: "LUMO",
          capped: false,
          videos: [
            "Gospel of Mark - Chapter 1 | LUMO Gospel Films",
            "Gospel of Mark - Chapter 2 | LUMO Gospel Films",
            "Behind the scenes",
          ].map((title, position) => ({
            videoId: `video${position}`,
            url: `https://www.youtube.com/watch?v=video${position}`,
            title,
            description: "",
            position,
            channelTitle: "LUMO",
          })),
        })),
        ...stubFeedService(),
      } satisfies ContentImportService;
      /** The lookup finishes, having found these pages. */
      const listed = (urls: string[]) => {
        lookup = {
          ...lookup!,
          progress: { ...lookup!.progress, status: "awaiting_pick" },
          lookups: { total: 2, done: 2, failed: 0 },
          candidates: urls.map((url, i) => ({
            itemId: `item_${i}`,
            url,
            capturedAt: "20260914000000",
          })),
        };
        progress = lookup.progress;
      };
      return { service, update, listed };
    }

    async function typeLinks(text: string) {
      if (!container.querySelector("#sb-ccl-import-links")) {
        await addContent("Add links");
      }
      const textarea = container.querySelector<HTMLTextAreaElement>(
        "#sb-ccl-import-links"
      )!;
      await act(() => {
        textarea.value = text;
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }

    it("isn't offered when no import service is set up", async () => {
      const server = fakeRecordsServer();
      await renderEditor(server);
      await createLibrary();
      await click(button("Add content"));
      expect(
        [...container.querySelectorAll(".sb-ccl-add-option-title")].map(
          (title) => title.textContent
        )
      ).toEqual(["Add links", "New playlist", "New reading plan", "New note"]);
    });

    it("offers each way of adding links, and adds one by hand from Add links", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      await renderEditor(server, { importService: service });
      await createLibrary();

      await click(button("Add content"));
      expect(
        [...container.querySelectorAll(".sb-ccl-add-option-title")].map(
          (title) => title.textContent
        )
      ).toEqual([
        "Add links",
        "Add from a website",
        "Add from a YouTube playlist",
        "Add from an RSS feed",
        "New playlist",
        "New reading plan",
        "New note",
      ]);
      await click(
        container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!
      );

      await addContent("Add links");
      expect(container.querySelector("#sb-ccl-import-links")).not.toBeNull();
      await click(button("Add a link"));
      expect(container.querySelector("#sb-ccl-title")).not.toBeNull();
    });

    it("imports pasted links, shows progress, and can be cancelled", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      await renderEditor(server, { importService: service });
      await createLibrary();

      await typeLinks(
        "https://example.org/a\nnot a link\nhttps://www.example.org/a/\nhttps://example.org/b"
      );
      await click(button("Import links"));
      await waitForCondition(() =>
        container.textContent!.includes("2 links are being imported.")
      );
      expect(service.startImport.mock.calls[0]![1].items).toEqual([
        { url: "https://example.org/a" },
        { url: "https://example.org/b" },
      ]);
      expect(container.textContent).toContain(
        "1 were already in your library or listed twice."
      );
      expect(container.textContent).toContain(
        "1 weren't links and were left out."
      );
      expect(container.textContent).toContain("Importing 0 of 2 · 0 failed");

      await click(button("Cancel import"));
      await waitForCondition(() =>
        container.textContent!.includes(
          "Import stopped after adding 0 links for review."
        )
      );
    });

    it("sends the language chosen for pasted links with each of them", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      await renderEditor(server, { importService: service });
      await createLibrary();
      await addContent("Add links");

      const select = container.querySelector<HTMLSelectElement>(
        "#sb-ccl-import-language"
      )!;
      expect(select.value).toBe("");
      expect(select.selectedOptions[0]!.textContent).toBe("Find automatically");
      await act(() => {
        select.value = "es";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await typeLinks("https://example.org/a\nhttps://example.org/b");
      await click(button("Import links"));
      await waitForCondition(() => service.startImport.mock.calls.length > 0);

      expect(service.startImport.mock.calls[0]![1].items).toEqual([
        { url: "https://example.org/a", language: "es" },
        { url: "https://example.org/b", language: "es" },
      ]);
    });

    it("sends the audience chosen for pasted links, once its translation is picked", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      await renderEditor(server, {
        importService: service,
        translations: [
          {
            id: "BSB",
            shortName: "BSB",
            name: "Berean Standard Bible",
            englishName: "Berean Standard Bible",
            language: "eng",
            languageName: "English",
            numberOfBooks: 66,
          },
        ] as Translation[],
      });
      await createLibrary();
      await addContent("Add links");

      const select = container.querySelector<HTMLSelectElement>(
        "#sb-ccl-import-audience"
      )!;
      expect(select.value).toBe("default");
      await act(() => {
        select.value = "translation";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await typeLinks("https://example.org/a");
      // Nothing would see links set to a translation that isn't chosen yet.
      expect(button("Import links").disabled).toBe(true);
      expect(button("Upload CSV").disabled).toBe(true);

      await click(
        [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
          b.textContent?.includes("Pick one")
        )!
      );
      await click(
        [...document.querySelectorAll<HTMLElement>(".translation-option")].find(
          (row) => row.textContent?.includes("BSB")
        )!
      );
      await click(button("Import links"));
      await waitForCondition(() => service.startImport.mock.calls.length > 0);

      expect(service.startImport.mock.calls[0]![1].items).toEqual([
        {
          url: "https://example.org/a",
          filter: "translation",
          translation: "BSB",
        },
      ]);
    });

    it("offers to continue an import that paused when the session ended", async () => {
      const server = fakeRecordsServer();
      const { service, update } = stubImportService();
      await renderEditor(server, { importService: service });
      await createLibrary();
      await typeLinks("https://example.org/a");
      await click(button("Import links"));

      update({ status: "paused_signin" });
      await waitForCondition(() =>
        container.textContent!.includes("because your session ended")
      );
      await click(button("Continue"));
      await waitForCondition(() =>
        container.textContent!.includes("Importing 0 of 1")
      );
      expect(service.resumeImport).toHaveBeenCalledWith(
        "vSK1.owner-session",
        "import-1"
      );
    });

    it("looks a website up, lets the owner pick pages by folder, and imports them", async () => {
      const server = fakeRecordsServer();
      const { service, listed } = stubImportService();
      await renderEditor(server, { importService: service });
      await createLibrary();
      await addContent("Add from a website");

      await type("Website address", "not a site");
      await click(
        container.querySelector<HTMLInputElement>(
          ".sb-ccl-check input[type=checkbox]"
        )!
      );
      await click(button("Find pages"));
      expect(container.textContent).toContain(
        "Enter a website address, like gracecommunity.org/sermons."
      );
      expect(service.startSiteImport).not.toHaveBeenCalled();

      await type("Website address", "gracecommunity.org");
      await type("Skip pages under (optional)", "/events/, /blog/");
      await click(button("Find pages"));
      await waitForCondition(() =>
        container.textContent!.includes("Looking up gracecommunity.org/")
      );
      expect(service.startSiteImport.mock.calls[0]![1]).toMatchObject({
        site: "gracecommunity.org",
        exclude: ["/events/", "/blog/"],
      });

      listed([
        "https://gracecommunity.org/sermons/a",
        "https://gracecommunity.org/sermons/b",
        "https://gracecommunity.org/news/c",
      ]);
      await waitForCondition(() =>
        container.textContent!.includes("Found 3 pages")
      );
      expect(container.textContent).toContain("3 pages selected");
      const folder = (name: string) =>
        [...container.querySelectorAll(".sb-ccl-folder")].find((li) =>
          li.textContent!.includes(name)
        )!;
      await click(folder("/news/").querySelector<HTMLInputElement>("input")!);
      expect(container.textContent).toContain("2 pages selected");
      // Some pages are still picked, so Select all shows as partly ticked.
      const selectAll = [
        ...container.querySelectorAll<HTMLInputElement>("input[type=checkbox]"),
      ].find((input) => input.labels?.[0]?.textContent === "Select all")!;
      expect(selectAll.checked).toBe(false);
      expect(selectAll.indeterminate).toBe(true);

      await click(button("Import 2 pages"));
      await waitForCondition(() =>
        container.textContent!.includes("Importing 0 of 2")
      );
      expect(service.pickSitePages.mock.calls[0]![2]).toEqual([
        "item_0",
        "item_1",
      ]);
    });

    it("looks a YouTube playlist up, shows each video's passage, and imports them with it", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      await renderEditor(server, { importService: service });
      await createLibrary();
      await addContent("Add from a YouTube playlist");

      await type("Playlist link", "https://www.youtube.com/watch?v=abc");
      await click(button("Find videos"));
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        "Paste a link to a YouTube playlist"
      );
      expect(service.getPlaylist).not.toHaveBeenCalled();

      await type(
        "Playlist link",
        "https://youtube.com/playlist?list=PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp&si=x"
      );
      await click(button("Find videos"));
      await waitForCondition(() =>
        container.textContent!.includes("LUMO: The Gospel of Mark")
      );
      expect(service.getPlaylist.mock.calls[0]![1]).toBe(
        "PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp"
      );
      expect(container.textContent).toContain(
        "2 of 3 videos were matched to a passage."
      );
      const rows = [...container.querySelectorAll(".sb-ccl-video")].map(
        (row) => row.textContent
      );
      expect(rows[0]).toContain("Mark 1");
      expect(rows[1]).toContain("Mark 2");
      expect(rows[2]).toContain("No passage found");

      await click(button("Import 3 videos"));
      await waitForCondition(() =>
        container.textContent!.includes("Importing 0 of 3")
      );
      const items = service.startImport.mock.calls[0]![1].items;
      expect(items[0]).toMatchObject({
        url: "https://www.youtube.com/watch?v=video0",
        title: "Gospel of Mark - Chapter 1 | LUMO Gospel Films",
        author: "LUMO",
        playlist: { playlistId: "PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp" },
        references: [
          { book: "MRK", chapter: 1, source: "explicit", confidence: 1 },
        ],
      });
      expect(items[2].references).toBeUndefined();
    });

    it("leaves videos already in the library out of a playlist's list and its import", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      const { customContent } = await renderEditor(server, {
        importService: service,
      });
      await createLibrary();
      await act(async () => {
        await customContent.saveItem({
          // A different link to the playlist's first video.
          url: "https://youtu.be/video0",
          title: "Mark 1, added by hand",
          description: "",
          categoryIds: [],
          references: [],
        });
      });
      await addContent("Add from a YouTube playlist");
      await type(
        "Playlist link",
        "https://www.youtube.com/playlist?list=PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp"
      );
      await click(button("Find videos"));
      await waitForCondition(() =>
        container.textContent!.includes("LUMO: The Gospel of Mark")
      );

      expect(container.textContent).toContain(
        "1 of 2 videos were matched to a passage."
      );
      expect(container.textContent).toContain("1 already in your library");
      const rows = [...container.querySelectorAll(".sb-ccl-video")].map(
        (row) => row.textContent
      );
      expect(rows).toHaveLength(2);
      expect(rows.join()).not.toContain("Chapter 1");

      await click(button("Import 2 videos"));
      await waitForCondition(() => service.startImport.mock.calls.length > 0);
      expect(
        service.startImport.mock.calls[0]![1].items.map(
          (item: { url: string }) => item.url
        )
      ).toEqual([
        "https://www.youtube.com/watch?v=video1",
        "https://www.youtube.com/watch?v=video2",
      ]);
    });

    it("says every video is already in the library when they were all added after the lookup", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      const { customContent } = await renderEditor(server, {
        importService: service,
      });
      await createLibrary();
      await addContent("Add from a YouTube playlist");
      await type(
        "Playlist link",
        "https://www.youtube.com/playlist?list=PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp"
      );
      await click(button("Find videos"));
      await waitForCondition(() =>
        container.textContent!.includes("Import 3 videos")
      );

      for (const n of [0, 1, 2]) {
        await act(async () => {
          await customContent.saveItem({
            url: `https://www.youtube.com/watch?v=video${n}`,
            title: `Video ${n}`,
            description: "",
            categoryIds: [],
            references: [],
          });
        });
      }
      await click(button("Import 3 videos"));
      await waitForCondition(() =>
        container.textContent!.includes(
          "Every video in this playlist is already in your library."
        )
      );
      expect(service.startImport).not.toHaveBeenCalled();
      expect(container.textContent).not.toContain("links are being imported");
    });

    it("says so when YouTube can't be reached, and keeps the link to try again", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      service.getPlaylist.mockRejectedValueOnce(
        new ContentLibraryError("youtube_unavailable", "down")
      );
      const { toast } = await renderEditor(server, { importService: service });
      await createLibrary();
      await addContent("Add from a YouTube playlist");
      const link =
        "https://www.youtube.com/playlist?list=PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp";
      await type("Playlist link", link);
      await click(button("Find videos"));
      await waitForCondition(() => toast.mock.calls.length > 0);

      expect(toast).toHaveBeenCalledWith(
        "YouTube couldn't be reached. Please try again later."
      );
      expect(
        container.querySelector<HTMLInputElement>("#sb-ccl-playlist")!.value
      ).toBe(link);
      await click(button("Find videos"));
      await waitForCondition(() =>
        container.textContent!.includes("LUMO: The Gospel of Mark")
      );
    });

    it("flags an address that isn't a website on its box, and announces why", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      await renderEditor(server, { importService: service });
      await createLibrary();
      await addContent("Add from a website");
      await type("Website address", "not a site!");
      await click(
        container.querySelector<HTMLInputElement>(
          ".sb-ccl-check input[type=checkbox]"
        )!
      );
      await click(button("Find pages"));

      const box = container.querySelector<HTMLInputElement>("#sb-ccl-site")!;
      const alert = container.querySelector('[role="alert"]')!;
      expect(alert.textContent).toContain("Enter a website address");
      expect(box.getAttribute("aria-invalid")).toBe("true");
      expect(box.getAttribute("aria-describedby")).toBe(alert.id);

      await type("Website address", "gracecommunity.org");
      expect(box.getAttribute("aria-invalid")).toBeNull();
      expect(container.querySelector('[role="alert"]')).toBeNull();
    });

    it("says plainly when the archive has nothing from the site", async () => {
      const server = fakeRecordsServer();
      const { service, listed } = stubImportService();
      await renderEditor(server, { importService: service });
      await createLibrary();
      await addContent("Add from a website");
      await type("Website address", "tiny-church.org");
      await click(
        container.querySelector<HTMLInputElement>(
          ".sb-ccl-check input[type=checkbox]"
        )!
      );
      await click(button("Find pages"));
      listed([]);
      await waitForCondition(() =>
        container.textContent!.includes("Common Crawl has no pages saved from")
      );
      await click(button("Done"));
      await waitForCondition(
        () =>
          service.cancelImport.mock.calls.length > 0 &&
          !container.textContent!.includes("Common Crawl has no pages")
      );
      expect(container.textContent).not.toContain("Import stopped");
    });

    it("explains when another import is already running", async () => {
      const server = fakeRecordsServer();
      const { service } = stubImportService();
      service.startImport.mockRejectedValueOnce(
        new ContentLibraryError("import_running", "busy")
      );
      const { toast } = await renderEditor(server, { importService: service });
      await createLibrary();
      await typeLinks("https://example.org/a");
      await click(button("Import links"));
      await waitForCondition(() => toast.mock.calls.length > 0);
      expect(toast).toHaveBeenCalledWith(
        "An import is already running for this library. Wait for it to finish, or cancel it."
      );
    });
  });

  it("doesn't offer AI suggestions yet, even with an agent chosen before", async () => {
    const server = fakeRecordsServer();
    const agent: ChatProvider = {
      id: "agent",
      name: "Grace Agent",
      supportsSharedChats: false,
      generateResponse: () => null,
      classifyContent: async () => ({ categoryIds: [], passages: [] }),
    };
    const { customContent } = await renderEditor(server, {
      chatProviders: [agent],
    });
    await createLibrary();
    await customContent.setClassifier("agent");
    await customContent.saveItem(
      {
        url: "https://gracecommunity.org/sermons/x",
        title: "A sermon",
        description: "",
        categoryIds: [],
        references: [],
      },
      { publish: false }
    );
    await waitForCondition(() => container.textContent!.includes("A sermon"));

    expect(container.querySelector("#sb-ccl-classifier")).toBeNull();
    expect(container.textContent).not.toContain("AI suggestions");
    expect(container.textContent).not.toContain("Suggest with");
  });

  describe("importer removed from the team", () => {
    const REMOVED = "Seed Bible importer was removed from this team";

    function importerService(status: "active" | "removed" | "none") {
      const service = {
        ...stubFeedService({ url: "", title: "", entries: [] }),
        findActiveImport: vi.fn(async () => null),
      } as unknown as ContentImportService;
      vi.mocked(service.getStudioImporter).mockResolvedValue({
        status,
        userId: null,
      });
      return service;
    }

    it("warns a Manager the importer was taken out of the team, and adds it back", async () => {
      const service = importerService("removed");
      const { toast, customizations } = await renderEditor(
        fakeRecordsServer(),
        { importService: service }
      );
      await createLibrary();
      await waitForCondition(() => container.textContent!.includes(REMOVED));
      const studioId = customizations.editingCustomization.value!.studioId!;
      expect(service.getStudioImporter).toHaveBeenCalledWith(
        "vSK1.owner-session",
        studioId
      );
      expect(container.querySelector("[role=alert]")?.textContent).toContain(
        "Add the importer back to let them run on their own."
      );

      await click(button("Add it back"));
      await waitForCondition(() => !container.textContent!.includes(REMOVED));
      expect(service.restoreStudioImporter).toHaveBeenCalledWith(
        "vSK1.owner-session",
        studioId
      );
      await waitForCondition(() => toast.mock.calls.length > 0);
      expect(toast).toHaveBeenCalledWith(
        "The importer is back. Paused imports and feeds will carry on."
      );
    });

    it("keeps the warning and says so when the importer can't be added back", async () => {
      const service = importerService("removed");
      vi.mocked(service.restoreStudioImporter).mockRejectedValue(
        new ContentLibraryError("importer_not_restored", "No.")
      );
      const { toast } = await renderEditor(fakeRecordsServer(), {
        importService: service,
      });
      await createLibrary();
      await waitForCondition(() => container.textContent!.includes(REMOVED));

      await click(button("Add it back"));
      await waitForCondition(() => toast.mock.calls.length > 0);
      expect(toast).toHaveBeenCalledWith(
        "Couldn't add the importer back. Please try again."
      );
      expect(container.textContent).toContain(REMOVED);
    });

    it.each(["active" as const, "none" as const])(
      "shows no warning when the importer is %s",
      async (status) => {
        const service = importerService(status);
        await renderEditor(fakeRecordsServer(), { importService: service });
        await createLibrary();
        await waitForCondition(
          () => vi.mocked(service.getStudioImporter).mock.calls.length > 0
        );
        await act(async () => {
          await Promise.resolve();
        });
        expect(container.textContent).not.toContain(REMOVED);
      }
    );
  });

  describe("RSS feeds", () => {
    const LOOKUP: FeedLookup = {
      url: "https://church.example/feed.xml",
      title: "Grace Sermons",
      entries: [
        { url: "https://church.example/a", title: "The Good Shepherd" },
        { url: "https://church.example/b", title: "Welcome Sunday" },
      ],
    };

    /** An import service that only answers the feed calls. */
    function feedOnlyService() {
      const feedCalls = stubFeedService(LOOKUP);
      const service = {
        ...feedCalls,
        startImport: vi.fn(),
        getImport: vi.fn(),
        findActiveImport: vi.fn(async () => null),
        cancelImport: vi.fn(),
        resumeImport: vi.fn(),
        publish: vi.fn(),
        startSiteImport: vi.fn(),
        getSiteImport: vi.fn(),
        pickSitePages: vi.fn(),
        getPlaylist: vi.fn(),
      } as unknown as ContentImportService & typeof feedCalls;
      return service;
    }

    async function select(id: string, value: string) {
      const element = container.querySelector<HTMLSelectElement>(`#${id}`)!;
      await act(() => {
        element.value = value;
        element.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }

    it("isn't offered when no import service is set up", async () => {
      await renderEditor(fakeRecordsServer());
      await createLibrary();
      expect(container.textContent).not.toContain("RSS feeds");
      await click(button("Add content"));
      expect(container.textContent).not.toContain("Add from an RSS feed");
    });

    it("looks a feed up from Add content, then follows it with the chosen settings", async () => {
      const service = feedOnlyService();
      await renderEditor(fakeRecordsServer(), { importService: service });
      await createLibrary();
      // Until there's a feed, the library has no feeds section.
      expect(container.textContent).not.toContain("RSS feeds");

      await addContent("Add from an RSS feed");
      await type("Feed address", LOOKUP.url);
      await click(button("Find feed"));
      await waitForCondition(() =>
        container.textContent!.includes(
          "2 entries in the feed now · 0 already in your library"
        )
      );
      expect(container.textContent).toContain("The Good Shepherd");

      await select("sb-ccl-feed-new-auto", "off");
      // Only what the feed publishes from now on.
      await click(
        container.querySelector<HTMLInputElement>(
          ".sb-ccl-feed-preview input[type=checkbox]"
        )!
      );
      await click(button("Follow feed"));
      await waitForCondition(() => service.addFeed.mock.calls.length === 1);
      expect(service.addFeed.mock.calls[0]![1]).toMatchObject({
        url: LOOKUP.url,
        autoPublish: "off",
        categoryId: null,
        skipUrls: LOOKUP.entries.map((entry) => entry.url),
      });
      // Back on the library, which now lists the feed.
      await waitForCondition(() =>
        container.textContent!.includes("Checking for the first time…")
      );
      expect(container.textContent).toContain("Now following Grace Sermons.");
      expect(container.querySelector(".sb-ccl-add-option")).toBeNull();
      expect(container.querySelector(".sb-ccl-feed-title")?.textContent).toBe(
        "Grace Sermons"
      );
    });

    it("explains a link that isn't a feed", async () => {
      const service = feedOnlyService();
      const { toast } = await renderEditor(fakeRecordsServer(), {
        importService: service,
      });
      await createLibrary();
      await addContent("Add from an RSS feed");
      await type("Feed address", "https://church.example/");
      await click(button("Find feed"));
      await waitForCondition(() => toast.mock.calls.length === 1);
      expect(toast.mock.calls[0]![0]).toMatch(/isn't an RSS or Atom feed/);
    });

    it("keeps a feed's audience when another of its settings changes", async () => {
      const service = feedOnlyService();
      service.feeds.push({
        id: "feed_1",
        contentRecordName: "x",
        url: LOOKUP.url,
        title: "Grace Sermons",
        autoPublish: "with_passage",
        categoryId: null,
        audience: { filter: "always" },
        status: "active",
        mine: true,
        createdAt: 1,
        lastCheckedAt: 1,
        nextCheckAt: 2,
        lastError: null,
        lastImport: null,
        importing: false,
      });
      const app = await renderEditor(fakeRecordsServer(), {
        importService: service,
      });
      await createLibrary();
      await act(() =>
        app.customContent.openLibrary(app.customContent.recordName.value!)
      );
      await waitForCondition(
        () => !!container.querySelector("#sb-ccl-feed-audience-feed_1")
      );
      expect(
        container.querySelector<HTMLSelectElement>(
          "#sb-ccl-feed-audience-feed_1"
        )!.value
      ).toBe("always");

      await select("sb-ccl-feed-auto-feed_1", "off");
      await waitForCondition(() => service.updateFeed.mock.calls.length === 1);
      expect(service.updateFeed.mock.calls[0]![2]).toEqual({
        autoPublish: "off",
        categoryId: null,
        audience: { filter: "always" },
      });

      // Choosing "one translation" waits for the translation before saving.
      await select("sb-ccl-feed-audience-feed_1", "translation");
      expect(service.updateFeed.mock.calls).toHaveLength(1);
      await select("sb-ccl-feed-audience-feed_1", "default");
      await waitForCondition(() => service.updateFeed.mock.calls.length === 2);
      expect(service.updateFeed.mock.calls[1]![2]).toMatchObject({
        audience: { filter: "default" },
      });
    });

    it("shows each feed's state, changes its settings, and stops following it", async () => {
      const service = feedOnlyService();
      service.feeds.push({
        id: "feed_1",
        contentRecordName: "x",
        url: LOOKUP.url,
        title: "Grace Sermons",
        autoPublish: "with_passage",
        categoryId: null,
        status: "active",
        mine: true,
        createdAt: 1,
        lastCheckedAt: 1,
        nextCheckAt: 2,
        lastError: "feed_not_found: The feed isn't there anymore.",
        lastImport: { at: 1, added: 4, published: 3, failed: 0 },
        importing: false,
      });
      const app = await renderEditor(fakeRecordsServer(), {
        importService: service,
      });
      await createLibrary();
      // Reopened, as when the owner comes back to a library with feeds.
      await act(() =>
        app.customContent.openLibrary(app.customContent.recordName.value!)
      );
      await waitForCondition(() =>
        container.textContent!.includes(
          "The last check didn't work: The feed isn't at this address anymore."
        )
      );
      expect(container.textContent).toContain(
        "added 4, of which 3 published automatically"
      );

      await select("sb-ccl-feed-auto-feed_1", "off");
      await waitForCondition(() => service.updateFeed.mock.calls.length === 1);
      expect(service.updateFeed.mock.calls[0]!.slice(1)).toEqual([
        "feed_1",
        { autoPublish: "off", categoryId: null },
      ]);

      await waitForCondition(() => !button("Check now").disabled);
      await click(button("Check now"));
      await waitForCondition(() => service.checkFeed.mock.calls.length === 1);
      expect(service.checkFeed).toHaveBeenCalledWith(
        expect.any(String),
        "feed_1"
      );

      await waitForCondition(() => !button("Stop following").disabled);
      await click(button("Stop following"));
      expect(container.textContent).toContain(
        "What it already added stays in your library."
      );
      await click(button("Stop following"));
      await waitForCondition(
        () => !container.querySelector(".sb-ccl-feed-title")
      );
      expect(service.feeds).toHaveLength(0);
    });

    it("says who must sign in when a feed is paused", async () => {
      const service = feedOnlyService();
      service.feeds.push({
        id: "feed_1",
        contentRecordName: "x",
        url: LOOKUP.url,
        title: "Grace Sermons",
        autoPublish: "off",
        categoryId: null,
        status: "paused_signin",
        mine: false,
        createdAt: 1,
        lastCheckedAt: null,
        nextCheckAt: null,
        lastError: null,
        lastImport: null,
        importing: false,
      });
      const app = await renderEditor(fakeRecordsServer(), {
        importService: service,
      });
      await createLibrary();
      // Reopened, as when the owner comes back to a library with feeds.
      await act(() =>
        app.customContent.openLibrary(app.customContent.recordName.value!)
      );
      await waitForCondition(() =>
        container.textContent!.includes(
          "Paused until the person who added it signs in to Seed Bible again."
        )
      );
      expect(button("Check now").disabled).toBe(true);
    });
  });

  describe("AI suggestions", () => {
    beforeEach(() => {
      contentFeatures.aiSuggestions = true;
    });

    afterEach(() => {
      contentFeatures.aiSuggestions = false;
    });

    const agent: ChatProvider = {
      id: "agent",
      name: "Grace Agent",
      supportsSharedChats: false,
      generateResponse: () => null,
      classifyContent: async () => ({
        categoryIds: [],
        passages: [{ reference: "Psalm 46", confidence: 0.6 }],
        suggestedCategories: ["Holy Week"],
      }),
    };
    const chatOnly: ChatProvider = {
      id: "chat-only",
      name: "Chat only",
      supportsSharedChats: false,
      generateResponse: () => null,
    };

    async function select(id: string, value: string) {
      const element = container.querySelector<HTMLSelectElement>(`#${id}`)!;
      await act(() => {
        element.value = value;
        element.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }

    it("offers only agents that can suggest, and saves the choice", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server, {
        chatProviders: [agent, chatOnly],
      });
      await createLibrary();

      const options = [
        ...container.querySelectorAll("#sb-ccl-classifier option"),
      ].map((o) => o.textContent);
      expect(options).toEqual([
        "No AI: only passages named in the content",
        "Grace Agent",
      ]);
      const autoPublish = [
        ...container.querySelectorAll<HTMLInputElement>(
          'input[type="checkbox"]'
        ),
      ].find((input) =>
        input.parentElement?.textContent?.includes("without further review")
      )!;
      expect(autoPublish.disabled).toBe(true);

      await select("sb-ccl-classifier", "agent");
      await waitForCondition(
        () => customContent.manifest.value?.classifierProviderId === "agent"
      );
      expect(autoPublish.disabled).toBe(false);
    });

    it("says so when the chosen agent's extension is turned off", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server);
      await createLibrary();
      await act(() => customContent.setClassifier("agent"));
      expect(container.textContent).toContain(
        "The chosen agent isn't available."
      );
    });

    it("marks passages the owner should check, and offers suggested categories", async () => {
      const server = fakeRecordsServer();
      const { customContent } = await renderEditor(server, {
        chatProviders: [agent],
      });
      await createLibrary();
      await act(() => customContent.setClassifier("agent"));
      const recordName = customContent.recordName.value!;
      const item: ContentItem = {
        id: "a",
        url: "https://example.org/a",
        status: "needs_review",
        title: "Be Still",
        description: "Notes on Psalm 23.",
        categoryIds: [],
        references: [],
        createdAt: 1,
        updatedAt: 1,
      };
      server.records.get(recordName)!.set(contentItemAddress("a"), {
        data: item,
        markers: [CONTENT_ITEM_MARKER],
      });
      await act(() => customContent.openLibrary(recordName));
      await waitForCondition(() =>
        container.textContent!.includes("Suggest with Grace Agent for 1 items")
      );
      // Nothing is asked of the AI until the owner presses the button.
      expect(
        container.querySelectorAll(".sb-ccl-ref-ai, .sb-ccl-ref-unsure")
      ).toHaveLength(0);
      await click(button("Suggest with Grace Agent for 1 items"));

      await waitForCondition(() =>
        container.textContent!.includes(
          "Suggested category: Holy Week (1 items)"
        )
      );
      const chips = [...container.querySelectorAll(".sb-ccl-ref")];
      expect(chips.map((chip) => chip.getAttribute("title"))).toEqual([
        "Named in the content",
        "Suggested, 60% sure. Please check it.",
      ]);
      expect(chips[1]!.textContent).toContain("Psalms 46 ?");

      const suggestion =
        container.querySelector<HTMLElement>(".sb-ccl-suggestion")!;
      await click(
        [...suggestion.querySelectorAll("button")].find(
          (b) => b.textContent === "Add"
        )!
      );
      await waitForCondition(() =>
        customContent.manifest.value!.categories.some(
          (c) => c.name === "Holy Week"
        )
      );
      expect(container.textContent).not.toContain("Suggested category:");
    });

    it("shows a bulk run's progress and can stop it", async () => {
      const server = fakeRecordsServer();
      const answers: (() => void)[] = [];
      const slowAgent: ChatProvider = {
        ...agent,
        classifyContent: () =>
          new Promise((resolve) => {
            answers.push(() => resolve({ categoryIds: [], passages: [] }));
          }),
      };
      const { customContent } = await renderEditor(server, {
        chatProviders: [slowAgent],
      });
      await createLibrary();
      await act(() => customContent.setClassifier("agent"));
      const recordName = customContent.recordName.value!;
      for (const id of ["a", "b", "c"]) {
        server.records.get(recordName)!.set(contentItemAddress(id), {
          data: {
            id,
            url: `https://example.org/${id}`,
            status: "needs_review",
            title: id,
            description: "",
            categoryIds: [],
            references: [],
            createdAt: 1,
            updatedAt: 1,
          } satisfies ContentItem,
          markers: [CONTENT_ITEM_MARKER],
        });
      }
      await act(() => customContent.openLibrary(recordName));
      await waitForCondition(() =>
        container.textContent!.includes("Suggest with Grace Agent for 3 items")
      );

      await click(button("Suggest with Grace Agent for 3 items"));
      await waitForCondition(() =>
        container.textContent!.includes("Asking Grace Agent: 0 of 3 · 0 failed")
      );
      // Two at a time: both are with the agent before Stop is pressed.
      await waitForCondition(() => answers.length === 2);
      await click(button("Stop"));
      await act(() => answers.splice(0).forEach((answer) => answer()));
      await waitForCondition(() =>
        container.textContent!.includes("Suggest with Grace Agent for 1 items")
      );
      expect(container.textContent).toContain(
        "AI suggestions finished for 2 items, 0 failed."
      );
    });
  });
});
