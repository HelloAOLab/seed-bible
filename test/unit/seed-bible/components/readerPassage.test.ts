import { realReaderChapters } from "./fixtures/realReaderChapters";
import { describe, expect, it } from "vitest";
import { readerPassage } from "@packages/seed-bible/seed-bible/components/BibleReader/readerPassage";
import { bsbBooks, makeChapter } from "../managers/testUtils/mockBibleApiData";

function chapterFixture() {
  const chapter = makeChapter(bsbBooks, "GEN", 1, [
    { type: "heading", content: ["Beginning", "and creation"] },
    { type: "hebrew_subtitle", content: ["A song", { noteId: 7 }] },
    {
      type: "verse",
      number: 1,
      content: ["A😀", { noteId: 7 }, { text: "é Z", wordsOfJesus: true }],
    },
    { type: "line_break" },
    {
      type: "verse",
      number: 2,
      content: [
        "Before",
        { text: "Poetry", poem: 2 },
        { lineBreak: true },
        { noteId: 7 },
        { text: "Second", poem: 1 },
        "After",
      ],
    },
  ]);
  chapter.chapter.footnotes = [{ noteId: 7, caller: "+", text: "Note text" }];
  return chapter;
}

describe("reader passage compatibility", () => {
  it.each(Object.entries(realReaderChapters))(
    "preserves every source verse in real %s chapter data",
    (_name, source) => {
      const chapter = structuredClone(source);
      const result = readerPassage(chapter);
      expect(result.kind).toBe("passage");
      if (result.kind !== "passage") throw new Error(result.reason);
      for (const verse of chapter.chapter.content) {
        if (verse.type !== "verse") continue;
        const original = verse.content
          .map((part) =>
            typeof part === "string" ? part : "text" in part ? part.text : ""
          )
          .join("");
        const actual = result.value.segments
          .get(verse.number)!
          .flatMap((segment) =>
            segment.type === "inline"
              ? segment.parts
              : segment.lines.flatMap((line) => line.parts)
          )
          .map((part) =>
            typeof part === "string" ? part : "text" in part ? part.text : ""
          )
          .join("");
        expect(actual).toBe(original);
      }
      expect(result.value.passage.translation?.direction).toBe(
        chapter.translation.textDirection
      );
    }
  );

  it("converts a loaded chapter once and preserves source data and verse order", () => {
    const chapter = chapterFixture();
    const source = structuredClone(chapter);
    const result = readerPassage(chapter);
    expect(result.kind).toBe("passage");
    if (result.kind !== "passage") throw new Error(result.reason);
    expect(readerPassage(chapter)).toBe(result);
    expect(chapter).toEqual(source);
    expect([...result.value.segments.keys()]).toEqual([1, 2]);
    expect(result.value.passage.blocks.map((block) => block.kind)).toEqual([
      "heading",
      "heading",
      "para",
      "lineBreak",
      "para",
      "poetry",
      "poetry",
      "para",
    ]);
    expect(
      result.value.segments.get(2)?.map((segment) => segment.type)
    ).toEqual(["inline", "poetry", "poetry", "inline"]);
    const firstPoem = result.value.segments.get(2)?.[1];
    expect(firstPoem).toEqual({
      type: "poetry",
      lines: [{ indentLevel: 2, parts: [{ text: "Poetry" }, { noteId: 7 }] }],
    });
  });

  it("keeps literal note spacing and round-trips every UTF-16 source offset", () => {
    const chapter = chapterFixture();
    const result = readerPassage(chapter);
    if (result.kind !== "passage") throw new Error(result.reason);
    for (const verse of chapter.chapter.content) {
      if (verse.type !== "verse") continue;
      const source = verse.content
        .map((part) =>
          typeof part === "string" ? part : "text" in part ? part.text : ""
        )
        .join("");
      const converted = result.value.segments
        .get(verse.number)!
        .flatMap((segment) =>
          segment.type === "inline"
            ? segment.parts
            : segment.lines.flatMap((line) => line.parts)
        )
        .map((part) =>
          typeof part === "string" ? part : "text" in part ? part.text : ""
        )
        .join("");
      expect(converted).toBe(source);
      for (let start = 0; start <= source.length; start++) {
        for (let end = start; end <= source.length; end++)
          expect(converted.slice(start, end)).toBe(source.slice(start, end));
      }
    }
  });

  it.each(["ltr", "rtl"] as const)(
    "preserves %s translation metadata",
    (textDirection) => {
      const chapter = chapterFixture();
      chapter.translation = { ...chapter.translation, textDirection };
      const result = readerPassage(chapter);
      if (result.kind !== "passage") throw new Error(result.reason);
      expect(result.value.passage.translation?.direction).toBe(textDirection);
      expect(result.value.passage.metadata?.translation).toEqual(
        chapter.translation
      );
    }
  );

  it("uses a bounded fallback for inline headings, unknown fields and joined poetry fragments", () => {
    for (const content of [
      ["Text", { heading: "Inline heading" }, "Continuation"],
      [Object.assign({ text: "Retained" }, { providerField: "extra" })],
      [
        { text: "First", poem: 1 },
        { text: " second", poem: 1 },
      ],
    ]) {
      const chapter = makeChapter(bsbBooks, "GEN", 1, [
        { type: "verse", number: 1, content },
      ]);
      expect(readerPassage(chapter)).toMatchObject({
        kind: "fallback",
        reason: expect.any(String),
      });
    }
  });

  it("rejects malformed and unknown structures rather than silently omitting content", () => {
    const unknown = makeChapter(bsbBooks, "GEN", 1);
    Object.assign(unknown.chapter.content[0]!, {
      type: "table",
      content: ["Do not lose this"],
    });
    expect(readerPassage(unknown).kind).toBe("error");
    const malformed = makeChapter(bsbBooks, "GEN", 1);
    Object.assign(malformed.chapter.content[0]!, { content: [null] });
    expect(readerPassage(malformed).kind).toBe("error");
    const missingNote = makeChapter(bsbBooks, "GEN", 1, [
      { type: "verse", number: 1, content: ["Text", { noteId: 42 }] },
    ]);
    expect(readerPassage(missingNote).kind).toBe("error");
  });

  it("retains the complete source chapter when core rejects duplicate verse starts", () => {
    const chapter = makeChapter(bsbBooks, "GEN", 1, [
      { type: "verse", number: 1, content: ["First part"] },
      { type: "verse", number: 1, content: ["Second part"] },
    ]);
    const source = structuredClone(chapter);
    expect(readerPassage(chapter).kind).toBe("fallback");
    expect(chapter).toEqual(source);
  });

  it.each(["book", "translation"] as const)(
    "reports a chapter error for an empty %s identity instead of admitting fallback",
    (field) => {
      const chapter = chapterFixture();
      chapter[field].id = "";
      expect(readerPassage(chapter).kind).toBe("error");
    }
  );

  it("rejects malformed and missing content before verse offsets are read", () => {
    for (const content of [[null], [{ text: 42 }], new Array<unknown>(1)]) {
      const chapter = makeChapter(bsbBooks, "GEN", 1, [
        { type: "verse", number: 1, content: ["Text"] },
      ]);
      Object.assign(chapter.chapter.content[0]!, { content });
      expect(readerPassage(chapter).kind).toBe("error");
    }
    const chapter = chapterFixture();
    chapter.chapter.content.length += 1;
    expect(readerPassage(chapter).kind).toBe("error");
  });

  it("rejects malformed footnote records instead of admitting unsafe fallback", () => {
    for (const footnotes of [
      [null],
      [undefined],
      new Array<unknown>(1),
      [{ noteId: 7, text: 42, caller: "+" }],
      [{ noteId: 7, text: "Note", caller: 42 }],
      [{ noteId: 7, text: "Note", caller: "+" }, null],
    ]) {
      const chapter = chapterFixture();
      Object.assign(chapter.chapter, { footnotes });
      expect(readerPassage(chapter).kind).toBe("error");
    }
  });

  it("rejects ambiguous inline content instead of losing one of its variants", () => {
    for (const part of [
      { text: "Retain me", lineBreak: true },
      { heading: "Retain me", lineBreak: true },
      { text: "Retain me", heading: "Another content variant" },
      { text: "Retain me", noteId: 7 },
      { heading: "Retain me", noteId: 7 },
      { lineBreak: true, noteId: 7 },
    ]) {
      const chapter = makeChapter(bsbBooks, "GEN", 1, [
        {
          type: "verse",
          number: 1,
          content: [{ text: "First", poem: 1 }, part],
        },
      ]);
      chapter.chapter.footnotes = [{ noteId: 7, text: "Note", caller: "+" }];
      expect(readerPassage(chapter).kind).toBe("error");
    }
  });
});
