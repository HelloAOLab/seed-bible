import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { BibleToolContext } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import type { BibleSelectedVerse } from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import { createBibleToolsManager } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import { createPanes } from "@packages/seed-bible/seed-bible/managers/PanesManager";
import { createBibleDataManager } from "@packages/seed-bible/seed-bible/managers/BibleDataManager";
import { FreeUseBibleAPI } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import {
  setupExtensionContext,
  unregisterExtension,
} from "@packages/seed-bible/seed-bible/managers/ExtensionManager";
import {
  BSB_BOOKS,
  G3056,
  INTERLINEAR_BOOKS,
  JHN_1,
  SPANISH_JOHN_BOOKS,
} from "./fixtures";
import { ENDPOINT, serve, useFetchMock, waitForCondition } from "./harness";
import { createSettings } from "./settings";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../seed-bible/testUtils/mockI18n");
  return mockI18nManager();
});

const { default: initWordStudyExtension } =
  await import("@packages/word-study-extension/ext_WordStudy/init");
const { WORD_STUDY_PANE_ID } =
  await import("@packages/word-study-extension/ext_WordStudy/wordStudyState");
const { CHAPTER_INTERLINEAR_PANE_ID } =
  await import("@packages/word-study-extension/ext_WordStudy/chapterInterlinear");

const getFetchMock = useFetchMock();

function createContext(translationId = "BSB") {
  const tools = createBibleToolsManager();
  const panes = createPanes();
  const readingState = {
    translationBooks: signal({ books: [{ id: "JHN", name: "John" }] }),
    selectedVerses: signal<BibleSelectedVerse[]>([]),
    visibleVerseRange: signal({ first: 5, last: 9 }),
  };
  const context = {
    tools,
    panes,
    bibleData: createBibleDataManager(new FreeUseBibleAPI(ENDPOINT)),
    extensionSettings: createSettings({ isSignedIn: false }),
    i18n: {
      t: (_key: string, options: { defaultValue: string }) =>
        options.defaultValue,
    },
    app: {
      openVerseReference: vi.fn().mockResolvedValue(undefined),
      toast: vi.fn(),
      currentReadingState: signal({
        translationId,
        bookId: "JHN",
        chapterNumber: 1,
        tab: { readingState },
      }),
    },
  } as unknown as SeedBibleState;
  const register = vi.spyOn(tools, "registerVerseToolbarTool");
  const registerToolbar = vi.spyOn(tools, "registerToolbarTool");
  return { context, tools, panes, register, registerToolbar };
}

function install(translationId?: string) {
  const harness = createContext(translationId);
  setupExtensionContext(harness.context);
  initWordStudyExtension();
  return harness;
}

function verse(number: number): BibleSelectedVerse {
  return {
    bookId: "JHN",
    chapterNumber: 1,
    verse: { type: "verse", number, content: [] },
    translationId: "BSB",
  };
}

function toolContext(selected: BibleSelectedVerse[]): BibleToolContext {
  return {
    readingState: {
      selectedVerses: signal(selected),
      translationBooks: signal({ books: [{ id: "JHN", name: "John" }] }),
    },
  } as unknown as BibleToolContext;
}

function hasWordStudyTool(tools: SeedBibleState["tools"]) {
  return tools.listVerseToolbarTools().some((tool) => tool.id === "word-study");
}

describe("initWordStudyExtension", () => {
  afterEach(() => {
    unregisterExtension("word-study-extension");
  });

  it("adds a Word Study tool that shows only with verses selected", () => {
    const { register } = install();

    const tool = register.mock.calls[0]![0];
    expect(tool.id).toBe("word-study");
    expect(tool.isVisible?.(toolContext([]))).toBe(false);
    expect(tool.isVisible?.(toolContext([verse(1)]))).toBe(true);
  });

  it("opens the pane on the selected verses", () => {
    const { register, panes } = install();
    const tool = register.mock.calls[0]![0];

    tool.onSelect?.(toolContext([verse(2), verse(1)]));

    expect(panes.panes.value.map((pane) => pane.id)).toEqual([
      WORD_STUDY_PANE_ID,
    ]);
    expect(panes.panes.value[0]?.placement).toBe("side");
  });

  describe("tapping a verse named in a definition", () => {
    const container = document.createElement("div");

    afterEach(() => {
      render(null, container);
      container.remove();
    });

    /** Opens the entry for "Word" in John 1:1 and taps "Mat.8:8" in it. */
    async function tapMatthewReference(translationId: string) {
      serve(getFetchMock(), {
        "api/d/bsb-interlinear/books.json": INTERLINEAR_BOOKS,
        "api/d/bsb-interlinear/JHN/1.json": JHN_1,
        "api/d/stepbible-lexicon/lexicon/G3056.json": G3056,
        "api/BSB/books.json": BSB_BOOKS,
        "api/spa_jhn/books.json": SPANISH_JOHN_BOOKS,
      });
      const { context, panes, register } = install(translationId);
      // The reader has loaded the book list of the translation it shows.
      await context.bibleData.getTranslationBooks(translationId);
      const closeFullscreenPanes = vi.spyOn(panes, "closeFullscreenPanes");
      register.mock.calls[0]![0].onSelect?.(toolContext([verse(1)]));
      const Pane = panes.panes.value[0]!.component;
      document.body.appendChild(container);
      act(() => {
        render(<Pane />, container);
      });

      const word = () =>
        [...container.querySelectorAll(".sb-word-study-word")]
          .find((row) => row.textContent?.includes("G3056"))
          ?.querySelector("button");
      await waitForCondition(() => !!word());
      await act(async () => word()!.click());
      const link = () =>
        [...container.querySelectorAll("a")].find(
          (candidate) => candidate.textContent === "Mat.8:8"
        );
      await waitForCondition(() => !!link());
      await act(async () => link()!.click());
      return { context, closeFullscreenPanes };
    }

    it("opens it in the reader", async () => {
      const { context, closeFullscreenPanes } =
        await tapMatthewReference("BSB");

      expect(context.app.openVerseReference).toHaveBeenCalledWith(
        expect.objectContaining({ book: "MAT", chapter: 8, verse: 8 })
      );
      expect(closeFullscreenPanes).toHaveBeenCalled();
      expect(context.app.toast).not.toHaveBeenCalled();
    });

    it("says so, and stays put, when the translation hasn't got the book", async () => {
      const { context, closeFullscreenPanes } =
        await tapMatthewReference("spa_jhn");

      expect(context.app.toast).toHaveBeenCalledWith(
        "This book isn't in the translation you're reading."
      );
      expect(context.app.openVerseReference).not.toHaveBeenCalled();
      expect(closeFullscreenPanes).not.toHaveBeenCalled();
    });
  });

  it("removes its tool and closes its pane when uninstalled", () => {
    const { register, tools, panes } = install();
    register.mock.calls[0]![0].onSelect?.(toolContext([verse(1)]));

    unregisterExtension("word-study-extension");

    expect(hasWordStudyTool(tools)).toBe(false);
    expect(panes.panes.value).toEqual([]);
  });

  it("can be installed again after being uninstalled", () => {
    const { tools } = install();
    unregisterExtension("word-study-extension");

    initWordStudyExtension();

    expect(hasWordStudyTool(tools)).toBe(true);
  });

  it("adds an Interlinear tool that opens and closes the chapter view", () => {
    const { registerToolbar, tools, panes } = install();
    expect(tools.listToolbarTools().map((tool) => tool.id)).toContain(
      "word-study-interlinear"
    );
    const tool = registerToolbar.mock.calls[0]![0];

    tool.onSelect?.({} as BibleToolContext);

    expect(panes.panes.value.map((pane) => pane.id)).toEqual([
      CHAPTER_INTERLINEAR_PANE_ID,
    ]);
    expect(panes.panes.value[0]?.placement).toBe("side");

    tool.onSelect?.({} as BibleToolContext);

    expect(panes.panes.value).toEqual([]);
  });

  it("removes the Interlinear tool and closes its view when uninstalled", () => {
    const { registerToolbar, tools, panes } = install();
    registerToolbar.mock.calls[0]![0].onSelect?.({} as BibleToolContext);

    unregisterExtension("word-study-extension");

    expect(tools.listToolbarTools().map((tool) => tool.id)).not.toContain(
      "word-study-interlinear"
    );
    expect(panes.panes.value).toEqual([]);
  });
});
