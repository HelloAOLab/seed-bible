// Real i18next isn't initialized in unit tests; the manager only needs to
// register translations and read the language.
vi.mock(
  "@packages/seed-bible/seed-bible/i18n/I18nManager",
  async (original) => ({
    ...(await original<object>()),
    addTranslations: vi.fn(),
    i18n: { language: "en", on: () => {} },
  })
);
import { render, type ComponentChildren } from "preact";
import type { ExtensionManager } from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import type { ExtensionMeta } from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import { buildSandboxCsp } from "@packages/seed-bible/seed-bible/managers/ExtensionSandboxManager";
import type { DiscoverResult } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { SensitiveSettingsError } from "@packages/seed-bible/seed-bible/managers/ExtensionSensitiveSettings";
import {
  defineExtension,
  SandboxError,
  type SandboxContext,
} from "@packages/seed-bible/seed-bible/extensions";
import {
  SANDBOX_PERMISSION_INFO,
  SANDBOX_PERMISSIONS,
  type SandboxPermission,
} from "@packages/seed-bible/seed-bible/extensions/protocol";
import {
  I18nProvider,
  createI18nManager,
} from "@packages/seed-bible/seed-bible/i18n";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { signal } from "@preact/signals";
import {
  createPlaylistManager,
  type Playlist,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createBibleReadingExtensionManager } from "@packages/seed-bible/seed-bible/managers/BibleReadingExtensionManager";
import { createAudioPlaybackManager } from "@packages/seed-bible/seed-bible/managers/AudioPlaybackManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { TabsManager } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import type { ChatsManager } from "@packages/seed-bible/seed-bible/managers/ChatsManager";
import type { ManagedModal } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { createRawFrame, sourced, useSandboxHarness } from "./sandboxHarness";

describe("sandboxed extension services", () => {
  const h = useSandboxHarness();
  let manager: ExtensionManager;

  beforeEach(() => {
    manager = h.createManager();
    h.host.userId.value = "user-1";
    h.host.profile.value = { name: "Ruth", pictureUrl: null };
  });

  /**
   * Installs an extension and returns its `sb`. `latest()` follows
   * restarts: a Settings change restarts the extension, and its main code
   * gets a fresh `sb`.
   */
  async function install(
    meta: Partial<ExtensionMeta> & { id: string },
    views: Parameters<typeof defineExtension>[0]["views"] = {}
  ) {
    const runs: SandboxContext[] = [];
    expect(
      await manager.loadExtension(
        await h.publish(
          defineExtension({
            main: (sb) => void runs.push(sb),
            views,
          }),
          meta
        )
      )
    ).toBe(true);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    return { sb: runs[0]!, runs, latest: () => runs.at(-1)! };
  }

  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => "ok",
      (err: SandboxError) => err.code
    );

  /**
   * Grants an optional permission the way a user in Settings would, and
   * resolves with the restarted extension's `sb`.
   */
  async function allowInSettings(
    extension: Awaited<ReturnType<typeof install>>,
    id: string,
    permission: SandboxPermission
  ) {
    const before = extension.runs.length;
    expect(await manager.setOptionalPermission(id, permission, true)).toBe(
      true
    );
    await vi.waitFor(() => expect(extension.runs).toHaveLength(before + 1));
    return extension.latest();
  }

  describe("which permissions can be required", () => {
    it("never lets a high-risk permission be required", () => {
      for (const permission of SANDBOX_PERMISSIONS) {
        const info = SANDBOX_PERMISSION_INFO[permission];
        if (info.risk === "high") {
          expect({ permission, requirable: info.requirable }).toEqual({
            permission,
            requirable: false,
          });
        }
      }
    });

    it("makes writing, private notes, identity, other people and the microphone and camera optional-only", () => {
      const optionalOnly = SANDBOX_PERMISSIONS.filter(
        (p) => !SANDBOX_PERMISSION_INFO[p].requirable
      );
      expect(optionalOnly.sort()).toEqual(
        [
          "chat:shared",
          "device:camera",
          "device:microphone",
          "friends:read",
          "highlights:write",
          "notes:read",
          "notes:write",
          "playlists:write",
          "profile:read",
          "saves:write",
          "session:read",
        ].sort()
      );
    });

    it("tells the developer to list an optional-only permission as optional", async () => {
      const errors = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      expect(
        await manager.loadExtension(
          await h.publish(defineExtension({}), {
            id: "ext.wrong-list",
            permissions: ["notes:write"],
          })
        )
      ).toBe(false);
      expect(String(errors.mock.calls[0])).toContain("optionalPermissions");
    });
  });

  describe("notes", () => {
    it("stores what it writes as escaped text, marked as the extension's", async () => {
      const extension = await install({
        id: "ext.notes",
        optionalPermissions: ["notes:write"],
      });
      const sb = await allowInSettings(
        extension,
        sourced("ext.notes"),
        "notes:write"
      );

      const { id } = await sb.notes.create({
        bookId: "JHN",
        chapter: 3,
        verses: [16],
        text: "<img src=x onerror=alert(1)>\n\nSecond",
      });

      const stored = h.host.notes.get("JHN/3")!.find((n) => n.id === id)!;
      expect(stored.data.html).toBe(
        "<p>&lt;img src=x onerror=alert(1)&gt;</p><p>Second</p>"
      );
      expect(stored.data.tags).toEqual([`extension:${sourced("ext.notes")}`]);
      expect(stored.verseNumbers).toEqual([16]);
      expect(stored.data.userId).toBe("user-1");
    });

    it("changes and deletes the notes it added", async () => {
      const extension = await install({
        id: "ext.notes-edit",
        optionalPermissions: ["notes:write"],
      });
      const sb = await allowInSettings(
        extension,
        sourced("ext.notes-edit"),
        "notes:write"
      );
      const { id } = await sb.notes.create({
        bookId: "JHN",
        chapter: 3,
        text: "One",
      });

      await sb.notes.update({ id, bookId: "JHN", chapter: 3, text: "Two" });
      expect(h.host.notes.get("JHN/3")![0]!.data.html).toBe("<p>Two</p>");
      await sb.notes.delete({ id, bookId: "JHN", chapter: 3 });

      expect(h.host.notes.get("JHN/3")).toEqual([]);
    });

    it("can't change or delete a note the user wrote", async () => {
      h.host.notes.set("JHN/3", [
        {
          id: "users-own",
          bookId: "JHN",
          chapterNumber: 3,
          data: { type: "comment", html: "<p>Mine</p>" },
        },
      ]);
      const extension = await install({
        id: "ext.notes-own",
        optionalPermissions: ["notes:write"],
      });
      const sb = await allowInSettings(
        extension,
        sourced("ext.notes-own"),
        "notes:write"
      );

      expect(
        await codeOf(
          sb.notes.update({
            id: "users-own",
            bookId: "JHN",
            chapter: 3,
            text: "Changed",
          })
        )
      ).toBe("permission_denied");
      expect(
        await codeOf(
          sb.notes.delete({ id: "users-own", bookId: "JHN", chapter: 3 })
        )
      ).toBe("permission_denied");
      expect(h.host.notes.get("JHN/3")).toEqual([
        expect.objectContaining({
          id: "users-own",
          data: { type: "comment", html: "<p>Mine</p>" },
        }),
      ]);
    });

    it("reads notes as plain text, and says which it added", async () => {
      h.host.notes.set("JHN/3", [
        {
          id: "a",
          bookId: "JHN",
          chapterNumber: 3,
          verseNumber: 16,
          endVerseNumber: 17,
          data: { type: "comment", html: "<p>One</p><p>Two</p>" },
        },
        {
          id: "b",
          bookId: "JHN",
          chapterNumber: 3,
          data: {
            type: "comment",
            html: "<p>Ext</p>",
            tags: [`extension:${sourced("ext.reader")}`],
          },
        },
      ]);
      const extension = await install({
        id: "ext.reader",
        optionalPermissions: ["notes:read"],
      });
      const sb = await allowInSettings(
        extension,
        sourced("ext.reader"),
        "notes:read"
      );

      expect(await sb.notes.list({ bookId: "JHN", chapter: 3 })).toEqual([
        expect.objectContaining({
          id: "a",
          verses: [16, 17],
          text: "One\nTwo",
          addedByThisExtension: false,
        }),
        expect.objectContaining({ id: "b", addedByThisExtension: true }),
      ]);
    });

    it("records the translation a note is about only when the extension names one", async () => {
      const extension = await install({
        id: "ext.notes-translation",
        optionalPermissions: ["notes:read", "notes:write"],
      });
      await allowInSettings(
        extension,
        sourced("ext.notes-translation"),
        "notes:read"
      );
      const sb = await allowInSettings(
        extension,
        sourced("ext.notes-translation"),
        "notes:write"
      );

      const named = await sb.notes.create({
        translationId: "KJV",
        bookId: "JHN",
        chapter: 3,
        text: "On the KJV wording",
      });
      const unnamed = await sb.notes.create({
        bookId: "JHN",
        chapter: 3,
        text: "On no translation in particular",
      });

      const stored = h.host.notes.get("JHN/3")!;
      expect(stored.find((n) => n.id === named.id)?.translationId).toBe("KJV");
      expect(stored.find((n) => n.id === unnamed.id)?.translationId).toBeNull();
      expect(await sb.notes.list({ bookId: "JHN", chapter: 3 })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: named.id, translationId: "KJV" }),
          expect.objectContaining({ id: unnamed.id, translationId: null }),
        ])
      );
    });

    it("needs the user to be signed in to write", async () => {
      h.host.userId.value = null;
      const extension = await install({
        id: "ext.signed-out",
        optionalPermissions: ["notes:write"],
      });
      const sb = await allowInSettings(
        extension,
        sourced("ext.signed-out"),
        "notes:write"
      );

      expect(
        await codeOf(sb.notes.create({ bookId: "JHN", chapter: 3, text: "x" }))
      ).toBe("unavailable");
      expect(await sb.notes.list({ bookId: "JHN", chapter: 3 })).toEqual([]);
      expect(h.host.notes.size).toBe(0);
    });
  });

  describe("highlights and saves", () => {
    it("only adds highlights in the theme's colors", async () => {
      const extension = await install({
        id: "ext.colors",
        optionalPermissions: ["highlights:write"],
      });
      const sb = await allowInSettings(
        extension,
        sourced("ext.colors"),
        "highlights:write"
      );

      expect(await sb.highlights.colors()).toEqual(["yellow", "blue"]);
      expect(
        await codeOf(
          sb.highlights.add({
            translationId: "BSB",
            bookId: "JHN",
            chapter: 3,
            verses: [16],
            colorId: "evil'); background: url(x",
          })
        )
      ).toBe("invalid_request");
      expect(
        await codeOf(
          sb.highlights.add({
            translationId: "BSB",
            bookId: "JHN",
            chapter: 3,
            verses: [16],
            colorId: "magenta",
          })
        )
      ).toBe("invalid_request");
      expect(h.host.highlights.get("BSB/JHN/3")).toBeUndefined();
    });

    it("doesn't save when signed out, rather than asking the user to sign in", async () => {
      h.host.userId.value = null;
      const extension = await install({
        id: "ext.saver",
        optionalPermissions: ["saves:write"],
      });
      const sb = await allowInSettings(
        extension,
        sourced("ext.saver"),
        "saves:write"
      );

      expect(
        await codeOf(
          sb.saves.add({ translationId: "BSB", bookId: "JHN", chapter: 3 })
        )
      ).toBe("unavailable");
      expect(h.host.saves.value).toEqual([]);
    });

    it("says the save failed when the user's saves couldn't load", async () => {
      // Offline, say. Answering `null` here would tell the extension it saved.
      h.host.savesRecord.loaded = false;
      const extension = await install({
        id: "ext.offline-saver",
        optionalPermissions: ["saves:write"],
      });
      const sb = await allowInSettings(
        extension,
        sourced("ext.offline-saver"),
        "saves:write"
      );

      expect(
        await codeOf(
          sb.saves.add({ translationId: "BSB", bookId: "JHN", chapter: 3 })
        )
      ).toBe("unavailable");
      expect(h.host.saves.value).toEqual([]);
    });
  });

  describe("playlists", () => {
    const ruth = (overrides: Partial<Playlist> = {}): Playlist => ({
      id: "playlist_ruth",
      recordName: "user-1",
      authorUserId: "user-1",
      title: "Ruth",
      description: "A short book",
      items: [{ type: "bible-verse", ref: { bookId: "RUT", chapter: 1 } }],
      createdAtMs: 1,
      updatedAtMs: 1,
      ...overrides,
    });

    /**
     * Swaps the harness's stand-in for the real playlist manager, over a
     * records server that keeps what's written in `stored`. Resolves once
     * the signed-in user's playlists have loaded.
     */
    async function useRealPlaylists(existing: Playlist[] = [ruth()]) {
      const stored = new Map(existing.map((p) => [p.id, structuredClone(p)]));
      const server = {
        refuseWrites: false,
        refuseLists: false,
        /** Listings answer once this resolves. */
        listing: Promise.resolve(),
        /** Reads of one playlist answer once this resolves. */
        reading: Promise.resolve(),
      };
      const os = CasualOSManager();
      vi.spyOn(os, "listDataByMarker").mockImplementation((async (
        recordName: string,
        marker: string,
        lastAddress?: string
      ) => {
        await server.listing;
        if (server.refuseLists) {
          return { success: false, errorCode: "server_error" };
        }
        const items =
          marker === "publicRead:playlists" && !lastAddress
            ? [...stored.values()]
                .filter((p) => p.recordName === recordName)
                .map((p) => ({ address: p.id, data: structuredClone(p) }))
            : [];
        return { success: true, items, totalCount: items.length };
      }) as never);
      vi.spyOn(os, "getData").mockImplementation((async (
        _recordName: string,
        address: string
      ) => {
        await server.reading;
        return stored.has(address)
          ? { success: true, data: structuredClone(stored.get(address)) }
          : { success: false, errorCode: "data_not_found" };
      }) as never);
      // Play history, which the manager also loads for the user.
      vi.spyOn(os, "listAllDataByMarker").mockResolvedValue({
        success: true,
        items: [],
      });
      vi.spyOn(os, "recordData").mockImplementation((async (
        recordName: string,
        address: string,
        data: Playlist
      ) => {
        if (server.refuseWrites) {
          return { success: false, errorCode: "not_authorized" };
        }
        stored.set(address, structuredClone(data));
        return { success: true, recordName, address };
      }) as never);
      // The manager opens what the address asks for (an earlier test's
      // editor, say), so each one starts from the app's home.
      history.replaceState(null, "", "/");
      const navigation = createNavigationManager();
      const modals = createModalManager();
      const playlists = createPlaylistManager(
        os,
        {
          userId: h.host.userId,
          profile: h.host.profile,
          login: vi.fn(async () => null),
        } as unknown as LoginManager,
        {
          tabs: signal([]),
          selectedTabId: signal(null),
        } as unknown as TabsManager,
        navigation,
        signal(false),
        modals,
        createI18nManager(navigation, ["en"]),
        createBibleReadingExtensionManager(),
        createDiscoverManager({ modals }),
        {
          addContext: vi.fn(),
          removeContext: vi.fn(),
        } as unknown as ChatsManager,
        createAudioPlaybackManager()
      );
      h.host.context.playlists = playlists;
      const own = existing.filter((p) => p.recordName === h.host.userId.peek());
      await vi.waitFor(() =>
        expect(playlists.userPlaylists.value).toHaveLength(own.length)
      );
      return { stored, server, playlists };
    }

    async function installWriter(id: string) {
      const extension = await install({
        id,
        optionalPermissions: ["playlists:write"],
      });
      return allowInSettings(extension, sourced(id), "playlists:write");
    }

    function renderModal(modal: ManagedModal) {
      const container = document.createElement("div");
      document.body.appendChild(container);
      render(
        <I18nProvider
          i18n={createI18nManager(createNavigationManager(), ["en"])}
        >
          {modal.content({ t: (key: string) => key })}
        </I18nProvider>,
        container
      );
      return container;
    }

    const press = (container: HTMLElement, selector: string) =>
      container.querySelector<HTMLButtonElement>(selector)!.click();

    it("lists the user's playlists with the links they share them by", async () => {
      await useRealPlaylists();
      const { sb } = await install({
        id: "ext.playlist-reader",
        permissions: ["playlists:read"],
      });

      const [summary, ...others] = await sb.playlists.list();

      expect(others).toEqual([]);
      expect(summary).toEqual({
        id: "playlist_ruth",
        title: "Ruth",
        description: "A short book",
        itemCount: 1,
        shareUrl: expect.stringContaining("user-1.playlist_ruth"),
        createdAt: 1,
        updatedAt: 1,
      });
    });

    it("reads a playlist's steps, with its notes as plain text", async () => {
      await useRealPlaylists([
        ruth({
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "RUT", chapter: 1, verse: 16, endVerse: 17 },
              translationId: "KJV",
              note: "<p>Read it <b>slowly</b>.</p>",
              noteTitle: "Loyalty",
            },
            {
              type: "bible-verse",
              ref: { bookId: "MAT", chapter: 1, verse: 5 },
              compare: { ref: { bookId: "RUT", chapter: 4, verse: 13 } },
            },
            { type: "html", title: "Think", html: "<p>Who was Boaz?</p>" },
            {
              type: "link",
              url: "https://videos.example/ruth",
              preview: { title: "Ruth in ten minutes" },
            },
          ],
        }),
      ]);
      const { sb } = await install({
        id: "ext.playlist-steps",
        permissions: ["playlists:read"],
      });

      const playlist = await sb.playlists.get("playlist_ruth");

      expect(playlist.items).toEqual([
        {
          type: "passage",
          passage: { bookId: "RUT", chapter: 1, verse: 16, endVerse: 17 },
          translationId: "KJV",
          note: "Read it slowly.",
          noteTitle: "Loyalty",
          compareWith: [],
        },
        {
          type: "passage",
          passage: { bookId: "MAT", chapter: 1, verse: 5 },
          translationId: null,
          note: null,
          noteTitle: null,
          compareWith: [{ bookId: "RUT", chapter: 4, verse: 13 }],
        },
        { type: "note", title: "Think", text: "Who was Boaz?" },
        {
          type: "link",
          title: "Ruth in ten minutes",
          url: "https://videos.example/ruth",
        },
      ]);
      expect(await codeOf(sb.playlists.get("playlist_elsewhere"))).toBe(
        "not_found"
      );
    });

    it("makes a playlist in the user's own record, listed with their others", async () => {
      const { stored, playlists } = await useRealPlaylists();
      const sb = await installWriter("ext.plan-maker");

      const created = await sb.playlists.create({
        title: "Advent readings",
        description: "Four weeks",
        items: [
          {
            type: "passage",
            passage: { bookId: "ISA", chapter: 9, verse: 2, endVerse: 7 },
            note: "<script>alert(1)</script>\n\nA promise",
          },
          { type: "note", title: "Reflect", text: "What do you hope for?" },
        ],
      });

      expect(created).toEqual(
        expect.objectContaining({ title: "Advent readings", itemCount: 2 })
      );
      const saved = stored.get(created!.id)!;
      expect(saved).toEqual(
        expect.objectContaining({
          recordName: "user-1",
          authorUserId: "user-1",
          description: "Four weeks",
          items: [
            {
              type: "bible-verse",
              ref: { bookId: "ISA", chapter: 9, verse: 2, endVerse: 7 },
              note: "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p><p>A promise</p>",
            },
            {
              type: "html",
              title: "Reflect",
              html: "<p>What do you hope for?</p>",
            },
          ],
        })
      );
      // "Your content" shows it straight away, as it does one the user made.
      expect(playlists.userPlaylists.value.map((p) => p.id)).toEqual([
        "playlist_ruth",
        created!.id,
      ]);
    });

    it("adds steps to the end of a playlist", async () => {
      const { stored } = await useRealPlaylists();
      const sb = await installWriter("ext.adder");

      const updated = await sb.playlists.addItems("playlist_ruth", [
        { type: "passage", passage: { bookId: "RUT", chapter: 2 } },
      ]);

      expect(updated?.itemCount).toBe(2);
      const saved = stored.get("playlist_ruth")!;
      expect(
        saved.items.map((item) => item.type === "bible-verse" && item.ref)
      ).toEqual([
        { bookId: "RUT", chapter: 1 },
        { bookId: "RUT", chapter: 2 },
      ]);
      expect(saved.updatedAtMs).toBeGreaterThan(1);
      expect(
        await codeOf(
          sb.playlists.addItems("playlist_elsewhere", [
            { type: "note", text: "x" },
          ])
        )
      ).toBe("not_found");
    });

    it("shows the user every link first, and saves them once they agree", async () => {
      const { stored } = await useRealPlaylists();
      const sb = await installWriter("ext.sermons");
      h.setUserActivation(true);
      h.focusedFrame = h.frames[0]!;

      const created = sb.playlists.create({
        title: "Sermon series",
        items: [
          { type: "passage", passage: { bookId: "MAT", chapter: 5 } },
          {
            type: "link",
            url: "https://videos.example/sermon-1",
            title: "Week 1",
          },
        ],
      });
      await vi.waitFor(() =>
        expect(h.host.modals.modals.value).toHaveLength(1)
      );
      const dialog = renderModal(h.host.modals.modals.value[0]!);
      expect(dialog.textContent).toContain("Week 1");
      expect(dialog.textContent).toContain("https://videos.example/sermon-1");
      expect(stored.size).toBe(1);

      press(dialog, ".sb-extension-consent-allow");

      const summary = await created;
      expect(stored.get(summary!.id)!.items[1]).toEqual({
        type: "link",
        url: "https://videos.example/sermon-1",
        title: "Week 1",
      });
      expect(h.host.modals.modals.value).toEqual([]);
      render(null, dialog);
      dialog.remove();
    });

    it("saves nothing when the user turns the links down", async () => {
      const { stored } = await useRealPlaylists();
      const sb = await installWriter("ext.declined");
      h.setUserActivation(true);
      h.focusedFrame = h.frames[0]!;

      const added = sb.playlists.addItems("playlist_ruth", [
        { type: "passage", passage: { bookId: "RUT", chapter: 2 } },
        { type: "link", url: "https://example.com/" },
      ]);
      await vi.waitFor(() =>
        expect(h.host.modals.modals.value).toHaveLength(1)
      );
      const dialog = renderModal(h.host.modals.modals.value[0]!);
      press(dialog, ".sb-extension-consent-cancel");

      expect(await added).toBeNull();
      expect(stored.get("playlist_ruth")!.items).toHaveLength(1);
      render(null, dialog);
      dialog.remove();
    });

    it("won't ask about links out of nowhere, only right after the user interacts", async () => {
      const { stored } = await useRealPlaylists();
      const sb = await installWriter("ext.background-links");

      expect(
        await codeOf(
          sb.playlists.create({
            title: "Links",
            items: [{ type: "link", url: "https://example.com/" }],
          })
        )
      ).toBe("invalid_request");
      expect(h.host.modals.modals.value).toEqual([]);
      expect(stored.size).toBe(1);
    });

    it("refuses a link that isn't https: and a passage that ends before it starts", async () => {
      const { stored } = await useRealPlaylists();
      const sb = await installWriter("ext.bad-items");
      // As if just clicked, so it's the steps that are refused, not the asking.
      h.setUserActivation(true);
      h.focusedFrame = h.frames[0]!;

      for (const items of [
        [{ type: "link" as const, url: "javascript:alert(1)" }],
        [{ type: "link" as const, url: "http://example.com/" }],
        [{ type: "link" as const, url: "not a link" }],
        // Reads as a seedbible.org link, but goes to evil.example.
        [
          {
            type: "link" as const,
            url: "https://seedbible.org:login@evil.example/give",
          },
        ],
        [{ type: "link" as const, url: "https://seedbible.org@evil.example/" }],
        [
          {
            type: "passage" as const,
            passage: { bookId: "RUT", chapter: 2, endChapter: 1 },
          },
        ],
        [
          {
            type: "passage" as const,
            passage: { bookId: "RUT", chapter: 1, verse: 9, endVerse: 3 },
          },
        ],
      ]) {
        expect(
          await codeOf(sb.playlists.addItems("playlist_ruth", items))
        ).toBe("invalid_request");
      }
      expect(h.host.modals.modals.value).toEqual([]);
      expect(stored.get("playlist_ruth")!.items).toHaveLength(1);
    });

    it("adds to the playlist as it's saved now, keeping changes from another device", async () => {
      const { stored } = await useRealPlaylists();
      const sb = await installWriter("ext.other-device");
      stored.set(
        "playlist_ruth",
        ruth({
          title: "Ruth and Boaz",
          items: [
            { type: "bible-verse", ref: { bookId: "RUT", chapter: 1 } },
            { type: "html", html: "<p>From my phone</p>" },
          ],
          updatedAtMs: 2,
        })
      );

      const updated = await sb.playlists.addItems("playlist_ruth", [
        { type: "note", text: "From the extension" },
      ]);

      expect(updated).toMatchObject({ title: "Ruth and Boaz", itemCount: 3 });
      expect(stored.get("playlist_ruth")!.items).toEqual([
        { type: "bible-verse", ref: { bookId: "RUT", chapter: 1 } },
        { type: "html", html: "<p>From my phone</p>" },
        { type: "html", html: "<p>From the extension</p>" },
      ]);
    });

    it("keeps the steps of two extensions adding at the same time", async () => {
      const { stored, server } = await useRealPlaylists();
      let finishReading = () => {};
      server.reading = new Promise((resolve) => (finishReading = resolve));
      const first = await installWriter("ext.at-once-1");
      const second = await installWriter("ext.at-once-2");

      const added = Promise.all([
        first.playlists.addItems("playlist_ruth", [
          { type: "note", text: "One" },
        ]),
        second.playlists.addItems("playlist_ruth", [
          { type: "note", text: "Two" },
        ]),
      ]);
      // Answered in order, so by now the app has taken both calls.
      await Promise.all([first.app.toast("One"), second.app.toast("Two")]);
      finishReading();
      await added;

      // Either can go first.
      const { items } = stored.get("playlist_ruth")!;
      expect(items).toHaveLength(3);
      expect(items).toContainEqual({ type: "html", html: "<p>One</p>" });
      expect(items).toContainEqual({ type: "html", html: "<p>Two</p>" });
    });

    it("saves a later version even when another device's clock is ahead", async () => {
      const ahead = Date.now() + 3_600_000;
      const { stored } = await useRealPlaylists([ruth({ updatedAtMs: ahead })]);
      const sb = await installWriter("ext.clock");

      await sb.playlists.addItems("playlist_ruth", [
        { type: "note", text: "x" },
      ]);

      expect(stored.get("playlist_ruth")!.updatedAtMs).toBeGreaterThan(ahead);
    });

    it("doesn't bring back a playlist deleted on another device", async () => {
      const { stored } = await useRealPlaylists();
      const sb = await installWriter("ext.deleted-elsewhere");
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      stored.clear();

      expect(
        await codeOf(
          sb.playlists.addItems("playlist_ruth", [{ type: "note", text: "x" }])
        )
      ).toBe("unavailable");
      expect(stored.size).toBe(0);
    });

    it("waits for the user's playlists to load rather than saying there are none", async () => {
      h.host.userId.value = null;
      const { server } = await useRealPlaylists();
      let finishListing = () => {};
      server.listing = new Promise((resolve) => (finishListing = resolve));
      const { sb } = await install({
        id: "ext.early",
        permissions: ["playlists:read"],
      });

      h.host.userId.value = "user-1";
      const calls = Promise.all([
        sb.playlists.list(),
        sb.playlists.get("playlist_ruth"),
      ]);
      // Answered in order, so by now the app has taken both calls.
      await sb.app.toast("Loading");
      finishListing();
      const [listed, read] = await calls;

      expect(listed.map((p) => p.id)).toEqual(["playlist_ruth"]);
      expect(read.id).toBe("playlist_ruth");
    });

    it("says when the user's playlists can't be loaded, and tries again next time", async () => {
      h.host.userId.value = null;
      const { server } = await useRealPlaylists();
      const { sb } = await install({
        id: "ext.offline",
        permissions: ["playlists:read"],
      });
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      server.refuseLists = true;
      h.host.userId.value = "user-1";

      expect(await codeOf(sb.playlists.list())).toBe("unavailable");
      expect(await codeOf(sb.playlists.get("playlist_ruth"))).toBe(
        "unavailable"
      );

      server.refuseLists = false;
      expect((await sb.playlists.list()).map((p) => p.id)).toEqual([
        "playlist_ruth",
      ]);
    });

    it("won't add to a playlist the user has open in the editor", async () => {
      // The editor saves its own copy, which would drop the added steps.
      const { stored, playlists } = await useRealPlaylists();
      const sb = await installWriter("ext.while-editing");
      playlists.editPlaylist(playlists.userPlaylists.value[0]!);

      expect(
        await codeOf(
          sb.playlists.addItems("playlist_ruth", [
            { type: "note", text: "Added" },
          ])
        )
      ).toBe("unavailable");
      expect(stored.get("playlist_ruth")!.items).toHaveLength(1);
    });

    it("stops a playlist growing past 1,000 steps", async () => {
      const full = ruth({
        items: Array.from({ length: 999 }, () => ({
          type: "bible-verse" as const,
          ref: { bookId: "PSA", chapter: 119 },
        })),
      });
      const { stored } = await useRealPlaylists([full]);
      const sb = await installWriter("ext.too-many");

      expect(
        await codeOf(
          sb.playlists.addItems("playlist_ruth", [
            { type: "note", text: "One" },
            { type: "note", text: "Two" },
          ])
        )
      ).toBe("limit_exceeded");
      expect(stored.get("playlist_ruth")!.items).toHaveLength(999);
    });

    it("says the playlist wasn't saved when the records server refuses it", async () => {
      const { server, playlists } = await useRealPlaylists();
      server.refuseWrites = true;
      const sb = await installWriter("ext.refused");
      vi.spyOn(console, "warn").mockImplementation(() => undefined);

      expect(
        await codeOf(
          sb.playlists.create({
            title: "Won't save",
            items: [{ type: "note", text: "x" }],
          })
        )
      ).toBe("unavailable");
      expect(playlists.userPlaylists.value.map((p) => p.id)).toEqual([
        "playlist_ruth",
      ]);
    });

    it("has no playlists to read or write when the user is signed out", async () => {
      h.host.userId.value = null;
      const { stored } = await useRealPlaylists();
      const sb = await installWriter("ext.signed-out-playlists");

      expect(await sb.playlists.list()).toEqual([]);
      expect(await codeOf(sb.playlists.get("playlist_ruth"))).toBe(
        "unavailable"
      );
      expect(
        await codeOf(sb.playlists.create({ title: "Mine", items: [] }))
      ).toBe("unavailable");
      expect(
        await codeOf(
          sb.playlists.addItems("playlist_ruth", [{ type: "note", text: "x" }])
        )
      ).toBe("unavailable");
      expect([...stored.keys()]).toEqual(["playlist_ruth"]);
    });

    it("needs playlists:read to read and playlists:write to write", async () => {
      const { stored } = await useRealPlaylists();
      const { sb: none } = await install({ id: "ext.no-playlists" });
      const { sb: reader } = await install({
        id: "ext.read-only-playlists",
        permissions: ["playlists:read"],
      });

      expect(await codeOf(none.playlists.list())).toBe("permission_denied");
      expect(await codeOf(none.playlists.get("playlist_ruth"))).toBe(
        "permission_denied"
      );
      expect(await codeOf(reader.playlists.get("playlist_ruth"))).toBe("ok");
      expect(
        await codeOf(reader.playlists.create({ title: "Nope", items: [] }))
      ).toBe("permission_denied");
      expect(
        await codeOf(
          reader.playlists.addItems("playlist_ruth", [
            { type: "note", text: "Nope" },
          ])
        )
      ).toBe("permission_denied");
      expect(stored.get("playlist_ruth")!.items).toHaveLength(1);
      expect(stored.size).toBe(1);
    });
  });

  describe("reading history and Bible text", () => {
    it("reads at most a year of history at a time", async () => {
      const { sb } = await install({
        id: "ext.history",
        permissions: ["reading:history"],
      });
      const year = 366 * 24 * 60 * 60 * 1000;

      expect(await codeOf(sb.history.list({ from: 0, to: year + 1 }))).toBe(
        "invalid_request"
      );
      expect(await codeOf(sb.history.list({ from: 10, to: 5 }))).toBe(
        "invalid_request"
      );
    });

    it("reads public Bible text without any permission", async () => {
      const { sb } = await install({ id: "ext.bible" });

      const chapter = await sb.bible.chapter({
        translationId: "BSB",
        bookId: "JHN",
        chapter: 1,
      });
      expect(chapter.verses).toEqual([
        { number: 1, text: "In the beginning" },
        { number: 2, text: "was the Word." },
      ]);
    });
  });

  describe("identity", () => {
    it("gives each extension its own stable id for the user, never the real one", async () => {
      const { sb: a } = await install({ id: "ext.id-a" });
      const { sb: b } = await install({ id: "ext.id-b" });

      const idA = a.identity.value;
      expect(idA).toMatch(/^[0-9a-f]{32}$/);
      expect(idA).not.toContain("user-1");
      expect(b.identity.value).not.toBe(idA);

      h.reload(sourced("ext.id-a"));
      manager = h.createManager();
      const { sb: again } = await install({ id: "ext.id-a" });
      expect(again.identity.value).toBe(idA);
    });

    it("is null when signed out, and follows sign-in", async () => {
      h.host.userId.value = null;
      const { sb } = await install({ id: "ext.id-signin" });
      expect(sb.identity.value).toBeNull();

      h.host.userId.value = "user-2";

      await vi.waitFor(() =>
        expect(sb.identity.value).toMatch(/^[0-9a-f]{32}$/)
      );
    });
  });

  describe("Discover providers", () => {
    async function discover() {
      const answers = [];
      for await (const answer of h.host.discover.discover({
        translationId: "BSB",
        book: "JHN",
        chapter: 3,
        language: "en",
      })) {
        answers.push(answer);
      }
      return answers.flatMap((answer) => answer.results);
    }

    it("shows results as data, and only images from hosts the user approved", async () => {
      const selected: string[] = [];
      const { sb } = await install({
        id: "ext.discover",
        permissions: ["reading:position"],
        network: ["img.example.com"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "Probe",
        description: "",
        discover: () => [
          {
            type: "content",
            id: "approved",
            title: "Approved image",
            description: "",
            reference: { bookId: "JHN", chapter: 3 },
            image: "https://img.example.com/a.png",
          },
          {
            type: "content",
            id: "tracker",
            title: "Tracking pixel",
            description: "",
            reference: { bookId: "JHN", chapter: 3 },
            image: "https://tracker.example.net/pixel.gif",
          },
        ],
        onSelect: (resultId) => void selected.push(resultId),
      });

      const results = await discover();

      expect(results).toEqual([
        expect.objectContaining({
          title: "Approved image",
          image: "https://img.example.com/a.png",
          author: "Title of ext.discover",
        }),
        expect.objectContaining({ title: "Tracking pixel", image: undefined }),
      ]);
      (results[0] as { onClick: () => void }).onClick();
      await vi.waitFor(() => expect(selected).toEqual(["approved"]));
    });

    async function searchFor(query: string) {
      const answers = [];
      for await (const answer of h.host.discover.search({
        query,
        translationId: "BSB",
        language: "eng",
        signal: new AbortController().signal,
      })) {
        answers.push(answer);
      }
      return answers.flatMap((answer) => answer.results);
    }

    it("answers searches with verses, books and content, as data", async () => {
      const bible = h.host.context.bibleData as Record<string, unknown>;
      h.host.context.bibleData = {
        ...bible,
        getTranslationBooks: async () => ({
          books: [{ id: "JHN", commonName: "John" }],
        }),
      };
      const selected: string[] = [];
      const asked: unknown[] = [];
      const { sb } = await install({
        id: "ext.search",
        permissions: ["reading:position"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "Probe",
        description: "",
        discover: () => [],
        search: (request) => {
          asked.push(request);
          return [
            {
              type: "verse",
              translationId: "BSB",
              bookId: "JHN",
              chapter: 3,
              verse: 2,
              // Its own wording, which must never be shown as the verse's.
              ...({
                reference: "Altered 3:2",
                text: "Altered wording",
              } as object),
            },
            // A verse the translation doesn't have.
            {
              type: "verse",
              translationId: "BSB",
              bookId: "JHN",
              chapter: 3,
              verse: 99,
            },
            { type: "book", bookId: "JHN", name: "John", chapter: 3 },
            {
              type: "content",
              id: "sermon",
              title: "Born again",
              description: "",
              reference: { bookId: "JHN", chapter: 3 },
            },
          ];
        },
        onSelect: (resultId) => void selected.push(resultId),
      });

      const results = await searchFor("born again");

      expect(asked).toEqual([
        {
          providerId: "p",
          query: "born again",
          translationId: "BSB",
          language: "eng",
        },
      ]);
      expect(results).toEqual([
        {
          type: "verse",
          translationId: "BSB",
          reference: { book: "JHN", chapter: 3, verse: 2 },
          label: "John 3:2",
          text: "was the Word.",
        },
        {
          type: "book",
          translationId: "BSB",
          book: "JHN",
          name: "John",
          chapter: 3,
        },
        expect.objectContaining({ type: "content", title: "Born again" }),
      ]);
      (results[2] as { onClick: () => void }).onClick();
      await vi.waitFor(() => expect(selected).toEqual(["sermon"]));
    });

    it("leaves a provider without `search` out of searches", async () => {
      const { sb } = await install({
        id: "ext.no-search",
        permissions: ["reading:position"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "Chapter only",
        description: "",
        discover: () => [],
      });

      const scoped = h.host.discover.providers.value.find((provider) =>
        provider.id.includes("ext.no-search")
      );
      expect(scoped).toBeDefined();
      expect(scoped?.search).toBeUndefined();
    });

    it("shows nothing, and no error, from a search that answers with something malformed", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const { sb } = await install({
        id: "ext.bad-search",
        permissions: ["reading:position"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "Bad",
        description: "",
        discover: () => [],
        search: () => [{ type: "verse", text: "<script>" }] as never,
      });

      const answers = [];
      for await (const answer of h.host.discover.search({
        query: "anything",
        translationId: "BSB",
        language: "eng",
        signal: new AbortController().signal,
      })) {
        answers.push(answer);
      }

      expect(
        answers.filter((answer) => answer.providerId.includes("ext.bad-search"))
      ).toEqual([{ providerId: expect.any(String), results: [] }]);
    });

    it("shows nothing from a provider that answers with something malformed", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const { sb } = await install({
        id: "ext.bad-discover",
        permissions: ["reading:position"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "Bad",
        description: "",
        discover: () => [{ type: "content", title: "<script>" }] as never,
      });

      expect(await discover()).toEqual([]);
    });

    function renderContent(result: unknown) {
      const container = document.createElement("div");
      render(
        <I18nProvider
          i18n={createI18nManager(createNavigationManager(), ["en"])}
        >
          {(result as { content: ComponentChildren }).content}
        </I18nProvider>,
        container
      );
      return container;
    }

    it("shows a person, place or other metadata in its kind's section, with its facts", async () => {
      const selected: string[] = [];
      const { sb } = await install({
        id: "ext.metadata",
        permissions: ["reading:position"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "People and places",
        description: "",
        discover: () => [
          {
            type: "metadata",
            id: "nicodemus",
            kind: "person",
            name: "Nicodemus",
            description: "A Pharisee who came to Jesus by night.",
            reference: { bookId: "JHN", chapter: 3 },
            verses: [1, 4, 9],
            aliases: ["Nikodemos"],
            facts: [{ label: "Group", value: "Pharisees" }],
          },
          {
            type: "metadata",
            id: "aenon",
            kind: "place",
            name: "Aenon near Salim",
            reference: { bookId: "JHN", chapter: 3, verse: 23 },
          },
        ],
        onSelect: (resultId) => void selected.push(resultId),
      });

      const results = await discover();

      expect(results).toEqual([
        expect.objectContaining({
          type: "content",
          contentType: "person",
          title: "Nicodemus",
          description: "A Pharisee who came to Jesus by night.",
          verses: [1, 4, 9],
        }),
        expect.objectContaining({
          contentType: "place",
          title: "Aenon near Salim",
          description: "",
        }),
      ]);
      const sections = h.host.discover.contentTypes.value.map(
        (type) => type.id
      );
      expect(sections).toEqual(expect.arrayContaining(["person", "place"]));
      const card = renderContent(results[0]);
      expect(card.textContent).toContain("Nikodemos");
      expect(card.textContent).toContain("Group");
      expect(card.textContent).toContain("Pharisees");

      (results[0] as { onClick: () => void }).onClick();
      await vi.waitFor(() => expect(selected).toEqual(["nicodemus"]));
    });

    it("opens a website in a new tab, shows where a link leads, and drops links that aren't https", async () => {
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      const { sb } = await install({
        id: "ext.links",
        permissions: ["reading:position"],
        network: ["img.example.com"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "Links",
        description: "",
        discover: () => [
          {
            type: "video",
            title: "Overview of John",
            reference: { bookId: "JHN", chapter: 3 },
            url: "https://video.example.org/watch?v=1",
            thumbnail: "https://img.example.com/thumb.jpg",
            durationSeconds: 485,
            author: "Example Studio",
          },
          {
            type: "website",
            title: "Born again",
            description: "An article on John 3.",
            reference: { bookId: "JHN", chapter: 3, verse: 3 },
            url: "https://articles.example.org/born-again",
            image: "https://tracker.example.net/pixel.gif",
          },
          {
            type: "website",
            title: "Script link",
            reference: { bookId: "JHN", chapter: 3 },
            url: "javascript:alert(1)",
          },
          {
            type: "video",
            title: "Plain http",
            reference: { bookId: "JHN", chapter: 3 },
            url: "http://video.example.org/watch?v=2",
          },
        ],
      });

      const results = await discover();

      expect(results).toEqual([
        expect.objectContaining({
          contentType: "video",
          title: "Overview of John",
          image: "https://img.example.com/thumb.jpg",
          durationSeconds: 485,
        }),
        expect.objectContaining({
          contentType: "website",
          title: "Born again",
          description: "An article on John 3.",
          image: undefined,
        }),
      ]);
      // The thumbnail shows the duration, so the line under it doesn't.
      expect(renderContent(results[0]).textContent).toBe(
        "Example Studio · video.example.org"
      );
      expect(renderContent(results[1]).textContent).toBe(
        "articles.example.org"
      );

      (results[1] as { onClick: () => void }).onClick();
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith(
        "https://articles.example.org/born-again",
        "_blank",
        "noopener,noreferrer"
      );
    });

    it("keeps a video's duration beside its host when it has no thumbnail to show it on", async () => {
      const { sb } = await install({
        id: "ext.bare-video",
        permissions: ["reading:position"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "Videos",
        description: "",
        discover: () => [
          {
            type: "video",
            title: "Overview of John",
            reference: { bookId: "JHN", chapter: 3 },
            url: "https://video.example.org/watch?v=1",
            durationSeconds: 485,
          },
        ],
      });

      const results = await discover();

      expect(results[0]).toEqual(
        expect.objectContaining({ image: undefined, durationSeconds: 485 })
      );
      expect(renderContent(results[0]).textContent).toBe(
        "video.example.org · 8:05"
      );
    });

    it("plays a video in the reader, or in a pop-up when it asks not to or isn't a video", async () => {
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      const { sb } = await install({
        id: "ext.videos",
        permissions: ["reading:position"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "Videos",
        description: "",
        discover: () => [
          {
            type: "video",
            title: "Inline",
            reference: { bookId: "JHN", chapter: 3 },
            url: "https://youtu.be/abc123",
            author: "Example Studio",
          },
          {
            type: "video",
            title: "Opted out",
            reference: { bookId: "JHN", chapter: 3 },
            url: "https://cdn.example.org/john.mp4",
            playInline: false,
          },
          {
            type: "video",
            title: "Not a video link",
            reference: { bookId: "JHN", chapter: 3 },
            url: "https://video.example.org/watch?v=1",
          },
        ],
      });
      const click = (result: DiscoverResult | undefined) =>
        (result as { onClick: () => void }).onClick();

      const [inline, optedOut, notVideo] = await discover();

      click(inline);
      expect(h.host.discover.inlineVideo.value).toEqual(
        expect.objectContaining({
          title: "Inline",
          url: "https://youtu.be/abc123",
          author: "Example Studio",
        })
      );
      expect(h.host.modals.modals.value).toEqual([]);

      click(optedOut);
      click(notVideo);
      expect(h.host.modals.modals.value.map((modal) => modal.title)).toEqual([
        "Opted out",
        "Not a video link",
      ]);
      expect(h.host.discover.inlineVideo.value?.title).toBe("Inline");
      expect(open).not.toHaveBeenCalled();
    });

    it("keeps the shared sections while any extension still provides results", async () => {
      const first = await install({
        id: "ext.sections-a",
        permissions: ["reading:position"],
      });
      const second = await install({
        id: "ext.sections-b",
        permissions: ["reading:position"],
      });
      const provider = {
        id: "p",
        title: "P",
        description: "",
        discover: () => [],
      };
      await first.sb.discover.registerProvider(provider);
      await second.sb.discover.registerProvider(provider);
      const sectionIds = () =>
        h.host.discover.contentTypes.value.map((type) => type.id);
      expect(sectionIds()).toContain("video");

      manager.unloadExtension(sourced("ext.sections-a"));
      expect(sectionIds()).toContain("video");

      manager.unloadExtension(sourced("ext.sections-b"));
      expect(sectionIds()).toEqual([]);
    });

    it("removes its providers when it's uninstalled", async () => {
      const { sb } = await install({
        id: "ext.discover-gone",
        permissions: ["reading:position"],
      });
      await sb.discover.registerProvider({
        id: "p",
        title: "P",
        description: "",
        discover: () => [],
      });
      expect(h.host.discover.providers.value).toHaveLength(1);

      manager.unloadExtension(sourced("ext.discover-gone"));

      expect(h.host.discover.providers.value).toEqual([]);
    });
  });

  describe("chat providers", () => {
    it("doesn't pass a shared chat to a provider without chat:shared", async () => {
      const respond = vi.fn(() => "reply");
      const { sb } = await install({
        id: "ext.chat",
        permissions: ["chat:respond"],
      });
      await sb.chats.registerProvider({ id: "c", name: "Bot", respond });
      const provider = h.host.chatProviders.get(
        `sandbox:${sourced("ext.chat")}:c`
      )!;
      h.host.chats.chats.value = [{ id: "shared-1", isShared: true }];

      const reply = await provider.generateResponse({
        chatId: "shared-1",
        participant: { id: "bot" } as never,
        participants: [],
        messages: [],
      });

      expect(provider.supportsSharedChats).toBe(false);
      expect(reply).toBeNull();
      expect(respond).not.toHaveBeenCalled();
    });

    it("passes messages with their authors' names", async () => {
      let request: unknown = null;
      const { sb } = await install({
        id: "ext.chat-names",
        permissions: ["chat:respond"],
      });
      await sb.chats.registerProvider({
        id: "c",
        name: "Bot",
        respond: (r) => {
          request = r;
          return "ok";
        },
      });

      await h.host.chatProviders
        .get(`sandbox:${sourced("ext.chat-names")}:c`)!
        .generateResponse({
          chatId: "local",
          participant: { id: "bot" } as never,
          participants: [
            { id: "user-1", name: "Ruth" },
            { id: "bot", name: { key: "bot", defaultValue: "Bot" } },
          ] as never,
          messages: [
            {
              type: "text",
              id: "1",
              authors: ["user-1"],
              timeMs: 1,
              targets: true,
              text: "Hi",
            },
            {
              type: "text",
              id: "2",
              authors: ["bot"],
              timeMs: 2,
              targets: true,
              text: "Hello",
            },
            {
              type: "tool_call",
              id: "3",
              authors: ["bot"],
              timeMs: 3,
              targets: true,
              name: "x",
            },
          ],
        });

      expect(request).toEqual({
        providerId: "c",
        chatId: "local",
        shared: false,
        messages: [
          { author: "Ruth", fromThisProvider: false, text: "Hi", timeMs: 1 },
          { author: "Bot", fromThisProvider: true, text: "Hello", timeMs: 2 },
        ],
      });
    });

    it("stays quiet when the extension doesn't answer in time", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const { sb } = await install({
          id: "ext.chat-slow",
          permissions: ["chat:respond"],
        });
        await sb.chats.registerProvider({
          id: "c",
          name: "Slow",
          respond: () => new Promise<string>(() => {}),
        });

        const reply = h.host.chatProviders
          .get(`sandbox:${sourced("ext.chat-slow")}:c`)!
          .generateResponse({
            chatId: "local",
            participant: { id: "bot" } as never,
            participants: [],
            messages: [],
          });
        await vi.advanceTimersByTimeAsync(60_001);

        expect(await reply).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("dialogs", () => {
    it("opens one only right after the user interacts with the extension", async () => {
      const { sb } = await install({ id: "ext.dialog" });

      expect(
        await codeOf(sb.modals.alert({ title: "Hi", message: "Unprompted" }))
      ).toBe("invalid_request");
      expect(h.host.modals.modals.value).toEqual([]);

      h.setUserActivation(true);
      h.focusedFrame = h.frames[0]!;
      const closed = sb.modals.alert({ title: "Hi", message: "Asked for" });
      await vi.waitFor(() =>
        expect(h.host.modals.modals.value).toHaveLength(1)
      );
      const modal = h.host.modals.modals.value[0]!;
      expect(modal.title).toBe("Title of ext.dialog: Hi");
      expect(
        await codeOf(sb.modals.alert({ title: "2", message: "Again" }))
      ).toBe("limit_exceeded");

      modal.onDismiss!();

      await closed;
      expect(h.host.modals.modals.value).toEqual([]);
    });

    it("shows a view in its own frame", async () => {
      const { sb } = await install(
        { id: "ext.view-dialog" },
        { picker: () => null }
      );
      h.setUserActivation(true);
      h.focusedFrame = h.frames[0]!;

      void sb.modals.open({ title: "Pick", view: "picker", props: { n: 1 } });
      await vi.waitFor(() =>
        expect(h.host.modals.modals.value).toHaveLength(1)
      );
      const container = document.createElement("div");
      document.body.appendChild(container);
      render(
        <>{h.host.modals.modals.value[0]!.content({ t: (k: string) => k })}</>,
        container
      );

      await vi.waitFor(() => expect(h.frames).toHaveLength(2));
      expect(h.frames[1]!.init.mode).toMatchObject({
        kind: "view",
        view: "picker",
        surface: "modal",
        props: { n: 1 },
      });
      render(null, container);
      container.remove();
    });
  });

  describe("settings panels", () => {
    it("shows a view under Configure, only from main code, and removes it on uninstall", async () => {
      const { sb } = await install(
        { id: "ext.panel" },
        { settings: () => null }
      );

      await sb.settings.registerPanel("settings");

      expect(h.host.settingsPanels.has(sourced("ext.panel"))).toBe(true);
      const container = document.createElement("div");
      document.body.appendChild(container);
      render(
        <>
          {
            h.host.settingsPanels.get(
              sourced("ext.panel")
            )!() as ComponentChildren
          }
        </>,
        container
      );
      await vi.waitFor(() => expect(h.frames).toHaveLength(2));
      expect(h.frames[1]!.init.mode).toMatchObject({ surface: "settings" });
      render(null, container);
      container.remove();

      manager.unloadExtension(sourced("ext.panel"));
      expect(h.host.settingsPanels.has(sourced("ext.panel"))).toBe(false);
    });
  });

  describe("sensitive fetch", () => {
    it("sends requests through the extension's own sensitive settings", async () => {
      const { sb } = await install({ id: "ext.sensitive" });

      const response = await sb.sensitive.fetch({
        url: "https://api.example.com/v1",
        method: "POST",
        body: { q: 1 },
      });

      expect(response).toEqual({
        status: 200,
        ok: true,
        contentType: "text/plain",
        body: "sensitive ok",
      });
      expect(h.host.sensitiveFetches).toEqual([
        {
          extensionId: sourced("ext.sensitive"),
          request: {
            url: "https://api.example.com/v1",
            method: "POST",
            body: { q: 1 },
            proxy: undefined,
          },
        },
      ]);
    });

    it("reports why a sensitive request couldn't be made", async () => {
      h.host.sensitive.respond = async () => {
        throw new SensitiveSettingsError("not_set", "No API key saved.");
      };
      const { sb } = await install({ id: "ext.sensitive-fail" });

      const error = await sb.sensitive
        .fetch({ url: "https://api.example.com/v1" })
        .catch((err: SandboxError) => err);

      expect(error).toMatchObject({
        code: "unavailable",
        message: "not_set: No API key saved.",
      });
    });
  });

  describe("heartbeat", () => {
    it("stops an extension whose main frame stops answering, and tells the user", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      manager = h.createManager({ sandboxHeartbeatIntervalMs: 20 });
      const raw = createRawFrame();
      await manager.loadExtension(await h.publish(raw, { id: "ext.hung" }));
      await vi.waitFor(() => expect(raw.started).toBe(true));
      await raw.call("tools.register", {
        id: "t",
        surface: "toolbar",
        title: "T",
        icon: { material: "star" },
      });
      expect(h.host.surfaces.toolbar.size).toBe(1);

      await vi.waitFor(() => expect(h.host.surfaces.toolbar.size).toBe(0), {
        timeout: 2000,
      });
      expect(h.host.toasts).toEqual([
        'extension-stopped-responding {"name":"Title of ext.hung"}',
      ]);
      expect(h.frames).toEqual([]);
      // Stopped, not uninstalled: it starts again on the next page load.
      expect(
        manager.getExtensions().find((e) => e.id === sourced("ext.hung"))
          ?.installed
      ).toBe(true);
    });

    it("leaves a responsive extension running", async () => {
      manager = h.createManager({ sandboxHeartbeatIntervalMs: 20 });
      await install({ id: "ext.alive" });

      await new Promise((resolve) => setTimeout(resolve, 0));
      await vi.waitFor(
        () => {
          expect(h.frames).toHaveLength(1);
          expect(h.host.toasts).toEqual([]);
        },
        { timeout: 200 }
      );
    });
  });

  describe("fonts", () => {
    it("loads the app's fonts in frames, from Google Fonts only", async () => {
      await install({ id: "ext.fonts" });

      expect(h.frames[0]!.init.state.fontStylesheets).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^https:\/\/fonts\.googleapis\.com\/css2\?/),
        ])
      );
      const csp = buildSandboxCsp([]);
      expect(csp).toContain(
        "style-src 'unsafe-inline' https://fonts.googleapis.com;"
      );
      expect(csp).toContain("font-src data: https://fonts.gstatic.com;");
      expect(csp).toContain("connect-src 'none'");
    });
  });

  describe("theme", () => {
    it("gives frames the shared corner scale along with the theme", async () => {
      await install({ id: "ext.theme" });

      const themeCss = h.frames[0]!.init.state.themeCss;
      expect(themeCss).toContain("--sb-radius-md: 0.5rem;");
      expect(themeCss).toContain("--sb-radius-full: 999px;");
      expect(themeCss).toContain("--sb-font-color: #111;");
    });
  });

  describe("permissions in Settings", () => {
    it("can't take back a required permission", async () => {
      await install({ id: "ext.req", permissions: ["reading:position"] });

      expect(
        await manager.setOptionalPermission(
          sourced("ext.req"),
          "reading:position",
          false
        )
      ).toBe(false);
      expect(
        manager.sandboxPermissions.value[sourced("ext.req")]!.granted
      ).toEqual(["reading:position"]);
    });

    it("takes back what includes a permission along with it", async () => {
      const extension = await install({
        id: "ext.hl",
        optionalPermissions: ["highlights:read", "highlights:write"],
      });
      await allowInSettings(extension, sourced("ext.hl"), "highlights:write");
      await allowInSettings(extension, sourced("ext.hl"), "highlights:read");

      const before = extension.runs.length;
      await manager.setOptionalPermission(
        sourced("ext.hl"),
        "highlights:read",
        false
      );
      await vi.waitFor(() => expect(extension.runs).toHaveLength(before + 1));

      expect(
        manager.sandboxPermissions.value[sourced("ext.hl")]!.granted
      ).toEqual([]);
      const sb = extension.latest();
      expect(
        await codeOf(
          sb.highlights.list({
            translationId: "BSB",
            bookId: "JHN",
            chapter: 3,
          })
        )
      ).toBe("permission_denied");
    });

    it("saves the change, so it holds after a reload", async () => {
      const meta = {
        id: "ext.persist",
        optionalPermissions: ["reading:position" as const],
      };
      const extension = await install(meta);
      await allowInSettings(
        extension,
        sourced("ext.persist"),
        "reading:position"
      );

      h.reload(sourced("ext.persist"));
      manager = h.createManager();
      const { sb } = await install(meta);

      expect(sb.permissions.has("reading:position")).toBe(true);
    });
  });
});
