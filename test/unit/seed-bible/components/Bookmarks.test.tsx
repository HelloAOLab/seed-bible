import { render } from "preact";
import { act } from "preact/test-utils";
import { formatV1SessionKey } from "@casual-simulation/aux-common";
import { Sidebar } from "@packages/seed-bible/seed-bible/components/Tabs/Tabs";
import {
  BookmarkGlyph,
  BookmarkStackIcon,
  openBookmarkModal,
} from "@packages/seed-bible/seed-bible/components/Bookmarks/Bookmarks";
import {
  MAX_BOOKMARKS,
  type Bookmark,
  type BookmarksPayload,
} from "@packages/seed-bible/seed-bible/managers/BookmarksManager";
import type { ModalRegistration } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { createInMemoryRecordStore } from "@packages/seed-bible/seed-bible/managers/OfflineRecordStore";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { Mock } from "vitest";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

vi.mock("@packages/seed-bible/seed-bible/components/SettingsPage", () => ({
  SettingsPage: () => <div>Settings Page</div>,
}));

const USER_ID = "user-1";
/** The chapter the test state's default tab opens on. */
const AAB_GEN_1 = { translationId: "AAB", bookId: "GEN", chapterNumber: 1 };
const AAB_EXO_3 = { translationId: "AAB", bookId: "EXO", chapterNumber: 3 };

function aBookmark(overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: "bm-1",
    name: "Reading plan",
    colorId: "blue",
    ...AAB_EXO_3,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe("bookmarks", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let recordData: Mock;
  /** Bookmarks the records server holds when the user signs in. */
  let storedBookmarks: Bookmark[] | null;
  let extraContainers: HTMLDivElement[];
  /**
   * While set, saves to the device wait on it: held open, a save stays in
   * progress; rejected, it fails the way a full or blocked storage does.
   */
  let deviceSave: Promise<void> | null;

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    extraContainers = [];
    storedBookmarks = null;

    deviceSave = null;
    const deviceStore = createInMemoryRecordStore<BookmarksPayload>();
    state = await createTestSeedBibleState({
      bookmarksStore: {
        ...deviceStore,
        update: async (...args) => {
          await deviceSave;
          return deviceStore.update(...args);
        },
      },
    });

    // The records server is the one boundary faked here.
    (vi.spyOn(state.os, "getData") as unknown as Mock).mockImplementation(
      async (_userId: string, address: string) =>
        address === "readingBookmarks" && storedBookmarks
          ? { success: true, data: { bookmarks: storedBookmarks } }
          : {
              success: false,
              errorCode: "data_not_found",
              errorMessage: "Data not found",
            }
    );
    recordData = vi
      .spyOn(state.os, "recordData")
      .mockResolvedValue({ success: true } as never) as unknown as Mock;
  });

  /** Writes of the bookmarks themselves; other managers keep their own records. */
  const bookmarkWrites = () =>
    recordData.mock.calls.filter(
      ([, address]) => address === "readingBookmarks"
    );

  afterEach(() => {
    for (const extra of extraContainers) {
      render(null, extra);
      extra.remove();
    }
    render(null, container);
    container.remove();
    // Stops any retry timer a failed upload started, so it can't run a sync
    // against a later test's mocks.
    state.bookmarks.sync.dispose();
    state.highlights.sync.dispose();
    state.annotations.sync.dispose();
    // Sign out before the record mocks come off, so the live login effects
    // don't reload against the unmocked client.
    state.os.sessionKey.value = null;
    localStorage.removeItem("sessionKey");
    vi.restoreAllMocks();
  });

  async function signIn(bookmarks: Bookmark[] | null = null) {
    storedBookmarks = bookmarks;
    await act(async () => {
      state.os.sessionKey.value = formatV1SessionKey(
        USER_ID,
        "session-1",
        "secret-1",
        Date.now() + 1000 * 60 * 60
      );
    });
    await act(async () => {
      await state.bookmarks.ensureLoaded();
    });
  }

  function renderInto(children: preact.ComponentChildren): HTMLDivElement {
    const target = document.createElement("div");
    document.body.appendChild(target);
    extraContainers.push(target);
    act(() => {
      render(<TestHost state={state}>{children}</TestHost>, target);
    });
    return target;
  }

  function renderModal(modal: ModalRegistration): HTMLDivElement {
    const content =
      typeof modal.content === "function"
        ? modal.content({
            t: (key: string, options?: Record<string, unknown>) =>
              (options?.defaultValue as string | undefined) ?? key,
          })
        : modal.content;
    return renderInto(content);
  }

  /** Opens the modal the way the reader button does and renders its body. */
  async function openModal(location = AAB_GEN_1): Promise<HTMLDivElement> {
    const openModalSpy = vi.spyOn(state.modals, "openModal");
    await act(async () => {
      await openBookmarkModal(state, location);
    });
    expect(openModalSpy).toHaveBeenCalledTimes(1);
    return renderModal(openModalSpy.mock.calls[0]![0]);
  }

  /** Opens a row's options menu and picks the item labeled `label`. */
  async function pickFromMenu(row: HTMLElement, label: string) {
    await click(
      row.querySelector<HTMLElement>(".sb-bookmark-picker-menu-anchor button")!
    );
    // The menu is portaled to <body>, outside the modal.
    const item = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".sb-bookmark-picker-menu .sb-context-menu-item"
      )
    ).find((menuItem) => menuItem.textContent?.includes(label));
    if (!item) throw new Error(`"${label}" was not in the menu.`);
    await click(item);
  }

  const rows = (root: ParentNode) =>
    Array.from(root.querySelectorAll<HTMLElement>(".sb-bookmark-picker-row"));
  const rowName = (row: HTMLElement) =>
    row.querySelector(".sb-bookmark-label-name")!.textContent;
  const button = (root: ParentNode, selector: string) =>
    root.querySelector<HTMLButtonElement>(selector)!;
  // The zero-delay timer lets a change pass through the on-device store
  // before the screen is checked.
  const click = async (element: HTMLElement) => {
    await act(async () => {
      element.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  const type = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  describe("the bookmark modal", () => {
    it("opens as a bottom sheet on phones", async () => {
      await signIn();
      const openModalSpy = vi.spyOn(state.modals, "openModal");

      await act(async () => {
        await openBookmarkModal(state, AAB_GEN_1);
      });

      expect(openModalSpy.mock.calls[0]![0].mobileSheet).toBe(true);
    });

    it("places a first bookmark with a single press of Save", async () => {
      await signIn();
      const modal = await openModal();

      // The premade bookmark is the ordinary create form, already open.
      expect(rows(modal)).toHaveLength(1);
      expect(
        modal.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!.value
      ).toBe("My bookmark");
      // Nothing is stored until Save.
      expect(bookmarkWrites()).toEqual([]);

      await click(button(modal, ".sb-bookmark-picker-save"));

      expect(state.bookmarks.bookmarks.value).toEqual([
        expect.objectContaining({
          name: "My bookmark",
          colorId: "orange",
          ...AAB_GEN_1,
        }),
      ]);
      expect(recordData).toHaveBeenCalledWith(
        USER_ID,
        "readingBookmarks",
        { bookmarks: state.bookmarks.bookmarks.value },
        { marker: "publicRead" }
      );
    });

    it("tells the same chapter in two translations apart", async () => {
      await signIn([
        aBookmark({ id: "kjv", name: "Plan", translationId: "KJV" }),
        aBookmark({ id: "aab", name: "Plan", translationId: "AAB" }),
      ]);
      const modal = await openModal();

      const translations = rows(modal).map(
        (row) =>
          row.querySelector(".sb-bookmark-label-translation")!.textContent
      );
      expect(translations.sort()).toEqual(["AAB", "KJV"]);
    });

    it("moves a bookmark to this chapter the moment it is tapped", async () => {
      await signIn([
        aBookmark({ id: "older", name: "Sermon prep", updatedAt: 100 }),
        aBookmark({ id: "newer", name: "Reading plan", updatedAt: 200 }),
      ]);
      const closeModal = vi.spyOn(state.modals, "closeModal");
      const modal = await openModal();

      // No separate Save for moving: the tap is the choice.
      expect(modal.querySelector(".sb-bookmark-picker-save")).toBeNull();
      const sermonPrep = rows(modal).find(
        (row) => rowName(row) === "Sermon prep"
      )!;
      await click(
        sermonPrep.querySelector<HTMLElement>(".sb-bookmark-picker-choice")!
      );

      expect(state.bookmarks.bookmarks.value[0]).toMatchObject({
        id: "older",
        ...AAB_GEN_1,
      });
      expect(
        state.bookmarks.bookmarks.value.find((b) => b.id === "newer")
      ).toMatchObject(AAB_EXO_3);
      // Closes once the write has gone through.
      await vi.waitFor(() =>
        expect(closeModal).toHaveBeenCalledWith("bookmark-AAB-GEN-1")
      );
    });

    it("opens a bookmark's chapter from its options menu, leaving the bookmark where it is", async () => {
      await signIn([aBookmark({ name: "Reading plan", ...AAB_EXO_3 })]);
      const closeModal = vi.spyOn(state.modals, "closeModal");
      const modal = await openModal(AAB_GEN_1);

      expect(
        button(modal, ".sb-bookmark-picker-menu-anchor button").getAttribute(
          "aria-label"
        )
      ).toBe("Options for Reading plan");
      await pickFromMenu(rows(modal)[0]!, "Open chapter");

      const selected = () =>
        state.tabs.tabs.value.find(
          (tab) => tab.id === state.tabs.selectedTabId.value
        )!.readingState;
      await vi.waitFor(() =>
        expect({
          translationId: selected().translationId.value,
          bookId: selected().bookId.value,
          chapterNumber: selected().chapterNumber.value,
        }).toEqual(AAB_EXO_3)
      );
      expect(closeModal).toHaveBeenCalledWith("bookmark-AAB-GEN-1");
      expect(state.bookmarks.bookmarks.value[0]).toMatchObject(AAB_EXO_3);
      expect(bookmarkWrites()).toEqual([]);
    });

    it("keeps numbering new bookmarks as My bookmark 2, 3, …", async () => {
      await signIn([
        aBookmark({ id: "a", name: "My bookmark" }),
        aBookmark({ id: "b", name: "My bookmark 2" }),
      ]);
      const modal = await openModal();

      await click(button(modal, ".sb-bookmark-add-new"));

      expect(
        modal.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!.value
      ).toBe("My bookmark 3");
    });

    it("creates an additional bookmark with its own name and color", async () => {
      await signIn([aBookmark()]);
      const modal = await openModal();

      await click(button(modal, ".sb-bookmark-add-new"));
      await type(
        modal.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!,
        "Sermon prep"
      );
      await click(
        modal.querySelector<HTMLElement>(
          ".sb-bookmark-form-color[aria-label='Green']"
        )!
      );
      await click(button(modal, ".sb-bookmark-picker-save"));

      expect(state.bookmarks.bookmarks.value).toHaveLength(2);
      expect(state.bookmarks.bookmarks.value[0]).toMatchObject({
        name: "Sermon prep",
        colorId: "green",
        ...AAB_GEN_1,
      });
      // The existing bookmark stayed where it was.
      expect(
        state.bookmarks.bookmarks.value.find((b) => b.id === "bm-1")
      ).toMatchObject(AAB_EXO_3);
    });

    it("offers black, gray and white in the color picker", async () => {
      await signIn([]);
      const modal = await openModal();
      const swatches = Array.from(
        modal.querySelectorAll<HTMLElement>(".sb-bookmark-form-color")
      ).map((swatch) => swatch.getAttribute("aria-label"));

      expect(swatches).toEqual([
        "Orange",
        "Red",
        "Yellow",
        "Green",
        "Blue",
        "Purple",
        "Black",
        "Gray",
        "White",
      ]);
    });

    it("disables New bookmark at the cap and says why", async () => {
      await signIn(
        Array.from({ length: MAX_BOOKMARKS }, (_, i) =>
          aBookmark({ id: `bm-${i}`, name: `Bookmark ${i}` })
        )
      );
      const modal = await openModal();

      expect(button(modal, ".sb-bookmark-add-new").disabled).toBe(true);
      expect(modal.querySelector(".sb-bookmark-cap-note")!.textContent).toBe(
        `You can have up to ${MAX_BOOKMARKS} bookmarks. Move or remove one to make room.`
      );
    });

    describe("deleting from a row's options menu", () => {
      /** Picks Delete and renders the question it asks. */
      async function askToDelete(modal: HTMLElement) {
        // The same spy that saw the bookmark modal open.
        const openModalSpy = vi.spyOn(state.modals, "openModal");
        const before = openModalSpy.mock.calls.length;
        await pickFromMenu(rows(modal)[0]!, "Delete bookmark");
        expect(openModalSpy).toHaveBeenCalledTimes(before + 1);
        return renderModal(openModalSpy.mock.calls[before]![0]);
      }

      it("asks first, and deletes only once confirmed", async () => {
        await signIn([aBookmark({ name: "Reading plan" })]);
        const modal = await openModal();

        const question = await askToDelete(modal);
        expect(
          question.querySelector(".sb-confirm-delete-message")!.textContent
        ).toBe(`Delete "Reading plan"? This can't be undone.`);
        expect(state.bookmarks.bookmarks.value).toHaveLength(1);
        expect(bookmarkWrites()).toEqual([]);

        await click(button(question, ".sb-delete-button"));

        expect(state.bookmarks.bookmarks.value).toEqual([]);
        // The sheet stays open, offering the premade bookmark again.
        expect(rows(modal)).toHaveLength(1);
        expect(
          modal.querySelector<HTMLInputElement>(
            'input[aria-label="Bookmark name"]'
          )!.value
        ).toBe("My bookmark");
      });

      it("keeps the bookmark when the question is canceled", async () => {
        await signIn([aBookmark()]);
        const modal = await openModal();

        const question = await askToDelete(modal);
        await click(button(question, ".sb-session-settings-cancel"));

        expect(state.bookmarks.bookmarks.value).toHaveLength(1);
        expect(bookmarkWrites()).toEqual([]);
      });
    });

    it("disables a row's options while a move is being saved", async () => {
      await signIn([aBookmark({ id: "a" }), aBookmark({ id: "b" })]);
      const modal = await openModal();
      // A save finishes once it's on the device, whatever the server does.
      deviceSave = new Promise(() => {});

      await click(
        rows(modal)[0]!.querySelector<HTMLElement>(
          ".sb-bookmark-picker-choice"
        )!
      );

      for (const row of rows(modal)) {
        expect(
          button(row, ".sb-bookmark-picker-menu-anchor button").disabled
        ).toBe(true);
      }
    });

    it("lets a signed-out visitor place a bookmark without signing in", async () => {
      const modal = await openModal();
      await click(button(modal, ".sb-bookmark-picker-save"));

      expect(state.login.isLoginOpen.value).toBe(false);
      expect(state.bookmarks.bookmarks.value).toEqual([
        expect.objectContaining({ name: "My bookmark", ...AAB_GEN_1 }),
      ]);
      // Kept on the device; there is no account to send it to.
      expect(recordData).not.toHaveBeenCalled();
    });

    it("asks a signed-out visitor to sign in where the browser can't keep bookmarks", async () => {
      // No device store, and the test environment has no IndexedDB, so
      // bookmarks could only be held in memory and would be lost on reload.
      expect(typeof indexedDB).toBe("undefined");
      const noStorage = await createTestSeedBibleState();
      try {
        const opening = openBookmarkModal(noStorage, AAB_GEN_1);
        await vi.waitFor(() =>
          expect(noStorage.login.isLoginOpen.value).toBe(true)
        );
        expect(noStorage.modals.modals.value).toEqual([]);

        await act(async () => {
          await noStorage.login.cancelLogin();
          await opening;
        });

        // Declining sign-in opens nothing that could only fail to save.
        expect(noStorage.modals.modals.value).toEqual([]);
      } finally {
        noStorage.bookmarks.sync.dispose();
        noStorage.highlights.sync.dispose();
        noStorage.annotations.sync.dispose();
      }
    });

    it("does not open over a record it could not read", async () => {
      // Opening anyway would offer "My bookmark" to someone who has bookmarks,
      // and saving it would overwrite them.
      vi.spyOn(state.os, "getData").mockResolvedValue({
        success: false,
        errorCode: "server_error",
        errorMessage: "Server error",
      });
      await signIn();
      const openModalSpy = vi.spyOn(state.modals, "openModal");

      await act(async () => {
        await openBookmarkModal(state, AAB_GEN_1);
      });

      expect(openModalSpy).not.toHaveBeenCalled();
    });
  });

  describe("the reader button's icon", () => {
    const icon = (bookmarks: Bookmark[]) =>
      renderInto(<BookmarkStackIcon bookmarks={bookmarks} />);
    /** Color ids on painted ribbons, back to front — not mask/clip shapes. */
    const ribbonColors = (root: HTMLElement) =>
      Array.from(root.querySelectorAll("[data-bookmark-color]")).map((el) =>
        el.getAttribute("data-bookmark-color")
      );
    /** Flat fills used by the Tabs toggle (outline / current paint modes). */
    const flatFills = (root: HTMLElement) =>
      Array.from(
        root.querySelectorAll("svg > path, .sb-bookmark-stack-ribbon")
      ).map((path) => path.getAttribute("fill"));

    it("is an outline when nothing is here", () => {
      const root = icon([]);
      expect(root.querySelector("svg")!.getAttribute("fill")).toBe("none");
      expect(root.querySelector("path")!.getAttribute("stroke")).toBe(
        "currentColor"
      );
    });

    // Dashes mean "nothing bookmarked here", so a button that only opens the
    // bookmarks list (the sidebar toggle, the toolbar's menu) keeps its solid
    // outline, and so does an off toggle that outlines a real bookmark.
    it("dashes its outline only when empty and asked to", () => {
      const dashArray = (root: HTMLElement) =>
        root.querySelector("path")!.getAttribute("stroke-dasharray");

      const dashed = renderInto(
        <BookmarkStackIcon bookmarks={[]} dashedWhenEmpty />
      );
      expect(dashArray(dashed)).not.toBeNull();
      // The dash sizes are fractions of `pathLength`, which only counts on
      // the path itself.
      expect(
        dashed.querySelector("path")!.getAttribute("pathLength")
      ).not.toBeNull();
      expect(dashArray(icon([]))).toBeNull();
      expect(
        dashArray(
          renderInto(
            <BookmarkStackIcon
              bookmarks={[aBookmark()]}
              paint="outline"
              dashedWhenEmpty
            />
          )
        )
      ).toBeNull();
    });

    it("is filled in the bookmark's color for one", () => {
      const root = icon([aBookmark({ colorId: "red" })]);
      expect(ribbonColors(root)).toEqual(["red"]);
      expect(
        root.querySelector(".sb-bookmark-glyph-fill")!.getAttribute("fill")
      ).toMatch(/^url\(#/);
    });

    it("fans several, most recently moved painted on top", () => {
      const root = icon([
        aBookmark({ id: "a", colorId: "red" }),
        aBookmark({ id: "b", colorId: "green" }),
      ]);
      // SVG paints later paths over earlier ones, so the front one is last.
      expect(ribbonColors(root)).toEqual(["green", "red"]);
    });

    it("gives every colored ribbon its own gradient and inside outline", () => {
      const root = icon([
        aBookmark({ id: "a", colorId: "black" }),
        aBookmark({ id: "b", colorId: "white" }),
      ]);
      expect(root.querySelectorAll("linearGradient").length).toBeGreaterThan(0);
      expect(
        root.querySelectorAll(".sb-bookmark-stack-ribbon[data-bookmark-color]")
      ).toHaveLength(2);
      // Each ribbon: fill path + clipped outline stroke.
      expect(
        root.querySelectorAll("svg > g > path, svg > g > g > path")
      ).toHaveLength(4);
      expect(
        root.querySelector("svg > g > g > path")!.getAttribute("stroke-width")
      ).not.toBeNull();
    });

    // A cut-out reads on any background; a painted gap would only match the
    // one it was colored for.
    it("cuts the gaps between ribbons out with masks", () => {
      const root = icon([
        aBookmark({ id: "a", colorId: "red" }),
        aBookmark({ id: "b", colorId: "green" }),
      ]);
      const [back, front] = Array.from(root.querySelectorAll("svg > g"));
      const maskId = back!.getAttribute("mask")!.match(/^url\(#(.+)\)$/)![1]!;

      expect(root.querySelector(`mask[id='${maskId}']`)).not.toBeNull();
      expect(front!.getAttribute("mask")).toBeNull();
    });

    it("outlines or fills every ribbon in the text color when asked", () => {
      const bookmarks = [
        aBookmark({ id: "a", colorId: "red" }),
        aBookmark({ id: "b", colorId: "green" }),
      ];
      expect(
        flatFills(
          renderInto(
            <BookmarkStackIcon bookmarks={bookmarks} paint="outline" />
          )
        )
      ).toEqual(["none", "none"]);
      expect(
        flatFills(
          renderInto(
            <BookmarkStackIcon bookmarks={bookmarks} paint="current" />
          )
        )
      ).toEqual(["currentColor", "currentColor"]);
      // Tabs toggle style (#2039): no gradient / inside-outline treatment.
      expect(
        renderInto(
          <BookmarkStackIcon bookmarks={bookmarks} paint="outline" />
        ).querySelector("linearGradient")
      ).toBeNull();
      expect(
        renderInto(
          <BookmarkStackIcon bookmarks={bookmarks} paint="current" />
        ).querySelector("linearGradient")
      ).toBeNull();
    });

    // A shrunk stack made the icon get smaller the moment a chapter held a
    // second bookmark.
    it("draws stacked ribbons as large, and outlined as heavily, as a lone one", () => {
      const lone = renderInto(
        <BookmarkStackIcon bookmarks={[aBookmark()]} paint="outline" />
      ).querySelector("path")!;
      const stacked = Array.from(
        renderInto(
          <BookmarkStackIcon
            bookmarks={[
              aBookmark({ id: "a" }),
              aBookmark({ id: "b" }),
              aBookmark({ id: "c" }),
            ]}
            paint="outline"
          />
        ).querySelectorAll(".sb-bookmark-stack-ribbon")
      );

      expect(stacked).toHaveLength(3);
      for (const ribbon of stacked) {
        expect(ribbon.getAttribute("d")).toBe(lone.getAttribute("d"));
        expect(ribbon.getAttribute("transform")).not.toMatch(/scale\(/);
        expect(ribbon.getAttribute("stroke-width")).toBe(
          lone.getAttribute("stroke-width")
        );
      }
    });

    // The weave is what keeps a white bookmark (or a black one in the dark
    // theme) from passing for the empty outline.
    describe("the woven texture", () => {
      const weaves = (root: HTMLElement) =>
        root.querySelectorAll(".sb-bookmark-texture").length;

      it("is on a filled ribbon from 16px up, and left off smaller ones", () => {
        const glyph = (size: number) =>
          renderInto(<BookmarkGlyph colorId="white" size={size} />);
        expect(weaves(glyph(22))).toBe(1);
        expect(weaves(glyph(16))).toBe(1);
        // A 12px tab marker is too small for it to read as anything but noise.
        expect(weaves(glyph(12))).toBe(0);
      });

      it("is on every ribbon in a stack", () => {
        const root = icon(
          ["white", "orange", "black"].map((colorId, i) =>
            aBookmark({ id: `bm-${i}`, colorId })
          )
        );
        expect(weaves(root)).toBe(3);
        // Each ribbon's weave is drawn in that ribbon's own tilted space.
        const transforms = Array.from(
          root.querySelectorAll(".sb-bookmark-texture")
        ).map((weave) => weave.parentElement!.getAttribute("transform"));
        expect(new Set(transforms).size).toBe(3);
      });

      it("stays off the empty outline and the text-color toggle", () => {
        const bookmarks = [
          aBookmark({ id: "a", colorId: "white" }),
          aBookmark({ id: "b", colorId: "black" }),
        ];
        expect(weaves(icon([]))).toBe(0);
        expect(
          weaves(
            renderInto(
              <BookmarkStackIcon bookmarks={bookmarks} paint="outline" />
            )
          )
        ).toBe(0);
        expect(
          weaves(
            renderInto(
              <BookmarkStackIcon bookmarks={bookmarks} paint="current" />
            )
          )
        ).toBe(0);
        expect(
          weaves(
            renderInto(<BookmarkGlyph colorId="white" color="currentColor" />)
          )
        ).toBe(0);
      });
    });

    it("stops at three ribbons", () => {
      const root = icon(
        ["red", "green", "blue", "purple", "yellow"].map((colorId, i) =>
          aBookmark({ id: `bm-${i}`, colorId })
        )
      );
      expect(ribbonColors(root)).toHaveLength(3);
    });
  });

  describe("the sidebar", () => {
    async function renderSidebar() {
      await act(async () => {
        state.sidebar.openSidebar();
      });
      act(() => {
        render(
          <TestHost state={state}>
            <Sidebar state={state} />
          </TestHost>,
          container
        );
      });
    }

    it("marks a tab whose chapter holds a bookmark in that bookmark's color", async () => {
      await signIn([
        aBookmark({
          id: "a",
          name: "Sermon prep",
          colorId: "red",
          ...AAB_GEN_1,
          updatedAt: 100,
        }),
        aBookmark({
          id: "b",
          name: "Reading plan",
          colorId: "green",
          ...AAB_GEN_1,
          updatedAt: 200,
        }),
      ]);
      await renderSidebar();

      const markers = container.querySelectorAll<HTMLElement>(
        ".sb-tab-bookmark-marker"
      );
      expect(markers).toHaveLength(1);
      // One small ribbon, in the most recently moved bookmark's color.
      expect(
        markers[0]!
          .querySelector("[data-bookmark-color]")!
          .getAttribute("data-bookmark-color")
      ).toBe("green");
      expect(markers[0]!.getAttribute("aria-label")).toBe(
        "2 bookmarks on this chapter: Reading plan, Sermon prep"
      );
    });

    describe("the bookmarks toggle", () => {
      const toggle = () =>
        container.querySelector<HTMLButtonElement>(
          ".sb-sidebar-tabs-header-bookmarks-button"
        )!;
      /** Each ribbon's paint, back to front. */
      const toggleRibbons = () =>
        Array.from(toggle().querySelectorAll(".sb-bookmark-stack-ribbon")).map(
          (path) => ({
            fill: path.getAttribute("fill"),
            stroke: path.getAttribute("stroke"),
          })
        );
      const outlined = { fill: "none", stroke: "currentColor" };

      beforeEach(async () => {
        // On different chapters, neither of them the one being read.
        await signIn([
          aBookmark({ id: "a", colorId: "red", updatedAt: 100 }),
          aBookmark({
            id: "b",
            colorId: "green",
            translationId: "KJV",
            bookId: "MAT",
            chapterNumber: 5,
            updatedAt: 200,
          }),
        ]);
      });

      // Like the saves star beside it: the bookmarks' own colors would make a
      // closed toggle look switched on.
      it("outlines a ribbon per bookmark, wherever they are, while the panel is closed", async () => {
        await renderSidebar();

        expect(toggleRibbons()).toEqual([outlined, outlined]);
        expect(toggle().getAttribute("aria-pressed")).toBe("false");
      });

      it("fills the same ribbons in the active color while the panel is open", async () => {
        await act(async () => {
          state.bookmarks.isPanelOpen.value = true;
        });
        await renderSidebar();

        const filled = { fill: "currentColor", stroke: null };
        expect(toggleRibbons()).toEqual([filled, filled]);
        expect(toggle().getAttribute("aria-pressed")).toBe("true");
      });

      it("is outlined on mobile too", async () => {
        const originalInnerWidth = window.innerWidth;
        window.innerWidth = 400;
        try {
          await act(async () => {
            window.dispatchEvent(new Event("resize"));
          });
          expect(state.app.isMobile.value).toBe(true);
          await renderSidebar();

          expect(toggle().classList).toContain(
            "sb-mobile-screen-header-button"
          );
          expect(toggleRibbons()).toEqual([outlined, outlined]);
        } finally {
          window.innerWidth = originalInnerWidth;
          await act(async () => {
            window.dispatchEvent(new Event("resize"));
          });
        }
      });
    });

    it("outlines the bookmarks toggle for a single bookmark while the panel is closed", async () => {
      await signIn([aBookmark({ colorId: "red" })]);
      await renderSidebar();

      const toggle = container.querySelector(
        ".sb-sidebar-tabs-header-bookmarks-button"
      )!;
      const ribbons = toggle.querySelectorAll("path");
      expect(ribbons).toHaveLength(1);
      expect(ribbons[0]!.getAttribute("fill")).toBe("none");
      expect(ribbons[0]!.getAttribute("stroke")).toBe("currentColor");
    });

    it("fills the bookmarks toggle's single ribbon in the active color while the panel is open", async () => {
      await signIn([aBookmark({ colorId: "red" })]);
      await act(async () => {
        state.bookmarks.isPanelOpen.value = true;
      });
      await renderSidebar();

      const ribbons = container.querySelectorAll(
        ".sb-sidebar-tabs-header-bookmarks-button path"
      );
      expect(ribbons).toHaveLength(1);
      expect(ribbons[0]!.getAttribute("fill")).toBe("currentColor");
    });

    it("shows no marker for a bookmark in another translation", async () => {
      await signIn([aBookmark({ ...AAB_GEN_1, translationId: "BSB" })]);
      await renderSidebar();

      expect(container.querySelector(".sb-tab-bookmark-marker")).toBeNull();
    });

    /** Opens a panel row's options menu and picks an item by its label. */
    async function chooseOption(name: string, item: string) {
      await click(
        container.querySelector<HTMLElement>(
          `.sb-bookmarks-panel [aria-label='Options for ${name}']`
        )!
      );
      const menuItem = Array.from(
        document.querySelectorAll<HTMLElement>(".sb-tab-menu-item")
      ).find((element) => element.textContent?.includes(item));
      expect(menuItem).toBeDefined();
      await click(menuItem!);
    }

    it("shows each bookmark's name over its chapter and translation", async () => {
      await signIn([aBookmark()]);
      await act(async () => {
        state.bookmarks.isPanelOpen.value = true;
      });
      await renderSidebar();

      const row = container.querySelector<HTMLElement>(
        ".sb-bookmarks-panel-row"
      )!;
      expect(row.querySelector(".sb-bookmark-label-name")!.textContent).toBe(
        "Reading plan"
      );
      expect(
        row.querySelector(".sb-bookmark-label-translation")!.textContent
      ).toBe("AAB");
    });

    it("renames and recolors a bookmark from the panel in the edit modal", async () => {
      await signIn([aBookmark()]);
      await act(async () => {
        state.bookmarks.isPanelOpen.value = true;
      });
      await renderSidebar();
      const openModalSpy = vi.spyOn(state.modals, "openModal");
      const closeModal = vi.spyOn(state.modals, "closeModal");

      await chooseOption("Reading plan", "Edit bookmark");
      expect(openModalSpy).toHaveBeenCalledTimes(1);
      expect(
        container.querySelector(".sb-bookmarks-panel .sb-bookmark-form")
      ).toBeNull();
      const modal = renderModal(openModalSpy.mock.calls[0]![0]);
      const nameInput = modal.querySelector<HTMLInputElement>(
        'input[aria-label="Bookmark name"]'
      )!;
      expect(nameInput.value).toBe("Reading plan");

      await type(nameInput, "Sermon prep");
      await click(
        modal.querySelector<HTMLElement>(
          ".sb-bookmark-form-color[aria-label='Purple']"
        )!
      );
      await click(button(modal, ".sb-bookmark-picker-save"));

      expect(state.bookmarks.bookmarks.value).toEqual([
        aBookmark({ name: "Sermon prep", colorId: "purple" }),
      ]);
      // Closes once the write has gone through.
      await vi.waitFor(() =>
        expect(closeModal).toHaveBeenCalledWith(
          openModalSpy.mock.calls[0]![0].id
        )
      );
    });

    it("can't be dismissed mid-save, so a failed save keeps the typed name", async () => {
      await signIn([aBookmark()]);
      await act(async () => {
        state.bookmarks.isPanelOpen.value = true;
      });
      await renderSidebar();
      const openModalSpy = vi.spyOn(state.modals, "openModal");
      const toast = vi.spyOn(state.app, "toast");
      vi.spyOn(console, "warn").mockImplementation(() => {});
      // Changes queue for the server, so only the device save can fail
      // (storage full, or blocked).
      let failWrite!: (error: Error) => void;
      deviceSave = new Promise((_resolve, reject) => {
        failWrite = reject;
      });

      await chooseOption("Reading plan", "Edit bookmark");
      const modal = renderModal(openModalSpy.mock.calls[0]![0]);
      const modalId = openModalSpy.mock.results[0]!.value as string;
      const isOpen = () =>
        state.modals.modals.value.some((m) => m.id === modalId);
      await type(
        modal.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!,
        "Sermon prep"
      );
      await click(button(modal, ".sb-bookmark-picker-save"));

      // The X button and the backdrop both go through dismissModal.
      await act(async () => {
        state.modals.dismissModal(modalId);
      });
      expect(isOpen()).toBe(true);

      await act(async () => {
        failWrite(new Error("QuotaExceededError"));
      });

      await vi.waitFor(() =>
        expect(toast).toHaveBeenCalledWith(
          "Couldn't save your bookmark. Please try again."
        )
      );
      expect(isOpen()).toBe(true);
      expect(
        modal.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!.value
      ).toBe("Sermon prep");
      // Once the save has settled, it can be closed again.
      await act(async () => {
        state.modals.dismissModal(modalId);
      });
      expect(isOpen()).toBe(false);
    });

    it("saves an edit while the server can't be reached, and sends it later", async () => {
      await signIn([aBookmark()]);
      await act(async () => {
        state.bookmarks.isPanelOpen.value = true;
      });
      await renderSidebar();
      const openModalSpy = vi.spyOn(state.modals, "openModal");
      const closeModal = vi.spyOn(state.modals, "closeModal");
      const toast = vi.spyOn(state.app, "toast");
      vi.spyOn(console, "warn").mockImplementation(() => {});
      recordData.mockRejectedValue(new Error("offline"));

      await chooseOption("Reading plan", "Edit bookmark");
      const modal = renderModal(openModalSpy.mock.calls[0]![0]);
      await type(
        modal.querySelector<HTMLInputElement>(
          'input[aria-label="Bookmark name"]'
        )!,
        "Sermon prep"
      );
      await click(button(modal, ".sb-bookmark-picker-save"));

      await vi.waitFor(() =>
        expect(closeModal).toHaveBeenCalledWith(
          openModalSpy.mock.calls[0]![0].id
        )
      );
      expect(toast).not.toHaveBeenCalled();
      expect(state.bookmarks.bookmarks.value).toEqual([
        aBookmark({ name: "Sermon prep" }),
      ]);
      expect(state.bookmarks.sync.pendingCount.value).toBe(1);
    });

    describe("deleting from the panel", () => {
      /** Opens the panel, picks Delete, and renders the question it asks. */
      async function askToDelete() {
        await signIn([aBookmark()]);
        await act(async () => {
          state.bookmarks.isPanelOpen.value = true;
        });
        await renderSidebar();
        const openModalSpy = vi.spyOn(state.modals, "openModal");
        await chooseOption("Reading plan", "Delete bookmark");
        expect(openModalSpy).toHaveBeenCalledTimes(1);
        return renderModal(openModalSpy.mock.calls[0]![0]);
      }

      it("asks first, and deletes only once confirmed", async () => {
        const question = await askToDelete();
        expect(
          question.querySelector(".sb-confirm-delete-message")!.textContent
        ).toBe(`Delete "Reading plan"? This can't be undone.`);
        expect(state.bookmarks.bookmarks.value).toHaveLength(1);
        expect(bookmarkWrites()).toEqual([]);

        await click(button(question, ".sb-delete-button"));

        expect(state.bookmarks.bookmarks.value).toEqual([]);
        expect(container.querySelector(".sb-bookmarks-panel-row")).toBeNull();
      });

      it("keeps the bookmark when the question is canceled", async () => {
        const question = await askToDelete();
        await click(button(question, ".sb-session-settings-cancel"));

        expect(state.bookmarks.bookmarks.value).toHaveLength(1);
        expect(bookmarkWrites()).toEqual([]);
      });
    });

    // Bookmarks are placed from a chapter, with the reader's button.
    it("offers no way to create a bookmark from the panel", async () => {
      await signIn([aBookmark()]);
      await act(async () => {
        state.bookmarks.isPanelOpen.value = true;
      });
      await renderSidebar();

      expect(
        container.querySelector(".sb-bookmarks-panel .sb-bookmark-add-new")
      ).toBeNull();
    });

    it("closes the saves list when the bookmarks panel opens, and the reverse", async () => {
      await act(async () => {
        state.saves.isFilterActive.value = true;
      });
      await act(async () => {
        state.bookmarks.isPanelOpen.value = true;
      });
      expect(state.saves.isFilterActive.value).toBe(false);

      await act(async () => {
        state.saves.isFilterActive.value = true;
      });
      expect(state.bookmarks.isPanelOpen.value).toBe(false);
    });
  });

  it("says so when the account refuses a bookmark change", async () => {
    await signIn([aBookmark()]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    recordData.mockResolvedValue({
      success: false,
      errorCode: "not_authorized",
      errorMessage: "Not authorized",
    });

    await act(async () => {
      await state.bookmarks.moveBookmark("bm-1", {
        ...aBookmark(),
        chapterNumber: 9,
      });
      await state.bookmarks.sync.sync();
    });

    await vi.waitFor(() =>
      expect(state.app.currentToast.value?.message).toBe(
        "Couldn't save a bookmark to your account. It's still on this device."
      )
    );
  });

  it("says so again when a later bookmark change is refused too", async () => {
    // Faked so the first message can be let go without waiting it out.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await signIn([aBookmark()]);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      recordData.mockResolvedValue({
        success: false,
        errorCode: "not_authorized",
        errorMessage: "Not authorized",
      });
      const refused =
        "Couldn't save a bookmark to your account. It's still on this device.";

      await act(async () => {
        await state.bookmarks.moveBookmark("bm-1", AAB_GEN_1);
        await state.bookmarks.sync.sync();
      });
      await vi.waitFor(() =>
        expect(state.app.currentToast.value?.message).toBe(refused)
      );
      const first = state.app.currentToast.value?.id;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      await act(async () => {
        await state.bookmarks.updateBookmark("bm-1", {
          name: "Renamed",
          colorId: "blue",
        });
        await state.bookmarks.sync.sync();
      });

      await vi.waitFor(() => {
        expect(state.app.currentToast.value?.message).toBe(refused);
        expect(state.app.currentToast.value?.id).not.toBe(first);
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
