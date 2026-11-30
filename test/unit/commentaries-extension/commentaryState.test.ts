import {
  COMMENTARY_ID_KEY,
  chapterNotes,
  commentaryCoverage,
  defaultCommentaryId,
  formatNoteReference,
  groupCommentaries,
  tidyNote,
  noteForVerse,
  noteParagraphs,
} from "@packages/commentaries-extension/ext_Commentaries/commentaryState";
import {
  catalog,
  chapterResponse,
  commentary,
  createHarness,
  flush,
  notFound,
  selectedVerse,
} from "./commentaryTestHarness";

type Harness = ReturnType<typeof createHarness>;

describe("commentaryState", () => {
  const harnesses: Harness[] = [];
  const harness = (options?: Parameters<typeof createHarness>[0]) => {
    const created = createHarness(options);
    harnesses.push(created);
    return created;
  };

  afterEach(() => {
    for (const created of harnesses.splice(0)) {
      created.state.dispose();
    }
    vi.restoreAllMocks();
  });

  describe("defaultCommentaryId", () => {
    it("prefers Tyndale for English over the more complete older commentaries", () => {
      expect(defaultCommentaryId(catalog(), "eng")).toBe("tyndale");
    });

    it("picks a commentary in the language being read", () => {
      expect(defaultCommentaryId(catalog(), "nld")).toBe("dutkant");
    });

    it("falls back to English when nothing is in the reader's language", () => {
      expect(defaultCommentaryId(catalog(), "spa")).toBe("tyndale");
    });

    it("picks the most complete one when the language has no preferred pick", () => {
      const german = [
        commentary("mak", "Ansorg", {
          language: "deu",
          totalNumberOfChapters: 240,
        }),
        commentary("rieger", "Rieger", {
          language: "deu",
          totalNumberOfChapters: 324,
        }),
      ];
      expect(defaultCommentaryId(german, "deu")).toBe("rieger");
    });

    it("returns null for an empty catalog", () => {
      expect(defaultCommentaryId([], "eng")).toBeNull();
    });
  });

  describe("noteForVerse", () => {
    // Matthew Henry's John 3: one note per passage, not per verse.
    const passageNotes = chapterNotes(
      chapterResponse(commentary("matthew-henry", "Matthew Henry"), {
        notes: [
          [1, "Nicodemus comes by night."],
          [22, "John's testimony."],
        ],
      })
    );

    it("finds the passage note covering a verse with no note of its own", () => {
      expect(noteForVerse(passageNotes, 16)).toBe(1);
      expect(noteForVerse(passageNotes, 30)).toBe(22);
    });

    it("matches a verse's own note exactly", () => {
      expect(noteForVerse(passageNotes, 22)).toBe(22);
    });

    it("finds nothing for a verse before the first note", () => {
      const notes = chapterNotes(
        chapterResponse(commentary("x", "X"), { notes: [[5, "Later."]] })
      );
      expect(noteForVerse(notes, 2)).toBeNull();
    });
  });

  describe("tidyNote", () => {
    it("moves a note's own leading range into its reference", () => {
      expect(tidyNote(["3:16-21 Because there are no quotes."], 3, 16)).toEqual(
        { endVerse: 21, paragraphs: ["Because there are no quotes."] }
      );
      expect(formatNoteReference(3, { verse: 16, endVerse: 21 })).toBe(
        "3:16–21"
      );
    });

    it("drops a leading single-verse reference without inventing a range", () => {
      expect(tidyNote(["3:18 As light penetrates."], 3, 18)).toEqual({
        endVerse: null,
        paragraphs: ["As light penetrates."],
      });
    });

    it("splits notes run together after a sentence, and '•' points", () => {
      expect(
        tidyNote(
          ["Speech ends here.3:16 God loved the world. • The Son came."],
          3,
          16
        ).paragraphs
      ).toEqual([
        "Speech ends here.",
        "3:16 God loved the world.",
        "The Son came.",
      ]);
    });

    it("leaves references to other places, and other chapters, alone", () => {
      const text =
        "Compare (3:17) and Joh 3:2. See 4:2, and the end.4:5 is later.";
      expect(tidyNote([text], 3, 1)).toEqual({
        endVerse: null,
        paragraphs: [text],
      });
    });

    it("keeps a leading reference that belongs to a different verse", () => {
      expect(tidyNote(["3:14 The serpent."], 3, 16).paragraphs).toEqual([
        "3:14 The serpent.",
      ]);
    });
  });

  describe("commentaryCoverage", () => {
    it("names whole Testaments and counts anything else", () => {
      expect(commentaryCoverage({ numberOfBooks: 66 })).toEqual({
        kind: "bible",
      });
      expect(commentaryCoverage({ numberOfBooks: 27 })).toEqual({
        kind: "new-testament",
      });
      expect(commentaryCoverage({ numberOfBooks: 39 })).toEqual({
        kind: "old-testament",
      });
      expect(commentaryCoverage({ numberOfBooks: 65 })).toEqual({
        kind: "books",
        count: 65,
      });
    });
  });

  describe("groupCommentaries", () => {
    it("puts the reader's language first and sorts each group by name", () => {
      const groups = groupCommentaries(catalog(), "nld");
      expect(groups.map((group) => group.label)).toEqual([
        "Nederlands",
        "English",
      ]);
      expect(groups[1]!.commentaries.map((entry) => entry.id)).toEqual([
        "adam-clarke",
        "tyndale",
      ]);
    });

    it("searches names and languages, ignoring case", () => {
      expect(
        groupCommentaries(catalog(), "eng", "TYNDALE").flatMap((group) =>
          group.commentaries.map((entry) => entry.id)
        )
      ).toEqual(["tyndale"]);
      expect(
        groupCommentaries(catalog(), "eng", "dutch").map((group) => group.label)
      ).toEqual(["Nederlands"]);
      expect(groupCommentaries(catalog(), "eng", "zzz")).toEqual([]);
    });
  });

  describe("noteParagraphs", () => {
    it("keeps the paragraphs a note was written in and drops blank lines", () => {
      expect(
        noteParagraphs(["First point.\n\n  Second point.  \nThird."])
      ).toEqual(["First point.", "Second point.", "Third."]);
    });

    it("reads formatted text, headings and line breaks", () => {
      expect(
        noteParagraphs([
          "Opening ",
          { text: "words" },
          { lineBreak: true },
          { heading: "A heading" },
          "Closing.",
          { noteId: 1 },
        ])
      ).toEqual(["Opening words", "A heading", "Closing."]);
    });
  });

  it("does nothing until opened", async () => {
    const { getCommentaries, getCommentaryBookChapter } = harness();
    await flush();

    expect(getCommentaries).not.toHaveBeenCalled();
    expect(getCommentaryBookChapter).not.toHaveBeenCalled();
  });

  it("loads the reader's chapter from the default commentary when opened", async () => {
    const { state, readingState, getCommentaryBookChapter } = harness();

    state.open(readingState);
    expect(state.chapter.value).toBeNull();
    await flush();

    expect(state.commentaryId.value).toBe("tyndale");
    expect(getCommentaryBookChapter).toHaveBeenCalledWith("tyndale", "JHN", 3);
    expect(state.chapter.value?.status).toBe("loaded");
  });

  it("starts on the saved commentary without waiting for the list", async () => {
    let resolveList: (list: ReturnType<typeof catalog>) => void = () => {};
    const { state, readingState, getCommentaryBookChapter } = harness({
      savedId: "adam-clarke",
      commentaries: () => new Promise((resolve) => (resolveList = resolve)),
    });

    state.open(readingState);
    await flush();

    expect(getCommentaryBookChapter).toHaveBeenCalledWith(
      "adam-clarke",
      "JHN",
      3
    );
    resolveList(catalog());
    await flush();
    expect(state.commentaryId.value).toBe("adam-clarke");
  });

  it("falls back to the default when the saved commentary is no longer offered", async () => {
    const { state, readingState } = harness({ savedId: "withdrawn" });

    state.open(readingState);
    await flush();

    expect(state.commentaryId.value).toBe("tyndale");
    expect(state.chapter.value?.status).toBe("loaded");
  });

  it("remembers a chosen commentary and loads it", async () => {
    const { state, login, readingState, getCommentaryBookChapter } = harness();
    state.open(readingState);
    await flush();

    state.selectCommentary("adam-clarke");
    await flush();

    expect(login.localConfig.value[COMMENTARY_ID_KEY]).toBe("adam-clarke");
    expect(getCommentaryBookChapter).toHaveBeenLastCalledWith(
      "adam-clarke",
      "JHN",
      3
    );
    expect(state.chapter.value?.status).toBe("loaded");
  });

  it("says a chapter is missing, rather than failed, when the commentary doesn't cover it", async () => {
    const { state, readingState } = harness({
      chapter: () => Promise.reject(notFound()),
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    state.open(readingState);
    await flush();

    expect(state.chapter.value).toEqual({ status: "missing" });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("retries a chapter that failed to load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let failNext = true;
    const { state, readingState } = harness({
      chapter: (id, bookId, chapterNumber) =>
        failNext
          ? ((failNext = false), Promise.reject(new Error("offline")))
          : Promise.resolve(
              chapterResponse(commentary(id, id), {
                bookId,
                chapterNumber,
                notes: [[1, "Back online."]],
              })
            ),
    });

    state.open(readingState);
    await flush();
    expect(state.chapter.value).toEqual({ status: "error" });

    state.retry();
    await flush();
    expect(state.chapter.value?.status).toBe("loaded");
  });

  it("retries the list of commentaries when it failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let failNext = true;
    const { state, readingState, getCommentaries } = harness({
      commentaries: () =>
        failNext
          ? ((failNext = false), Promise.reject(new Error("offline")))
          : Promise.resolve(catalog()),
    });

    state.open(readingState);
    await flush();
    expect(state.commentaries.value).toEqual({ status: "error" });
    expect(state.commentaryId.value).toBeNull();

    state.retry();
    await flush();
    expect(getCommentaries).toHaveBeenCalledTimes(2);
    expect(state.commentaryId.value).toBe("tyndale");
    expect(state.chapter.value?.status).toBe("loaded");
  });

  it("follows the reader to the next chapter", async () => {
    const { state, reader, readingState, getCommentaryBookChapter } = harness();
    state.open(readingState);
    await flush();

    reader.chapterNumber.value = 4;
    await flush();

    expect(state.location.value).toEqual({ bookId: "JHN", chapterNumber: 4 });
    expect(getCommentaryBookChapter).toHaveBeenLastCalledWith(
      "tyndale",
      "JHN",
      4
    );
  });

  it("stops following the reader once closed", async () => {
    const { state, reader, readingState, getCommentaryBookChapter } = harness();
    state.open(readingState);
    await flush();

    state.reset();
    reader.chapterNumber.value = 4;
    await flush();

    expect(getCommentaryBookChapter).toHaveBeenCalledTimes(1);
  });

  it("opened on a selected verse, points at the note covering it", async () => {
    const { state, reader, readingState } = harness({
      chapter: () =>
        Promise.resolve(
          chapterResponse(commentary("tyndale", "Tyndale"), {
            notes: [
              [1, "Nicodemus."],
              [14, "The serpent."],
              [22, "Judea."],
            ],
          })
        ),
    });
    reader.selectedVerses.value = [
      selectedVerse("JHN", 3, 17),
      selectedVerse("JHN", 3, 16),
    ];

    state.open(readingState);
    await flush();

    expect(state.targetNoteVerse.value).toBe(14);
  });

  it("opens on the selected verse's chapter when the reader is on another", async () => {
    const { state, reader, readingState, getCommentaryBookChapter } = harness();
    reader.selectedVerses.value = [selectedVerse("JHN", 4, 7)];

    state.open(readingState);
    await flush();

    expect(state.location.value).toEqual({ bookId: "JHN", chapterNumber: 4 });
    expect(getCommentaryBookChapter).toHaveBeenCalledWith("tyndale", "JHN", 4);
  });

  it("drops the selected verse once the reader moves on", async () => {
    const { state, reader, readingState } = harness();
    reader.selectedVerses.value = [selectedVerse("JHN", 3, 16)];
    state.open(readingState);
    await flush();

    reader.chapterNumber.value = 4;
    await flush();
    reader.chapterNumber.value = 3;
    await flush();

    expect(state.target.value).toBeNull();
    expect(state.targetNoteVerse.value).toBeNull();
  });

  it("comes back to the notes after a choice, a re-open or a close", async () => {
    const { state, readingState } = harness();
    state.open(readingState);
    await flush();

    state.view.value = "picker";
    state.selectCommentary("adam-clarke");
    expect(state.view.value).toBe("notes");

    state.view.value = "picker";
    state.open(readingState);
    expect(state.view.value).toBe("notes");

    state.view.value = "picker";
    state.reset();
    expect(state.view.value).toBe("notes");
  });

  it("re-opening without a selection goes back to the reader's chapter", async () => {
    const { state, reader, readingState } = harness();
    reader.selectedVerses.value = [selectedVerse("JHN", 4, 7)];
    state.open(readingState);
    await flush();

    reader.selectedVerses.value = [];
    state.open(readingState);

    expect(state.location.value).toEqual({ bookId: "JHN", chapterNumber: 3 });
  });
});
