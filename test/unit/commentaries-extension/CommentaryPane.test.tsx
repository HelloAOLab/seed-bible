import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import {
  catalog,
  chapterResponse,
  commentary,
  createHarness,
  flush,
  notFound,
  selectedVerse,
} from "./commentaryTestHarness";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../seed-bible/testUtils/mockI18n");
  return mockI18nManager();
});

const { CommentaryPane, CommentaryPaneTitle } =
  await import("@packages/commentaries-extension/ext_Commentaries/CommentaryPane");

type Harness = ReturnType<typeof createHarness>;
type State = Harness["state"];

describe("CommentaryPane", () => {
  const containers: HTMLDivElement[] = [];
  const harnesses: Harness[] = [];

  const harness = (options?: Parameters<typeof createHarness>[0]) => {
    const created = createHarness(options);
    harnesses.push(created);
    return created;
  };

  const mount = (node: ComponentChild) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    containers.push(container);
    act(() => {
      render(node, container);
    });
    return container;
  };

  /** The pane as the app draws it: its title in the header, then its body. */
  const mountPane = (state: State) =>
    mount(
      <>
        <header>
          <CommentaryPaneTitle state={state} />
        </header>
        <CommentaryPane state={state} />
      </>
    );

  /** Lets requests settle, then re-renders with what they brought. */
  const settle = async () => {
    await act(async () => {
      await flush();
    });
  };

  /**
   * The words a person sees: separate pieces of text a space apart (where
   * `textContent` would run "Commentary" into "John 3"), without the names
   * of icon-font glyphs, which are hidden from screen readers.
   */
  const text = (element: Element | null) => {
    if (!element) {
      return "";
    }
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest(".material-symbols-outlined")) {
        continue;
      }
      parts.push(node.textContent ?? "");
    }
    return parts.join(" ").replace(/\s+/g, " ").trim();
  };

  const button = (container: HTMLElement, label: string) =>
    [...container.querySelectorAll("button")].find(
      (candidate) =>
        candidate.textContent?.includes(label) ||
        candidate.getAttribute("aria-label")?.includes(label)
    );

  const click = (element: Element | undefined | null) => {
    expect(element).toBeTruthy();
    act(() => {
      (element as HTMLElement).click();
    });
  };

  const options = (container: HTMLElement) =>
    [...container.querySelectorAll(".sb-commentary-option")].map((option) =>
      text(option.querySelector(".sb-commentary-option-name"))
    );

  afterEach(() => {
    for (const container of containers.splice(0)) {
      render(null, container);
      container.remove();
    }
    for (const created of harnesses.splice(0)) {
      created.state.dispose();
    }
    vi.restoreAllMocks();
  });

  it("titles the pane with the chapter being shown", async () => {
    const { state, readingState } = harness();
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    expect(text(container.querySelector("header"))).toBe("Commentary John 3");
  });

  it("shows which commentary is being read and how much of the Bible it covers", async () => {
    const { state, readingState } = harness({
      commentaries: () =>
        Promise.resolve([
          commentary("tyndale", "Tyndale Open Study Notes", {
            numberOfBooks: 65,
          }),
        ]),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    const card = container.querySelector(".sb-commentary-source");
    expect(text(card)).toBe(
      "Tyndale Open Study Notes 65 of 66 books · English"
    );
    expect(card?.getAttribute("aria-label")).toBe(
      "Change commentary, currently Tyndale Open Study Notes"
    );
  });

  it("shows placeholders, then the introduction and each note under its reference", async () => {
    const { state, readingState } = harness({
      chapter: () =>
        Promise.resolve(
          chapterResponse(commentary("tyndale", "Tyndale Open Study Notes"), {
            introduction: "Jesus teaches Nicodemus.",
            notes: [
              [1, "A Pharisee.\nA ruler of the Jews."],
              [16, "God's love for the world."],
            ],
          })
        ),
    });
    state.open(readingState);

    const container = mountPane(state);
    expect(container.querySelectorAll(".sb-skeleton").length).toBeGreaterThan(
      0
    );
    await settle();

    expect(
      [...container.querySelectorAll(".sb-commentary-section-title")].map(text)
    ).toEqual(["Introduction", "Notes"]);
    const notes = [...container.querySelectorAll(".sb-commentary-note")];
    expect(notes.map((note) => text(note.querySelector("h4")))).toEqual([
      "3:1",
      "3:16",
    ]);
    expect(notes[0]!.querySelector(".sb-commentary-prose")?.textContent).toBe(
      "A Pharisee.\n\nA ruler of the Jews."
    );
  });

  it("heads a Tyndale-style note with its range and splits its run-together points", async () => {
    const { state, readingState } = harness({
      chapter: () =>
        Promise.resolve(
          chapterResponse(commentary("tyndale", "Tyndale"), {
            notes: [
              [
                16,
                "3:16-21 Jesus' speech may end here.3:16 God loved the world. • The Son came to save.",
              ],
            ],
          })
        ),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    const note = container.querySelector(".sb-commentary-note");
    expect(text(note?.querySelector("h4") ?? null)).toBe("3:16–21");
    expect(note?.querySelector(".sb-commentary-prose")?.textContent).toBe(
      "Jesus' speech may end here.\n\n3:16 God loved the world.\n\nThe Son came to save."
    );
  });

  it("lays text out by its own direction, not the API's, which marks some English commentaries right-to-left", async () => {
    const { state, readingState } = harness({
      chapter: () =>
        Promise.resolve(
          chapterResponse(
            commentary("matthew-henry", "Matthew Henry", {
              textDirection: "rtl",
            }),
            { notes: [[1, "We found, in the close of the foregoing chapter."]] }
          )
        ),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    const prose = container.querySelector(
      ".sb-commentary-note .sb-commentary-prose"
    )!;
    expect(prose.closest("[dir=rtl]")).toBeNull();
    expect(prose.getAttribute("dir")).toBe("auto");
  });

  it("keeps the book introduction folded away until asked for", async () => {
    const { state, readingState } = harness({
      chapter: () =>
        Promise.resolve(
          chapterResponse(commentary("tyndale", "Tyndale"), {
            bookIntroduction: "John wrote so that you may believe.",
            notes: [[1, "Note."]],
          })
        ),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    const details = container.querySelector("details");
    expect(details?.open).toBe(false);
    expect(text(details?.querySelector("summary") ?? null)).toContain(
      "About John"
    );
    expect(details?.textContent).toContain(
      "John wrote so that you may believe."
    );
  });

  it("highlights and scrolls to the note covering the selected verse", async () => {
    // jsdom has no layout, so no `scrollIntoView`; record who asks for it.
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    onTestFinished(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });
    const { state, reader, readingState } = harness({
      chapter: () =>
        Promise.resolve(
          chapterResponse(commentary("matthew-henry", "Matthew Henry"), {
            notes: [
              [1, "Nicodemus."],
              [22, "John's testimony."],
            ],
          })
        ),
    });
    reader.selectedVerses.value = [selectedVerse("JHN", 3, 16)];
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    const target = container.querySelectorAll(".sb-commentary-note--target");
    expect(target).toHaveLength(1);
    expect(text(target[0]!.querySelector("h4"))).toBe("3:1");
    expect(scrolled).toEqual([target[0]]);
  });

  it("says when the commentary doesn't cover the chapter, and offers another", async () => {
    const { state, readingState } = harness({
      chapter: () => Promise.reject(notFound()),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    expect(text(container)).toContain("No notes for this chapter");
    expect(text(container)).toContain(
      "Tyndale Open Study Notes doesn't cover John 3."
    );

    click(button(container, "Choose another commentary"));

    expect(text(container.querySelector("header"))).toBe("Choose a commentary");
    expect(options(container)).toContain("Adam Clarke's Commentary");
  });

  it("offers a retry when the chapter fails to load, and shows it once it does", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let failNext = true;
    const { state, readingState } = harness({
      chapter: () =>
        failNext
          ? ((failNext = false), Promise.reject(new Error("offline")))
          : Promise.resolve(
              chapterResponse(commentary("tyndale", "Tyndale"), {
                notes: [[1, "Back online."]],
              })
            ),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();
    expect(text(container)).toContain("Could not load this commentary.");

    click(button(container, "Retry"));
    await settle();

    expect(text(container)).toContain("Back online.");
  });

  it("credits the commentary, linking only to web addresses", async () => {
    const { state, readingState } = harness({
      chapter: () =>
        Promise.resolve(
          chapterResponse(
            commentary("tyndale", "Tyndale Open Study Notes", {
              website: "https://tyndale.example/",
              licenseUrl: "javascript:alert(1)",
            }),
            { notes: [[1, "Note."]] }
          )
        ),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    const credit = container.querySelector(".sb-commentary-credit");
    expect(credit?.textContent).toContain("Tyndale Open Study Notes");
    expect(
      [...(credit?.querySelectorAll("a") ?? [])].map((a) => [
        a.textContent,
        a.getAttribute("href"),
      ])
    ).toEqual([["Website", "https://tyndale.example/"]]);
  });

  describe("choosing a commentary", () => {
    it("lists commentaries by language, the reader's first, marking the current one", async () => {
      const { state, readingState } = harness({ language: "nld" });
      state.open(readingState);

      const container = mountPane(state);
      await settle();
      click(container.querySelector(".sb-commentary-source"));

      expect(
        [...container.querySelectorAll(".sb-commentary-section-title")].map(
          text
        )
      ).toEqual(["Nederlands", "English"]);
      expect(options(container)).toEqual([
        "Kanttekeningen Statenvertaling",
        "Adam Clarke's Commentary",
        "Tyndale Open Study Notes",
      ]);
      expect(
        text(
          container
            .querySelector('[aria-current="true"]')
            ?.querySelector(".sb-commentary-option-name") ?? null
        )
      ).toBe("Kanttekeningen Statenvertaling");
    });

    it("switches commentary and goes back to the notes", async () => {
      const { state, readingState, getCommentaryBookChapter } = harness();
      state.open(readingState);

      const container = mountPane(state);
      await settle();
      click(container.querySelector(".sb-commentary-source"));
      click(
        [...container.querySelectorAll(".sb-commentary-option")].find(
          (option) => option.textContent?.includes("Adam Clarke")
        )
      );
      await settle();

      expect(getCommentaryBookChapter).toHaveBeenLastCalledWith(
        "adam-clarke",
        "JHN",
        3
      );
      expect(text(container.querySelector("header"))).toBe("Commentary John 3");
      expect(text(container.querySelector(".sb-commentary-source"))).toContain(
        "Adam Clarke's Commentary"
      );
      expect(text(container)).toContain("adam-clarke on JHN 3:1");
    });

    it("goes back without changing anything", async () => {
      const { state, readingState } = harness();
      state.open(readingState);

      const container = mountPane(state);
      await settle();
      click(container.querySelector(".sb-commentary-source"));
      click(button(container, "Back"));

      expect(text(container.querySelector(".sb-commentary-source"))).toContain(
        "Tyndale Open Study Notes"
      );
    });

    it("narrows the list as you search, and says when nothing matches", async () => {
      const { state, readingState } = harness();
      state.open(readingState);

      const container = mountPane(state);
      await settle();
      click(container.querySelector(".sb-commentary-source"));

      const search = container.querySelector("input")!;
      const type = (value: string) =>
        act(() => {
          search.value = value;
          search.dispatchEvent(new Event("input", { bubbles: true }));
        });

      type("dutch");
      expect(options(container)).toEqual(["Kanttekeningen Statenvertaling"]);

      type("nothing like this");
      expect(options(container)).toEqual([]);
      expect(text(container)).toContain("No commentaries match your search.");
    });

    it("offers a retry when the list can't load", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { state, readingState } = harness({
        savedId: "tyndale",
        commentaries: () => Promise.reject(new Error("offline")),
      });
      state.open(readingState);

      const container = mountPane(state);
      await settle();
      click(container.querySelector(".sb-commentary-source"));

      expect(text(container)).toContain(
        "Could not load the list of commentaries."
      );
      expect(button(container, "Retry")).toBeTruthy();
    });
  });

  it("offers a retry when nothing can be shown because the list failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { state, readingState } = harness({
      commentaries: () => Promise.reject(new Error("offline")),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();

    expect(text(container)).toContain(
      "Could not load the list of commentaries."
    );
    expect(container.querySelector(".sb-commentary-source")).toBeNull();
  });

  it("shows one group, without other languages, when every commentary shares one", async () => {
    const { state, readingState } = harness({
      commentaries: () =>
        Promise.resolve(catalog().filter((entry) => entry.language === "eng")),
    });
    state.open(readingState);

    const container = mountPane(state);
    await settle();
    click(container.querySelector(".sb-commentary-source"));

    expect(
      [...container.querySelectorAll(".sb-commentary-section-title")].map(text)
    ).toEqual(["English"]);
  });
});
