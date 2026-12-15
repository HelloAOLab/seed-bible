import { render } from "preact";
import { act } from "preact/test-utils";
import { ComparePage } from "@packages/seed-bible/seed-bible/components/ComparePage/ComparePage";
import {
  COMPARE_PANE_ID,
  MOBILE_BREAKPOINT,
} from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import {
  aabBooks,
  createDefaultManagerResponseMap,
  createResponse,
  makeChapter,
  makeUrl,
  nivBooks,
} from "../managers/testUtils/mockBibleApiData";
import { TestHost } from "./TestHost";
import { PROFILE_TRANSLATION_ID } from "@packages/seed-bible/seed-bible/managers/TabsManager";

const verses = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    type: "verse" as const,
    number: index + 1,
    content: [`${prefix} ${index + 1}`],
  }));

/** The default mock API, with chapters whose text says where it came from. */
function responses() {
  return {
    ...createDefaultManagerResponseMap(),
    [makeUrl("/api/AAB/GEN/1.json")]: createResponse(
      makeChapter(aabBooks, "GEN", 1, verses("AAB Genesis 1:", 8))
    ),
    [makeUrl("/api/AAB/EXO/2.json")]: createResponse(
      makeChapter(aabBooks, "EXO", 2, verses("AAB Exodus 2:", 3))
    ),
    [makeUrl("/api/NIV/MAT/1.json")]: createResponse(
      makeChapter(nivBooks, "MAT", 1, verses("NIV Matthew 1:", 3))
    ),
  };
}

describe("ComparePage", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function open(path: string): Promise<SeedBibleState> {
    const url = new URL(path, "https://example.com");
    url.searchParams.set("useFreeBibleAPI", "true");
    jsdom.reconfigure({ url: url.href });
    const state = await createTestSeedBibleState({
      responses: responses(),
      todayOpen: "fromUrl",
    });
    act(() => {
      render(
        <TestHost state={state}>
          <ComparePage state={state} />
        </TestHost>,
        container
      );
    });
    return state;
  }

  const columns = () =>
    Array.from(container.querySelectorAll(".sb-playlist-compare-column"));
  /** A column's verses, with whether each is part of the passage. */
  const columnVerses = (index: number) =>
    Array.from(
      columns()[index]?.querySelectorAll(".sb-pe-compare-verse") ?? []
    ).map((verse) => ({
      text: verse.textContent?.trim(),
      inPassage: verse.getAttribute("aria-pressed") === "true",
    }));
  const verse = (column: number, number: number) =>
    Array.from(
      columns()[column]!.querySelectorAll<HTMLElement>(".sb-pe-compare-verse")
    ).find(
      (element) =>
        element.querySelector(".sb-pe-compare-verse-number")?.textContent ===
        String(number)
    )!;
  const button = (name: string | RegExp) =>
    Array.from(container.querySelectorAll("button")).find((b) => {
      // A button's text starts with its icon's name ("addAdd passage").
      const label = b.getAttribute("aria-label") ?? b.textContent ?? "";
      return typeof name === "string" ? label.endsWith(name) : name.test(label);
    });
  const path = (state: SeedBibleState) =>
    decodeURIComponent(state.navigation.currentUrl.value.pathname);

  it("shows each passage in the path's translation, with the verses around it faded", async () => {
    await open("/en/compare/NIV/MAT 1:2+Matt.1");

    await waitFor(
      () => columnVerses(0).length > 0 && columnVerses(1).length > 0
    );
    expect(columnVerses(0)).toEqual([
      { text: "1NIV Matthew 1: 1", inPassage: false },
      { text: "2NIV Matthew 1: 2", inPassage: true },
      { text: "3NIV Matthew 1: 3", inPassage: false },
    ]);
    expect(columnVerses(1).every((v) => v.inPassage)).toBe(true);
    expect(container.querySelector("h2")?.textContent).toBe(
      "Compare Matthew 1:2, Matthew 1"
    );
  });

  it("chooses a passage's verses from a first and a last tapped verse", async () => {
    const state = await open("/en/compare/AAB/GEN.1+EXO.2");
    await waitFor(() => columnVerses(0).length > 0);

    act(() => verse(0, 5).click());
    expect(
      container.querySelector(".sb-pe-compare-pickbar")?.textContent
    ).toContain("Now tap the last verse");
    act(() => verse(0, 2).click());

    expect(path(state)).toBe("/en/compare/AAB/GEN.1.2-5+EXO.2");
    expect(container.querySelector(".sb-pe-compare-pickbar")).toBeNull();
  });

  it("chooses a single verse from the pick bar", async () => {
    const state = await open("/en/compare/AAB/GEN.1+EXO.2");
    await waitFor(() => columnVerses(1).length > 0);

    act(() => verse(1, 3).click());
    act(() => button("Just Exodus 2:3")!.click());

    expect(path(state)).toBe("/en/compare/AAB/GEN.1+EXO.2.3");
  });

  it("changes a passage's chapter from the book selector", async () => {
    const state = await open("/en/compare/AAB/GEN.1+GEN.1.3");

    act(() => button(/^Genesis 1:3: choose a different chapter$/)!.click());
    await waitFor(() => state.selector.isOpen.value);
    await act(async () => {
      await state.selector.selectChapter("EXO", 2);
    });

    expect(path(state)).toBe("/en/compare/AAB/GEN.1+EXO.2");
    expect(state.app.comparePage.value).not.toBeNull();
  });

  it("adds a passage from the book selector, and leaves the page as it was when the user backs out", async () => {
    const state = await open("/en/compare/AAB/GEN.1");

    act(() => button("Add passage")!.click());
    await waitFor(() => state.selector.isOpen.value);
    await act(async () => {
      await state.selector.setOpen(false);
    });
    expect(path(state)).toBe("/en/compare/AAB/GEN.1");

    act(() => button("Add passage")!.click());
    await waitFor(() => state.selector.isOpen.value);
    await act(async () => {
      await state.selector.selectChapter("EXO", 2);
    });
    expect(path(state)).toBe("/en/compare/AAB/GEN.1+EXO.2");
  });

  it("removes a passage, but never the last one", async () => {
    const state = await open("/en/compare/AAB/GEN.1+EXO.2");

    act(() => button("Remove Genesis 1")!.click());

    expect(path(state)).toBe("/en/compare/AAB/EXO.2");
    expect(columns()).toHaveLength(1);
    expect(button(/^Remove /)).toBeUndefined();
  });

  it("stops offering to add passages at four", async () => {
    await open("/en/compare/AAB/GEN.1+GEN.1+EXO.2+EXO.2");

    expect(columns()).toHaveLength(4);
    expect(button("Add passage")).toBeUndefined();
  });

  it("asks for a passage when the path names none", async () => {
    const state = await open("/en/compare/AAB");

    expect(columns()).toHaveLength(0);
    expect(container.textContent).toContain("Nothing to compare yet");
    act(() => button("Add passage")!.click());
    await waitFor(() => state.selector.isOpen.value);
    await act(async () => {
      await state.selector.selectChapter("GEN", 1);
    });
    expect(path(state)).toBe("/en/compare/AAB/GEN.1");
  });

  it("says so when a passage can't be loaded", async () => {
    await open("/en/compare/AAB/GEN.1+REV.22");

    await waitFor(() =>
      (columns()[1]?.textContent ?? "").includes(
        "This passage couldn't be loaded."
      )
    );
    expect(columnVerses(0).length).toBeGreaterThan(0);
  });

  it("switches the page's translation from the book selector, leaving the reader's alone", async () => {
    const state = await open("/en/compare/NIV/MAT.1");
    const readerTranslation =
      state.app.selectedTab.value!.readingState.translationId.value;

    await waitFor(() => !!button(/^Matthew 1: choose a different chapter$/));
    act(() => button(/^Matthew 1: choose a different chapter$/)!.click());
    await waitFor(() => state.selector.isOpen.value);
    expect(state.selector.canSwitchTranslation.value).toBe(true);
    await waitFor(() => state.selector.selectedTranslationId.value === "NIV");
    await act(async () => {
      await state.selector.pickTranslation("AAB");
    });

    expect(path(state)).toBe("/en/compare/AAB/MAT.1");
    expect(state.selector.isOpen.value).toBe(false);
    expect(state.app.comparePage.value).not.toBeNull();
    expect(state.app.selectedTab.value!.readingState.translationId.value).toBe(
      readerTranslation
    );
  });

  it("doesn't save the page's translation as the reader's own", async () => {
    const state = await open("/en/compare/AAB/GEN.1");

    act(() => button(/^Genesis 1: choose a different chapter$/)!.click());
    await waitFor(() => state.selector.isOpen.value);
    await act(async () => {
      await state.selector.pickTranslation("NIV");
    });

    expect(path(state)).toBe("/en/compare/NIV/GEN.1");
    // Signed out, a translation the reader picks is saved on the device.
    expect(state.login.localConfig.value[PROFILE_TRANSLATION_ID]).toBe(
      undefined
    );
  });

  it("carries the reader's header on a phone: its share button and translation chip", async () => {
    const state = await open("/en/compare/NIV/MAT.1");
    act(() => {
      (state.app.viewportWidth as unknown as { value: number }).value =
        MOBILE_BREAKPOINT;
    });

    const header = container.querySelector(".sb-bible-reader-mobile-header");
    expect(header).not.toBeNull();
    expect(container.querySelector(".sb-pane-header")).toBeNull();
    const chip = header!.querySelector<HTMLButtonElement>(
      ".sb-bible-reader-mobile-header-translation"
    )!;
    expect(chip.textContent).toBe("NIV");

    act(() => chip.click());
    await waitFor(() => state.selector.isOpen.value);
    expect(state.selector.selectingTranslation.value).toBe(true);
    // Backing out of the list to the books and tapping a chapter changes
    // nothing: the chip is for the translation.
    await act(async () => {
      await state.selector.selectChapter("GEN", 1);
    });
    expect(path(state)).toBe("/en/compare/NIV/MAT.1");

    act(() => chip.click());
    await waitFor(() => state.selector.isOpen.value);
    await act(async () => {
      await state.selector.pickTranslation("AAB");
    });
    expect(path(state)).toBe("/en/compare/AAB/MAT.1");

    act(() =>
      Array.from(header!.querySelectorAll("button"))
        .find((b) => b.getAttribute("aria-label") === "Share")!
        .click()
    );
    expect(
      state.modals.modals.value.some(
        (modal) => modal.id === "share-compare-page"
      )
    ).toBe(true);

    act(() => button("Back to reading")!.click());
    expect(state.app.comparePage.value).toBeNull();
  });

  it("has the pane header on desktop, whose close button returns to the reader", async () => {
    const state = await open("/en/compare/AAB/GEN.1");

    expect(
      container.querySelector(".sb-bible-reader-mobile-header")
    ).toBeNull();
    expect(container.querySelector(".sb-pane-header")?.textContent).toContain(
      "Compare"
    );
    act(() =>
      container
        .querySelector<HTMLButtonElement>(".sb-pane-header button")!
        .click()
    );

    expect(state.app.comparePage.value).toBeNull();
  });

  it("opens as a fullscreen pane, and closing it returns to the reader", async () => {
    const state = await open("/en/compare/AAB/GEN.1+EXO.2");
    expect(
      state.panes.panes.value.some((pane) => pane.id === COMPARE_PANE_ID)
    ).toBe(true);

    act(() => {
      state.panes.closePane(COMPARE_PANE_ID);
    });

    expect(state.app.comparePage.value).toBeNull();
    expect(state.navigation.currentUrl.value.pathname).toBe(
      "/en/AAB/genesis/1"
    );
  });
});
