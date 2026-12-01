import { render } from "preact";
import { act } from "preact/test-utils";
import { ComparePage } from "@packages/seed-bible/seed-bible/components/ComparePage/ComparePage";
import { COMPARE_PANE_ID } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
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

/**
 * The default mock API, with chapters whose text says where it came from.
 * Its NIV has only Matthew.
 */
function responses() {
  return {
    ...createDefaultManagerResponseMap(),
    [makeUrl("/api/AAB/GEN/1.json")]: createResponse(
      makeChapter(aabBooks, "GEN", 1, [
        { type: "heading", content: ["The Creation"] },
        { type: "verse", number: 1, content: ["AAB Genesis one one"] },
        { type: "verse", number: 2, content: ["AAB Genesis one two"] },
        { type: "verse", number: 3, content: ["AAB Genesis one three"] },
      ])
    ),
    [makeUrl("/api/NIV/MAT/1.json")]: createResponse(
      makeChapter(nivBooks, "MAT", 1, [
        { type: "verse", number: 1, content: ["NIV Matthew one one"] },
        { type: "verse", number: 2, content: ["NIV Matthew one two"] },
      ])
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
    Array.from(container.querySelectorAll(".sb-compare-page-column"));
  const columnText = (index: number) =>
    columns()[index]?.querySelector(".sb-compare-page-text")?.textContent ?? "";
  const referenceInputs = () =>
    Array.from(
      container.querySelectorAll<HTMLInputElement>(
        ".sb-compare-page-reference input"
      )
    );
  /** The page's own path and query, without the fixture's API switch. */
  const path = (state: SeedBibleState) => {
    const url = new URL(state.navigation.currentUrl.value.href);
    url.searchParams.delete("useFreeBibleAPI");
    return decodeURIComponent(url.pathname + url.search);
  };

  it("shows each passage in its own translation, cut down to its verses", async () => {
    await open("/en/compare/GEN 1:1-2+Matt.1.2+MAT 1?translations=,NIV,NIV");

    await waitFor(() =>
      columns().every((column) =>
        column.querySelector(".sb-compare-page-paragraph")
      )
    );
    // No translation of its own: the reader's (AAB in the fixture).
    expect(columnText(0)).toContain("AAB Genesis one one");
    expect(columnText(0)).toContain("AAB Genesis one two");
    expect(columnText(0)).not.toContain("three");
    expect(columnText(1)).toContain("NIV Matthew one two");
    expect(columnText(1)).not.toContain("one one");
    expect(columnText(2)).toContain("NIV Matthew one one");
    expect(columnText(2)).toContain("NIV Matthew one two");
    expect(referenceInputs().map((input) => input.value)).toEqual([
      "Genesis 1:1-2",
      "Matthew 1:2",
      "Matthew 1",
    ]);
  });

  it("says so when a translation doesn't have the passage's verses", async () => {
    await open("/en/compare/GEN.1+MAT.1.40?translations=,NIV");

    await waitFor(() =>
      columnText(1).includes("These verses aren't in this translation.")
    );
    expect(columnText(0)).toContain("AAB Genesis one one");
  });

  it("offers a retry when a passage can't be loaded", async () => {
    await open("/en/compare/GEN.1+EXO.40");

    await waitFor(() =>
      columnText(1).includes("Couldn't load this passage in this translation.")
    );
    expect(columnText(0)).toContain("AAB Genesis one one");
    expect(
      Array.from(columns()[1]!.querySelectorAll("button")).map((b) =>
        b.textContent?.trim()
      )
    ).toContain("Try again");
  });

  it("changes a passage when a reference is typed, and refuses one it can't read", async () => {
    const state = await open("/en/compare/GEN.1+MAT.1?translations=,NIV");
    const input = referenceInputs()[1]!;

    act(() => {
      input.value = "Matthew 1:2";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
    expect(path(state)).toBe("/en/compare/GEN.1+MAT.1.2?translations=,NIV");
    await waitFor(
      () => columnText(1) !== "" && !columnText(1).includes("one one")
    );

    act(() => {
      input.value = "not a passage";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "That doesn't look like a Bible passage."
    );
    expect(path(state)).toBe("/en/compare/GEN.1+MAT.1.2?translations=,NIV");
  });

  it("adds, removes and re-lays out passages through the URL", async () => {
    const state = await open("/en/compare/GEN.1+MAT.1?translations=,NIV");
    const button = (name: string) =>
      Array.from(container.querySelectorAll("button")).find(
        // A button's text starts with its icon's name ("addAdd passage").
        (b) =>
          b.textContent?.endsWith(name) || b.getAttribute("aria-label") === name
      )!;

    act(() => button("Add passage").click());
    expect(path(state)).toBe(
      "/en/compare/GEN.1+MAT.1+MAT.1?translations=,NIV,"
    );

    act(() => button("Stacked").click());
    expect(state.app.comparePage.value?.layout).toBe("stacked");

    act(() => button("Remove passage").click());
    expect(path(state)).toBe(
      "/en/compare/MAT.1+MAT.1?translations=NIV,&layout=stacked"
    );
    expect(columns()).toHaveLength(2);
  });

  it("asks for a passage when the path names none it can read", async () => {
    const state = await open("/en/compare/nonsense");

    expect(columns()).toHaveLength(0);
    expect(container.textContent).toContain("Nothing to compare yet");
    const input = referenceInputs()[0]!;
    act(() => {
      input.value = "Matthew 1";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
    expect(path(state)).toBe("/en/compare/MAT.1");
  });

  it("opens as a fullscreen pane, and closing it returns to the reader without its params", async () => {
    const state = await open(
      "/en/compare/GEN.1+MAT.1?translations=,NIV&layout=stacked"
    );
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
    expect(state.navigation.currentUrl.value.searchParams.has("layout")).toBe(
      false
    );
    expect(
      state.navigation.currentUrl.value.searchParams.has("translations")
    ).toBe(false);
  });
});
