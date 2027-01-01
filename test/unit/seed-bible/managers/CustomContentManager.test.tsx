import {
  ContentLibraryError,
  customContentTypeId,
  COLLECTIONS_ID,
  UNCATEGORIZED_ID,
  type CustomContentManager,
} from "@packages/seed-bible/seed-bible/managers/CustomContentManager";
import { CUSTOMIZATION_MARKER } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type {
  DiscoverContentResult,
  DiscoverManager,
} from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import {
  CONTENT_ITEM_MARKER,
  CONTENT_MANIFEST_ADDRESS,
  CONTENT_PLAYLIST_DRAFT_MARKER,
  PUBLIC_PLAYLIST_MARKER,
  PUBLIC_READING_PLAN_MARKER,
  PUBLIC_READING_PLAN_METADATA_MARKER,
  contentChapterAddress,
  contentItemAddress,
  type ContentItem,
  type ContentReference,
} from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import type { Mock } from "vitest";
import {
  BRANDING_ANNOTATION_MARKER,
  getAnnotationMarker,
} from "@packages/seed-bible/seed-bible/managers/annotationSchema";
import {
  createApp,
  fakeRecordsServer,
  OWNER,
  waitForCondition,
  type FakeRecordsServer,
} from "./testUtils/customContentApp";

/** What Discover shows from custom content for a chapter. */
async function discoverContent(
  discover: DiscoverManager,
  book: string,
  chapter: number,
  /** The Bible translation being read, and the language it's in. */
  translation = { id: "BSB", language: "eng" }
): Promise<DiscoverContentResult[]> {
  const results: DiscoverContentResult[] = [];
  for await (const batch of discover.discover({
    translationId: translation.id,
    book,
    chapter,
    language: translation.language,
  })) {
    if (batch.providerId.startsWith("custom-content:")) {
      results.push(
        ...batch.results.filter(
          (r): r is DiscoverContentResult => r.type === "content"
        )
      );
    }
  }
  return results;
}

function ref(
  reference: Omit<ContentReference, "source" | "confidence">
): ContentReference {
  return { ...reference, source: "owner", confidence: 1 };
}

/** Signs in as the owner, creates a Custom Branding, opens it in the editor and gives it a library. */
async function ownerWithLibrary(server: FakeRecordsServer) {
  const app = createApp(server, { userId: OWNER });
  const created = await app.customizations.create();
  app.customizations.startEditing(created.id);
  await app.customContent.createLibrary();
  return {
    ...app,
    customizationId: created.id,
    customizationRecord: created.studioId!,
  };
}

/**
 * A signed-out reader opening the owner's share link, once their Discover
 * has picked up the library. A fresh app has nothing cached, so what it sees
 * is exactly what's stored.
 */
async function readerOf(
  server: FakeRecordsServer,
  owner: { customizationRecord: string; customizationId: string },
  options: { uiLanguage?: string } = {}
) {
  const locator = `${owner.customizationRecord}.${owner.customizationId}`;
  const reader = createApp(server, {
    userId: null,
    href: `http://localhost/?customization=${locator}`,
    uiLanguage: options.uiLanguage,
  });
  await reader.customizations.loadByLocator(locator);
  await waitForCondition(() =>
    reader.discover.providers.value.some((p) =>
      p.id.startsWith("custom-content:")
    )
  );
  return reader;
}

async function addSermon(
  customContent: CustomContentManager,
  overrides: Partial<Parameters<CustomContentManager["saveItem"]>[0]> = {},
  publish = true
) {
  return customContent.saveItem(
    {
      url: "https://gracecommunity.org/sermons/the-good-shepherd",
      title: "The Good Shepherd",
      description: "Jesus, the shepherd who lays down his life.",
      categoryIds: [],
      references: [ref({ book: "JHN", chapter: 10, verse: 1, endVerse: 18 })],
      ...overrides,
    },
    { publish }
  );
}

describe("CustomContentManager", () => {
  let warnSpy: Mock;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    vi.restoreAllMocks();
  });

  describe("creating a library", () => {
    it("puts the library in a new record its studio owns, and only the pointer in the studio's own record", async () => {
      const server = fakeRecordsServer();
      const { customContent, customizationId, customizationRecord } =
        await ownerWithLibrary(server);

      const recordName = customContent.recordName.value!;
      expect(recordName).toMatch(/^seedbible-content-/);
      expect(server.studioOwners.get(recordName)).toBe(customizationRecord);
      expect(
        server.records.get(recordName)?.has(CONTENT_MANIFEST_ADDRESS)
      ).toBe(true);
      expect(server.records.get(OWNER)!.size).toBe(0);

      const studio = server.records.get(customizationRecord)!;
      expect([...studio.keys()]).toEqual([customizationId]);
      const saved = studio.get(customizationId)!;
      expect(saved.markers).toEqual([CUSTOMIZATION_MARKER]);
      expect(
        (saved.data as { contentRecordName?: string }).contentRecordName
      ).toBe(recordName);
      expect(customContent.status.value).toBe("ready");
    });

    it("points the library's manifest at the Custom Branding's studio address", async () => {
      const server = fakeRecordsServer();
      const { customContent, customizationId, customizationRecord } =
        await ownerWithLibrary(server);

      const manifest = server.records
        .get(customContent.recordName.value!)!
        .get(CONTENT_MANIFEST_ADDRESS)!.data as {
        customizationLocator: string;
      };
      expect(manifest.customizationLocator).toBe(
        `${customizationRecord}.${customizationId}`
      );
    });

    it("reports a plan limit and leaves the Custom Branding without a library", async () => {
      const server = fakeRecordsServer();
      const app = createApp(server, { userId: OWNER });
      const created = await app.customizations.create();
      app.customizations.startEditing(created.id);
      server.failNextCreate.code = "subscription_limit_reached";

      await expect(app.customContent.createLibrary()).rejects.toMatchObject({
        code: "subscription_limit_reached",
      });
      expect(
        app.customizations.editingCustomization.value?.contentRecordName
      ).toBeUndefined();
      expect(app.customContent.status.value).toBe("closed");
    });
  });

  describe("language", () => {
    const SPANISH_BIBLE = { id: "spa_onbv", language: "spa" };

    async function spanishSermon(
      overrides: Parameters<typeof addSermon>[1] = {}
    ) {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent, {
        title: "El Buen Pastor",
        language: "es",
        ...overrides,
      });
      return { server, owner, saved };
    }

    it("saves the language on the item and its chapter", async () => {
      const { server, owner, saved } = await spanishSermon();

      expect(saved.metadata).toEqual({ language: "es" });
      const record = server.records.get(owner.customContent.recordName.value!)!;
      const stored = record.get(contentItemAddress(saved.id))!
        .data as ContentItem;
      expect(stored.metadata?.language).toBe("es");
      const chapter = record.get(contentChapterAddress("JHN", 10))!.data as {
        entries: { language?: string }[];
      };
      expect(chapter.entries[0]?.language).toBe("es");
    });

    it("shows a Spanish item only to readers of Spanish", async () => {
      const { server, owner } = await spanishSermon();

      const english = await readerOf(server, owner);
      expect(await discoverContent(english.discover, "JHN", 10)).toEqual([]);

      const spanishBible = await readerOf(server, owner);
      const results = await discoverContent(
        spanishBible.discover,
        "JHN",
        10,
        SPANISH_BIBLE
      );
      expect(results.map((r) => r.title)).toEqual(["El Buen Pastor"]);

      // A Spanish-speaking reader using an English Bible still sees it.
      const spanishApp = await readerOf(server, owner, {
        uiLanguage: "es",
      });
      expect(
        (await discoverContent(spanishApp.discover, "JHN", 10)).map(
          (r) => r.title
        )
      ).toEqual(["El Buen Pastor"]);
    });

    it("shows an item set to always show to every reader", async () => {
      const { server, owner, saved } = await spanishSermon({
        filter: "always",
      });

      expect(saved.filter).toBe("always");
      const english = await readerOf(server, owner);
      expect(
        (await discoverContent(english.discover, "JHN", 10)).map((r) => r.title)
      ).toEqual(["El Buen Pastor"]);
    });

    it("shows an item with no language to every reader", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent);

      const reader = await readerOf(server, owner, {
        uiLanguage: "fr",
      });
      expect(
        await discoverContent(reader.discover, "JHN", 10, {
          id: "fra_ncl",
          language: "fra",
        })
      ).toHaveLength(1);
    });

    it("updates Discover when a published item's language or filter changes", async () => {
      const { server, owner, saved } = await spanishSermon();

      await owner.customContent.saveItem({ ...saved, filter: "always" });
      const first = await readerOf(server, owner);
      expect(await discoverContent(first.discover, "JHN", 10)).toHaveLength(1);

      await owner.customContent.saveItem({
        ...saved,
        filter: "default",
        language: "",
      });
      const stored = owner.customContent.items.value[0]!;
      expect(stored.metadata).toBeUndefined();
      expect(stored.filter).toBeUndefined();
      const second = await readerOf(server, owner);
      expect(await discoverContent(second.discover, "JHN", 10)).toHaveLength(1);
    });

    it("keeps the language and filter when an edit doesn't mention them", async () => {
      const { owner, saved } = await spanishSermon({ filter: "always" });

      const edited = await owner.customContent.saveItem({
        url: saved.url,
        id: saved.id,
        title: "El Buen Pastor (2)",
        description: saved.description,
        categoryIds: [],
        references: saved.references,
      });
      expect(edited.metadata).toEqual({ language: "es" });
      expect(edited.filter).toBe("always");
    });
  });

  describe("translation filter", () => {
    async function bsbOnlySermon() {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent, {
        language: "en",
        translation: "BSB",
        filter: "translation",
      });
      return { server, owner, saved };
    }

    it("shows an item set to one translation only to readers of it", async () => {
      const { server, owner, saved } = await bsbOnlySermon();
      expect(saved.metadata).toEqual({ language: "en", translation: "BSB" });

      const bsb = await readerOf(server, owner);
      expect(await discoverContent(bsb.discover, "JHN", 10)).toHaveLength(1);

      // Another English translation doesn't count...
      const web = await readerOf(server, owner);
      expect(
        await discoverContent(web.discover, "JHN", 10, {
          id: "ENGWEBP",
          language: "eng",
        })
      ).toEqual([]);

      // ...and a reader of BSB sees it whatever their app's language.
      const spanishApp = await readerOf(server, owner, { uiLanguage: "es" });
      expect(
        await discoverContent(spanishApp.discover, "JHN", 10)
      ).toHaveLength(1);
    });

    it("refuses a translation filter with no translation", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await expect(
        addSermon(owner.customContent, { filter: "translation" })
      ).rejects.toMatchObject({ code: "translation_required" });
      expect(owner.customContent.items.value).toEqual([]);
    });

    it("drops the translation when the item goes back to its language", async () => {
      const { server, owner, saved } = await bsbOnlySermon();

      await owner.customContent.saveItem({
        ...saved,
        filter: "default",
        translation: "",
        language: "en",
      });
      expect(owner.customContent.items.value[0]!.metadata).toEqual({
        language: "en",
      });
      const web = await readerOf(server, owner);
      expect(
        await discoverContent(web.discover, "JHN", 10, {
          id: "ENGWEBP",
          language: "eng",
        })
      ).toHaveLength(1);
    });

    it("still shows a chapter's other items when one has a filter this app doesn't know", async () => {
      const { server, owner } = await bsbOnlySermon();
      await addSermon(owner.customContent, {
        url: "https://gracecommunity.org/sermons/door",
        title: "I Am the Door",
      });
      const record = server.records.get(owner.customContent.recordName.value!)!;
      const chapter = record.get(contentChapterAddress("JHN", 10))!;
      const data = chapter.data as {
        entries: { title: string; filter?: string }[];
      };
      // As a newer app might write it.
      data.entries.find((e) => e.title === "The Good Shepherd")!.filter =
        "some-future-filter";

      const reader = await readerOf(server, owner);
      expect(
        (await discoverContent(reader.discover, "JHN", 10)).map((r) => r.title)
      ).toEqual(["I Am the Door"]);
    });
  });

  describe("publishing", () => {
    it("shows a published item in Discover to a signed-out reader using the share link", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const sermons = await owner.customContent.addCategory("Sermons");
      await addSermon(owner.customContent, { categoryIds: [sermons.id] });

      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        title: "The Good Shepherd",
        contentType: customContentTypeId(
          owner.customContent.recordName.value!,
          sermons.id
        ),
        reference: { book: "JHN", chapter: 10, verse: 1, endVerse: 18 },
      });
      expect(results[0]!.verses).toHaveLength(18);
      expect(
        reader.discover.contentTypes.value.map((type) => type.title)
      ).toContain("Sermons");
    });

    it("plays a video item in the reader and opens a web page in a pop-up", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=abc123",
        title: "Video sermon",
      });
      await addSermon(owner.customContent, {
        url: "https://gracecommunity.org/sermons/the-good-shepherd",
        title: "Sermon notes",
      });

      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      const click = (title: string) =>
        results.find((result) => result.title === title)!.onClick!();

      click("Video sermon");
      expect(reader.discover.inlineVideo.value).toMatchObject({
        title: "Video sermon",
        url: "https://www.youtube.com/watch?v=abc123",
      });
      expect(reader.modals.modals.value).toEqual([]);

      click("Sermon notes");
      expect(reader.modals.modals.value.map((modal) => modal.title)).toEqual([
        "Sermon notes",
      ]);
    });

    it("opens a video item in a pop-up once it's set not to play inline, and keeps that through later saves", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=abc123",
        playInline: false,
      });
      await owner.customContent.saveItem({
        ...saved,
        title: "Renamed",
        playInline: undefined,
      });

      const reader = await readerOf(server, owner);
      const [result] = await discoverContent(reader.discover, "JHN", 10);
      result!.onClick!();
      expect(reader.discover.inlineVideo.value).toBeNull();
      expect(reader.modals.modals.value.map((modal) => modal.title)).toEqual([
        "Renamed",
      ]);
    });

    it("plays a video item again once its link changes, dropping the old link's pop-up choice", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=abc123",
        playInline: false,
      });
      await owner.customContent.saveItem({
        ...saved,
        url: "https://www.youtube.com/watch?v=xyz789",
        playInline: undefined,
      });

      const reader = await readerOf(server, owner);
      const [result] = await discoverContent(reader.discover, "JHN", 10);
      result!.onClick!();
      expect(reader.discover.inlineVideo.value?.url).toBe(
        "https://www.youtube.com/watch?v=xyz789"
      );
      expect(reader.modals.modals.value).toEqual([]);
    });

    it("gives Discover a video's length when its chapter record has one", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=abc123",
        title: "Timed",
      });
      await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=xyz789",
        title: "Untimed",
      });
      // As publishing writes it for an item imported from a playlist.
      const chapter = server.records
        .get(owner.customContent.recordName.value!)!
        .get(contentChapterAddress("JHN", 10))!;
      const data = chapter.data as { entries: { title: string }[] };
      chapter.data = {
        ...data,
        entries: data.entries.map((entry) =>
          entry.title === "Timed" ? { ...entry, durationSeconds: 1612 } : entry
        ),
      };

      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(
        Object.fromEntries(results.map((r) => [r.title, r.durationSeconds]))
      ).toEqual({ Timed: 1612, Untimed: undefined });
    });

    it("decides from the link whether an item is a video, not from the type saved when it was published", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=abc123",
      });
      // A chapter published before the app learned this link plays as video.
      const chapter = server.records
        .get(owner.customContent.recordName.value!)!
        .get(contentChapterAddress("JHN", 10))!;
      const data = chapter.data as { entries: { mediaKind: string }[] };
      chapter.data = {
        ...data,
        entries: data.entries.map((entry) => ({ ...entry, mediaKind: "link" })),
      };

      const reader = await readerOf(server, owner);
      const [result] = await discoverContent(reader.discover, "JHN", 10);
      result!.onClick!();
      expect(reader.discover.inlineVideo.value?.url).toBe(
        "https://www.youtube.com/watch?v=abc123"
      );
    });

    it("never shows drafts", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, {}, false);

      const record = server.records.get(owner.customContent.recordName.value!)!;
      expect(record.has(contentChapterAddress("JHN", 10))).toBe(false);
      const reader = await readerOf(server, owner);
      expect(await discoverContent(reader.discover, "JHN", 10)).toEqual([]);
    });

    it("leaves verses out for a whole-chapter item, so it still shows when a verse is selected", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, {
        references: [ref({ book: "PSA", chapter: 23 })],
      });

      const reader = await readerOf(server, owner);
      const [result] = await discoverContent(reader.discover, "PSA", 23);
      expect(result?.title).toBe("The Good Shepherd");
      expect(result?.verses).toBeUndefined();
    });

    it("moves an item between chapters when its verses change", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent, {
        references: [ref({ book: "JHN", chapter: 3 })],
      });
      await owner.customContent.saveItem({
        ...saved,
        references: [ref({ book: "JHN", chapter: 4 })],
      });

      const record = server.records.get(owner.customContent.recordName.value!)!;
      expect(record.has(contentChapterAddress("JHN", 3))).toBe(false);
      expect(record.has(contentChapterAddress("JHN", 4))).toBe(true);
      expect(owner.customContent.chapterIndex.value?.chapters).toEqual({
        "JHN.4": 1,
      });
    });

    it("takes an unpublished item out of Discover without a network read for the empty chapter", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent);
      await owner.customContent.setItemPublished(saved.id, false);

      expect(owner.customContent.chapterIndex.value?.chapters).toEqual({});
      const reader = await readerOf(server, owner);
      expect(await discoverContent(reader.discover, "JHN", 10)).toEqual([]);
      expect(reader.os.getData).not.toHaveBeenCalledWith(
        owner.customContent.recordName.value,
        contentChapterAddress("JHN", 10)
      );
    });

    it("keeps other items on a chapter when one is deleted", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const first = await addSermon(owner.customContent);
      await addSermon(owner.customContent, {
        url: "https://gracecommunity.org/sermons/i-am-the-door",
        title: "I Am the Door",
      });
      await owner.customContent.deleteItem(first.id);

      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["I Am the Door"]);
    });

    it("refuses a link that isn't http(s) and saves nothing", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);

      await expect(
        addSermon(owner.customContent, { url: "javascript:alert(1)" })
      ).rejects.toBeInstanceOf(ContentLibraryError);
      expect(owner.customContent.items.value).toEqual([]);
    });

    it("rebuilds several chapters at once, and every one ends up right", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      for (let chapter = 1; chapter <= 8; chapter++) {
        await addSermon(owner.customContent, {
          url: `https://gracecommunity.org/sermons/john-${chapter}`,
          title: `John ${chapter}`,
          references: [ref({ book: "JHN", chapter })],
        });
      }
      let writing = 0;
      let mostAtOnce = 0;
      server.hooks.beforeWrite = async (address) => {
        if (address.startsWith("ch.")) {
          writing++;
          mostAtOnce = Math.max(mostAtOnce, writing);
          await new Promise((resolve) => setTimeout(resolve, 0));
          writing--;
        }
      };

      await owner.customContent.rebuildIndex();

      expect(mostAtOnce).toBeGreaterThan(1);
      const reader = await readerOf(server, owner);
      for (const chapter of [1, 5, 8]) {
        const results = await discoverContent(reader.discover, "JHN", chapter);
        expect(results.map((r) => r.title)).toEqual([`John ${chapter}`]);
      }
    });

    it("can repair the index after a chapter write fails partway", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      server.failWritesTo.add(contentChapterAddress("JHN", 10));

      await expect(addSermon(owner.customContent)).rejects.toMatchObject({
        code: "server_error",
      });
      // The item itself was saved; only its chapter is missing.
      expect(owner.customContent.items.value).toHaveLength(1);

      server.failWritesTo.clear();
      await owner.customContent.rebuildIndex();
      const record = server.records.get(owner.customContent.recordName.value!)!;
      expect(record.has(contentChapterAddress("JHN", 10))).toBe(true);
      expect(owner.customContent.chapterIndex.value?.chapters).toEqual({
        "JHN.10": 1,
      });
    });
  });

  describe("the recent items Today shows", () => {
    it("still publishes when the recent list can't be saved", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      server.failWritesTo.add("recent");

      await addSermon(owner.customContent);

      expect(owner.customContent.chapterIndex.value?.chapters).toEqual({
        "JHN.10": 1,
      });
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["The Good Shepherd"]);
    });

    it("keeps the library in Discover when the recent list can't be read", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent);
      server.throwReadsFrom.add("recent");

      const reader = await readerOf(server, owner);

      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["The Good Shepherd"]);
      expect(reader.customContent.activeLibrary.value?.recent).toEqual([]);
    });

    it("leaves out an entry whose link isn't a web address, keeping the rest", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent);
      // Written straight to the record, as someone could without the editor.
      const stored = server.records
        .get(owner.customContent.recordName.value!)!
        .get("recent")!;
      const record = stored.data as { entries: Record<string, unknown>[] };
      record.entries.push({
        ...record.entries[0],
        itemId: "bad",
        url: "javascript:alert(1)",
      });

      const reader = await readerOf(server, owner);
      await waitForCondition(
        () => reader.customContent.activeLibrary.value !== null
      );

      expect(
        reader.customContent.activeLibrary.value!.recent.map((e) => e.title)
      ).toEqual(["The Good Shepherd"]);
    });
  });

  describe("the default author", () => {
    it("is given to an item published without an author, and shown in Discover", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.customContent.setDefaultAuthor("Frontline Bible Church");
      const anonymous = await addSermon(owner.customContent, {}, false);
      const named = await addSermon(
        owner.customContent,
        {
          url: "https://gracecommunity.org/sermons/door",
          title: "I Am the Door",
          author: "Pastor Dana",
        },
        false
      );

      await owner.customContent.setItemPublished(anonymous.id, true);
      await owner.customContent.setItemPublished(named.id, true);

      expect(
        Object.fromEntries(
          owner.customContent.items.value.map((item) => [
            item.title,
            item.author,
          ])
        )
      ).toEqual({
        "The Good Shepherd": "Frontline Bible Church",
        "I Am the Door": "Pastor Dana",
      });
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(
        Object.fromEntries(results.map((r) => [r.title, r.author]))
      ).toEqual({
        "The Good Shepherd": "Frontline Bible Church",
        "I Am the Door": "Pastor Dana",
      });
    });

    it("shows in Discover for items published before it was set, once their chapters are rebuilt", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent);
      await owner.customContent.setDefaultAuthor("Frontline Bible Church");
      await owner.customContent.rebuildIndex();

      const reader = await readerOf(server, owner);
      const [result] = await discoverContent(reader.discover, "JHN", 10);
      expect(result?.author).toBe("Frontline Bible Church");
    });
  });

  describe("publishing items in a row", () => {
    /** Drafts on John 10, saved but not yet published. */
    async function drafts(customContent: CustomContentManager, count: number) {
      const saved = [];
      for (let i = 0; i < count; i++) {
        saved.push(
          await addSermon(
            customContent,
            {
              url: `https://gracecommunity.org/sermons/${i}`,
              title: `Sermon ${i}`,
            },
            false
          )
        );
      }
      return saved;
    }

    /** Holds Discover's chapter writes until `release` is called. */
    function holdChapterWrites(server: FakeRecordsServer) {
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let chapterWrites = 0;
      server.hooks.beforeWrite = async (address) => {
        if (address.startsWith("ch.")) {
          chapterWrites++;
          await held;
        }
      };
      return { release, chapterWrites: () => chapterWrites };
    }

    it("shows each publish at once, and every item reaches Discover however fast they're clicked", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const items = await drafts(owner.customContent, 4);
      const chapters = holdChapterWrites(server);

      // Clicked one after another, without waiting for anything.
      const publishing = items.map((item) =>
        owner.customContent.setItemPublished(item.id, true)
      );
      expect(
        owner.customContent.items.value.map((item) => item.status)
      ).toEqual(["published", "published", "published", "published"]);
      await waitForCondition(() => owner.customContent.isPublishing.value);

      chapters.release();
      await Promise.all(publishing);
      expect(owner.customContent.isPublishing.value).toBe(false);
      // Batched: not one rebuild of John 10 per click.
      expect(chapters.chapterWrites()).toBeLessThan(4);

      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title).sort()).toEqual([
        "Sermon 0",
        "Sermon 1",
        "Sermon 2",
        "Sermon 3",
      ]);
    });

    it("ends as last clicked when an item is published and quickly unpublished", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const [item] = await drafts(owner.customContent, 1);
      // The publish's save is slow and the unpublish's fast, so if they
      // weren't kept in order the publish would land last.
      let releaseFirst = () => {};
      const firstHeld = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let itemWrites = 0;
      server.hooks.beforeWrite = async (address) => {
        if (address === contentItemAddress(item!.id) && itemWrites++ === 0) {
          await firstHeld;
        }
      };

      const first = owner.customContent.setItemPublished(item!.id, true);
      const second = owner.customContent.setItemPublished(item!.id, false);
      setTimeout(releaseFirst, 0);
      await Promise.all([first, second]);

      const recordName = owner.customContent.recordName.value!;
      const stored = server.records
        .get(recordName)!
        .get(contentItemAddress(item!.id))?.data as ContentItem;
      expect(stored.status).toBe("draft");
      const reader = await readerOf(server, owner);
      expect(await discoverContent(reader.discover, "JHN", 10)).toEqual([]);
    });

    it("puts an item back, and says so, when saving its publish fails", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const [item] = await drafts(owner.customContent, 1);
      server.failWritesTo.add(contentItemAddress(item!.id));

      await expect(
        owner.customContent.setItemPublished(item!.id, true)
      ).rejects.toMatchObject({ code: "server_error" });
      expect(owner.customContent.items.value[0]?.status).toBe("draft");
    });
  });

  describe("cleaning up titles", () => {
    function storedTitle(
      server: FakeRecordsServer,
      customContent: CustomContentManager,
      id: string
    ) {
      return (
        server.records
          .get(customContent.recordName.value!)!
          .get(contentItemAddress(id))?.data as ContentItem
      ).title;
    }

    it("takes the site's name off titles, saves them and shows them in Discover", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.customContent.setDefaultAuthor("Frontline Bible Church");
      const published = await addSermon(owner.customContent, {
        title: "The Good Shepherd – Frontline Bible Church",
      });
      const draft = await addSermon(
        owner.customContent,
        {
          url: "https://gracecommunity.org/sermons/door",
          title: "Grace Community | I Am the Door",
        },
        false
      );
      const untouched = await addSermon(
        owner.customContent,
        {
          url: "https://gracecommunity.org/sermons/gift",
          title: "Grace – The Gift",
        },
        false
      );

      expect(await owner.customContent.cleanupTitles()).toBe(2);

      expect(storedTitle(server, owner.customContent, published.id)).toBe(
        "The Good Shepherd"
      );
      expect(storedTitle(server, owner.customContent, draft.id)).toBe(
        "I Am the Door"
      );
      expect(storedTitle(server, owner.customContent, untouched.id)).toBe(
        "Grace – The Gift"
      );
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["The Good Shepherd"]);
      expect(await owner.customContent.cleanupTitles()).toBe(0);
    });

    /** Drafts on John 10 whose titles end in the site's name. */
    async function suffixedDrafts(
      customContent: CustomContentManager,
      count: number
    ) {
      const saved = [];
      for (let i = 0; i < count; i++) {
        saved.push(
          await addSermon(
            customContent,
            {
              url: `https://gracecommunity.org/sermons/${i}`,
              title: `Sermon ${i} | Grace Community`,
            },
            false
          )
        );
      }
      return saved;
    }

    // Enough items that some are saved in a later batch than the first.
    // Newest are saved first, as the library lists them.
    const MANY = 8;

    it("keeps a publish clicked while titles are being cleaned up", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const items = await suffixedDrafts(owner.customContent, MANY);
      const [later] = items;
      const first = items[items.length - 1]!;
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.hooks.beforeWrite = async (address) => {
        if (address === contentItemAddress(first.id)) {
          await held;
        }
      };

      const cleaning = owner.customContent.cleanupTitles();
      await waitForCondition(() =>
        owner.customContent.items.value.every(
          (item) => !item.title.includes("|")
        )
      );
      const publishing = owner.customContent.setItemPublished(later!.id, true);
      await publishing;
      release();
      await cleaning;

      expect(
        server.records
          .get(owner.customContent.recordName.value!)!
          .get(contentItemAddress(later!.id))?.data
      ).toMatchObject({ title: "Sermon 0", status: "published" });
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["Sermon 0"]);
    });

    it("puts a title back, and says so, when saving it fails, but still saves the rest", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const items = await suffixedDrafts(owner.customContent, MANY);
      const failing = items[items.length - 1]!;
      server.failWritesTo.add(contentItemAddress(failing.id));

      await expect(owner.customContent.cleanupTitles()).rejects.toMatchObject({
        code: "server_error",
      });
      expect(
        owner.customContent.items.value.find((item) => item.id === failing.id)
          ?.title
      ).toBe(`Sermon ${MANY - 1} | Grace Community`);
      for (const [i, item] of items.entries()) {
        if (item !== failing) {
          expect(storedTitle(server, owner.customContent, item.id)).toBe(
            `Sermon ${i}`
          );
        }
      }
    });
  });

  describe("changing many items at once", () => {
    function stored(
      server: FakeRecordsServer,
      customContent: CustomContentManager,
      id: string
    ) {
      return server.records
        .get(customContent.recordName.value!)!
        .get(contentItemAddress(id))?.data as ContentItem | undefined;
    }

    /** Drafts on John 10, plus one with no passages. */
    async function drafts(customContent: CustomContentManager) {
      const first = await addSermon(
        customContent,
        { url: "https://example.org/1", title: "First" },
        false
      );
      const second = await addSermon(
        customContent,
        { url: "https://example.org/2", title: "Second" },
        false
      );
      const bare = await addSermon(
        customContent,
        { url: "https://example.org/3", title: "No passages", references: [] },
        false
      );
      return { first, second, bare };
    }

    it("keeps a one-item unpublish made while a group publish waits its turn", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const all: ContentItem[] = [];
      // One more than a batch, so the last item waits for the first batch.
      for (let i = 0; i < 7; i++) {
        all.push(
          await addSermon(
            owner.customContent,
            { url: `https://example.org/${i}`, title: `Item ${i}` },
            false
          )
        );
      }
      // Saved in the list's order, six at a time.
      const order = owner.customContent.items.value;
      const held = order[0]!;
      const waiting = order[6]!;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.hooks.beforeWrite = async (address) => {
        if (address === contentItemAddress(held.id)) {
          await gate;
        }
      };

      const group = owner.customContent.setItemsPublished(
        all.map((item) => item.id),
        true
      );
      await waitForCondition(
        () =>
          owner.customContent.items.value.find((i) => i.id === waiting.id)
            ?.status === "published"
      );
      const single = owner.customContent.setItemPublished(waiting.id, false);
      release();
      await Promise.all([group, single]);

      expect(
        owner.customContent.items.value.find((i) => i.id === waiting.id)?.status
      ).toBe("draft");
      expect(stored(server, owner.customContent, waiting.id)?.status).toBe(
        "draft"
      );
      expect(stored(server, owner.customContent, held.id)?.status).toBe(
        "published"
      );
    });

    it("publishes the chosen items to Discover, leaving out one without passages", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const { first, second, bare } = await drafts(owner.customContent);
      const other = await addSermon(
        owner.customContent,
        { url: "https://example.org/4", title: "Not chosen" },
        false
      );

      expect(
        await owner.customContent.setItemsPublished(
          [first.id, second.id, bare.id],
          true
        )
      ).toBe(2);

      expect(stored(server, owner.customContent, first.id)?.status).toBe(
        "published"
      );
      expect(stored(server, owner.customContent, bare.id)?.status).toBe(
        "draft"
      );
      expect(stored(server, owner.customContent, other.id)?.status).toBe(
        "draft"
      );
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title).sort()).toEqual(["First", "Second"]);
    });

    it("takes unpublished items out of Discover", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const first = await addSermon(owner.customContent, {
        url: "https://example.org/1",
        title: "First",
      });
      const second = await addSermon(owner.customContent, {
        url: "https://example.org/2",
        title: "Second",
      });

      expect(
        await owner.customContent.setItemsPublished([first.id], false)
      ).toBe(1);

      expect(stored(server, owner.customContent, first.id)?.status).toBe(
        "draft"
      );
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["Second"]);
      expect(second.status).toBe("published");
    });

    it("makes a category the main one, keeping the others, and can take them all off", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const sermons = await owner.customContent.addCategory("Sermons");
      const videos = await owner.customContent.addCategory("Videos");
      const both = await addSermon(owner.customContent, {
        url: "https://example.org/1",
        categoryIds: [sermons.id, videos.id],
      });
      const none = await addSermon(owner.customContent, {
        url: "https://example.org/2",
      });

      expect(
        await owner.customContent.setItemsCategory(
          [both.id, none.id],
          videos.id
        )
      ).toBe(2);
      expect(stored(server, owner.customContent, both.id)?.categoryIds).toEqual(
        [videos.id, sermons.id]
      );
      expect(stored(server, owner.customContent, none.id)?.categoryIds).toEqual(
        [videos.id]
      );
      // Already there: nothing to save.
      expect(
        await owner.customContent.setItemsCategory([none.id], videos.id)
      ).toBe(0);

      expect(await owner.customContent.setItemsCategory([both.id], null)).toBe(
        1
      );
      expect(stored(server, owner.customContent, both.id)?.categoryIds).toEqual(
        []
      );
      expect(stored(server, owner.customContent, both.id)?.status).toBe(
        "published"
      );
    });

    it("refuses a category the library doesn't have, and changes nothing", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const item = await addSermon(owner.customContent);

      await expect(
        owner.customContent.setItemsCategory([item.id], "cat_gone")
      ).rejects.toMatchObject({ code: "unknown_category" });
      expect(stored(server, owner.customContent, item.id)?.categoryIds).toEqual(
        []
      );
    });

    it("deletes the chosen items and takes them out of Discover", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const first = await addSermon(owner.customContent, {
        url: "https://example.org/1",
        title: "First",
      });
      const second = await addSermon(owner.customContent, {
        url: "https://example.org/2",
        title: "Second",
      });
      const kept = await addSermon(owner.customContent, {
        url: "https://example.org/3",
        title: "Kept",
      });

      expect(await owner.customContent.deleteItems([first.id, second.id])).toBe(
        2
      );

      expect(stored(server, owner.customContent, first.id)).toBeUndefined();
      expect(stored(server, owner.customContent, second.id)).toBeUndefined();
      expect(owner.customContent.items.value.map((i) => i.id)).toEqual([
        kept.id,
      ]);
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["Kept"]);
    });

    it("puts back an item it couldn't save, and says so, but saves the rest", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const { first, second } = await drafts(owner.customContent);
      server.failWritesTo.add(contentItemAddress(first.id));

      await expect(
        owner.customContent.setItemsPublished([first.id, second.id], true)
      ).rejects.toMatchObject({ code: "server_error" });

      expect(
        owner.customContent.items.value.find((i) => i.id === first.id)?.status
      ).toBe("draft");
      expect(stored(server, owner.customContent, second.id)?.status).toBe(
        "published"
      );
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["Second"]);
    });

    it("keeps an item it couldn't delete, and says so, but deletes the rest", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const { first, second } = await drafts(owner.customContent);
      server.failErasesTo.add(contentItemAddress(first.id));

      await expect(
        owner.customContent.deleteItems([first.id, second.id])
      ).rejects.toMatchObject({ code: "server_error" });

      expect(stored(server, owner.customContent, first.id)).toBeDefined();
      expect(
        owner.customContent.items.value.some((i) => i.id === first.id)
      ).toBe(true);
      expect(stored(server, owner.customContent, second.id)).toBeUndefined();
    });
  });

  describe("chapters too big for one record entry", () => {
    /**
     * Published items on John 3, stored as an import would leave them, then
     * the library opened again so the owner's editor knows about them.
     * Together they're well over CasualOS's 500 KB limit for one entry.
     */
    async function crowdedChapter(server: FakeRecordsServer, count: number) {
      const owner = await ownerWithLibrary(server);
      const recordName = owner.customContent.recordName.value!;
      const record = server.records.get(recordName)!;
      for (let i = 0; i < count; i++) {
        const id = `item-${i}`;
        record.set(contentItemAddress(id), {
          data: {
            id,
            url: `https://gracecommunity.org/sermons/${i}`,
            status: "published",
            title: `Born again, part ${i}`,
            description: "Nicodemus comes to Jesus by night. ".repeat(10),
            image: `https://gracecommunity.org/images/${"x".repeat(1000)}/${i}.jpg`,
            categoryIds: [],
            references: [ref({ book: "JHN", chapter: 3 })],
            createdAt: i,
            updatedAt: i,
          } satisfies ContentItem,
          markers: [CONTENT_ITEM_MARKER],
        });
      }
      await owner.customContent.openLibrary(recordName);
      await owner.customContent.rebuildIndex();
      return { ...owner, record };
    }

    it("are split into pages, and readers see every item once", async () => {
      const server = fakeRecordsServer();
      const owner = await crowdedChapter(server, 400);

      expect(owner.record.has(contentChapterAddress("JHN", 3, 2))).toBe(true);
      const pages = owner.customContent.chapterIndex.value?.pages?.["JHN.3"];
      expect(pages).toBeGreaterThan(1);
      expect(
        owner.record.has(contentChapterAddress("JHN", 3, pages! + 1))
      ).toBe(false);

      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 3);
      expect(results).toHaveLength(400);
      expect(new Set(results.map((r) => r.title)).size).toBe(400);
    });

    it("shrink back to one page when items are taken off", async () => {
      const server = fakeRecordsServer();
      const owner = await crowdedChapter(server, 400);
      const remaining = owner.customContent.items.value.slice(0, 2);
      for (const item of owner.customContent.items.value.slice(2)) {
        await owner.customContent.deleteItem(item.id);
      }

      expect(
        [...owner.record.keys()].filter((address) => address.startsWith("ch."))
      ).toEqual([contentChapterAddress("JHN", 3)]);
      expect(owner.customContent.chapterIndex.value?.pages).toBeUndefined();
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 3);
      expect(results.map((r) => r.title).sort()).toEqual(
        remaining.map((item) => item.title).sort()
      );
    });
  });

  describe("playlists and reading plans beside their passages", () => {
    /** A published library playlist, as its editor saves it. */
    async function publishedPlaylist(
      owner: Awaited<ReturnType<typeof ownerWithLibrary>>,
      overrides: Record<string, unknown> = {}
    ) {
      const library = owner.customContent.recordName.value!;
      await owner.os.recordData(
        library,
        "playlist_easter",
        {
          id: "playlist_easter",
          recordName: library,
          authorUserId: OWNER,
          title: "Holy Week",
          description: "A week with Jesus in Jerusalem",
          heroImageUrl: null,
          items: [],
          createdAtMs: 1,
          updatedAtMs: 1,
          ...overrides,
        },
        {
          marker: overrides.draft
            ? CONTENT_PLAYLIST_DRAFT_MARKER
            : PUBLIC_PLAYLIST_MARKER,
        }
      );
      await owner.customContent.reloadCollections();
      return library;
    }

    /** A published library reading plan and its metadata. */
    async function publishedPlan(
      owner: Awaited<ReturnType<typeof ownerWithLibrary>>
    ) {
      const library = owner.customContent.recordName.value!;
      const plan = {
        address: "plan_mark",
        recordName: library,
        authorUserId: OWNER,
        locale: "en",
        title: "Through Mark",
        description: null,
        cadenceOptions: [
          {
            id: "daily",
            label: "Daily",
            cadence: { segments: [{ type: "read", days: 1 }] },
          },
        ],
        status: "complete",
        createdAtMs: 1,
        updatedAtMs: 1,
        sessions: [
          {
            id: "s1",
            readings: [
              {
                id: "r1",
                item: {
                  type: "bible-verse",
                  ref: { bookId: "MRK", chapter: 1 },
                },
              },
            ],
          },
        ],
      };
      await owner.os.recordData(library, "plan_mark", plan, {
        marker: PUBLIC_READING_PLAN_MARKER,
      });
      const { sessions: _sessions, ...metadata } = plan;
      await owner.os.recordData(library, "plan_mark_metadata", metadata, {
        marker: PUBLIC_READING_PLAN_METADATA_MARKER,
      });
      await owner.customContent.reloadCollections();
      return library;
    }

    it("shows a published playlist beside its passages, and opens it in Seed Bible", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const library = await publishedPlaylist(owner);

      await owner.customContent.setPlaylistPassages("playlist_easter", [
        { book: "MRK", chapter: 11, verse: 1, endVerse: 11 },
      ]);

      const reader = await readerOf(server, owner);
      const [result] = await discoverContent(reader.discover, "MRK", 11);
      expect(result).toMatchObject({
        title: "Holy Week",
        description: "A week with Jesus in Jerusalem",
        contentType: customContentTypeId(library, COLLECTIONS_ID),
        verses: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      });
      expect(result?.media).toBeUndefined();
      result!.onClick!();
      expect(reader.openSharedPage).toHaveBeenCalledWith(
        "playlist",
        `${library}.playlist_easter`,
        "Holy Week"
      );
      expect(await discoverContent(reader.discover, "MRK", 12)).toEqual([]);
      expect(owner.customContent.chapterIndex.value?.chapters["MRK.11"]).toBe(
        1
      );
    });

    it("keeps a draft out of Discover until it's published, and takes it out when unpublished", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await publishedPlaylist(owner, { draft: true });
      await owner.customContent.setPlaylistPassages("playlist_easter", [
        { book: "MRK", chapter: 11 },
      ]);
      expect(
        await discoverContent(
          (await readerOf(server, owner)).discover,
          "MRK",
          11
        )
      ).toEqual([]);

      await owner.customContent.setPlaylistPublished("playlist_easter", true);
      expect(
        (
          await discoverContent(
            (await readerOf(server, owner)).discover,
            "MRK",
            11
          )
        ).map((result) => result.title)
      ).toEqual(["Holy Week"]);

      await owner.customContent.setPlaylistPublished("playlist_easter", false);
      expect(
        await discoverContent(
          (await readerOf(server, owner)).discover,
          "MRK",
          11
        )
      ).toEqual([]);
    });

    it("moves a reading plan to the passages it's given, and off them when it's deleted", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const library = await publishedPlan(owner);
      await owner.customContent.setReadingPlanPassages("plan_mark", [
        { book: "JHN", chapter: 3 },
      ]);

      await owner.customContent.setReadingPlanPassages("plan_mark", [
        { book: "JHN", chapter: 4 },
      ]);
      const reader = await readerOf(server, owner);
      expect(await discoverContent(reader.discover, "JHN", 3)).toEqual([]);
      const [result] = await discoverContent(reader.discover, "JHN", 4);
      result!.onClick!();
      expect(reader.openSharedPage).toHaveBeenCalledWith(
        "readingPlan",
        `${library}.plan_mark`,
        "Through Mark"
      );

      await owner.customContent.deleteReadingPlan("plan_mark");
      expect(
        await discoverContent(
          (await readerOf(server, owner)).discover,
          "JHN",
          4
        )
      ).toEqual([]);
    });

    it("keeps a playlist on its chapter when a link there is published", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await publishedPlaylist(owner);
      await owner.customContent.setPlaylistPassages("playlist_easter", [
        { book: "JHN", chapter: 10 },
      ]);

      await addSermon(owner.customContent);

      const reader = await readerOf(server, owner);
      expect(
        (await discoverContent(reader.discover, "JHN", 10))
          .map((result) => result.title)
          .sort()
      ).toEqual(["Holy Week", "The Good Shepherd"]);
    });

    it("features a playlist and a reading plan at the top of the reader on their passages, and opens them in Seed Bible", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const library = await publishedPlaylist(owner);
      await publishedPlan(owner);
      await owner.customContent.setPlaylistPassages("playlist_easter", [
        { book: "MRK", chapter: 11 },
      ]);
      await owner.customContent.setReadingPlanPassages("plan_mark", [
        { book: "MRK", chapter: 11 },
      ]);

      await owner.customContent.setPlaylistFeatured(
        "playlist_easter",
        "reader",
        true
      );
      await owner.customContent.setReadingPlanFeatured(
        "plan_mark",
        "reader",
        true
      );

      expect(
        owner.customContent.playlists.value.find(
          (p) => p.id === "playlist_easter"
        )?.featured
      ).toBe(true);
      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "MRK", 11);
      expect(results.map((r) => [r.title, r.featured]).sort()).toEqual([
        ["Holy Week", true],
        ["Through Mark", true],
      ]);
      results.find((r) => r.title === "Through Mark")!.onClick!();
      expect(reader.openSharedPage).toHaveBeenCalledWith(
        "readingPlan",
        `${library}.plan_mark`,
        "Through Mark"
      );
    });

    it("stops featuring a playlist, which then shows among Discover's results again", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await publishedPlaylist(owner, { featured: true });
      await owner.customContent.setPlaylistPassages("playlist_easter", [
        { book: "MRK", chapter: 11 },
      ]);
      const before = await readerOf(server, owner);
      expect(
        (await discoverContent(before.discover, "MRK", 11))[0]?.featured
      ).toBe(true);

      await owner.customContent.setPlaylistFeatured(
        "playlist_easter",
        "reader",
        false
      );

      const after = await readerOf(server, owner);
      const [result] = await discoverContent(after.discover, "MRK", 11);
      expect(result?.title).toBe("Holy Week");
      expect(result?.featured).toBeUndefined();
    });

    it("lists a featured playlist on Today even without passages, until it's no longer featured", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const library = await publishedPlaylist(owner);

      await owner.customContent.setPlaylistFeatured(
        "playlist_easter",
        "today",
        true
      );

      const reader = await readerOf(server, owner);
      expect(reader.customContent.activeLibrary.value?.featured).toEqual([
        expect.objectContaining({
          title: "Holy Week",
          description: "A week with Jesus in Jerusalem",
          collection: {
            kind: "playlist",
            locator: `${library}.playlist_easter`,
          },
        }),
      ]);
      // On no chapter, so nowhere in the reader.
      expect(owner.customContent.chapterIndex.value?.chapters).toEqual({});

      await owner.customContent.setPlaylistFeatured(
        "playlist_easter",
        "today",
        false
      );
      const after = await readerOf(server, owner);
      expect(after.customContent.activeLibrary.value?.featured).toEqual([]);
    });

    it("doesn't list a playlist on Today that's featured only in the reader", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await publishedPlaylist(owner);
      await owner.customContent.setPlaylistPassages("playlist_easter", [
        { book: "MRK", chapter: 11 },
      ]);

      await owner.customContent.setPlaylistFeatured(
        "playlist_easter",
        "reader",
        true
      );

      const reader = await readerOf(server, owner);
      expect(reader.customContent.activeLibrary.value?.featured).toEqual([]);
      expect(
        (await discoverContent(reader.discover, "MRK", 11))[0]?.featured
      ).toBe(true);
    });

    it("doesn't feature a draft playlist until it's published", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await publishedPlaylist(owner, { draft: true });
      await owner.customContent.setPlaylistPassages("playlist_easter", [
        { book: "MRK", chapter: 11 },
      ]);
      await owner.customContent.setPlaylistFeatured(
        "playlist_easter",
        "reader",
        true
      );

      const draft = await readerOf(server, owner);
      expect(await discoverContent(draft.discover, "MRK", 11)).toEqual([]);

      await owner.customContent.setPlaylistPublished("playlist_easter", true);
      const published = await readerOf(server, owner);
      expect(
        (await discoverContent(published.discover, "MRK", 11))[0]?.featured
      ).toBe(true);
    });
  });

  describe("reporting what visitors open and watch", () => {
    const capture = vi.fn();

    beforeEach(() => {
      capture.mockClear();
      vi.stubGlobal("posthog", {
        capture,
        identify: vi.fn(),
        register_for_session: vi.fn(),
        unregister_for_session: vi.fn(),
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("reports an opened video and the time it's watched", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=abc123",
        title: "Video sermon",
      });
      const reader = await readerOf(server, owner);
      const [result] = await discoverContent(reader.discover, "JHN", 10);
      capture.mockClear();

      result!.onClick!();
      expect(capture.mock.calls).toEqual([
        [
          "content_opened",
          {
            contentItemId: saved.id,
            contentTitle: "Video sermon",
            contentKind: "video",
            openedFrom: "discover",
          },
        ],
      ]);

      reader.discover.inlineVideo.value!.onWatched!(42);
      expect(capture).toHaveBeenLastCalledWith("content_watched", {
        contentItemId: saved.id,
        contentTitle: "Video sermon",
        contentKind: "video",
        seconds: 42,
      });
    });

    it("reports a featured link as opened from the reader", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, { featured: true });
      const reader = await readerOf(server, owner);
      const [result] = await discoverContent(reader.discover, "JHN", 10);
      capture.mockClear();

      result!.onClick!();

      expect(capture).toHaveBeenCalledWith(
        "content_opened",
        expect.objectContaining({
          contentKind: "link",
          openedFrom: "reader_featured",
        })
      );
    });
  });

  describe("featured items", () => {
    it("marks a featured item for the top of the reader, and plays its video beside the text", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=abc123",
        title: "Video sermon",
        featured: true,
      });
      await addSermon(owner.customContent, {
        url: "https://gracecommunity.org/sermons/i-am-the-door",
        title: "I Am the Door",
      });

      const reader = await readerOf(server, owner);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => [r.title, r.featured]).sort()).toEqual([
        ["I Am the Door", undefined],
        ["Video sermon", true],
      ]);
      results.find((r) => r.title === "Video sermon")!.onClick!();
      expect(reader.discover.inlineVideo.value).toMatchObject({
        title: "Video sermon",
        url: "https://www.youtube.com/watch?v=abc123",
      });
      expect(reader.modals.modals.value).toEqual([]);
    });

    it("doesn't show a featured draft to readers", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, { featured: true }, false);

      const reader = await readerOf(server, owner);
      expect(await discoverContent(reader.discover, "JHN", 10)).toEqual([]);
    });

    it("features a published item and stops featuring it, keeping the choice through later edits", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent);

      expect(
        await owner.customContent.setItemsFeatured([saved.id], "reader", true)
      ).toBe(1);
      // An edit from a form that doesn't say keeps it featured.
      await owner.customContent.saveItem({ ...saved, title: "Renamed" });
      const featured = await readerOf(server, owner);
      expect(await discoverContent(featured.discover, "JHN", 10)).toEqual([
        expect.objectContaining({ title: "Renamed", featured: true }),
      ]);

      await owner.customContent.setItemsFeatured([saved.id], "reader", false);
      const plain = await readerOf(server, owner);
      const [result] = await discoverContent(plain.discover, "JHN", 10);
      expect(result?.title).toBe("Renamed");
      expect(result?.featured).toBeUndefined();
      expect(owner.customContent.items.value[0]?.featured).toBeUndefined();
    });

    it("lists every published featured item for Today, newest first", async () => {
      // Each save a second after the last: two saved in the same millisecond
      // have no "newest", and their order would come down to chance.
      let clock = Date.now();
      vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.customContent.setDefaultAuthor("Grace Community");
      await addSermon(owner.customContent, {
        url: "https://www.youtube.com/watch?v=abc123",
        title: "Video sermon",
        featuredOnToday: true,
        playInline: false,
      });
      await addSermon(owner.customContent, {
        url: "https://gracecommunity.org/sermons/door",
        title: "I Am the Door",
        featuredOnToday: true,
      });
      await addSermon(owner.customContent, {
        url: "https://gracecommunity.org/sermons/plain",
        title: "Not featured",
      });
      await addSermon(
        owner.customContent,
        {
          url: "https://gracecommunity.org/sermons/draft",
          title: "Featured draft",
          featuredOnToday: true,
        },
        false
      );

      const reader = await readerOf(server, owner);
      const featured = reader.customContent.activeLibrary.value!.featured;
      expect(featured.map((entry) => entry.title)).toEqual([
        "I Am the Door",
        "Video sermon",
      ]);
      expect(featured[1]).toMatchObject({
        url: "https://www.youtube.com/watch?v=abc123",
        mediaKind: "embed",
        playInline: false,
        author: "Grace Community",
        reference: { book: "JHN", chapter: 10, verse: 1, endVerse: 18 },
      });
      expect(featured[1]!.collection).toBeUndefined();
    });

    it("keeps the library in Discover when the featured list can't be read", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, { featuredOnToday: true });
      server.throwReadsFrom.add("featured");

      const reader = await readerOf(server, owner);

      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => r.title)).toEqual(["The Good Shepherd"]);
      expect(reader.customContent.activeLibrary.value?.featured).toEqual([]);
    });

    it("features an item on Today and at the top of the reader separately", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const onToday = await addSermon(owner.customContent, {
        title: "On Today only",
      });
      const inReader = await addSermon(owner.customContent, {
        url: "https://gracecommunity.org/sermons/door",
        title: "In the reader only",
        featured: true,
      });

      await owner.customContent.setItemsFeatured([onToday.id], "today", true);

      const reader = await readerOf(server, owner);
      expect(
        reader.customContent.activeLibrary.value!.featured.map((e) => e.title)
      ).toEqual(["On Today only"]);
      const results = await discoverContent(reader.discover, "JHN", 10);
      expect(results.map((r) => [r.title, r.featured]).sort()).toEqual([
        ["In the reader only", true],
        ["On Today only", undefined],
      ]);

      // Taking one off Today leaves the other's place in the reader alone.
      await owner.customContent.setItemsFeatured([onToday.id], "today", false);
      await owner.customContent.setItemsFeatured([inReader.id], "today", true);
      const after = await readerOf(server, owner);
      expect(
        after.customContent.activeLibrary.value!.featured.map((e) => e.title)
      ).toEqual(["In the reader only"]);
      expect(
        (await discoverContent(after.discover, "JHN", 10)).find(
          (r) => r.title === "In the reader only"
        )?.featured
      ).toBe(true);
    });

    it("keeps an item on Today through an edit that doesn't say", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent, {
        featuredOnToday: true,
      });

      await owner.customContent.saveItem({ ...saved, title: "Renamed" });

      expect(owner.customContent.items.value[0]?.featuredOnToday).toBe(true);
      const reader = await readerOf(server, owner);
      expect(
        reader.customContent.activeLibrary.value!.featured.map((e) => e.title)
      ).toEqual(["Renamed"]);
    });

    it("leaves items alone that are already as asked", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const saved = await addSermon(owner.customContent, { featured: true });

      expect(
        await owner.customContent.setItemsFeatured([saved.id], "reader", true)
      ).toBe(0);
    });
  });

  describe("categories", () => {
    it("moves items of a removed category into Other", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const kids = await owner.customContent.addCategory("Kids");
      await addSermon(owner.customContent, { categoryIds: [kids.id] });
      await owner.customContent.removeCategory(kids.id);

      expect(owner.customContent.items.value[0]?.categoryIds).toEqual([]);
      const reader = await readerOf(server, owner);
      expect(reader.discover.contentTypes.value.map((t) => t.id)).toEqual([
        customContentTypeId(
          owner.customContent.recordName.value!,
          UNCATEGORIZED_ID
        ),
        customContentTypeId(
          owner.customContent.recordName.value!,
          COLLECTIONS_ID
        ),
      ]);
      const [result] = await discoverContent(reader.discover, "JHN", 10);
      expect(result?.contentType).toBe(
        customContentTypeId(
          owner.customContent.recordName.value!,
          UNCATEGORIZED_ID
        )
      );
    });
  });

  describe("reopening and deleting", () => {
    it("loads what was saved when the library is opened again", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await owner.customContent.addCategory("Sermons");
      await addSermon(owner.customContent);
      const recordName = owner.customContent.recordName.value!;

      const again = createApp(server, { userId: OWNER });
      await again.customContent.openLibrary(recordName);
      expect(again.customContent.status.value).toBe("ready");
      expect(again.customContent.items.value.map((i) => i.title)).toEqual([
        "The Good Shepherd",
      ]);
      expect(
        again.customContent.manifest.value?.categories.map((c) => c.name)
      ).toEqual(["Sermons"]);
    });

    it("says the library is missing rather than failing when its record is gone", async () => {
      const server = fakeRecordsServer();
      const app = createApp(server, { userId: OWNER });
      await app.customContent.openLibrary("seedbible-content-gone");
      expect(app.customContent.status.value).toBe("missing");
    });

    it("closes the library, letting go of the owner's drafts, when they sign out", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent, {}, false);

      owner.login.userId.value = null;

      expect(owner.customContent.status.value).toBe("closed");
      expect(owner.customContent.items.value).toEqual([]);
      expect(owner.customContent.manifest.value).toBeNull();
    });

    it("says so, and keeps the library open to try again, when part of it can't be erased", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const item = await addSermon(owner.customContent);
      const recordName = owner.customContent.recordName.value!;
      server.failErasesTo.add(contentItemAddress(item.id));

      await expect(owner.customContent.deleteLibrary()).rejects.toMatchObject({
        code: "delete_incomplete",
      });
      const saved = server.records
        .get(owner.customizationRecord)!
        .get(owner.customizationId)!;
      expect(
        (saved.data as { contentRecordName?: string }).contentRecordName
      ).toBe(recordName);
      expect(owner.customContent.status.value).toBe("ready");

      server.failErasesTo.clear();
      await owner.customContent.deleteLibrary();
      expect(server.records.get(recordName)?.size).toBe(0);
      expect(owner.customContent.status.value).toBe("closed");
    });

    it("lists the notes written for the Custom Branding, newest change first, and nothing that isn't one", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const recordName = owner.customContent.recordName.value!;
      const library = server.records.get(recordName)!;
      const note = (id: string, updatedAtMs: number) => ({
        data: {
          id,
          bookId: "ROM",
          chapterNumber: 8,
          data: { type: "comment", html: `<p>${id}</p>`, updatedAtMs },
        },
        markers: [getAnnotationMarker("ROM", 8), BRANDING_ANNOTATION_MARKER],
      });
      library.set("annotation_old", note("annotation_old", 1));
      library.set("annotation_new", note("annotation_new", 2));
      library.set("broken", {
        data: { title: "Not a note" },
        markers: [BRANDING_ANNOTATION_MARKER],
      });

      const again = createApp(server, { userId: OWNER });
      await again.customContent.openLibrary(recordName);
      await waitForCondition(() => again.customContent.notes.value.length > 0);

      expect(again.customContent.notes.value.map((n) => n.id)).toEqual([
        "annotation_new",
        "annotation_old",
      ]);

      library.delete("annotation_new");
      await again.customContent.refreshNotes();
      expect(again.customContent.notes.value.map((n) => n.id)).toEqual([
        "annotation_old",
      ]);

      again.customContent.closeLibrary();
      expect(again.customContent.notes.value).toEqual([]);
    });

    it("erases the notes written for the Custom Branding along with it", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      const recordName = owner.customContent.recordName.value!;
      server.records.get(recordName)!.set("annotation_1", {
        data: { id: "annotation_1", bookId: "ROM", chapterNumber: 8 },
        markers: [getAnnotationMarker("ROM", 8), BRANDING_ANNOTATION_MARKER],
      });

      await owner.customContent.deleteLibrary();

      expect(server.records.get(recordName)?.has("annotation_1")).toBe(false);
    });

    it("erases the library and unlinks it from the Custom Branding", async () => {
      const server = fakeRecordsServer();
      const owner = await ownerWithLibrary(server);
      await addSermon(owner.customContent);
      const recordName = owner.customContent.recordName.value!;

      await owner.customContent.deleteLibrary();

      expect(server.records.get(recordName)?.size).toBe(0);
      const saved = server.records
        .get(owner.customizationRecord)!
        .get(owner.customizationId)!;
      expect(
        (saved.data as { contentRecordName?: string }).contentRecordName
      ).toBeUndefined();
      expect(owner.customContent.status.value).toBe("closed");
      await waitForCondition(() => owner.discover.providers.value.length === 0);
    });
  });
});
