import type { CrossReference } from "@packages/references-extension/references/manager/interfaces";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../seed-bible/testUtils/mockI18n");
  return mockI18nManager();
});

const { ReferenceBody } =
  await import("@packages/references-extension/references/manager/referenceText");
const { loadReferencePassage } =
  await import("@packages/references-extension/references/manager/utils");
const { createFakeState, ref, renderInto } =
  await import("./referencesTestState");

type Chapters = NonNullable<
  NonNullable<Parameters<typeof createFakeState>[0]>["chapters"]
>;

/** Loads a reference from a one-chapter Bible and shows its text. */
async function renderPassage(
  reference: Partial<CrossReference>,
  content: Chapters[string],
  options: { showRedLettering?: boolean } = {}
) {
  const { state } = createFakeState({
    ...options,
    chapters: { "PSA.1": content },
  });
  const { verses } = await loadReferencePassage({
    reference: ref({ book: "PSA", chapter: 1, ...reference }),
    dataManager: state.bibleData,
    translationId: "BSB",
  });
  const container = renderInto(
    <ReferenceBody
      text={{ status: "ready", verses }}
      settings={state.settings.settings}
    />
  );
  return container.querySelector<HTMLElement>(".sb-references-text")!;
}

/** Each line of poetry shown, with how far it's indented. */
function poemLines(passage: HTMLElement) {
  return [
    ...passage.querySelectorAll<HTMLElement>(".sb-references-poem-line"),
  ].map((line) => [
    Number(line.style.getPropertyValue("--sb-references-poem-level")),
    line.textContent,
  ]);
}

describe("a reference's text", () => {
  it("puts each line of a poem on its own indented line", async () => {
    const passage = await renderPassage({ verse: 1 }, [
      {
        type: "verse",
        number: 1,
        content: [
          { text: "Blessed is the man", poem: 1 },
          { text: "who does not walk in the counsel of the wicked,", poem: 2 },
          { lineBreak: true },
          { text: "or sit in the seat of mockers.", poem: 2 },
          { noteId: 3 },
        ],
      },
    ]);

    expect(poemLines(passage)).toEqual([
      [0, "Blessed is the man"],
      [1, "who does not walk in the counsel of the wicked,"],
      [1, "or sit in the seat of mockers."],
    ]);
  });

  it("starts a poem at the same edge as prose when all its lines share an indent", async () => {
    const passage = await renderPassage({ verse: 6 }, [
      {
        type: "verse",
        number: 6,
        content: [
          { text: "The words of Jehovah are pure words;", poem: 1 },
          { lineBreak: true },
          { text: "As silver tried in a furnace on the earth,", poem: 1 },
        ],
      },
    ]);

    expect(poemLines(passage)).toEqual([
      [0, "The words of Jehovah are pure words;"],
      [0, "As silver tried in a furnace on the earth,"],
    ]);
  });

  it("shows a poem quoted in prose after the prose that leads into it", async () => {
    const passage = await renderPassage({ verse: 5 }, [
      {
        type: "verse",
        number: 5,
        content: [
          "For to which of the angels did God ever say:",
          { lineBreak: true },
          { text: "“You are My Son;", poem: 1 },
          { text: "today I have become Your Father”", poem: 2 },
          { noteId: 2 },
          { text: "?", poem: 2 },
          { lineBreak: true },
          "Or again:",
        ],
      },
    ]);

    expect(poemLines(passage)).toEqual([
      [1, "“You are My Son;"],
      [2, "today I have become Your Father”?"],
    ]);
    expect(passage.textContent).toMatch(/^For to which .*Or again:$/);
  });

  it("starts a new line where prose has a line break", async () => {
    const passage = await renderPassage({ verse: 13 }, [
      {
        type: "verse",
        number: 13,
        content: [
          "“What is this you have done?”",
          { lineBreak: true },
          "“The serpent deceived me,” she replied.",
        ],
      },
    ]);

    expect(passage.innerHTML).toBe(
      "“What is this you have done?”<br>“The serpent deceived me,” she replied."
    );
  });

  it("numbers each verse of a range at the start of its first line", async () => {
    const passage = await renderPassage({ verse: 1, endVerse: 2 }, [
      {
        type: "verse",
        number: 1,
        content: [
          { text: "Blessed is the man", poem: 1 },
          { text: "who does not walk", poem: 2 },
        ],
      },
      {
        type: "verse",
        number: 2,
        content: [{ text: "But his delight is in the Law", poem: 1 }],
      },
    ]);

    expect(poemLines(passage)).toEqual([
      [0, "1Blessed is the man"],
      [1, "who does not walk"],
      [0, "2But his delight is in the Law"],
    ]);
  });

  it("keeps the breaks between the verses it quotes, and only those", async () => {
    const passage = await renderPassage({ verse: 2, endVerse: 4 }, [
      { type: "verse", number: 1, content: ["One."] },
      { type: "line_break" },
      { type: "verse", number: 2, content: ["Two."] },
      { type: "verse", number: 3, content: ["Three."] },
      { type: "heading", content: ["A heading"] },
      { type: "line_break" },
      { type: "verse", number: 4, content: ["Four."] },
      { type: "line_break" },
      { type: "verse", number: 5, content: ["Five."] },
    ]);

    const breaks = passage.querySelectorAll(".sb-references-paragraph-break");
    expect(breaks).toHaveLength(1);
    expect(breaks[0]!.nextSibling?.textContent).toBe("4");
    expect(passage.textContent).toBe("2Two. 3Three. 4Four.");
  });

  describe("with Jesus' words in it", () => {
    const beatitude = [
      {
        type: "verse",
        number: 3,
        content: [
          { text: "“Blessed", wordsOfJesus: true, poem: 1 },
          { text: "are the poor in spirit,", poem: 1 },
          { text: "for theirs is the kingdom.", wordsOfJesus: true, poem: 2 },
        ],
      },
    ];

    const redText = (passage: HTMLElement) =>
      [...passage.querySelectorAll(".sb-words-of-jesus")].map(
        (run) => run.textContent
      );

    it("marks them in red, spaced from the words around them", async () => {
      const passage = await renderPassage({ verse: 3 }, beatitude);

      expect(redText(passage)).toEqual([
        "“Blessed",
        "for theirs is the kingdom.",
      ]);
      expect(poemLines(passage)).toEqual([
        [0, "“Blessed are the poor in spirit,"],
        [1, "for theirs is the kingdom."],
      ]);
    });

    it("leaves them plain when the reader has red lettering off", async () => {
      const passage = await renderPassage({ verse: 3 }, beatitude, {
        showRedLettering: false,
      });

      expect(redText(passage)).toEqual([]);
      expect(passage.textContent).toContain("“Blessed are the poor");
    });
  });

  it("adds no spaces to a script that doesn't use them", async () => {
    const passage = await renderPassage({ verse: 1 }, [
      {
        type: "verse",
        number: 1,
        content: ["起初，", { text: "神创造", wordsOfJesus: true }, "天地。"],
      },
    ]);

    expect(passage.textContent).toBe("起初，神创造天地。");
  });

  describe("when a verse has something ahead of its first words", () => {
    const poem = [
      { text: "Mais qui trouve son plaisir", poem: 1 },
      { text: "Et qui la médite", poem: 2 },
    ];

    it.each([
      ["a line break", { lineBreak: true }],
      ["a footnote", { noteId: 4 }],
      ["a heading", { heading: "Les deux voies" }],
    ])("starts a poem at the top edge after %s", async (_name, first) => {
      const passage = await renderPassage({ verse: 2 }, [
        { type: "verse", number: 2, content: [first, ...poem] },
      ]);

      expect(passage.querySelector("br")).toBeNull();
      expect(poemLines(passage)).toEqual([
        [0, "Mais qui trouve son plaisir"],
        [1, "Et qui la médite"],
      ]);
    });

    it("keeps the verse number on the line with the words", async () => {
      const passage = await renderPassage({ verse: 1, endVerse: 2 }, [
        {
          type: "verse",
          number: 1,
          content: [{ lineBreak: true }, { text: "Heureux l’homme", poem: 1 }],
        },
        { type: "verse", number: 2, content: [{ lineBreak: true }, ...poem] },
      ]);

      expect(poemLines(passage)).toEqual([
        [0, "1Heureux l’homme"],
        [0, "2Mais qui trouve son plaisir"],
        [1, "Et qui la médite"],
      ]);
    });
  });

  it("keeps a poem at the edge when a heading interrupts it", async () => {
    const passage = await renderPassage({ verse: 9 }, [
      {
        type: "verse",
        number: 9,
        content: [
          { text: "and your mouth like the finest wine.", poem: 1 },
          { heading: "The Bride" },
          { text: "May it flow smoothly to my beloved,", poem: 1 },
        ],
      },
    ]);

    expect(poemLines(passage).map(([level]) => level)).toEqual([0, 0]);
  });

  it("starts the next verse on a new line after prose that ends in a break", async () => {
    const passage = await renderPassage({ verse: 1, endVerse: 2 }, [
      { type: "verse", number: 1, content: ["One.", { lineBreak: true }] },
      { type: "verse", number: 2, content: ["Two."] },
    ]);

    expect(passage.querySelectorAll("br")).toHaveLength(1);
    expect(passage.querySelector("br")!.previousSibling?.textContent).toBe(
      "One."
    );
  });

  describe("room for hanging verse numbers", () => {
    const poemVerse = (number: number) => ({
      type: "verse",
      number,
      content: [{ text: `Line ${number}`, poem: 1 }],
    });
    const makesRoom = (passage: HTMLElement) =>
      passage.classList.contains("sb-references-text--numbered-poem");

    it("is made for several verses that are all poetry", async () => {
      expect(
        makesRoom(
          await renderPassage({ verse: 1, endVerse: 2 }, [
            poemVerse(1),
            poemVerse(2),
          ])
        )
      ).toBe(true);
    });

    it("isn't made for one verse, which has no number", async () => {
      expect(makesRoom(await renderPassage({ verse: 1 }, [poemVerse(1)]))).toBe(
        false
      );
    });

    it("isn't made when prose sets the edge, and the poem stays indented", async () => {
      const passage = await renderPassage({ verse: 1, endVerse: 2 }, [
        { type: "verse", number: 1, content: ["Jesus said:"] },
        poemVerse(2),
      ]);

      expect(makesRoom(passage)).toBe(false);
      expect(poemLines(passage)).toEqual([[1, "2Line 2"]]);
    });
  });

  describe("spacing where the pieces of a verse join", () => {
    const red = (text: string) => ({ text, wordsOfJesus: true });

    it.each([
      [
        "leaves a translation's own spaces before punctuation",
        ["Dieu dit : « Que la lumière soit ! »", "Et la lumière fut."],
        "Dieu dit : « Que la lumière soit ! » Et la lumière fut.",
      ],
      [
        "adds none after an opening quote",
        ["Jesus said,", red("“"), "It is not the healthy"],
        "Jesus said, “It is not the healthy",
      ],
      [
        "adds one after a closing quote",
        [red("“Let there be light,”"), "and there was light."],
        "“Let there be light,” and there was light.",
      ],
      [
        "adds none before closing punctuation",
        ["as far as the Salt Sea", { noteId: 1 }, ").”"],
        "as far as the Salt Sea).”",
      ],
      [
        "tells a German closing quote from an English opening one",
        ["Ihr Plan ist „ausgedacht!“", "Und eines jeden"],
        "Ihr Plan ist „ausgedacht!“ Und eines jeden",
      ],
      [
        "tells a Swedish opening quote from an English closing one",
        ["Då sade mannen:", "”Äntligen!"],
        "Då sade mannen: ”Äntligen!",
      ],
      [
        "keeps a tight dash tight",
        [red("to forgive sins”"), "—he said to the paralytic"],
        "to forgive sins”—he said to the paralytic",
      ],
      [
        "keeps a spaced dash spaced",
        ["They return to the ground —", "because out of it"],
        "They return to the ground — because out of it",
      ],
    ])("%s", async (_name, content, expected) => {
      const passage = await renderPassage({ verse: 1 }, [
        { type: "verse", number: 1, content },
      ]);

      expect(passage.textContent).toBe(expected);
    });
  });
});
