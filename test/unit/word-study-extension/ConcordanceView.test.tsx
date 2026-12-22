import { signal } from "@preact/signals";
import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { createInMemoryDatasetStore } from "@packages/seed-bible/seed-bible/managers/OfflineDatasetStore";
import {
  createVersePreviews,
  type VersePreviews,
} from "@packages/word-study-extension/ext_WordStudy/versePreviews";
import {
  BSB_BOOKS,
  BSB_JHN_1,
  G0388_OCCURRENCES,
  G3056_OCCURRENCES,
  SPANISH_JHN_1,
  SPANISH_JOHN_BOOKS,
} from "./fixtures";
import {
  createPreviews,
  createBibleData,
  createPreviewsWithBookNames,
  createProvider,
  goOffline,
  serve,
  useFetchMock,
  waitForCondition,
} from "./harness";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../seed-bible/testUtils/mockI18n");
  return mockI18nManager();
});

const { ConcordanceView } =
  await import("@packages/word-study-extension/ext_WordStudy/ConcordanceView");

const getFetchMock = useFetchMock();

const FILES = {
  "api/d/bsb-interlinear/strongs/G3056.json": G3056_OCCURRENCES,
  "api/d/bsb-interlinear/strongs/G0388.json": G0388_OCCURRENCES,
  "api/BSB/books.json": BSB_BOOKS,
  "api/BSB/JHN/1.json": BSB_JHN_1,
  "api/spa_jhn/books.json": SPANISH_JOHN_BOOKS,
  "api/spa_jhn/JHN/1.json": SPANISH_JHN_1,
};

const containers: HTMLDivElement[] = [];

afterEach(() => {
  for (const container of containers.splice(0)) {
    render(null, container);
    container.remove();
  }
});

function mount(node: ComponentChild) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  containers.push(container);
  act(() => {
    render(node, container);
  });
  return container;
}

async function showList(
  strongsId: string,
  previews?: VersePreviews
): Promise<{
  container: HTMLElement;
  onReferenceClick: ReturnType<typeof vi.fn>;
}> {
  const onReferenceClick = vi.fn();
  const container = mount(
    <ConcordanceView
      provider={createProvider(createInMemoryDatasetStore())}
      strongsId={strongsId}
      previews={previews ?? (await createPreviewsWithBookNames())}
      onReferenceClick={onReferenceClick}
    />
  );
  return { container, onReferenceClick };
}

function rows(container: HTMLElement) {
  return [...container.querySelectorAll(".sb-word-study-occurrence")];
}

function references(container: HTMLElement) {
  return [
    ...container.querySelectorAll(".sb-word-study-occurrence-reference"),
  ].map((reference) => reference.textContent);
}

function bookHeadings(container: HTMLElement) {
  return [
    ...container.querySelectorAll(".sb-word-study-concordance-book-heading"),
  ].map((heading) => heading.textContent);
}

function buttonNamed(container: HTMLElement, name: string) {
  return [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === name
  );
}

function previewOf(container: HTMLElement, index: number) {
  return rows(container)[index]!.querySelector(
    ".sb-word-study-occurrence-preview"
  )?.textContent;
}

async function previewsLoaded(container: HTMLElement) {
  await waitForCondition(
    () => !container.querySelector(".sb-word-study-occurrence .sb-skeleton")
  );
}

async function loaded(container: HTMLElement) {
  await waitForCondition(() => rows(container).length > 0);
}

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
}

describe("ConcordanceView", () => {
  it("shows how often the word is used and how it's translated", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G3056");
    await loaded(container);

    expect(
      container.querySelector(".sb-word-study-concordance-count")?.textContent
    ).toBe("Used 46 times");
    const glosses = [
      ...container.querySelectorAll(".sb-word-study-gloss-count"),
    ].map((gloss) => gloss.textContent);
    // "Word" (5) and "word" (24) are one gloss, written the more common way.
    expect(glosses.slice(0, 3)).toEqual(["word ×29", "message ×5", "words ×3"]);
    expect(glosses).toHaveLength(8);
  });

  it("shows every translation on request", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G3056");
    await loaded(container);

    await click(buttonNamed(container, "Show all 11")!);

    expect(
      container.querySelectorAll(".sb-word-study-gloss-count")
    ).toHaveLength(11);
    expect(buttonNamed(container, "Show all 11")).toBeUndefined();
  });

  it("moves keyboard focus to the first translation Show all reveals", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G3056");
    await loaded(container);
    const button = buttonNamed(container, "Show all 11")!;
    button.focus();

    await click(button);

    expect(document.activeElement).toBe(
      container.querySelectorAll(".sb-word-study-gloss-count")[8]
    );
  });

  it("doesn't count the BSB's mark for an untranslated word as a translation", async () => {
    const [first, second, third, ...rest] = G3056_OCCURRENCES.occurrences;
    serve(getFetchMock(), {
      ...FILES,
      "api/d/bsb-interlinear/strongs/G3056.json": {
        ...G3056_OCCURRENCES,
        occurrences: [
          first,
          { ...second!, gloss: ". . ." },
          { ...third!, gloss: ". . ." },
          ...rest,
        ],
      },
    });
    const { container } = await showList("G3056");
    await loaded(container);

    const glosses = [
      ...container.querySelectorAll(".sb-word-study-gloss-count"),
    ].map((gloss) => gloss.textContent);
    expect(glosses[0]).toBe("word ×27");
    expect(container.textContent).not.toContain(". . .");
    // The uses themselves still count.
    expect(
      container.querySelector(".sb-word-study-concordance-count")?.textContent
    ).toBe("Used 46 times");
    expect(
      rows(container)[0]!.querySelector(".sb-word-study-occurrence-gloss")
        ?.textContent
    ).toBe("Word");
  });

  it("lists each verse once, under its book, a page at a time", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G3056");
    await loaded(container);

    // The first page is all John; the heading counts the whole list.
    expect(rows(container)).toHaveLength(25);
    expect(bookHeadings(container)).toEqual(["John36 verses"]);
    expect(references(container).slice(0, 3)).toEqual([
      "John 1:1",
      "John 1:14",
      "John 2:22",
    ]);

    await click(buttonNamed(container, "Show more verses")!);

    expect(rows(container)).toHaveLength(42);
    expect(bookHeadings(container)).toEqual([
      "John36 verses",
      "1 John6 verses",
    ]);
    expect(references(container).slice(-2)).toEqual([
      "1 John 2:14",
      "1 John 3:18",
    ]);
    expect(buttonNamed(container, "Show more verses")).toBeUndefined();
  });

  it("moves keyboard focus to the first new verse when no more are left", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G3056");
    await loaded(container);
    const button = buttonNamed(container, "Show more verses")!;
    button.focus();

    await click(button);

    expect(document.activeElement).toBe(rows(container)[25]);
  });

  it("shows each use's gloss on a verse that uses the word more than once", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G3056");
    await loaded(container);

    const [johnOneOne] = rows(container);
    expect(
      johnOneOne!.querySelector(".sb-word-study-occurrence-gloss")?.textContent
    ).toBe("Word, Word, Word");
  });

  it("handles a word used only once", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G0388");
    await loaded(container);

    expect(
      container.querySelector(".sb-word-study-concordance-count")?.textContent
    ).toBe("Used once");
    expect(bookHeadings(container)).toEqual(["Hebrews1 verse"]);
    expect(references(container)).toEqual(["Hebrews 6:6"]);
    expect(buttonNamed(container, "Show more verses")).toBeUndefined();
  });

  it("previews each verse from the BSB, and says so", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G3056");
    await loaded(container);

    await previewsLoaded(container);
    expect(
      container.querySelector(".sb-word-study-preview-source")?.textContent
    ).toBe("Verse text and numbers: Berean Standard Bible (BSB)");
    expect(previewOf(container, 0)).toBe(
      "In the beginning was the Word, and the Word was with God, and the Word was God."
    );
    // Footnote markers are left out.
    expect(previewOf(container, 1)).toBe(
      "The Word became flesh and made His dwelling among us. We have seen His glory, the glory of the one and only Son from the Father, full of grace and truth."
    );
    // A chapter that can't be had still lists the verse, without its text.
    expect(references(container)[2]).toBe("John 2:22");
    expect(previewOf(container, 2)).toBeUndefined();
  });

  it("names books once a book list loads, with no translation open", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G3056", createPreviews(signal(null)));
    await loaded(container);

    await waitForCondition(() => references(container)[0] === "John 1:1");
    await previewsLoaded(container);
    expect(previewOf(container, 0)).toContain("In the beginning was the Word");
  });

  it("follows the reader to another translation in book names, but keeps the BSB's text", async () => {
    serve(getFetchMock(), FILES);
    const bibleData = createBibleData(null);
    await bibleData.getTranslationBooks("BSB");
    await bibleData.getTranslationBooks("spa_jhn");
    const translationId = signal("BSB");
    const { container } = await showList(
      "G3056",
      createVersePreviews(bibleData, translationId)
    );
    await loaded(container);
    expect(references(container)[0]).toBe("John 1:1");

    await act(async () => {
      translationId.value = "spa_jhn";
    });
    await click(buttonNamed(container, "Show more verses")!);
    await previewsLoaded(container);

    expect(references(container)[0]).toBe("Juan 1:1");
    expect(previewOf(container, 0)).toContain("In the beginning was the Word");
    expect(container.textContent).not.toContain("En el principio");
  });

  it("lists a book the reader's translation lacks by name, without offering to open it", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList(
      "G3056",
      await createPreviewsWithBookNames(signal("spa_jhn"))
    );
    await loaded(container);
    await click(buttonNamed(container, "Show more verses")!);

    await waitForCondition(
      () => bookHeadings(container)[1] === "1 John6 verses"
    );
    const [john, firstJohn] = container.querySelectorAll(
      ".sb-word-study-concordance-book"
    );
    const missing = "This book isn't in the translation you're reading.";
    expect(firstJohn!.textContent).toContain(missing);
    expect(firstJohn!.querySelector("button")).toBeNull();
    expect(john!.textContent).not.toContain(missing);
    expect(john!.querySelectorAll("button")).toHaveLength(36);
  });

  it("opens a verse when it's tapped", async () => {
    serve(getFetchMock(), FILES);
    const { container, onReferenceClick } = await showList("G3056");
    await loaded(container);

    await click(
      rows(container)[1]!.querySelector(".sb-word-study-occurrence-link")!
    );

    expect(onReferenceClick).toHaveBeenCalledWith({
      book: "JHN",
      chapter: 1,
      verse: 14,
    });
  });

  it("says the list isn't available, without an error, for a word the API has none for", async () => {
    serve(getFetchMock(), FILES);
    const { container } = await showList("G9999");

    await waitForCondition(
      () => !!container.querySelector(".sb-word-study-message")
    );
    expect(container.querySelector(".sb-word-study-message")?.textContent).toBe(
      "A list of verses isn't available for this word."
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("offers a retry when offline, which loads the list once back online", async () => {
    goOffline(getFetchMock());
    const { container } = await showList("G3056");

    await waitForCondition(() => !!container.querySelector('[role="alert"]'));
    expect(container.querySelector('[role="alert"] p')?.textContent).toBe(
      "Couldn't load the verses that use this word. Check your connection and try again."
    );

    serve(getFetchMock(), FILES);
    await click(buttonNamed(container, "Retry")!);

    await loaded(container);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
