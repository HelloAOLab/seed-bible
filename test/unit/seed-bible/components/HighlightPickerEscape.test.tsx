import { render } from "preact";
import { act } from "preact/test-utils";
import { BibleReaderToolbar } from "@packages/seed-bible/seed-bible/components/BibleReaderToolbar/BibleReaderToolbar";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { ChapterVerse } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "../managers/testUtils/mockBibleApiData";

vi.mock("@packages/seed-bible/seed-bible/managers/Sanitization", () => ({
  setSafeHtml: vi.fn(async (html: string, element: HTMLElement) => {
    element.innerHTML = html;
  }),
}));

const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";

function responses() {
  return {
    [makeUrl("/api/available_translations.json", PRIVATE_API_ENDPOINT)]:
      createResponse(translations),
    [makeUrl("/api/AAB/books.json", PRIVATE_API_ENDPOINT)]:
      createResponse(aabBooks),
    [makeUrl("/api/AAB/GEN/1.json", PRIVATE_API_ENDPOINT)]: createResponse(
      makeChapter(aabBooks, "GEN", 1)
    ),
  };
}

const nextFrame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  );

describe.each([
  ["desktop floating toolbar", 1200],
  ["phone verse sheet", 400],
])("highlight colors and Escape — %s", (layout, width) => {
  const phone = width < 600;
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let verse: HTMLElement;
  let originalWidth: number;

  const readingState = () =>
    state.app.currentReadingState.value!.tab.readingState;

  // The reader's keyboard Enter on a verse: selects it and records which
  // element to hand focus back to when the toolbar closes.
  async function selectVerseWithKeyboard() {
    const rs = readingState();
    const chapter = rs.chapterData.value!;
    const first = chapter.chapter.content.find(
      (entry): entry is ChapterVerse =>
        !!entry &&
        typeof entry === "object" &&
        (entry as { type?: string }).type === "verse"
    )!;
    verse.focus();
    await act(async () => {
      rs.selectVerse(
        {
          bookId: chapter.book.id,
          chapterNumber: chapter.chapter.number,
          verse: first,
          translationId: chapter.translation.id,
        },
        10,
        10
      );
      rs.selectedVerseEl.value = verse;
    });
  }

  const highlightButton = () =>
    container.querySelector<HTMLButtonElement>(
      ".sb-verse-toolbar-highlight-trigger"
    );
  const picker = () => container.querySelector(".sb-verse-toolbar-picker");
  const backControl = () =>
    container.querySelector<HTMLElement>(
      phone ? ".sb-bottom-sheet-close" : ".sb-verse-toolbar-back"
    );

  async function openColors() {
    await act(async () => {
      highlightButton()!.click();
    });
    expect(picker()).not.toBeNull();
  }

  async function pressEscape() {
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    // jsdom has no animations, so the sheet's slide-out is finished by hand.
    const sheet = container.querySelector(".sb-verse-toolbar-mobile");
    if (sheet?.classList.contains("sb-bottom-sheet-closing")) {
      await act(async () => {
        const slid = new Event("transitionend", { bubbles: true });
        Object.defineProperty(slid, "propertyName", { value: "transform" });
        sheet.dispatchEvent(slid);
      });
    }
    await act(nextFrame);
  }

  beforeEach(async () => {
    originalWidth = window.innerWidth;
    window.innerWidth = width;
    window.innerHeight = 800;
    container = document.createElement("div");
    document.body.appendChild(container);
    verse = document.createElement("span");
    verse.className = "sb-verse";
    verse.tabIndex = 0;
    document.body.appendChild(verse);
    state = await createTestSeedBibleState({ responses: responses() });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await selectVerseWithKeyboard();
    await act(async () => {
      render(
        <TestHost state={state}>
          <BibleReaderToolbar state={state} />
        </TestHost>,
        container
      );
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    verse.remove();
    window.innerWidth = originalWidth;
  });

  it(`first Escape closes the colors, keeps the verse selected and the toolbar open, and focuses Highlight (${layout})`, async () => {
    expect(highlightButton()).not.toBeNull();
    highlightButton()!.focus();
    await openColors();
    // Focus is on a color, as after tabbing in.
    container
      .querySelector<HTMLElement>(".sb-verse-toolbar-picker button")!
      .focus();

    await pressEscape();

    expect(picker()).toBeNull();
    expect(readingState().selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
    expect(document.activeElement).toBe(highlightButton());
  });

  it(`second Escape closes the toolbar, clears the selection and focuses the verse (${layout})`, async () => {
    highlightButton()!.focus();
    await openColors();
    container
      .querySelector<HTMLElement>(".sb-verse-toolbar-picker button")!
      .focus();
    await pressEscape();
    expect(document.activeElement).toBe(highlightButton());

    await pressEscape();

    expect(readingState().selectedVerses.value).toHaveLength(0);
    expect(document.activeElement).toBe(verse);
  });

  it(`Escape on the back arrow closes only the colors and keeps focus in the toolbar (${layout})`, async () => {
    highlightButton()!.focus();
    await openColors();
    backControl()!.focus();
    expect(document.activeElement).toBe(backControl());

    await pressEscape();

    expect(picker()).toBeNull();
    expect(readingState().selectedVerses.value).toHaveLength(1);
    expect(container.querySelector(".sb-verse-toolbar")).not.toBeNull();
    expect(document.activeElement).not.toBe(verse);
    expect(
      container
        .querySelector(".sb-verse-toolbar")!
        .contains(document.activeElement)
    ).toBe(true);
  });
});
