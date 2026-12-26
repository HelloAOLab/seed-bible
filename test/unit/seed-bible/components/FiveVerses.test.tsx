import { render } from "preact";
import { act } from "preact/test-utils";
import { formatV1SessionKey } from "@casual-simulation/aux-common/records/AuthUtils";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import { FIVE_VERSES_PANE_ID } from "@packages/seed-bible/seed-bible/components/FiveVerses/FiveVersesPage";
import { SHARED_RESULTS_MARKER } from "@packages/seed-bible/seed-bible/managers/fiveVerses/FiveVersesManager";
import {
  gameDateToday,
  puzzleFor,
} from "@packages/seed-bible/seed-bible/managers/fiveVerses/game";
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
const TODAY = gameDateToday();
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
    const Pane = () => <>{pane()?.component()}</>;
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

  function guess(choice: string) {
    press(choice);
    press(`Guess ${choice}`);
  }

  /** Finds every verse at the first try, from wherever the day has got to. */
  async function playThrough() {
    for (const [index, verse] of PUZZLE.entries()) {
      await seeText(verseText("AAB", index));
      guess(`Book ${verse.bookId}`);
      guess(String(verse.chapter));
      guess(String(verse.verse));
      await seeText(`Book ${verse.bookId} ${verse.chapter}:${verse.verse}`);
      press(index === PUZZLE.length - 1 ? "See results" : "Next verse");
    }
  }

  /** Through the share sheet the results open. */
  async function copyResult() {
    const share = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Challenge a friend")
    )!;
    act(() => share.click());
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
    press(
      Array.from(sheet.querySelectorAll("button"))
        .map((b) => b.textContent!.trim())
        .find((label) => label.includes("Copy result"))!
    );
    await vi.waitFor(() => expect(copied).toHaveLength(1));
    act(() => render(null, sheet));
  }

  it("takes a guess at the book and says which way to look next", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    const answer = PUZZLE[0]!.bookId;
    const other = answer === "GEN" ? "REV" : "GEN";

    guess(`Book ${other}`);

    expect(text()).toContain(
      other === "GEN" ? "It comes after Book GEN." : "It comes before Book REV."
    );
    expect(text()).toContain("2 tries left");
    expect(button(`Book ${other}`)!.disabled).toBe(true);
    expect(button(`Book ${answer}`)!.disabled).toBe(false);
  });

  it("changes translation mid-game without losing the guesses", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    guess(`Book ${PUZZLE[0]!.bookId}`);

    act(() => state.fiveVerses.setTranslation("BSB"));

    await seeText(verseText("BSB", 0));
    expect(text()).toContain(`Which chapter of Book ${PUZZLE[0]!.bookId}?`);
  });

  it("asks for another translation when this one lacks the verse", async () => {
    await open({ query: `five-verses=${TODAY}` });
    act(() => state.fiveVerses.setTranslation("NIV"));
    await seeText("This translation doesn't have today's verse.");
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
    await seeText("out of 500");

    await copyResult();

    expect(copied[0]).toContain("500/500");
    expect(copied[0]).toContain("🟩🟩🟩\n🟩🟩🟩");
    // Which verses they were stays secret.
    expect(copied[0]).not.toContain("Book ");
    const link = new URL(copied[0]!.split("\n").at(-1)!);
    expect(link.searchParams.get("five-verses")).toBe(TODAY);
    expect(link.searchParams.get("challenger")).toBe(ME);
  });

  it("challenges a friend without anyone signing in", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await playThrough();
    await seeText("out of 500");
    await copyResult();

    const link = new URL(copied[0]!.split("\n").at(-1)!);
    act(() => render(null, container));
    localStorage.clear();
    await open({ query: link.search.slice(1) });
    await seeText("Your friend scored 500. Can you beat it?");

    await playThrough();
    await seeText("You and your friend both scored 500.");
  });

  it("ignores a score to beat that nobody could have", async () => {
    await open({ query: `five-verses=${TODAY}&challenger=999` });
    await seeText(verseText("AAB", 0));
    expect(text()).not.toContain("Can you beat it?");
  });

  it("switches to practice and back to where the day had got to", async () => {
    await open({ query: `five-verses=${TODAY}` });
    await seeText(verseText("AAB", 0));
    guess(`Book ${PUZZLE[0]!.bookId}`);

    press("Practice");
    await draw();
    expect(
      new URL(window.location.href).searchParams.get("five-verses")
    ).toMatch(/^practice-/);

    const daily = container.querySelector<HTMLElement>('[role="tab"]')!;
    act(() => daily.click());
    await draw();
    await seeText(`Which chapter of Book ${PUZZLE[0]!.bookId}?`);
  });

  describe("with a friend who has played", () => {
    beforeEach(() => {
      records.set(`${ADA}/profile`, {
        data: { name: "Ada" },
        markers: ["publicRead"],
      });
      records.set(`${ADA}/five-verses/results`, {
        data: {
          results: {
            [TODAY]: {
              marks: ["111", "111", "111", "111", "011"],
              completedAtMs: Date.now(),
            },
          },
        },
        markers: [SHARED_RESULTS_MARKER],
      });
    });

    it("shows their score to beat, then who won and where everyone came", async () => {
      await open({
        query: `five-verses=${TODAY}&challenger=${ADA}`,
        signedIn: true,
      });
      await seeText("Ada scored 450. Can you beat it?");

      await playThrough();

      await seeText("You beat Ada, who scored 450!");
      await vi.waitFor(() =>
        expect(
          Array.from(
            container.querySelectorAll(".sb-five-verses-board li"),
            (row) => row.textContent
          )
        ).toEqual([
          expect.stringMatching(/You.*500/),
          expect.stringMatching(/Ada.*450/),
        ])
      );
    });

    it("shows the challenge to someone who isn't signed in", async () => {
      await open({ query: `five-verses=${TODAY}&challenger=${ADA}` });
      await seeText("Ada scored 450. Can you beat it?");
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
        feed.flatMap((item) => (item.type === "game" ? [item.userId] : []))
      ).toEqual(expect.arrayContaining([ME, ADA]));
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
      await open({ query: `five-verses=${TODAY}&challenger=${ADA}` });

      act(() => void state.panes.closePane(FIVE_VERSES_PANE_ID, "user"));

      expect(state.today.isOpen.value).toBe(false);
      expect(window.location.search).not.toMatch(/five-verses|challenger/);
    });
  });
});
