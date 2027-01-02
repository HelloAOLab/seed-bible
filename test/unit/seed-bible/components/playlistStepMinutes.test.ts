import {
  playlistStepMinutes,
  playlistStepMinutesLabel,
  playlistTotalMinutes,
} from "@packages/seed-bible/seed-bible/components/PlaylistEditor/playlistSteps";
import type { PlaylistItemData } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";

// What the real estimate says is covered with the playlist manager, which
// makes it; here it only has to be used.
let scriptureMinutes = 0;
const estimateScriptureMinutes = () => scriptureMinutes;

const minutes = (item: PlaylistItemData) =>
  playlistStepMinutes(item, estimateScriptureMinutes);

const scripture = (
  ref: Extract<PlaylistItemData, { type: "bible-verse" }>["ref"]
): PlaylistItemData => ({ type: "bible-verse", ref });

const note = (html: string): PlaylistItemData => ({ type: "html", html });

const link = (url: string, durationSeconds?: number): PlaylistItemData => ({
  type: "link",
  url,
  ...(durationSeconds === undefined ? {} : { preview: { durationSeconds } }),
});

describe("playlistStepMinutes", () => {
  it("uses the author's own time over any estimate", () => {
    expect(minutes({ ...link("https://youtu.be/abc", 720), minutes: 2 })).toBe(
      2
    );
    expect(
      minutes({ ...scripture({ bookId: "LUK", chapter: 1 }), minutes: 1 })
    ).toBe(1);
  });

  it.each([
    [12.4, 12],
    [0.1, 1],
    [5000, 999],
  ])("shows %d minutes of scripture as %d", (estimate, expected) => {
    scriptureMinutes = estimate;
    const ref = { bookId: "PSA", chapter: 119 };
    expect(minutes(scripture(ref))).toBe(expected);
    expect(minutes({ type: "bible-verse", ref, compare: { ref } })).toBe(
      expected
    );
  });

  it("adds the time to read a scripture step's note", () => {
    scriptureMinutes = 1;
    const item = scripture({ bookId: "PSA", chapter: 117 });
    expect(
      minutes({
        ...item,
        note: `<p>${"word ".repeat(1000)}</p>`,
      } as typeof item)
    ).toBe(6);
  });

  it("estimates a note from how many words it has", () => {
    expect(minutes(note(`<p>${"word ".repeat(600)}</p>`))).toBe(3);
    // The markup isn't read.
    expect(minutes(note("<p><strong>word</strong></p>".repeat(400)))).toBe(2);
  });

  it("counts the words of a note in a language written without spaces", () => {
    expect(
      minutes(note(`<p>${"我们今天一起读圣经。".repeat(150)}</p>`))
    ).toBeGreaterThan(2);
  });

  it("gives an empty note a minute", () => {
    expect(minutes(note(""))).toBe(1);
    expect(minutes(note("<p><br></p>"))).toBe(1);
  });

  it("allows a question time to think, however short it is", () => {
    expect(minutes({ type: "html", html: "<p>Why?</p>", question: {} })).toBe(
      4
    );
  });

  it.each([
    ["a YouTube video", "https://youtu.be/abc"],
    ["a video file", "https://example.com/talk.mp4"],
    ["an audio file", "https://example.com/sermon.mp3"],
  ])("uses %s's own length, or a guess without it", (_, url) => {
    expect(minutes(link(url, 12 * 60 + 10))).toBe(12);
    expect(minutes(link(url, 15))).toBe(1);
    expect(minutes(link(url))).toBe(5);
    expect(minutes(link(url, 0))).toBe(5);
  });

  it("guesses for a page, and for a video step with no link yet", () => {
    expect(minutes(link("https://example.com/essay"))).toBe(3);
    expect(minutes(link(""))).toBe(5);
  });

  it("stays within the longest time an author could set", () => {
    expect(minutes(link("https://youtu.be/abc", 48 * 3600))).toBe(999);
  });
});

it("totals authors' times and estimates together", () => {
  scriptureMinutes = 22;
  expect(
    playlistTotalMinutes(
      [
        scripture({ bookId: "PSA", chapter: 119, verse: 1, endVerse: 176 }),
        link("https://youtu.be/abc", 720),
        { type: "html", html: "<p>Why?</p>", question: {}, minutes: 10 },
      ],
      estimateScriptureMinutes
    )
  ).toBe(44);
});

it("marks an estimate apart from a time the author set", () => {
  const t = ((
    _key: string,
    options: { defaultValue: string; minutes: number }
  ) =>
    options.defaultValue.replace(
      "{{minutes}}",
      String(options.minutes)
    )) as unknown as Parameters<typeof playlistStepMinutesLabel>[1];
  const item = link("https://example.com/essay");

  expect(playlistStepMinutesLabel(item, t, estimateScriptureMinutes)).toBe(
    "~3 min"
  );
  expect(
    playlistStepMinutesLabel(
      { ...item, minutes: 3 },
      t,
      estimateScriptureMinutes
    )
  ).toBe("3 min");
});
