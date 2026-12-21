import { findExplicitReferences } from "@packages/seed-bible/seed-bible/managers/customContent/explicitReferences";
import { findChapterPhraseReferences } from "@packages/seed-bible/seed-bible/managers/customContent/chapterPhrases";
import {
  mapPlaylistVideos,
  parsePlaylistId,
} from "@packages/seed-bible/seed-bible/managers/customContent/youtubePlaylist";
import type { PlaylistVideo } from "@packages/seed-bible/seed-bible/managers/customContent/importApi";

const explicit = { source: "explicit", confidence: 1 } as const;

describe("parsePlaylistId", () => {
  it("reads the playlist from the links people share", () => {
    const id = "PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp";
    for (const link of [
      `https://youtube.com/playlist?list=${id}&si=mdZ7gl8f4cJba25y`,
      `https://www.youtube.com/playlist?list=${id}`,
      `youtube.com/playlist?list=${id}`,
      `https://www.youtube.com/watch?v=abc123&list=${id}&index=2`,
      `https://m.youtube.com/playlist?list=${id}`,
      `https://youtu.be/abc123?list=${id}`,
      `  ${id}  `,
    ]) {
      expect(parsePlaylistId(link)).toBe(id);
    }
  });

  it("turns away a video without a playlist, other sites and junk", () => {
    for (const link of [
      "https://www.youtube.com/watch?v=abc123",
      "https://example.org/playlist?list=PLdoGaYOTa08Z-yYe8dXh1aQsjG8bMRrZp",
      "https://www.youtube.com/playlist?list=<script>",
      "not a link",
      "",
    ]) {
      expect(parsePlaylistId(link)).toBeNull();
    }
  });
});

describe("findChapterPhraseReferences", () => {
  it("reads a chapter spelled out after the book's name", () => {
    expect(
      findChapterPhraseReferences(
        "Gospel of Mark - Chapter 1 | LUMO Gospel Films"
      )
    ).toEqual([{ book: "MRK", chapter: 1, ...explicit }]);
    expect(findChapterPhraseReferences("1 John, Ch. 3")).toEqual([
      { book: "1JN", chapter: 3, ...explicit },
    ]);
    expect(findChapterPhraseReferences("Song of Solomon chapter 2")).toEqual([
      { book: "SNG", chapter: 2, ...explicit },
    ]);
  });

  it("reads chapter ranges and verses", () => {
    expect(findChapterPhraseReferences("Acts: Chapters 3 & 4")).toEqual([
      { book: "ACT", chapter: 3, endChapter: 4, ...explicit },
    ]);
    expect(findChapterPhraseReferences("Romans chapters 5-6")).toEqual([
      { book: "ROM", chapter: 5, endChapter: 6, ...explicit },
    ]);
    expect(findChapterPhraseReferences("Mark Chapter 5:1-20")).toEqual([
      { book: "MRK", chapter: 5, verse: 1, endVerse: 20, ...explicit },
    ]);
  });

  it("doesn't read a spaced dash as a range", () => {
    expect(
      findChapterPhraseReferences("Gospel of Mark - Chapter 1 - 2 minutes")
    ).toEqual([{ book: "MRK", chapter: 1, ...explicit }]);
  });

  it("uses the fallback book only when the text names none", () => {
    expect(
      findChapterPhraseReferences("Chapter 3", { fallbackBook: "MRK" })
    ).toEqual([{ book: "MRK", chapter: 3, ...explicit }]);
    expect(
      findChapterPhraseReferences("Luke Chapter 3", { fallbackBook: "MRK" })
    ).toEqual([{ book: "LUK", chapter: 3, ...explicit }]);
    expect(findChapterPhraseReferences("Chapter 3")).toEqual([]);
  });

  it("only takes a book named right next to the chapter", () => {
    expect(findChapterPhraseReferences("Acts of Kindness, Chapter 2")).toEqual(
      []
    );
    expect(
      findChapterPhraseReferences("Book club with Mark, then Chapter 3")
    ).toEqual([]);
    expect(
      findChapterPhraseReferences("Acts of Kindness, Chapter 2", {
        fallbackBook: "RUT",
      })
    ).toEqual([{ book: "RUT", chapter: 2, ...explicit }]);
    expect(
      findChapterPhraseReferences("Chapter 2 of the Book of Ruth")
    ).toEqual([{ book: "RUT", chapter: 2, ...explicit }]);
    expect(
      findChapterPhraseReferences("Chapter 1 of the Gospel of Mark")
    ).toEqual([{ book: "MRK", chapter: 1, ...explicit }]);
  });

  it("leaves a chapter of another work alone, even next to a book's name", () => {
    expect(
      findChapterPhraseReferences(
        "Book club with Mark: Chapter 3 of Mere Christianity",
        { fallbackBook: "MRK" }
      )
    ).toEqual([]);
  });

  it("doesn't join an episode number to the book after a separator", () => {
    expect(findChapterPhraseReferences("Episode 1 - John Chapter 1")).toEqual([
      { book: "JHN", chapter: 1, ...explicit },
    ]);
    expect(findChapterPhraseReferences("Part 2 | Peter Chapter 1")).toEqual([]);
    // A hyphen with no spaces is still part of the name.
    expect(findChapterPhraseReferences("1-John Chapter 2")).toEqual([
      { book: "1JN", chapter: 2, ...explicit },
    ]);
  });

  it("names each passage once", () => {
    expect(
      findChapterPhraseReferences("Mark Chapter 1 (Chapter 1 recap)", {
        fallbackBook: "MRK",
      })
    ).toEqual([{ book: "MRK", chapter: 1, ...explicit }]);
  });

  it("ignores abbreviations and chapters the book doesn't have", () => {
    // "is" would be Isaiah as an abbreviation.
    expect(findChapterPhraseReferences("This is chapter 3")).toEqual([]);
    expect(findChapterPhraseReferences("Mark chapter 17")).toEqual([]);
    expect(findChapterPhraseReferences("Jude chapter 2")).toEqual([]);
  });
});

describe("findExplicitReferences", () => {
  it("doesn't read spelled-out chapters outside a playlist", () => {
    for (const title of [
      "Book club with Mark: Chapter 3 of Mere Christianity",
      "Acts of Kindness, Chapter 2",
      "Gospel of Mark - Chapter 1",
    ]) {
      expect(findExplicitReferences({ title, description: "" })).toEqual([]);
    }
  });
});

describe("mapPlaylistVideos", () => {
  const video = (
    title: string,
    position: number,
    description = "Watch more at example.org."
  ): PlaylistVideo => ({
    videoId: `v${position}`,
    url: `https://www.youtube.com/watch?v=v${position}`,
    title,
    description,
    position,
  });

  it("maps a chapter-by-chapter playlist, one chapter per video", () => {
    const titles = Array.from(
      { length: 16 },
      (_, i) => `Gospel of Mark - Chapter ${i + 1} | LUMO Gospel Films`
    );
    const mapped = mapPlaylistVideos({
      title: "LUMO - Gospel of Mark",
      videos: titles.map((title, i) => video(title, i)),
    });
    expect(mapped.map((v) => v.references)).toEqual(
      titles.map((_, i) => [{ book: "MRK", chapter: i + 1, ...explicit }])
    );
  });

  it("takes the book from the playlist's title when a video's title gives only the chapter", () => {
    const mapped = mapPlaylistVideos({
      title: "The Book of Ruth",
      videos: [video("Chapter 2: Gleaning", 0), video("Bonus: the story", 1)],
    });
    expect(mapped[0]!.references).toEqual([
      { book: "RUT", chapter: 2, ...explicit },
    ]);
    expect(mapped[1]!.references).toEqual([]);
  });

  it("puts a spelled-out chapter first, then other passages the title names, once each", () => {
    const mapped = mapPlaylistVideos({
      title: "Gospel of Mark",
      videos: [video("Chapter 1: Mark 1 and Isaiah 40:3", 0)],
    });
    expect(mapped[0]!.references).toEqual([
      { book: "MRK", chapter: 1, ...explicit },
      { book: "ISA", chapter: 40, verse: 3, ...explicit },
    ]);
  });

  it("doesn't guess a book when the playlist's title names several", () => {
    const mapped = mapPlaylistVideos({
      title: "Matthew, Mark, Luke and John",
      videos: [video("Chapter 2", 0)],
    });
    expect(mapped[0]!.references).toEqual([]);
  });

  it("finds passages in a description when the title names none", () => {
    const mapped = mapPlaylistVideos({
      title: "Sunday sermons",
      videos: [
        video(
          "Finding rest when life is loud",
          0,
          "This week we looked at Matthew 11:28-30 and Psalm 46:10."
        ),
      ],
    });
    expect(mapped[0]!.references).toEqual([
      { book: "MAT", chapter: 11, verse: 28, endVerse: 30, ...explicit },
      { book: "PSA", chapter: 46, verse: 10, ...explicit },
    ]);
  });

  it("reads past the part of a long description an imported item keeps", () => {
    const mapped = mapPlaylistVideos({
      title: "Sunday sermons",
      videos: [video("Week 1", 0, `${"Intro. ".repeat(500)}Text: Romans 12`)],
    });
    expect(mapped[0]!.references).toEqual([
      { book: "ROM", chapter: 12, ...explicit },
    ]);
  });

  it("puts the title's passages first, then the description's most named, once each", () => {
    const mapped = mapPlaylistVideos({
      title: "Sunday sermons",
      videos: [
        video(
          "Romans 8",
          0,
          "See also John 3:16. Romans 8 again, and Ephesians 2. Ephesians 2 once more."
        ),
      ],
    });
    expect(mapped[0]!.references).toEqual([
      { book: "ROM", chapter: 8, ...explicit },
      { book: "EPH", chapter: 2, ...explicit },
      { book: "JHN", chapter: 3, verse: 16, ...explicit },
    ]);
  });

  it("leaves out a passage most of the playlist's descriptions name", () => {
    const signOff = "Our verse for the year: John 3:16.";
    const mapped = mapPlaylistVideos({
      title: "Sunday sermons",
      videos: [
        video("Week 1", 0, `Today: Genesis 1. ${signOff}`),
        video("Week 2", 1, `Today: Genesis 2. ${signOff}`),
        video("Week 3", 2, signOff),
      ],
    });
    expect(mapped.map((v) => v.references)).toEqual([
      [{ book: "GEN", chapter: 1, ...explicit }],
      [{ book: "GEN", chapter: 2, ...explicit }],
      [],
    ]);
  });

  it("counts only descriptions that name a passage when looking for a sign-off", () => {
    const signOff = "Our verse: John 3:16.";
    const mapped = mapPlaylistVideos({
      title: "Sunday sermons",
      videos: [
        video("Week 1", 0, `Today: Genesis 1. ${signOff}`),
        video("Week 2", 1, `Today: Genesis 2. ${signOff}`),
        video("Week 3", 2, `Today: Genesis 3. ${signOff}`),
        video("Announcements", 3),
        video("Worship night", 4),
        video("Baptisms", 5),
        video("Picnic", 6),
      ],
    });
    expect(mapped.slice(0, 3).map((v) => v.references)).toEqual([
      [{ book: "GEN", chapter: 1, ...explicit }],
      [{ book: "GEN", chapter: 2, ...explicit }],
      [{ book: "GEN", chapter: 3, ...explicit }],
    ]);
  });

  it("says how many passages came from the title", () => {
    const mapped = mapPlaylistVideos({
      title: "Sunday sermons",
      videos: [
        video("Romans 8", 0, "See also John 3:16."),
        video("Finding rest", 1, "Text: Matthew 11:28-30"),
        video("Picnic", 2),
      ],
    });
    expect(mapped.map((v) => [v.references.length, v.titlePassages])).toEqual([
      [2, 1],
      [1, 0],
      [0, 0],
    ]);
  });

  it("keeps a shared passage when the playlist is too small to call it a sign-off", () => {
    const mapped = mapPlaylistVideos({
      title: "Two-part series",
      videos: [
        video("Part 1", 0, "Reading: Jonah 1"),
        video("Part 2", 1, "Reading: Jonah 1"),
      ],
    });
    expect(mapped.map((v) => v.references)).toEqual([
      [{ book: "JON", chapter: 1, ...explicit }],
      [{ book: "JON", chapter: 1, ...explicit }],
    ]);
  });

  it("keeps at most ten passages from a description that lists many", () => {
    const chapters = Array.from({ length: 20 }, (_, i) => `Psalm ${i + 1}`);
    const mapped = mapPlaylistVideos({
      title: "Sunday sermons",
      videos: [video("Psalms overview", 0, chapters.join(", "))],
    });
    expect(mapped[0]!.references).toHaveLength(10);
    expect(mapped[0]!.references[0]).toEqual({
      book: "PSA",
      chapter: 1,
      ...explicit,
    });
  });
});
