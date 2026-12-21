// @vitest-environment node
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { clearPlaylistCache } from "../../../../workers/content-import/src/youtube";
import { handleRequest } from "../../../../workers/content-import/src/api";
import { clearCrawlCache } from "../../../../workers/content-import/src/siteImports";
import { createContentImportClient } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";
import {
  parseImportCsv,
  parsePastedLinks,
} from "@packages/seed-bible/seed-bible/managers/customContent/importEntries";
import { contentChapterAddress } from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import { runCleanup } from "../../../../workers/content-import/src/cleanup";
import { FEED_CHECK_INTERVAL_MS } from "../../../../workers/content-import/src/feeds/feedStore";
import {
  APP_ORIGIN,
  createFakeCasualOS,
  createServiceKey,
  createTestWorker,
} from "../../content-import-worker/harness";
import {
  createApp,
  fakeRecordsServer,
  OWNER,
  waitForCondition,
} from "./testUtils/customContentApp";

/**
 * The editor's manager, the import worker and CasualOS together: the
 * browser side talks to the worker's real request handler, and both sides
 * read and write one in-memory CasualOS.
 */
async function setup(options: { serviceAccounts?: boolean } = {}) {
  const server = fakeRecordsServer();
  const key = options.serviceAccounts ? createServiceKey() : null;
  const casualos = createFakeCasualOS({
    records: server.records,
    serviceKey: key?.config,
  });
  const worker = createTestWorker(casualos);
  worker.env.SERVICE_KEY_ID = key?.keyId;
  worker.env.SERVICE_PRIVATE_KEY = key?.privateKey;
  const importService = createContentImportClient(
    "https://import.test",
    (url, init) =>
      handleRequest(
        new Request(String(url), {
          ...init,
          headers: {
            ...(init?.headers as Record<string, string>),
            Origin: APP_ORIGIN,
          },
        }),
        worker.env,
        worker.deps
      )
  );
  const owner = createApp(server, {
    userId: OWNER,
    importService,
    importPollMs: 5,
  });
  owner.os.sessionKey.value = casualos.signIn(OWNER);
  const created = await owner.customizations.create();
  owner.customizations.startEditing(created.id);
  await owner.customContent.createLibrary();
  const recordName = owner.customContent.recordName.value!;
  // The browser-side fake made the record; the worker's side needs to know
  // who owns it: the branding's studio, where the owner is the admin.
  const studioId = owner.customizations.editingCustomization.value!.studioId!;
  casualos.createStudio(studioId, { [OWNER]: "admin" });
  casualos.createRecord(recordName, studioId);
  return {
    server,
    casualos,
    worker,
    owner,
    recordName,
  };
}

beforeEach(() => {
  clearPlaylistCache();
  clearCrawlCache();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("importing into a content library", () => {
  it("adds pasted links for review, and the editor picks them up as they land", async () => {
    const { owner, worker, casualos } = await setup();
    casualos.previews.set("https://example.org/good-shepherd", {
      title: "The Good Shepherd",
    });

    const summary = await owner.customContent.importEntries(
      parsePastedLinks(
        "https://example.org/good-shepherd\nhttps://example.org/second"
      ).entries
    );
    expect(summary.queued).toBe(2);
    expect(owner.customContent.importProgress.value?.status).toBe("running");

    await worker.drain();
    await waitForCondition(
      () => owner.customContent.importProgress.value?.status === "done"
    );
    await waitForCondition(() => owner.customContent.items.value.length === 2);
    expect(
      owner.customContent.items.value.map((item) => [item.title, item.status])
    ).toContainEqual(["The Good Shepherd", "needs_review"]);
  });

  it("skips links already in the library without sending them", async () => {
    const { owner, worker } = await setup();
    await owner.customContent.saveItem({
      url: "https://www.youtube.com/watch?v=1e5paRyGr0A",
      title: "Already here",
      description: "",
      categoryIds: [],
      references: [],
    });

    const summary = await owner.customContent.importEntries([
      { url: "https://youtu.be/1e5paRyGr0A" },
      { url: "https://example.org/new" },
    ]);
    expect(summary).toMatchObject({ queued: 1, alreadyInLibrary: 1 });
    expect(worker.sent).toHaveLength(1);
  });

  it("brings a CSV's categories and passages along, and publishing puts it in Discover", async () => {
    const { owner, worker, server, recordName } = await setup();
    await owner.customContent.addCategory("Sermons");
    const csv = parseImportCsv(
      [
        "url,title,categories,passages",
        'https://example.org/a,The Good Shepherd,"Sermons; Podcasts","John 10:1-18; Not 99"',
      ].join("\n")
    )!;

    const summary = await owner.customContent.importEntries(csv.entries);
    expect(summary.unknownCategories).toEqual(["Podcasts"]);
    expect(summary.unrecognizedPassages).toEqual(["Not 99"]);
    await worker.drain();
    await waitForCondition(() => owner.customContent.items.value.length === 1);

    const imported = owner.customContent.items.value[0]!;
    expect(imported.categoryIds).toHaveLength(1);
    expect(imported.references).toMatchObject([
      { book: "JHN", chapter: 10, verse: 1, endVerse: 18 },
    ]);

    // Publishing goes through the worker's library writer.
    await owner.customContent.setItemPublished(imported.id, true);
    expect(
      server.records.get(recordName)!.has(contentChapterAddress("JHN", 10))
    ).toBe(true);
    expect(owner.customContent.chapterIndex.value?.chapters).toEqual({
      "JHN.10": 1,
    });
    // What a reader's Discover reads for John 10 (Discover itself is
    // covered in CustomContentManager.test.tsx, which runs with a DOM).
    const chapter = server.records
      .get(recordName)!
      .get(contentChapterAddress("JHN", 10))?.data as {
      entries: { title: string }[];
    };
    expect(chapter.entries.map((entry) => entry.title)).toEqual([
      "The Good Shepherd",
    ]);
  });

  it("gives each link its CSV row's language, else the one chosen for the import", async () => {
    const { owner, worker } = await setup();
    const csv = parseImportCsv(
      [
        "url,title,language",
        "https://example.org/a,A,Spanish",
        "https://example.org/b,B,pt-BR",
        "https://example.org/c,C,Klingonese",
        "https://example.org/d,D,",
      ].join("\n")
    )!;

    const summary = await owner.customContent.importEntries(csv.entries, {
      language: "fr",
    });
    expect(summary.unrecognizedLanguages).toEqual(["Klingonese"]);
    await worker.drain();
    await waitForCondition(() => owner.customContent.items.value.length === 4);

    expect(
      Object.fromEntries(
        owner.customContent.items.value.map((item) => [
          item.title,
          item.metadata?.language,
        ])
      )
    ).toEqual({ A: "es", B: "pt", C: "fr", D: "fr" });
  });

  it("shows a CSV row's link only to readers of the translation it names", async () => {
    const { owner, worker } = await setup();
    const catalog = [
      { id: "BSB", shortName: "BSB", language: "eng" },
      { id: "spa_rvg", shortName: "RVG", language: "spa" },
      { id: "por_nvi", shortName: "NVI", language: "por" },
      { id: "ita_nvi", shortName: "NVI", language: "ita" },
    ] as Translation[];
    const csv = parseImportCsv(
      [
        "url,title,language,translation",
        "https://example.org/a,A,,bsb",
        "https://example.org/b,B,,RVG",
        // A language column says more about the content than its Bible.
        "https://example.org/c,C,French,spa_rvg",
        // Two translations share this short name.
        "https://example.org/d,D,,NVI",
      ].join("\n")
    )!;

    const summary = await owner.customContent.importEntries(csv.entries, {
      translations: catalog,
    });
    expect(summary.unrecognizedTranslations).toEqual(["NVI"]);
    await worker.drain();
    await waitForCondition(() => owner.customContent.items.value.length === 4);

    expect(
      Object.fromEntries(
        owner.customContent.items.value.map((item) => [
          item.title,
          [item.filter ?? "default", item.metadata ?? {}],
        ])
      )
    ).toEqual({
      A: ["translation", { language: "en", translation: "BSB" }],
      B: ["translation", { language: "es", translation: "spa_rvg" }],
      C: ["translation", { language: "fr", translation: "spa_rvg" }],
      D: ["default", {}],
    });
  });

  it("shows imported links to the audience chosen for the import, unless a CSV row names its own translation", async () => {
    const { owner, worker } = await setup();
    const csv = parseImportCsv(
      [
        "url,title,translation",
        "https://example.org/a,A,",
        "https://example.org/b,B,BSB",
      ].join("\n")
    )!;

    await owner.customContent.importEntries(csv.entries, {
      translations: [
        { id: "BSB", shortName: "BSB", language: "eng" },
      ] as Translation[],
      audience: { filter: "always" },
    });
    await worker.drain();
    await waitForCondition(() => owner.customContent.items.value.length === 2);

    expect(
      Object.fromEntries(
        owner.customContent.items.value.map((item) => [
          item.title,
          [item.filter, item.metadata?.translation],
        ])
      )
    ).toEqual({ A: ["always", undefined], B: ["translation", "BSB"] });
  });

  it("imports links for one translation's readers when the import chooses it", async () => {
    const { owner, worker } = await setup();
    await owner.customContent.importEntries(
      [{ url: "https://example.org/a" }],
      { audience: { filter: "translation", translation: "spa_rvg" } }
    );
    await worker.drain();
    await waitForCondition(() => owner.customContent.items.value.length === 1);
    const [item] = owner.customContent.items.value;
    expect(item?.filter).toBe("translation");
    expect(item?.metadata?.translation).toBe("spa_rvg");
  });

  it("pauses when the session ends and finishes after the owner continues it", async () => {
    const { owner, worker, casualos } = await setup();
    await owner.customContent.importEntries([
      { url: "https://example.org/a" },
      { url: "https://example.org/b" },
    ]);
    casualos.endSession(owner.os.sessionKey.value!);
    await worker.drain();

    // The owner signs in again; the editor notices the pause on its next check.
    owner.os.sessionKey.value = casualos.signIn(OWNER, "again");
    await waitForCondition(
      () => owner.customContent.importProgress.value?.status === "paused_signin"
    );
    await owner.customContent.resumeImport();
    await worker.drain();
    await waitForCondition(
      () => owner.customContent.importProgress.value?.status === "done"
    );
    await waitForCondition(() => owner.customContent.items.value.length === 2);
  });

  it("finishes without the owner when the worker can run it as the branding's studio account", async () => {
    const { owner, worker, casualos } = await setup({ serviceAccounts: true });
    await owner.customContent.importEntries([
      { url: "https://example.org/a" },
      { url: "https://example.org/b" },
    ]);
    casualos.endSession(owner.os.sessionKey.value!);
    await worker.drain();

    owner.os.sessionKey.value = casualos.signIn(OWNER, "again");
    await waitForCondition(
      () => owner.customContent.importProgress.value?.status === "done"
    );
    await waitForCondition(() => owner.customContent.items.value.length === 2);
  });

  it("finds the importer taken out of the team, and putting it back carries the paused import on", async () => {
    const { owner, worker, casualos } = await setup({ serviceAccounts: true });
    const studioId = owner.customizations.editingCustomization.value!.studioId!;
    await owner.customContent.importEntries([
      { url: "https://example.org/a" },
      { url: "https://example.org/b" },
    ]);
    casualos.studios.get(studioId)!.delete("service-1");
    await worker.drain();
    await waitForCondition(
      () => owner.customContent.importProgress.value?.status === "paused_signin"
    );

    await owner.customContent.checkStudioImporter(studioId);
    expect(owner.customContent.studioImporters.value.get(studioId)).toBe(
      "removed"
    );

    await owner.customContent.restoreStudioImporter(studioId);
    expect(owner.customContent.studioImporters.value.get(studioId)).toBe(
      "active"
    );
    expect(casualos.studios.get(studioId)!.get("service-1")).toBe("member");
    expect(owner.customContent.importProgress.value?.status).toBe("running");
    casualos.endSession(owner.os.sessionKey.value!);
    await worker.drain();
    owner.os.sessionKey.value = casualos.signIn(OWNER, "again");
    await waitForCondition(
      () => owner.customContent.importProgress.value?.status === "done"
    );
    await waitForCondition(() => owner.customContent.items.value.length === 2);
  });

  it("trims an over-long CSV title instead of failing the whole import", async () => {
    const { owner, worker } = await setup();
    await owner.customContent.importEntries([
      { url: "https://example.org/a", title: "x".repeat(400) },
      { url: "https://example.org/b" },
    ]);
    await worker.drain();
    await waitForCondition(() => owner.customContent.items.value.length === 2);
    expect(
      owner.customContent.items.value.find(
        (item) => item.url === "https://example.org/a"
      )?.title
    ).toHaveLength(300);
  });

  it("finds a running import again when the library is reopened", async () => {
    const { owner, recordName } = await setup();
    await owner.customContent.importEntries([{ url: "https://example.org/a" }]);
    const id = owner.customContent.importProgress.value?.id;

    owner.customContent.closeLibrary();
    expect(owner.customContent.importProgress.value).toBeNull();
    await owner.customContent.openLibrary(recordName);
    expect(owner.customContent.importProgress.value?.id).toBe(id);
  });

  it("stops an import when the owner cancels it", async () => {
    const { owner, worker } = await setup();
    await owner.customContent.importEntries([
      { url: "https://example.org/a" },
      { url: "https://example.org/b" },
    ]);
    await owner.customContent.cancelImport();
    expect(owner.customContent.importProgress.value?.status).toBe("cancelled");
    await worker.drain();
    expect(owner.customContent.items.value).toEqual([]);
  });

  describe("from a YouTube playlist", () => {
    const PLAYLIST = "PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp";
    const LINK = `https://youtube.com/playlist?list=${PLAYLIST}&si=x`;

    it("skips videos already in the library, including ones added after the lookup", async () => {
      const { owner, worker } = await setup();
      worker.youtube.playlists.set(PLAYLIST, {
        title: "LUMO - Gospel of Mark",
        channel: "LUMO",
        items: [1, 2, 3].map((chapter) => ({
          videoId: `mark${chapter}`,
          title: `Gospel of Mark - Chapter ${chapter} | LUMO Gospel Films`,
          channel: "LUMO",
        })),
      });
      const saveVideo = (url: string) =>
        owner.customContent.saveItem({
          url,
          title: "Added by hand",
          description: "",
          categoryIds: [],
          references: [],
        });
      await saveVideo("https://youtu.be/mark1");

      const preview = await owner.customContent.findPlaylist(LINK);
      expect(
        preview.videos.map((video) => [video.videoId, video.alreadyInLibrary])
      ).toEqual([
        ["mark1", true],
        ["mark2", false],
        ["mark3", false],
      ]);

      // Added while the owner was looking at the list.
      await saveVideo("https://www.youtube.com/watch?v=mark2");
      const summary = await owner.customContent.importPlaylist(preview);
      expect(summary).toMatchObject({ queued: 1, alreadyInLibrary: 2 });

      await worker.drain();
      await waitForCondition(
        () => owner.customContent.importProgress.value?.status === "done"
      );
      await waitForCondition(
        () => owner.customContent.items.value.length === 3
      );
      expect(
        owner.customContent.items.value
          .filter((item) => item.origin?.kind === "playlist")
          .map((item) => [item.url, item.references])
      ).toEqual([
        [
          "https://www.youtube.com/watch?v=mark3",
          [{ book: "MRK", chapter: 3, source: "explicit", confidence: 1 }],
        ],
      ]);
    });

    it("gives each video the language YouTube lists, unless the owner chose one for all", async () => {
      const languagesAfterImport = async (language?: string) => {
        const { owner, worker } = await setup();
        worker.youtube.playlists.set(PLAYLIST, {
          title: "Sermones",
          channel: "Iglesia",
          items: [
            {
              videoId: "a",
              title: "A",
              channel: "Iglesia",
              audioLanguage: "es",
            },
            { videoId: "b", title: "B", channel: "Iglesia" },
          ],
        });
        const preview = await owner.customContent.findPlaylist(LINK);
        expect(preview.videos.map((video) => video.language)).toEqual([
          "es",
          undefined,
        ]);
        await owner.customContent.importPlaylist(
          preview,
          language ? { language } : {}
        );
        await worker.drain();
        await waitForCondition(
          () => owner.customContent.items.value.length === 2
        );
        return Object.fromEntries(
          owner.customContent.items.value.map((item) => [
            item.url.slice(-1),
            item.metadata?.language ?? null,
          ])
        );
      };

      expect(await languagesAfterImport()).toEqual({ a: "es", b: null });
      clearPlaylistCache();
      expect(await languagesAfterImport("en")).toEqual({ a: "en", b: "en" });
    });

    it("keeps each video's length for Discover, until its link changes", async () => {
      const { owner, worker, server, recordName } = await setup();
      worker.youtube.playlists.set(PLAYLIST, {
        title: "LUMO - Gospel of Mark",
        channel: "LUMO",
        items: [
          {
            videoId: "mark1",
            title: "Gospel of Mark - Chapter 1",
            channel: "LUMO",
            duration: "PT26M52S",
          },
        ],
      });
      const preview = await owner.customContent.findPlaylist(LINK);
      expect(preview.videos[0]?.durationSeconds).toBe(1612);
      await owner.customContent.importPlaylist(preview);
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.items.value.length === 1
      );
      const imported = owner.customContent.items.value[0]!;
      expect(imported.metadata?.durationSeconds).toBe(1612);

      await owner.customContent.setItemPublished(imported.id, true);
      // What a reader's Discover reads for Mark 1.
      const chapter = server.records
        .get(recordName)!
        .get(contentChapterAddress("MRK", 1))?.data as {
        entries: { durationSeconds?: number }[];
      };
      expect(chapter.entries.map((entry) => entry.durationSeconds)).toEqual([
        1612,
      ]);

      // Editing anything else keeps it; it belongs to the link.
      const edited = await owner.customContent.saveItem({
        ...imported,
        title: "Mark 1",
      });
      expect(edited.metadata?.durationSeconds).toBe(1612);
      const relinked = await owner.customContent.saveItem({
        ...edited,
        url: "https://www.youtube.com/watch?v=other",
      });
      expect(relinked.metadata).toBeUndefined();
    });

    it("shows imported videos to the audience chosen for the import", async () => {
      const { owner, worker } = await setup();
      worker.youtube.playlists.set(PLAYLIST, {
        title: "Sermons",
        channel: "Grace",
        items: [{ videoId: "a", title: "A", channel: "Grace" }],
      });
      const preview = await owner.customContent.findPlaylist(LINK);
      await owner.customContent.importPlaylist(preview, {
        audience: { filter: "translation", translation: "BSB" },
      });
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.items.value.length === 1
      );
      const [item] = owner.customContent.items.value;
      expect(item?.filter).toBe("translation");
      expect(item?.metadata?.translation).toBe("BSB");
    });

    it("takes the channel's name off video titles, and only that", async () => {
      const { owner, worker } = await setup();
      worker.youtube.playlists.set(PLAYLIST, {
        title: "Sermons",
        channel: "Grace Church",
        items: [
          // The channel that posted it, at the end or the start.
          {
            videoId: "end",
            title: "Gospel of Mark - Chapter 1 | LUMO Gospel Films",
            channel: "LUMO Gospel Films",
          },
          {
            videoId: "start",
            title: "LUMO Gospel Films – Gospel of Mark - Chapter 2",
            channel: "LUMO Gospel Films",
          },
          // The playlist's channel, on a video another channel posted.
          {
            videoId: "playlist-channel",
            title: "The Good Shepherd | Grace Church",
            channel: "Grace Church Media",
          },
          // A part after a dash that isn't any channel's name.
          {
            videoId: "not-a-name",
            title: "Grace – The Gift",
            channel: "LUMO Gospel Films",
          },
          // Nothing would be left, so it stays as it is.
          {
            videoId: "only-name",
            title: "LUMO Gospel Films",
            channel: "LUMO Gospel Films",
          },
        ],
      });

      const preview = await owner.customContent.findPlaylist(
        `https://www.youtube.com/playlist?list=${PLAYLIST}`
      );
      await owner.customContent.importPlaylist(preview);
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.items.value.length === 5
      );

      const titles = Object.fromEntries(
        owner.customContent.items.value.map((item) => [
          item.url.split("=")[1],
          item.title,
        ])
      );
      expect(titles).toEqual({
        end: "Gospel of Mark - Chapter 1",
        start: "Gospel of Mark - Chapter 2",
        "playlist-channel": "The Good Shepherd",
        "not-a-name": "Grace – The Gift",
        "only-name": "LUMO Gospel Films",
      });
      // Trimming doesn't lose the passages, which were read from the full titles.
      expect(
        owner.customContent.items.value.find((item) => item.url.endsWith("end"))
          ?.references
      ).toMatchObject([{ book: "MRK", chapter: 1 }]);
    });

    it("keeps a passage that came from the playlist's title once the editor reads the imported videos", async () => {
      const { owner, worker } = await setup();
      worker.youtube.playlists.set(PLAYLIST, {
        title: "The Book of Ruth",
        channel: "Grace Community",
        items: [
          // Only the playlist's title says which book this is.
          { videoId: "ruth2", title: "Chapter 2: Gleaning", channel: "Grace" },
          {
            videoId: "extra",
            title: "A word from our pastor",
            description: "Our theme verse is Psalm 23.",
            channel: "Grace",
          },
        ],
      });

      const preview = await owner.customContent.findPlaylist(LINK);
      await owner.customContent.importPlaylist(preview);
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.importProgress.value?.status === "done"
      );
      const item = (url: string) =>
        owner.customContent.items.value.find((i) => i.url.endsWith(url));
      // The editor reads the unmatched video's text for passages on its
      // own; once it has, it has also had its chance at the matched one.
      await waitForCondition(() => !!item("extra")?.classification);
      expect(item("extra")!.references).toMatchObject([
        { book: "PSA", chapter: 23 },
      ]);

      expect(item("ruth2")!.references).toEqual([
        { book: "RUT", chapter: 2, source: "explicit", confidence: 1 },
      ]);
    });
  });

  describe("from a website", () => {
    const SITE = "https://gracecommunity.org/sermons";

    async function lookedUp(
      context: Awaited<ReturnType<typeof setup>>,
      look: () => Promise<void>
    ) {
      await look();
      expect(context.owner.customContent.siteImport.value).not.toBeNull();
      await context.worker.drain();
      await waitForCondition(
        () => !!context.owner.customContent.siteImport.value?.candidates
      );
    }

    it("imports the pages the owner picks, leaving out ones already in the library, and remembers the site", async () => {
      const context = await setup();
      const { owner, worker } = context;
      worker.commonCrawl.addPage(
        "CC-MAIN-2026-38",
        `${SITE}/good-shepherd`,
        "<title>The Good Shepherd</title><p>Our text: John 10:1-18.</p>"
      );
      worker.commonCrawl.addPage(
        "CC-MAIN-2026-38",
        `${SITE}/door`,
        "<title>The Door</title>"
      );
      await owner.customContent.saveItem({
        url: `${SITE}/door/`,
        title: "Already here",
        description: "",
        categoryIds: [],
        references: [],
      });

      await lookedUp(context, () =>
        owner.customContent.startSiteImport({
          site: "gracecommunity.org/sermons",
        })
      );
      const { pages, alreadyInLibrary } =
        owner.customContent.siteCandidates.value;
      expect(pages.map((p) => p.url)).toEqual([`${SITE}/good-shepherd`]);
      expect(alreadyInLibrary).toBe(1);

      await owner.customContent.pickSitePages(pages.map((p) => p.itemId));
      expect(owner.customContent.siteImport.value).toBeNull();
      expect(owner.customContent.manifest.value?.siteSources).toEqual([
        expect.objectContaining({
          site: "gracecommunity.org/sermons/",
          newestCrawlId: "CC-MAIN-2026-38",
        }),
      ]);
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.items.value.length === 2
      );
      expect(
        owner.customContent.items.value.find(
          (item) => item.title === "The Good Shepherd"
        )
      ).toMatchObject({
        status: "needs_review",
        references: [{ book: "JHN", chapter: 10, verse: 1, endVerse: 18 }],
      });
    });

    it("checks a saved site again only in newer crawls", async () => {
      const context = await setup();
      const { owner, worker } = context;
      worker.commonCrawl.addPage(
        "CC-MAIN-2026-38",
        `${SITE}/a`,
        "<title>A</title>"
      );
      await lookedUp(context, () =>
        owner.customContent.startSiteImport({
          site: "gracecommunity.org/sermons",
        })
      );
      await owner.customContent.pickSitePages(
        owner.customContent.siteCandidates.value.pages.map((p) => p.itemId)
      );
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.importProgress.value?.status === "done"
      );

      // A month later, a new crawl has a new sermon.
      worker.clock.now += 30 * 24 * 60 * 60 * 1000;
      worker.commonCrawl.crawls.unshift({
        id: "CC-MAIN-2026-43",
        name: "October",
      });
      worker.commonCrawl.addPage(
        "CC-MAIN-2026-43",
        `${SITE}/b`,
        "<title>B</title>"
      );
      const source = owner.customContent.manifest.value!.siteSources![0]!;
      await lookedUp(context, () =>
        owner.customContent.checkSiteForNewPages(source.id)
      );
      expect(
        owner.customContent.siteImport.value?.crawls.map((c) => c.id)
      ).toEqual(["CC-MAIN-2026-43"]);
      expect(
        owner.customContent.siteCandidates.value.pages.map((p) => p.url)
      ).toEqual([`${SITE}/b`]);
    });

    it("gives every page the language chosen for the site, and keeps it for the next check", async () => {
      const context = await setup();
      const { owner, worker } = context;
      worker.commonCrawl.addPage(
        "CC-MAIN-2026-38",
        `${SITE}/a`,
        '<html lang="en"><title>A</title></html>'
      );
      await lookedUp(context, () =>
        owner.customContent.startSiteImport({
          site: "gracecommunity.org/sermons",
          language: "es",
        })
      );
      await owner.customContent.pickSitePages(
        owner.customContent.siteCandidates.value.pages.map((p) => p.itemId)
      );
      expect(owner.customContent.manifest.value?.siteSources).toEqual([
        expect.objectContaining({ language: "es" }),
      ]);
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.importProgress.value?.status === "done"
      );

      worker.clock.now += 30 * 24 * 60 * 60 * 1000;
      worker.commonCrawl.crawls.unshift({
        id: "CC-MAIN-2026-43",
        name: "October",
      });
      worker.commonCrawl.addPage(
        "CC-MAIN-2026-43",
        `${SITE}/b`,
        '<html lang="en"><title>B</title></html>'
      );
      const source = owner.customContent.manifest.value!.siteSources![0]!;
      await lookedUp(context, () =>
        owner.customContent.checkSiteForNewPages(source.id)
      );
      await owner.customContent.pickSitePages(
        owner.customContent.siteCandidates.value.pages.map((p) => p.itemId)
      );
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.items.value.length === 2
      );
      expect(
        owner.customContent.items.value.map((item) => item.metadata?.language)
      ).toEqual(["es", "es"]);
    });

    it("shows a website's pages to the audience chosen for it, and keeps it for the next check", async () => {
      const context = await setup();
      const { owner, worker } = context;
      worker.commonCrawl.addPage(
        "CC-MAIN-2026-38",
        `${SITE}/a`,
        "<title>A</title>"
      );
      await lookedUp(context, () =>
        owner.customContent.startSiteImport({
          site: "gracecommunity.org/sermons",
          audience: { filter: "translation", translation: "BSB" },
        })
      );
      await owner.customContent.pickSitePages(
        owner.customContent.siteCandidates.value.pages.map((p) => p.itemId)
      );
      expect(owner.customContent.manifest.value?.siteSources).toEqual([
        expect.objectContaining({ filter: "translation", translation: "BSB" }),
      ]);
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.importProgress.value?.status === "done"
      );

      worker.clock.now += 30 * 24 * 60 * 60 * 1000;
      worker.commonCrawl.crawls.unshift({
        id: "CC-MAIN-2026-43",
        name: "October",
      });
      worker.commonCrawl.addPage(
        "CC-MAIN-2026-43",
        `${SITE}/b`,
        "<title>B</title>"
      );
      const source = owner.customContent.manifest.value!.siteSources![0]!;
      await lookedUp(context, () =>
        owner.customContent.checkSiteForNewPages(source.id)
      );
      await owner.customContent.pickSitePages(
        owner.customContent.siteCandidates.value.pages.map((p) => p.itemId)
      );
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.items.value.length === 2
      );
      expect(
        owner.customContent.items.value.map((item) => [
          item.filter,
          item.metadata?.translation,
        ])
      ).toEqual([
        ["translation", "BSB"],
        ["translation", "BSB"],
      ]);
    });

    it("finds a website waiting for a pick again when the library is reopened", async () => {
      const context = await setup();
      const { owner, worker, recordName } = context;
      worker.commonCrawl.addPage("CC-MAIN-2026-38", `${SITE}/a`, "");
      await lookedUp(context, () =>
        owner.customContent.startSiteImport({
          site: "gracecommunity.org/sermons",
        })
      );
      owner.customContent.closeLibrary();
      expect(owner.customContent.siteImport.value).toBeNull();
      await owner.customContent.openLibrary(recordName);
      expect(owner.customContent.siteImport.value?.candidates).toHaveLength(1);
    });
  });

  describe("from a feed", () => {
    const FEED = "https://church.web.test/feed.xml";

    function serveFeed(
      context: Awaited<ReturnType<typeof setup>>,
      episodes: { slug: string; title: string }[]
    ) {
      context.worker.web.set(
        FEED,
        () =>
          new Response(
            `<rss><channel><title>Grace Sermons</title>${episodes
              .map(
                (e) =>
                  `<item><title>${e.title}</title><link>https://church.web.test/${e.slug}</link></item>`
              )
              .join("")}</channel></rss>`
          )
      );
    }

    it("follows a feed, importing only what the library doesn't have, and publishing entries that name a passage", async () => {
      const context = await setup();
      const { owner, worker, server, recordName } = context;
      await owner.customContent.saveItem({
        url: "https://church.web.test/old",
        title: "Already here",
        description: "",
        categoryIds: [],
        references: [],
      });
      serveFeed(context, [
        { slug: "shepherd", title: "The Good Shepherd (John 10)" },
        { slug: "welcome", title: "Welcome" },
        { slug: "old", title: "Old sermon" },
      ]);

      const preview = await owner.customContent.findFeed(FEED);
      expect(preview.title).toBe("Grace Sermons");
      expect(
        preview.entries.map((entry) => [entry.title, entry.alreadyInLibrary])
      ).toEqual([
        ["The Good Shepherd (John 10)", false],
        ["Welcome", false],
        ["Old sermon", true],
      ]);

      await owner.customContent.addFeed(preview, {
        autoPublish: "with_passage",
        categoryId: null,
        importExisting: true,
      });
      expect(owner.customContent.feeds.value).toMatchObject([
        { title: "Grace Sermons", mine: true },
      ]);
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.items.value.length === 3
      );
      expect(
        owner.customContent.items.value
          .map((item) => [item.title, item.status])
          .sort()
      ).toEqual([
        ["Already here", "draft"],
        ["The Good Shepherd (John 10)", "published"],
        ["Welcome", "needs_review"],
      ]);
      expect(
        server.records.get(recordName)!.get(contentChapterAddress("JHN", 10))
      ).toBeDefined();
      await waitForCondition(
        () => owner.customContent.feeds.value[0]?.lastImport?.published === 1
      );
    });

    it("only takes entries published from now on when asked to", async () => {
      const context = await setup();
      const { owner, worker } = context;
      serveFeed(context, [{ slug: "a", title: "Romans 1" }]);
      await owner.customContent.addFeed(
        await owner.customContent.findFeed(FEED),
        { autoPublish: "off", categoryId: null, importExisting: false }
      );
      await worker.drain();
      expect(owner.customContent.items.value).toHaveLength(0);

      serveFeed(context, [
        { slug: "b", title: "Romans 2" },
        { slug: "a", title: "Romans 1" },
      ]);
      await owner.customContent.checkFeed(
        owner.customContent.feeds.value[0]!.id
      );
      await worker.drain();
      await waitForCondition(
        () => owner.customContent.items.value.length === 1
      );
      expect(owner.customContent.items.value[0]).toMatchObject({
        title: "Romans 2",
        status: "needs_review",
      });
    });

    it("hands the worker each new sign-in, so a feed paused by the old one carries on", async () => {
      const store = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
      });
      const context = await setup();
      const { owner, worker, casualos } = context;
      serveFeed(context, [{ slug: "a", title: "Psalm 1" }]);
      await owner.customContent.addFeed(
        await owner.customContent.findFeed(FEED),
        { autoPublish: "with_passage", categoryId: null, importExisting: true }
      );
      await worker.drain();

      // The app replaces its session; the old key the feed had stops working.
      casualos.endSession(owner.os.sessionKey.value!);
      serveFeed(context, [
        { slug: "b", title: "Psalm 2" },
        { slug: "a", title: "Psalm 1" },
      ]);
      worker.clock.now += FEED_CHECK_INTERVAL_MS;
      await runCleanup(worker.env, worker.deps);
      await worker.drain();
      expect(
        worker.db.sqlite.prepare("SELECT status FROM feeds").get()
      ).toEqual({ status: "paused_signin" });

      owner.os.sessionKey.value = casualos.signIn(OWNER, "session-2");
      await waitForCondition(
        () =>
          (
            worker.db.sqlite.prepare("SELECT status FROM feeds").get() as {
              status: string;
            }
          ).status === "active"
      );
      await worker.drain();
      await owner.customContent.openLibrary(context.recordName);
      expect(
        owner.customContent.items.value.find((i) => i.title === "Psalm 2")
      ).toMatchObject({ status: "published" });
      vi.unstubAllGlobals();
    });
  });
});
