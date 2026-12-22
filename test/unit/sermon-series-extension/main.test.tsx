import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  createTestHost,
  type SandboxPlaylist,
  type TestHost,
  type TestHostOptions,
} from "@packages/seed-bible/seed-bible/extensions/testing";
import type {
  SandboxBook,
  SandboxJsonValue,
  SandboxTranslation,
} from "@packages/seed-bible/seed-bible/extensions";
import {
  checkManifestPermissions,
  checkPermissionUses,
  findPermissionUses,
} from "@packages/seed-bible-extension-scripts/src/lib/manifestPolicy";
import { readProjectSources } from "@packages/seed-bible-extension-scripts/src/lib/sandboxedProject";
import { isSandboxedExtensionDir } from "../../../script/lib/vite-plugin-extensions";
import extension from "@packages/sermon-series-extension/src/main";
import { emptyDraft } from "@packages/sermon-series-extension/src/series";

const root = path.resolve("packages/sermon-series-extension");
const manifest = JSON.parse(
  await readFile(path.join(root, "extension.json"), "utf-8")
);
const en = (key: string): string => manifest.translations.en[key];

const book = (id: string, commonName: string, order: number): SandboxBook => ({
  id,
  name: commonName,
  commonName,
  title: null,
  order,
  numberOfChapters: 21,
  firstChapterNumber: 1,
  lastChapterNumber: 21,
  totalNumberOfVerses: 879,
  isApocryphal: false,
});

const BSB = { id: "BSB", name: "Berean Standard Bible" } as SandboxTranslation;
const BOOKS = [book("JHN", "John", 43), book("ROM", "Romans", 45)];

const lent = (items = 2): SandboxPlaylist => ({
  id: "playlist-lent",
  title: "Lent",
  description: null,
  itemCount: items,
  shareUrl: "https://seedbible.org/playlist/test-user/playlist-lent",
  createdAt: 1,
  updatedAt: 1,
  items: Array.from({ length: items }, (_, index) => ({
    type: "note" as const,
    title: null,
    text: `Step ${index + 1}`,
  })),
});

describe("sermon series extension", () => {
  let host: TestHost;
  afterEach(() => {
    host?.dispose();
    document.body.replaceChildren();
  });

  async function start(options: TestHostOptions = {}) {
    host = await createTestHost(extension, {
      extensionId: manifest.id,
      granted: manifest.permissions,
      optional: manifest.optionalPermissions,
      translations: manifest.translations,
      ...options,
      answers: {
        "bible.books": () => ({ translation: BSB, books: BOOKS }),
        ...options.answers,
      },
    });
    await host.ready;
    return host;
  }

  async function openBuilder() {
    const pane = await host.renderView("builder");
    await vi.waitFor(() => expect(pane.textContent).toContain(en("save-to")));
    // The books arrive after the form.
    await vi.waitFor(() => expect(pane.textContent).toContain("Romans"));
    return pane;
  }

  function field(scope: Element, label: string) {
    const element = [...scope.querySelectorAll("label")].find((candidate) =>
      candidate.textContent!.trim().startsWith(label)
    );
    if (!element) {
      throw new Error(`No field labelled '${label}'.`);
    }
    return document.getElementById(element.htmlFor) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement;
  }

  async function fill(scope: Element, values: Record<string, string>) {
    for (const [label, value] of Object.entries(values)) {
      const input = field(scope, label);
      input.value = value;
      input.dispatchEvent(
        new Event(input instanceof HTMLSelectElement ? "change" : "input", {
          bubbles: true,
        })
      );
      await host.flush();
    }
  }

  const week = (pane: Element, index: number) =>
    pane.querySelectorAll("fieldset").item(index);

  // A button with an icon starts with the icon's name, like "addAdd week".
  function button(pane: Element, text: string) {
    const found = [...pane.querySelectorAll("button")].find((candidate) =>
      candidate.textContent!.trim().endsWith(text)
    );
    if (!found) {
      throw new Error(`No '${text}' button.`);
    }
    return found;
  }

  async function press(pane: Element, text: string) {
    button(pane, text).click();
    await host.flush();
  }

  it("opens one builder pane beside the reader from its toolbar button", async () => {
    await start();

    await host.selectTool("sermon-series");
    await host.selectTool("sermon-series");

    expect([...host.panes.values()]).toEqual([
      expect.objectContaining({
        view: "builder",
        options: expect.objectContaining({ placement: "side" }),
      }),
    ]);
  });

  it("asks to save to playlists, then saves a new series as passage, discussion and link steps", async () => {
    await start();
    const pane = await openBuilder();
    await fill(pane, {
      "Series title": "Born again",
      Description: "Four weeks in John",
    });
    await fill(week(pane, 0), {
      Theme: "New birth",
      Book: "JHN",
      Chapter: "3",
      "From verse": "1",
      "To verse": "21",
      "Big idea": "God gives new life.",
      "Discussion questions": "What is new birth?\nWhy does it matter?",
      "Sermon link": "https://example.org/sermons/1",
    });

    await press(pane, en("allow-saving"));
    expect(host.requests).toEqual([
      { permissions: ["playlists:write"], granted: true },
    ]);
    await press(pane, en("save-series"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain("Saved “Born again” with 3 steps.")
    );
    expect(host.linkApprovals).toEqual([["https://example.org/sermons/1"]]);
    expect(host.playlists).toEqual([
      expect.objectContaining({
        title: "Born again",
        description: "Four weeks in John",
        items: [
          {
            type: "passage",
            passage: { bookId: "JHN", chapter: 3, verse: 1, endVerse: 21 },
            translationId: null,
            noteTitle: "Week 1: New birth",
            note: "God gives new life.",
            compareWith: [],
          },
          {
            type: "note",
            title: "Discuss",
            text: "1. What is new birth?\n2. Why does it matter?",
          },
          {
            type: "link",
            title: "Week 1: New birth: sermon",
            url: "https://example.org/sermons/1",
          },
        ],
      }),
    ]);

    await press(pane, en("copy-link"));
    await vi.waitFor(() => expect(host.toasts).toEqual([en("link-copied")]));
    expect(host.clipboard).toEqual([host.playlists[0]?.shareUrl]);
  });

  it("adds a series' weeks to one of the user's playlists", async () => {
    await start({
      granted: [...manifest.permissions, "playlists:write"],
      playlists: [lent()],
    });
    const pane = await openBuilder();
    await vi.waitFor(() => expect(pane.textContent).toContain("Lent"));

    await fill(pane, { "Save to": "playlist-lent" });
    expect(pane.textContent).not.toContain("Series title");
    await press(pane, en("add-week"));
    await fill(week(pane, 0), { Book: "JHN", Chapter: "3" });
    await fill(week(pane, 1), { Theme: "Grace", Book: "ROM", Chapter: "5" });
    await press(pane, en("add-to-playlist"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain("Added 2 steps to “Lent”.")
    );
    expect(host.playlists[0]?.items.slice(2)).toEqual([
      expect.objectContaining({ noteTitle: "Week 1" }),
      expect.objectContaining({
        passage: { bookId: "ROM", chapter: 5 },
        noteTitle: "Week 2: Grace",
      }),
    ]);
  });

  it("marks what's missing instead of saving", async () => {
    await start({ granted: [...manifest.permissions, "playlists:write"] });
    const pane = await openBuilder();
    await fill(week(pane, 0), {
      "From verse": "9",
      "To verse": "2",
      "Sermon link": "example.org",
    });

    await press(pane, en("save-series"));

    for (const key of [
      "fix-problems",
      "series-title-missing",
      "book-missing",
      "chapter-invalid",
      "verses-invalid",
      "link-invalid",
    ]) {
      expect(pane.textContent).toContain(en(key));
    }
    expect(host.calls.map((call) => call.method)).not.toContain(
      "playlists.create"
    );
  });

  it("removes a week and numbers the rest again", async () => {
    await start({ granted: [...manifest.permissions, "playlists:write"] });
    const pane = await openBuilder();
    await press(pane, en("add-week"));
    await fill(week(pane, 1), { Theme: "Grace", Book: "ROM", Chapter: "5" });

    await press(pane, "Remove week 1");

    expect(pane.querySelectorAll("fieldset")).toHaveLength(1);
    expect(week(pane, 0).querySelector("legend")!.textContent).toBe("Week 1");
    expect((field(week(pane, 0), "Theme") as HTMLInputElement).value).toBe(
      "Grace"
    );
    expect(pane.textContent).not.toContain("Remove week");
  });

  it("saves without a form, which its sandboxed frame isn't allowed to submit", async () => {
    await start();
    const pane = await openBuilder();

    // The app's frames are sandboxed without allow-forms: the browser drops
    // a form's submit without running any of the extension's code.
    expect(pane.querySelector("form")).toBeNull();
    expect(button(pane, en("allow-saving")).type).toBe("button");
  });

  it("says why when Seed Bible refuses to ask for the permission", async () => {
    await start({
      answers: {
        "permissions.request": () => {
          throw new Error(
            "Permissions can only be requested right after a click."
          );
        },
      },
    });
    const pane = await openBuilder();

    await press(pane, en("allow-saving"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain(
        "Permissions can only be requested right after a click."
      )
    );
  });

  it("saves nothing, and says so, when the user doesn't allow saving to playlists", async () => {
    await start({ allowRequests: false });
    const pane = await openBuilder();

    await press(pane, en("allow-saving"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain(en("permission-declined"))
    );
    expect(button(pane, en("allow-saving"))).toBeTruthy();
    expect(host.playlists).toEqual([]);
  });

  it("says nothing was saved when the user doesn't approve the links", async () => {
    await start({
      granted: [...manifest.permissions, "playlists:write"],
      approveLinks: false,
    });
    const pane = await openBuilder();
    await fill(pane, { "Series title": "Born again" });
    await fill(week(pane, 0), {
      Book: "JHN",
      Chapter: "3",
      "Sermon link": "https://example.org/sermons/1",
    });

    await press(pane, en("save-series"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain(en("links-declined"))
    );
    expect(host.playlists).toEqual([]);
  });

  it("says when the playlist it was adding to has gone", async () => {
    await start({
      granted: [...manifest.permissions, "playlists:write"],
      playlists: [lent()],
    });
    const pane = await openBuilder();
    await vi.waitFor(() => expect(pane.textContent).toContain("Lent"));
    await fill(pane, { "Save to": "playlist-lent" });
    await fill(week(pane, 0), { Book: "JHN", Chapter: "3" });
    host.playlists.length = 0;

    await press(pane, en("add-to-playlist"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain(en("error-not-found"))
    );
  });

  it("says when the playlist has no room for the weeks", async () => {
    await start({
      granted: [...manifest.permissions, "playlists:write"],
      playlists: [lent(1000)],
    });
    const pane = await openBuilder();
    await vi.waitFor(() => expect(pane.textContent).toContain("Lent"));
    await fill(pane, { "Save to": "playlist-lent" });
    await fill(week(pane, 0), { Book: "JHN", Chapter: "3" });

    await press(pane, en("add-to-playlist"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain(en("error-limit"))
    );
    expect(host.playlists[0]?.items).toHaveLength(1000);
  });

  it("passes on why a save failed for any other reason, and lets the user try again", async () => {
    let fail = true;
    await start({
      granted: [...manifest.permissions, "playlists:write"],
      answers: {
        "playlists.create": ({ title }) => {
          if (fail) {
            throw new Error("Network down");
          }
          return { ...lent(1), id: "playlist-new", title };
        },
      },
    });
    const pane = await openBuilder();
    await fill(pane, { "Series title": "Born again" });
    await fill(week(pane, 0), { Book: "JHN", Chapter: "3" });

    await press(pane, en("save-series"));
    await vi.waitFor(() => expect(pane.textContent).toContain("Network down"));
    fail = false;
    await press(pane, en("save-series"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain("Saved “Born again” with 1 step.")
    );
  });

  it("keeps the draft while the pane is closed", async () => {
    await start();
    const first = await openBuilder();
    await fill(first, { "Series title": "Born again" });
    await fill(week(first, 0), { Book: "ROM", Chapter: "8" });
    await vi.waitFor(() =>
      expect(host.storage.get("draft")).toMatchObject({
        title: "Born again",
        weeks: [expect.objectContaining({ bookId: "ROM", chapter: "8" })],
      })
    );
    first.remove();

    const second = await openBuilder();

    expect((field(second, "Series title") as HTMLInputElement).value).toBe(
      "Born again"
    );
    expect((field(week(second, 0), "Book") as HTMLSelectElement).value).toBe(
      "ROM"
    );
  });

  it("starts a restored draft over as a new series if its playlist is gone", async () => {
    await start();
    host.storage.set("draft", {
      target: "playlist-deleted",
      title: "",
      description: "",
      weeks: [
        {
          key: "week-1",
          title: "",
          bookId: "JHN",
          chapter: "1",
          fromVerse: "",
          toVerse: "",
          bigIdea: "",
          questions: "",
          link: "",
        },
      ],
    });

    const pane = await openBuilder();

    await vi.waitFor(() =>
      expect((field(pane, "Save to") as HTMLSelectElement).value).toBe("new")
    );
    expect(field(pane, "Series title")).toBeTruthy();
  });

  it("keeps the playlist a draft was for when the playlists can't be loaded", async () => {
    let fail = true;
    await start({
      granted: [...manifest.permissions, "playlists:write"],
      playlists: [lent()],
      answers: {
        "playlists.list": () => {
          if (fail) {
            throw new Error("Network down");
          }
          return [lent()];
        },
      },
    });
    host.storage.set("draft", {
      ...emptyDraft(),
      target: "playlist-lent",
    } as unknown as SandboxJsonValue);
    const pane = await openBuilder();
    await vi.waitFor(() =>
      expect(pane.textContent).toContain(en("playlists-failed"))
    );
    expect(button(pane, en("add-to-playlist"))).toBeTruthy();

    fail = false;
    await press(pane, en("try-again"));

    await vi.waitFor(() =>
      expect((field(pane, "Save to") as HTMLSelectElement).value).toBe(
        "playlist-lent"
      )
    );
    expect(pane.textContent).not.toContain(en("playlists-failed"));
  });

  it("names a playlist that has no title", async () => {
    await start({
      granted: [...manifest.permissions, "playlists:write"],
      playlists: [{ ...lent(), title: null }],
    });
    const pane = await openBuilder();
    await vi.waitFor(() =>
      expect(pane.textContent).toContain(en("untitled-playlist"))
    );
    await fill(pane, { "Save to": "playlist-lent" });
    await fill(week(pane, 0), { Book: "JHN", Chapter: "3" });

    await press(pane, en("add-to-playlist"));

    await vi.waitFor(() =>
      expect(pane.textContent).toContain("Added 1 step to “Untitled playlist”.")
    );
  });

  it("starts a new series after saving one", async () => {
    await start({ granted: [...manifest.permissions, "playlists:write"] });
    const pane = await openBuilder();
    await fill(pane, { "Series title": "Born again" });
    await fill(week(pane, 0), { Book: "JHN", Chapter: "3" });
    await press(pane, en("save-series"));
    await vi.waitFor(() => expect(button(pane, en("start-new"))).toBeTruthy());

    await press(pane, en("start-new"));

    expect((field(pane, "Series title") as HTMLInputElement).value).toBe("");
    // The series it just made is now one it can add to.
    expect(
      [...(field(pane, "Save to") as HTMLSelectElement).options].map(
        (option) => option.text
      )
    ).toEqual([en("save-to-new"), "Born again"]);
  });

  it("declares exactly the permissions its code uses, and isn't bundled into the app", async () => {
    const sources = await readProjectSources(root);

    expect(checkManifestPermissions(manifest)).toEqual([]);
    expect(checkPermissionUses(manifest, findPermissionUses(sources))).toEqual({
      errors: [],
      warnings: [],
    });
    expect(await isSandboxedExtensionDir(root)).toBe(true);
  });
});
