import { render } from "preact";
import { act } from "preact/test-utils";
import { formatV1SessionKey } from "@casual-simulation/aux-common/records/AuthUtils";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { FIVE_VERSES_PANE_ID } from "@packages/seed-bible/seed-bible/components/FiveVerses/FiveVersesPage";
import { toNewestPreview } from "@packages/seed-bible/seed-bible/app/publicLinks";
import { SHARED_RESULTS_MARKER } from "@packages/seed-bible/seed-bible/managers/fiveVerses/FiveVersesManager";
import {
  puzzleFor,
  SCORING_VERSION,
  shiftGameDate,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/game";
import type { PuzzleVerse } from "@packages/seed-bible/seed-bible/managers/fiveVerses/puzzle";
import { BOOK_CHAPTER_VERSE_COUNTS } from "@packages/seed-bible/seed-bible/managers/bookChapterVerseCounts";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import { fakeSharedPermissions } from "../testUtils/fakeSharedPermissions";
import {
  createDefaultManagerResponseMap,
  createResponse,
  makeUrl,
} from "../managers/testUtils/mockBibleApiData";

const ME = "me";
const ADA = "ada";
const TODAY = "2027-01-15";
const LONG_AGO = shiftGameDate(TODAY, -4);
const PUZZLE = puzzleFor(TODAY);
const COUNTS = BOOK_CHAPTER_VERSE_COUNTS as Record<string, readonly number[]>;

const verseText = (translation: string, index: number) =>
  `${translation} text of verse ${index + 1}`;

/** The day's five chapters, each verse's text naming its translation. */
function translationResponses(translation: Translation, hasVerses = true) {
  const books = Object.keys(COUNTS).map((id, index) => ({
    id,
    name: `Book ${id}`,
    commonName: `Book ${id}`,
    order: index + 1,
    numberOfChapters: COUNTS[id]!.length,
    firstChapterNumber: 1,
  }));
  return {
    [makeUrl(`/api/${translation.id}/books.json`)]: createResponse({
      translation,
      books: hasVerses ? books : [],
    }),
    ...Object.fromEntries(
      PUZZLE.map(({ bookId, chapter, verse }, index) => [
        makeUrl(`/api/${translation.id}/${bookId}/${chapter}.json`),
        createResponse({
          translation,
          book: books.find((book) => book.id === bookId),
          numberOfVerses: COUNTS[bookId]![chapter - 1],
          chapter: {
            number: chapter,
            footnotes: [],
            content: Array.from(
              { length: COUNTS[bookId]![chapter - 1]! },
              (_, position) => ({
                type: "verse",
                number: position + 1,
                content: [
                  position + 1 === verse
                    ? verseText(translation.id, index)
                    : "Another verse",
                ],
              })
            ),
          },
        }),
      ])
    ),
  };
}

const translation = (id: string, name: string) =>
  ({
    id,
    name,
    englishName: name,
    shortName: id,
    language: "eng",
    textDirection: "ltr",
  }) as Translation;

describe("Chapter and Verse Guessing Game", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let copied: string[];
  /** What each account has saved, with who can read it. */
  let records: Map<string, { data: unknown; markers: string[] }>;

  beforeEach(() => {
    vi.setSystemTime(`${TODAY}T15:00:00Z`);
    localStorage.clear();
    records = new Map();
    copied = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    state.os.sessionKey.value = null;
    state.fiveVerses.dispose();
    localStorage.clear();
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function open(
    options: { query?: string; signedIn?: boolean; path?: "today" } = {}
  ) {
    window.history.replaceState(
      null,
      "",
      // The API the mocked responses stand in for.
      `/${options.path === "today" ? "en/today" : ""}?useFreeBibleAPI=1&${options.query ?? ""}`
    );
    state = await createTestSeedBibleState({
      todayOpen: "fromUrl",
      responses: {
        ...createDefaultManagerResponseMap(),
        ...translationResponses(translation("AAB", "Accessible Ancients")),
        ...translationResponses(translation("BSB", "Berean Standard Bible")),
        ...translationResponses(translation("NIV", "New Testament"), false),
      },
    });
    vi.spyOn(state.os, "getData").mockImplementation((async (
      userId: string,
      address: string
    ) => {
      const record = records.get(`${userId}/${address}`);
      return record
        ? { success: true, ...record }
        : { success: false, errorCode: "data_not_found", errorMessage: "" };
    }) as never);
    vi.spyOn(state.os, "recordData").mockImplementation((async (
      userId: string,
      address: string,
      data: unknown,
      { marker }: { marker: string }
    ) => {
      records.set(`${userId}/${address}`, { data, markers: [marker] });
      return { success: true };
    }) as never);
    if (options.signedIn) {
      fakeSharedPermissions(state.os, () =>
        state.login.userId.peek()
      ).friendsWith(ADA, ME);
      vi.spyOn(state.os, "listAllData").mockResolvedValue({
        success: true,
        items: [],
      } as never);
      state.os.sessionKey.value = formatV1SessionKey(
        ME,
        "session-1",
        "secret-1",
        Date.now() + 60 * 60 * 1000
      );
      await state.friends.refresh();
      await waitFor(() => state.friends.friendIds.value.includes(ADA));
    }
    if (options.path !== "today") await draw();
  }

  const pane = () =>
    state.panes.panes.value.find(({ id }) => id === FIVE_VERSES_PANE_ID);

  async function draw() {
    const { I18nProvider } =
      await import("@packages/seed-bible/seed-bible/i18n/I18nManager");
    const Pane = () => (
      <>
        {pane()?.showHeader && pane()?.header?.()}
        {pane()?.component()}
      </>
    );
    act(() => {
      render(
        <I18nProvider i18n={state.i18n}>
          <Pane />
        </I18nProvider>,
        container
      );
    });
  }

  const text = () => container.textContent ?? "";
  const button = (name: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (candidate) => candidate.textContent?.trim() === name
    );
  const seeText = (expected: string) =>
    vi.waitFor(() => expect(text()).toContain(expected));

  function press(name: string) {
    const target = button(name);
    if (!target) throw new Error(`No "${name}" button in: ${text()}`);
    act(() => target.click());
  }

  const settingsDialog = () =>
    document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');

  /** Opens the game's settings, presses something there, and closes them. */
  function choose(...names: string[]) {
    const click = (root: ParentNode, name: string) => {
      const target = Array.from(root.querySelectorAll("button")).find(
        (candidate) =>
          candidate.getAttribute("aria-label") === name ||
          candidate.textContent?.trim() === name
      );
      if (!target) throw new Error(`No "${name}" button in the settings`);
      act(() => target.click());
    };
    click(container, "Game settings");
    for (const name of names) click(settingsDialog()!, name);
    click(settingsDialog()!, "Close");
    expect(settingsDialog()).toBeNull();
  }

  /** Picks a verse a part at a time, and locks it in. */
  function guess({ bookId, chapter, verse }: PuzzleVerse) {
    press(`Book ${bookId}`);
    press(String(chapter));
    press(String(verse));
    press(`Lock in Book ${bookId} ${chapter}:${verse}`);
  }

  /** Finds every verse exactly, from wherever the day has got to. */
  async function playThrough(from = 0) {
    for (const [index, verse] of PUZZLE.entries()) {
      if (index < from) continue;
      await seeText(verseText("AAB", index));
      guess(verse);
      await seeText(`Book ${verse.bookId} ${verse.chapter}:${verse.verse}`);
      press(index === PUZZLE.length - 1 ? "See your score" : "Next verse");
    }
  }

  /** Draws the newest dialog, which the page alone doesn't. */
  async function renderTopModal() {
    const sheet = document.createElement("div");
    container.appendChild(sheet);
    const { I18nProvider } =
      await import("@packages/seed-bible/seed-bible/i18n/I18nManager");
    act(() => {
      render(
        <I18nProvider i18n={state.i18n}>
          <>{state.modals.modals.value.at(-1)!.content({} as never)}</>
        </I18nProvider>,
        sheet
      );
    });
    return sheet;
  }

  /** Through the share sheet the results open. */
  async function pressCopyResult() {
    const share = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Share your results")
    )!;
    act(() => share.click());
    const sheet = await renderTopModal();
    press(
      Array.from(sheet.querySelectorAll("button"))
        .map((b) => b.textContent!.trim())
        .find((label) => label.includes("Copy result"))!
    );
    return sheet;
  }

  async function copyResult() {
    const sheet = await pressCopyResult();
    await vi.waitFor(() => expect(copied).toHaveLength(1));
    act(() => render(null, sheet));
  }

  it("lets the guess be changed until it's locked in, then shows how close it was", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    const answer = PUZZLE[0]!;
    const wrong = answer.bookId === "GEN" ? "EXO" : "GEN";

    press(`Book ${wrong}`);
    press("1");
    press("Back");
    press("Back");
    press(`Book ${answer.bookId}`);
    // Nothing on the way says whether any of that was right.
    expect(text()).not.toMatch(/away|Dead on|Right|Wrong/);
    expect(button(`Book ${wrong}`)!.disabled).toBe(false);
    const other = answer.chapter === 1 ? 2 : answer.chapter - 1;
    press(String(other));
    press("1");
    press(`Lock in Book ${answer.bookId} ${other}:1`);

    await seeText("Right book! 1 chapter away.");
    expect(text()).toContain(
      `Book ${answer.bookId} ${answer.chapter}:${answer.verse}`
    );
    expect(button(`Book ${wrong}`)!.disabled).toBe(true);
    expect(state.fiveVerses.getGame(TODAY).guesses).toHaveLength(1);
  });

  it.each(["GEN", "JUD"])(
    "toggles %s off without submitting a guess",
    async (id) => {
      await open({ query: `five-verses=${TODAY}` });
      await seeText(verseText("AAB", 0));
      const book = "Book " + id;
      press(book);
      expect(button(book)!.getAttribute("aria-pressed")).toBe("true");
      if (id === "GEN") press("1");
      press("4");
      expect(button("Lock in " + book + " 1:4")).toBeDefined();
      press(book);
      expect(button(book)!.getAttribute("aria-pressed")).toBe("false");
      expect(container.querySelector(".sb-five-verses-picker")).toBeNull();
      expect(container.querySelector(".sb-five-verses-confirm")).toBeNull();
      expect(state.fiveVerses.getGame(TODAY).guesses).toHaveLength(0);
      press(book);
      expect(button("Lock in " + book + " 1:4")).toBeUndefined();
    }
  );

  it("clears a book before chapter selection and changes books without carrying numbers over", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    press("Book GEN");
    press("Book GEN");
    expect(container.querySelector(".sb-five-verses-picker")).toBeNull();
    press("Book JUD");
    press("Book PSA");
    expect(button("Book JUD")!.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelectorAll(".sb-five-verses-number")).toHaveLength(
      150
    );
    expect(text()).not.toContain("Lock in");
    press("119");
    expect(container.querySelectorAll(".sb-five-verses-number")).toHaveLength(
      176
    );
    press("176");
    choose("Tanakh");
    expect(button("Lock in Book PSA 119:176")).toBeDefined();
    press("Lock in Book PSA 119:176");
    expect(button("Book PSA")!.disabled).toBe(true);
    expect(container.querySelectorAll('[data-state="done"]')).toHaveLength(1);
    expect(state.fiveVerses.getGame(TODAY).guesses).toHaveLength(1);
  });

  it("moves keyboard focus through a long grid and back without guessing", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    const key = (key: string) =>
      act(() => {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
        );
      });
    button("Book PSA")!.focus();
    key("Enter");
    press("Book PSA");
    expect(document.activeElement).toBe(button("1"));
    key("ArrowRight");
    expect(document.activeElement).toBe(button("2"));
    key("End");
    expect(document.activeElement).toBe(button("150"));
    key("Home");
    expect(document.activeElement).toBe(button("1"));
    button("119")!.focus();
    key("Enter");
    press("119");
    expect(document.activeElement).toBe(button("88"));
    key("Escape");
    expect(document.activeElement).toBe(button("119"));
    key("Escape");
    expect(document.activeElement).toBe(button("Book PSA"));
    expect(state.fiveVerses.getGame(TODAY).guesses).toHaveLength(0);
  });

  it("moves keyboard focus for a book opened the moment the shelf appears", async () => {
    const shelfAppears = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!button("Book PSA")) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(container, { childList: true, subtree: true });
    });
    await open({ query: `five-verses=${TODAY}` });
    await shelfAppears;
    button("Book PSA")!.focus();
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      );
    });
    press("Book PSA");
    expect(document.activeElement).toBe(button("1"));
  });

  it("recovers the shelf and the draft after a transient book-list failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    press("Book GEN");
    press("1");
    press("5");
    vi.spyOn(state.fiveVerses, "getBooks").mockRejectedValueOnce(
      new Error("offline")
    );
    act(() => state.fiveVerses.setTranslation("BSB"));
    await seeText("Try again");
    press("Try again");
    await seeText(verseText("BSB", 0));
    expect(button("Lock in Book GEN 1:5")).toBeDefined();
    expect(container.querySelectorAll(".sb-five-verses-book")).toHaveLength(66);
  });

  it("leaves the verse for the player to pick before it can be locked in", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    press("Book GEN");
    press("1");
    expect(
      container.querySelector('.sb-five-verses-number[aria-pressed="true"]')
    ).toBeNull();
    expect(button("Lock in")!.disabled).toBe(true);
    press("Lock in");
    expect(state.fiveVerses.getGame(TODAY).guesses).toHaveLength(0);

    const following = () =>
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[aria-label="Following verse"]')!
          .click()
      );
    // The slider rests in the middle, so that's where stepping starts.
    following();
    expect(button("Lock in Book GEN 1:16")!.disabled).toBe(false);
    following();
    expect(button("Lock in Book GEN 1:17")).toBeDefined();
  });

  it("picks the verse the slider rests on when it's pressed there", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    press("Book GEN");
    press("1");
    act(() =>
      container.querySelector<HTMLInputElement>('input[type="range"]')!.click()
    );
    expect(button("Lock in Book GEN 1:16")!.disabled).toBe(false);
  });

  it.each([
    [["EXO", "GEN"], "📖 Both are in the Law! 1 book away."],
    [["1SA", "2SA"], "📖 Both are books of History! 1 book away."],
    [["ACT", "JHN"], "🙂 Right testament. 1 book away."],
    [["GEN", "REV"], "🙈 This one's in the Old Testament."],
    [["JHN", "GEN"], "🙈 This one's in the New Testament."],
  ])("says how a guess at the wrong book did: %s", async ([to, from], says) => {
    const answer = { bookId: to!, chapter: 1, verse: 1 };
    const round = Array.from({ length: 2000 }, (_, index) => index).find(
      (seed) => puzzleFor(`practice-${seed}`)[0]!.bookId === answer.bookId
    );
    expect(round).toBeDefined();
    await open({ query: `five-verses=practice-${round}` });
    const [first] = puzzleFor(`practice-${round}`);
    state.fiveVerses.guess(`practice-${round}`, {
      bookId: from!,
      chapter: 1,
      verse: 1,
    });
    expect(first!.bookId).toBe(to);
    await seeText(says);
  });

  it("stands the books in the Tanakh's order when asked, for the same points", async () => {
    await open({ query: "five-verses=today" });
    await seeText(verseText("AAB", 0));
    const shelves = () =>
      Object.fromEntries(
        Array.from(container.querySelectorAll(".sb-five-verses-books")).map(
          (shelf) => [
            shelf.getAttribute("aria-label"),
            Array.from(shelf.querySelectorAll("button"))
              .map((book) => book.textContent!.replace("Book ", ""))
              .join(" "),
          ]
        )
      );
    expect(Object.keys(shelves())[0]).toBe("Law and History");
    const pages = () => Object.values(shelves()).join(" ").split(" ").sort();
    const before = pages();

    choose("Tanakh");
    await vi.waitFor(() =>
      expect(shelves()).toMatchObject({
        "Torah and Prophets":
          "GEN EXO LEV NUM DEU JOS JDG 1SA 2SA 1KI 2KI ISA JER EZK",
        "The Twelve and Writings":
          "HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL PSA PRO JOB SNG RUT LAM ECC EST DAN EZR NEH 1CH 2CH",
      })
    );
    expect(pages()).toEqual(before);
    expect(state.settings.settings.value.bookOrientation).toBe("tanakh");

    await playThrough();
    expect(state.fiveVerses.results.value[TODAY]!.points).toEqual([
      220, 220, 220, 220, 220,
    ]);
  });

  it("reads the answer in its chapter, then carries on from the next verse", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    guess(PUZZLE[0]!);
    const { bookId, chapter } = PUZZLE[0]!;
    await seeText(`Read Book ${bookId} ${chapter}`);
    press(`Read Book ${bookId} ${chapter}`);
    await vi.waitFor(() => expect(pane()).toBeUndefined());
    const { currentUrl } = state.navigation;
    expect(currentUrl.value.pathname).toMatch(
      new RegExp(`/AAB/[^/]+/${chapter}$`)
    );
    expect(currentUrl.value.searchParams.has("five-verses")).toBe(false);

    act(() => window.history.back());
    await vi.waitFor(() => expect(pane()).toBeDefined());
    await draw();
    await seeText(verseText("AAB", 1));
  });

  it("skips the chapters of a book that has only one", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    press("Book JUD");
    press("13");
    expect(button("Lock in Book JUD 1:13")).toBeDefined();
  });

  it("changes translation mid-game without losing the guess being made", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    press("Book GEN");

    act(() => state.fiveVerses.setTranslation("BSB"));

    await seeText(verseText("BSB", 0));
    expect(
      container.querySelector(
        '.sb-five-verses-numbers[aria-label="Pick a chapter"]'
      )
    ).not.toBeNull();
  });

  it("sets each guess beside its answer at the end", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    const wrong = { bookId: "REV", chapter: 1, verse: 1 };
    guess(wrong);
    press("Next verse");
    await playThrough(1);

    await seeText("You said Book REV 1:1");
    expect(text()).toContain("+ 80 bonus");
    expect(text()).toContain("200 pointsBonus +20");
    expect(text()).not.toContain("220 points");
    expect(text()).toContain("Exact match");
    expect(text()).not.toContain(`You said Book ${PUZZLE[1]!.bookId}`);
  });

  it("celebrates an exact verse, and only an exact one", async () => {
    const confetti = () => document.querySelector(".sb-confetti");
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    guess({ bookId: "REV", chapter: 1, verse: 1 });
    await seeText("You said");
    expect(confetti()).toBeNull();
    press("Next verse");

    await seeText(verseText("AAB", 1));
    guess(PUZZLE[1]!);
    await seeText("Exact match! 200 + 20 bonus");
    expect(text()).toContain("200 of 200");
    expect(confetti()).not.toBeNull();
    press("Next verse");
    expect(confetti()).toBeNull();
  });

  it("changes the translation from the settings, keeping the guess so far", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    press("Book GEN");
    press("1");
    press("16");
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Game settings"]')!
        .click()
    );
    await vi.waitFor(() =>
      expect(settingsDialog()!.textContent).toContain("Accessible Ancients")
    );
    act(() =>
      settingsDialog()!
        .querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]')!
        .click()
    );
    act(() =>
      Array.from(
        settingsDialog()!.querySelectorAll<HTMLButtonElement>('[role="option"]')
      )
        .find((candidate) => /BSB|Berean/.test(candidate.textContent!))!
        .click()
    );
    await seeText(verseText("BSB", 0));
    expect(state.fiveVerses.translationId.value).toBe("BSB");
    expect(button("Lock in Book GEN 1:16")).toBeDefined();
  });

  it("has its settings and a way out beside the game on a wide screen", async () => {
    await open({ query: `five-verses=${TODAY}` });
    expect(state.app.isMobile.value).toBe(false);
    expect(pane()!.showHeader).toBe(false);
    choose();
    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '.sb-five-verses [aria-label="Close"]'
        )!
        .click()
    );
    expect(pane()).toBeUndefined();
    expect(state.fiveVersesTab.tab.value).toBeNull();
  });

  it("moves them to the title bar when the window gets as narrow as a phone", async () => {
    const { innerWidth } = window;
    await open({ query: `five-verses=${TODAY}` });
    try {
      act(() => {
        window.innerWidth = 390;
        window.dispatchEvent(new Event("resize"));
      });
      expect(pane()!.showHeader).toBe(true);
      expect(
        container.querySelector('.sb-five-verses [aria-label="Close"]')
      ).toBeNull();
      expect(
        container.querySelectorAll('[aria-label="Game settings"]')
      ).toHaveLength(1);
    } finally {
      window.innerWidth = innerWidth;
    }
  });

  it("makes every book the same size until the player sizes them by length", async () => {
    const sizes = () =>
      new Set(
        Array.from(
          container.querySelectorAll<HTMLElement>("[data-book]"),
          (book) => book.style.getPropertyValue("--sb-five-verses-book-length")
        )
      );
    const toggle = () => {
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[aria-label="Game settings"]')!
          .click()
      );
      const row = Array.from(
        settingsDialog()!.querySelectorAll(".sb-setting-row")
      ).find((each) => each.textContent!.includes("Size books by length"))!;
      act(() =>
        row.querySelector<HTMLElement>('input, [role="switch"]')!.click()
      );
    };
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    expect(sizes().size).toBe(1);

    toggle();
    expect(sizes().size).toBeGreaterThan(20);

    // Remembered on the next visit.
    act(() => render(null, container));
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    expect(sizes().size).toBeGreaterThan(20);
    toggle();
    expect(sizes().size).toBe(1);
  });

  it.each([true, false])(
    "offers sharing in the settings only to someone signed in (%s)",
    async (signedIn) => {
      await open({ query: `five-verses=${TODAY}`, signedIn });
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[aria-label="Game settings"]')!
          .click()
      );
      const shown = settingsDialog()!.textContent!;
      expect(shown).toContain("Book order");
      expect(shown.includes("Show my scores to friends")).toBe(signedIn);
    }
  );

  it("explains the scoring without moving the shelves", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    const before = container.textContent;
    act(() =>
      Array.from(container.querySelectorAll("button"))
        .find((b) => b.textContent!.includes("How scoring works"))!
        .click()
    );
    expect(document.querySelector(".sb-popover")!.textContent).toContain(
      "The closer your guess, the more you score"
    );
    expect(container.textContent).toBe(before);
  });

  it("asks for another translation when this one lacks the verse", async () => {
    await open({ query: `five-verses=${TODAY}` });
    act(() => state.fiveVerses.setTranslation("NIV"));
    await seeText("This translation doesn't have this verse.");
  });

  it("offers a way to try again when the verse can't be loaded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await open({ query: `five-verses=${TODAY}` });
    act(() => state.fiveVerses.setTranslation("UNREACHABLE"));
    await seeText("Couldn't load the verse.");
    expect(button("Try again")).toBeDefined();
  });

  it("shares a finished day as a score, squares and a link to the same verses", async () => {
    await open({ query: `five-verses=${TODAY}`, signedIn: true });
    await playThrough();
    await seeText("1,000 of 1,000 + 100 bonus");

    await copyResult();

    expect(copied[0]).toContain("1100 points\n1,000 of 1,000 + 100 bonus\n");
    expect(copied[0]).toContain("🌟200+20 🌟200+20 🌟200+20 🌟200+20 🌟200+20");
    // Which verses they were stays secret.
    expect(copied[0]).not.toContain("Book ");
    const link = new URL(copied[0]!.split("\n").at(-1)!);
    expect(link.searchParams.get("five-verses")).toBe(TODAY);
    expect(link.searchParams.get("challenger")).toBe(`1100.${ME}`);
  });

  it("shares to other apps the same single message that Copy gives", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "share", {
      configurable: true,
      value: share,
    });
    try {
      await open({ query: `five-verses=${TODAY}` });
      await playThrough();
      await seeText("1,000 of 1,000 + 100 bonus");
      await copyResult();
      act(() =>
        Array.from(container.querySelectorAll("button"))
          .find((b) => b.textContent?.includes("Share your results"))!
          .click()
      );
      const sheet = await renderTopModal();
      act(() =>
        Array.from(sheet.querySelectorAll("button"))
          .find((b) => b.textContent?.includes("Share via"))!
          .click()
      );
      expect(share).toHaveBeenCalledOnce();
      const sent = share.mock.calls[0]![0] as ShareData;
      expect(sent.text).toBe(copied[0]);
      // An app given a link of its own may drop the rest.
      expect(sent.url).toBeUndefined();
    } finally {
      Reflect.deleteProperty(window.navigator, "share");
    }
  });

  it("offers the result to copy by hand where the browser won't copy it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    await open({ query: `five-verses=${TODAY}` });
    await playThrough();
    await seeText("1,000 of 1,000 + 100 bonus");
    await pressCopyResult();
    await vi.waitFor(() =>
      expect(state.modals.modals.value.at(-1)!.id).toBe(
        "share-five-verses-by-hand"
      )
    );
    const byHand = await renderTopModal();
    const shown = byHand.querySelector("textarea")!.value;
    expect(shown).toContain("1100 points\n1,000 of 1,000 + 100 bonus\n");
    expect(shown).toContain("challenger=1100");
  });

  it("challenges a friend without anyone signing in", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await playThrough();
    await seeText("1,000 of 1,000 + 100 bonus");
    await copyResult();

    const link = new URL(copied[0]!.split("\n").at(-1)!);
    act(() => render(null, container));
    localStorage.clear();
    await open({ query: link.search.slice(1) });
    await seeText("Your friend scored 1100. Can you match it?");

    await playThrough();
    await seeText("You and your friend both scored 1100.");
  });

  it("ignores a score to beat that nobody could have", async () => {
    await open({ query: `five-verses=${TODAY}&challenger=1101` });
    await seeText(verseText("AAB", 0));
    expect(text()).not.toContain("Can you beat it?");
  });

  it("shares the newest version of a branch's preview, not the one played", () => {
    const newest = (path: string) =>
      toNewestPreview(new URL(`https://alpha.test${path}?five-verses=x`)).href;
    expect(newest("/b/my-branch/0a1b2c")).toBe(
      "https://alpha.test/b/my-branch?five-verses=x"
    );
    expect(newest("/b/my-branch")).toBe(
      "https://alpha.test/b/my-branch?five-verses=x"
    );
    expect(newest("/")).toBe("https://alpha.test/?five-verses=x");
  });

  it("goes to practice and back without losing the day or the score to beat", async () => {
    await open({ query: `five-verses=${LONG_AGO}&challenger=876` });
    await seeText("876");

    press("Practice");
    await draw();
    expect(text()).not.toContain("876");
    act(() => container.querySelector<HTMLElement>('[role="tab"]')!.click());
    await draw();

    await seeText("Your friend scored 876. Can you beat it?");
    expect(window.location.search).toContain(`five-verses=${LONG_AGO}`);
  });

  it("tells a signed-in player once who sees their scores", async () => {
    const notice = "Friends see your scores on Today and in the game.";
    await open({ query: `five-verses=${TODAY}`, signedIn: true });
    await seeText(notice);
    press("Got it");
    expect(text()).not.toContain(notice);

    act(() => render(null, container));
    act(() => void (state.os.sessionKey.value = null));
    await open({ query: `five-verses=${TODAY}`, signedIn: true });
    await seeText(verseText("AAB", 0));
    expect(text()).not.toContain(notice);
  });

  it("doesn't mention friends' sharing to a guest", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    expect(text()).not.toContain("Friends see your scores");
  });

  it("leaves the player's name out of a link when friends can't see their scores", async () => {
    await open({ query: `five-verses=${TODAY}`, signedIn: true });
    await act(async () => void (await state.fiveVerses.setSharing(false)));
    await playThrough();
    await seeText("1,000 of 1,000 + 100 bonus");
    await copyResult();
    expect(
      new URL(copied[0]!.split("\n").at(-1)!).searchParams.get("challenger")
    ).toBe("1100");
  });

  it("switches to practice and back to where the day had got to", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    guess(PUZZLE[0]!);
    press("Next verse");
    await seeText(verseText("AAB", 1));
    press("Book GEN");
    press("1");
    press("5");

    press("Practice");
    await draw();
    expect(
      new URL(window.location.href).searchParams.get("five-verses")
    ).toMatch(/^practice-/);

    const daily = container.querySelector<HTMLElement>('[role="tab"]')!;
    act(() => daily.click());
    await draw();
    await seeText("Verse 2 of 5");
    await vi.waitFor(() =>
      expect(button("Lock in Book GEN 1:5")).toBeDefined()
    );
  });

  describe("with a friend who has played", () => {
    beforeEach(() => {
      records.set(`${ADA}/profile`, {
        data: { name: "Ada" },
        markers: ["publicRead"],
      });
      records.set(`${ADA}/five-verses/results`, {
        data: {
          scoring: SCORING_VERSION,
          results: {
            [TODAY]: {
              points: [220, 220, 220, 120, 96],
              completedAtMs: Date.now(),
              scoring: 5,
            },
            // Days late, so not in the running.
            [LONG_AGO]: {
              points: [220, 220, 220, 220, 220],
              completedAtMs: Date.now(),
              scoring: 5,
            },
          },
        },
        markers: [SHARED_RESULTS_MARKER],
      });
    });

    it("shows their score to beat, then who won and where everyone came", async () => {
      await open({
        query: `five-verses=${TODAY}&challenger=876.${ADA}`,
        signedIn: true,
      });
      await seeText("Ada scored 876. Can you beat it?");

      await playThrough();

      await seeText("You beat Ada, who scored 876!");
      await vi.waitFor(() =>
        expect(
          Array.from(
            container.querySelectorAll(".sb-five-verses-board li"),
            (row) => row.textContent
          )
        ).toEqual([
          expect.stringMatching(/You.*1100/),
          expect.stringMatching(/Ada.*876/),
        ])
      );
    });

    it("shows the challenge to someone who isn't signed in", async () => {
      await open({ query: `five-verses=${TODAY}&challenger=876.${ADA}` });
      await seeText("Ada scored 876. Can you beat it?");
    });

    it("leaves whoever caught up later out of the ranking", async () => {
      localStorage.setItem(
        `sb-five-verses:${ME}`,
        JSON.stringify({
          scoring: SCORING_VERSION,
          results: {
            [LONG_AGO]: {
              points: [0, 0, 0, 0, 0],
              completedAtMs: Date.now(),
              scoring: 5,
            },
          },
        })
      );
      await open({ query: `five-verses=${LONG_AGO}`, signedIn: true });
      await seeText("so your score isn't ranked");
      await seeText("None of your friends have played this one yet.");
      expect(button("Play today's verses")).toBeDefined();
      expect(
        container.querySelectorAll(".sb-five-verses-board li")
      ).toHaveLength(1);
    });

    it("puts both players' games in the Today feed", async () => {
      await open({ query: `five-verses=${TODAY}`, signedIn: true });
      await playThrough();

      const now = Math.floor(Date.now() / 1000);
      const feed = await state.today.getCommunityFeed(
        { from: now - 3600, to: now + 3600 },
        { crossedPaths: true }
      );
      expect(
        feed.flatMap((item) =>
          item.type === "game" ? item.scores.map(({ userId }) => userId) : []
        )
      ).toEqual(expect.arrayContaining([ME, ADA]));
    });
  });

  describe("the game's tab", () => {
    async function drawSidebar() {
      const { I18nProvider } =
        await import("@packages/seed-bible/seed-bible/i18n/I18nManager");
      const { Sidebar } =
        await import("@packages/seed-bible/seed-bible/components/Tabs/Tabs");
      state.sidebar.isSidebarCollapsed.value = true;
      act(() => {
        render(
          <I18nProvider i18n={state.i18n}>
            <Sidebar state={state} />
          </I18nProvider>,
          container
        );
      });
    }
    const tiles = () =>
      Array.from(
        container.querySelectorAll<HTMLButtonElement>(".sb-collapsed-tab-tile")
      );
    const gameTile = () =>
      tiles().find(
        (tile) =>
          tile.getAttribute("aria-label") === "Chapter and Verse Guessing Game"
      );
    const selected = () =>
      tiles().filter((tile) => tile.className.includes("tile-selected"));

    it("stays among the reader's tabs to come back to, with the score to beat", async () => {
      await open({ query: `five-verses=${TODAY}&challenger=876` });
      await drawSidebar();
      expect(selected()).toEqual([gameTile()]);

      act(() => tiles()[0]!.click());
      expect(pane()).toBeUndefined();
      expect(selected()).toEqual([tiles()[0]]);
      expect(window.location.search).not.toContain("five-verses");

      act(() => gameTile()!.click());
      expect(pane()).toBeDefined();
      expect(selected()).toEqual([gameTile()]);
      expect(window.location.search).toContain(`five-verses=${TODAY}`);
      expect(window.location.search).toContain("challenger=876");
    });

    it("keeps the guess being made while a passage is open", async () => {
      await open({ query: `five-verses=${TODAY}&challenger=876` });
      await seeText(verseText("AAB", 0));
      press("Book GEN");
      press("1");
      press("5");
      await drawSidebar();
      act(() => tiles()[0]!.click());
      act(() => gameTile()!.click());
      await draw();
      await vi.waitFor(() =>
        expect(button("Lock in Book GEN 1:5")).toBeDefined()
      );
    });

    it("offers a way back from a passage, until it's dismissed or taken", async () => {
      const { I18nProvider } =
        await import("@packages/seed-bible/seed-bible/i18n/I18nManager");
      const { FiveVersesReturn } =
        await import("@packages/seed-bible/seed-bible/components/FiveVerses/FiveVersesTab");
      await open({ query: `five-verses=${TODAY}` });
      act(() =>
        render(
          <I18nProvider i18n={state.i18n}>
            <FiveVersesReturn state={state} />
          </I18nProvider>,
          container
        )
      );
      expect(text()).toBe("");
      const leave = () => act(() => state.panes.closeFullscreenPanes());

      leave();
      press("Back to the game");
      expect(pane()).toBeDefined();
      expect(text()).toBe("");

      leave();
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!
          .click()
      );
      expect(text()).toBe("");
    });

    it("goes when the player closes the game", async () => {
      await open({ query: `five-verses=${TODAY}` });
      await drawSidebar();
      act(() => void state.panes.closePane(FIVE_VERSES_PANE_ID, "user"));
      expect(gameTile()).toBeUndefined();
      expect(selected()).toHaveLength(1);
    });

    it("goes with Done at the end of the game", async () => {
      await open({ query: `five-verses=${TODAY}` });
      await playThrough();
      await seeText("1,000 of 1,000 + 100 bonus");
      press("Done");
      expect(pane()).toBeUndefined();
      expect(state.fiveVersesTab.tab.value).toBeNull();
      expect(window.location.search).not.toContain("five-verses");
    });

    it("isn't there until a game is opened", async () => {
      await open();
      await drawSidebar();
      expect(tiles().length).toBeGreaterThan(0);
      expect(gameTile()).toBeUndefined();
    });
  });

  describe("the address", () => {
    it("opens a shared game over the reader, not through Today", async () => {
      const entries = window.history.length;
      await open({ query: `five-verses=${TODAY}` });
      expect(pane()).toBeDefined();
      expect(state.today.isOpen.value).toBe(false);
      expect(window.history.length).toBe(entries);
    });

    it("returns to Today when a game opened there is closed", async () => {
      await open({ path: "today" });
      // Today reports where it is scrolled to while it's on screen.
      state.today.trackScrollPosition(120);
      act(() => state.getTodayScreenProps().onOpenFiveVerses!(TODAY));
      expect(pane()).toBeDefined();
      expect(
        new URL(window.location.href).searchParams.get("five-verses")
      ).toBe(TODAY);

      act(() => void state.panes.closePane(FIVE_VERSES_PANE_ID, "user"));

      expect(window.location.pathname).toBe("/en/today");
      expect(window.location.search).not.toContain("five-verses");
    });

    it("goes back to the reader when a shared game is closed", async () => {
      await open({ query: `five-verses=${TODAY}&challenger=876.${ADA}` });

      act(() => void state.panes.closePane(FIVE_VERSES_PANE_ID, "user"));

      expect(state.today.isOpen.value).toBe(false);
      expect(window.location.search).not.toMatch(/five-verses|challenger/);
    });
  });
});
