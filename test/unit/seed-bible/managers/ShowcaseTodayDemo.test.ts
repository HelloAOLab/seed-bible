import { signal } from "@preact/signals";
import {
  createShowcaseTodayDemo,
  SHOWCASE_DEMO_READER_ID,
  showcaseDemoReadingEvents,
} from "@packages/seed-bible/seed-bible/managers/ShowcaseTodayDemo";
import type { ShowcasePassage } from "@packages/seed-bible/seed-bible/managers/customContent/importApi";
import { todayScreenPropsStub, todayStub } from "../testUtils/todayStubs";

const PASSAGE: ShowcasePassage = {
  translation: "BSB",
  book: "ROM",
  chapter: 8,
  verses: "28-30",
  label: "Romans 8:28-30",
};

// A Wednesday morning.
const NOW = new Date(2026, 11, 16, 9, 30).getTime();
const NOW_SECONDS = Math.floor(NOW / 1000);

const COPY = {
  readerName: "Jordan",
  friendNames: ["Grace", "Daniel", "Maria"],
  notes: ["Note one", "Note <two>", "Note three"],
  bookmarkNames: ["This week", "Favorites", "Small group"],
} as const;

function createDemo() {
  const onOpenPassage = vi.fn();
  const onOpenFeatured = vi.fn();
  const onOpenReadingPlan = vi.fn();
  const screen = todayScreenPropsStub({
    today: todayStub({
      getTranslationBooks: async () =>
        ({
          books: [
            {
              id: "ROM",
              name: "Romans",
              commonName: "Romans",
              numberOfChapters: 16,
            },
          ],
        }) as never,
      bookNames: signal(new Map([["GEN", "Genesis (the app's)"]])),
    }),
  });
  const demo = createShowcaseTodayDemo({
    screen,
    passage: PASSAGE,
    copy: COPY,
    onOpenPassage,
    onOpenFeatured: vi.fn(),
    church: { onOpenFeatured, onOpenReadingPlan },
    now: NOW,
  });
  return { demo, screen, onOpenPassage, onOpenFeatured, onOpenReadingPlan };
}

describe("showcaseDemoReadingEvents", () => {
  it("has the reader up to the showcase's passage today, after the chapters before it", () => {
    const events = showcaseDemoReadingEvents(PASSAGE, NOW_SECONDS).get(
      SHOWCASE_DEMO_READER_ID
    )!;
    const latest = events.at(-1)!;
    expect([latest.bookId, latest.chapter]).toEqual(["ROM", 8]);
    expect(new Date(latest.start * 1000).toDateString()).toBe(
      new Date(NOW).toDateString()
    );
    expect(events.slice(-3).map((event) => event.chapter)).toEqual([6, 7, 8]);
  });

  it("never has anyone reading in the future, and goes back months", () => {
    for (const events of showcaseDemoReadingEvents(
      PASSAGE,
      NOW_SECONDS
    ).values()) {
      expect(events.length).toBeGreaterThan(10);
      for (const event of events) {
        expect(event.end).toBeLessThanOrEqual(NOW_SECONDS);
        expect(event.end - event.start).toBeGreaterThanOrEqual(60);
      }
    }
  });
});

describe("createShowcaseTodayDemo", () => {
  it("greets a made-up reader, with friends, back at the showcase's passage", () => {
    const { demo } = createDemo();
    const { today, login } = demo.props;

    expect(login.profile.value?.name).toBe("Jordan");
    expect(login.userId.value).toBe(SHOWCASE_DEMO_READER_ID);
    expect(today.readingHistory.value).toEqual({
      status: "ready",
      lastReading: { bookId: "ROM", chapter: 8 },
    });
    expect(today.friendReaders.value.map((friend) => friend.name)).toEqual([
      "Grace",
      "Daniel",
      "Maria",
    ]);
    expect(today.communityMembers.value[0]).toBe(SHOWCASE_DEMO_READER_ID);
    expect(demo.props.bookmarks.value.map((b) => b.name)).toEqual([
      "This week",
      "Favorites",
      "Small group",
    ]);
    demo.dispose();
  });

  it("names books the way the sample's translation does", async () => {
    const { demo } = createDemo();
    await vi.waitFor(() =>
      expect(demo.props.today.bookNames.value.get("ROM")).toBe("Romans")
    );
    demo.dispose();
  });

  it("isn't loaded until the verse of the day Today asked for has arrived", async () => {
    let arrive!: (verse: null) => void;
    const demo = createShowcaseTodayDemo({
      screen: todayScreenPropsStub({
        today: todayStub({
          getTranslationBooks: async () => ({ books: [] }) as never,
          getVerseOfTheDay: () =>
            new Promise((resolve) => {
              arrive = resolve;
            }),
        }),
      }),
      passage: PASSAGE,
      copy: COPY,
      onOpenPassage: vi.fn(),
      onOpenFeatured: vi.fn(),
      church: { onOpenFeatured: vi.fn(), onOpenReadingPlan: vi.fn() },
      now: NOW,
    });
    let loaded = false;
    const whenLoaded = demo.whenLoaded().then(() => {
      loaded = true;
    });
    // Asked for just after, as Today's sections do.
    void demo.props.today.getVerseOfTheDay("2026-12-16", "BSB");
    await new Promise((resolve) => setTimeout(resolve));
    expect(loaded).toBe(false);

    arrive(null);
    await whenLoaded;
    expect(loaded).toBe(true);
    demo.dispose();
  });

  // A page another build rendered checks its branding again, and Today draws
  // no sections (so asks for no verse) until that's done.
  it("waits for a verse Today only asks for once the branding has settled", async () => {
    const customizationPending = signal(true);
    const demo = createShowcaseTodayDemo({
      screen: todayScreenPropsStub({
        customizationPending,
        today: todayStub({
          getTranslationBooks: async () => ({ books: [] }) as never,
          getVerseOfTheDay: async () => null,
        }),
      }),
      passage: PASSAGE,
      copy: COPY,
      onOpenPassage: vi.fn(),
      onOpenFeatured: vi.fn(),
      church: { onOpenFeatured: vi.fn(), onOpenReadingPlan: vi.fn() },
      now: NOW,
    });
    let loaded = false;
    const whenLoaded = demo.whenLoaded().then(() => {
      loaded = true;
    });
    const flush = () => new Promise((resolve) => setTimeout(resolve));
    await flush();
    expect(loaded).toBe(false);
    customizationPending.value = false;
    await flush();
    expect(loaded).toBe(false);

    void demo.props.today.getVerseOfTheDay("2026-12-16", "BSB");
    await whenLoaded;
    demo.dispose();
  });

  it("waits for what Seed Bible features, reading it once", async () => {
    let finish!: () => void;
    const load = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    const demo = createShowcaseTodayDemo({
      screen: todayScreenPropsStub({
        customization: signal({
          todayLayout: [{ type: "verseOfTheDay", hidden: true }],
        } as never),
        today: todayStub({
          getTranslationBooks: async () => ({ books: [] }) as never,
        }),
        featured: { entries: signal([]), load },
      }),
      passage: PASSAGE,
      copy: COPY,
      onOpenPassage: vi.fn(),
      onOpenFeatured: vi.fn(),
      church: { onOpenFeatured: vi.fn(), onOpenReadingPlan: vi.fn() },
      now: NOW,
    });
    void demo.props.featured.load();
    let loaded = false;
    const whenLoaded = demo.whenLoaded().then(() => {
      loaded = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loaded).toBe(false);

    finish();
    await whenLoaded;
    expect(load).toHaveBeenCalledTimes(1);
    demo.dispose();
  });

  it("doesn't wait for a verse the branding hides", async () => {
    const demo = createShowcaseTodayDemo({
      screen: todayScreenPropsStub({
        customization: signal({
          todayLayout: [{ type: "verseOfTheDay", hidden: true }],
        } as never),
        today: todayStub({
          getTranslationBooks: async () => ({ books: [] }) as never,
        }),
      }),
      passage: PASSAGE,
      copy: COPY,
      onOpenPassage: vi.fn(),
      onOpenFeatured: vi.fn(),
      church: { onOpenFeatured: vi.fn(), onOpenReadingPlan: vi.fn() },
      now: NOW,
    });
    await expect(demo.whenLoaded()).resolves.toBeUndefined();
    demo.dispose();
  });

  it("counts as loaded when the verse or the book names can't be read", async () => {
    const demo = createShowcaseTodayDemo({
      screen: todayScreenPropsStub({
        today: todayStub({
          getTranslationBooks: () => Promise.reject(new Error("offline")),
          getVerseOfTheDay: () => Promise.reject(new Error("offline")),
        }),
      }),
      passage: PASSAGE,
      copy: COPY,
      onOpenPassage: vi.fn(),
      onOpenFeatured: vi.fn(),
      church: { onOpenFeatured: vi.fn(), onOpenReadingPlan: vi.fn() },
      now: NOW,
    });
    const whenLoaded = demo.whenLoaded();
    demo.props.today.getVerseOfTheDay("2026-12-16", "BSB").catch(() => {});
    await expect(whenLoaded).resolves.toBeUndefined();
    demo.dispose();
  });

  it("shows friends crossing paths on the passage, and their notes on it, in the feed", async () => {
    const { demo } = createDemo();
    const feed = await demo.props.today.getCommunityFeed(
      { from: NOW_SECONDS - 7 * 24 * 3600, to: NOW_SECONDS },
      { crossedPaths: true }
    );

    const crossed = feed.find(
      (item) =>
        item.type === "crossed-paths" &&
        item.bookId === "ROM" &&
        item.chapters.includes(8)
    );
    expect(crossed).toBeDefined();
    const notes = feed.filter((item) => item.type === "note");
    expect(notes.map((note) => note.type === "note" && note.html)).toEqual([
      "<p>Note three</p>",
      "<p>Note one</p>",
      "<p>Note &lt;two&gt;</p>",
    ]);
    expect(feed.map((item) => item.time)).toEqual(
      [...feed.map((item) => item.time)].sort((a, b) => b - a)
    );
    demo.dispose();
  });

  it("keeps the branding's own Today and opens things through the showcase", () => {
    const { demo, screen, onOpenPassage, onOpenFeatured } = createDemo();

    expect(demo.props.customization).toBe(screen.customization);
    expect(demo.props.church.contentLibrary).toBe(screen.church.contentLibrary);
    expect(demo.props.church.onOpenFeatured).toBe(onOpenFeatured);
    // Today can't be left, and the made-up people have no profiles.
    expect(demo.props.onClose).toBeUndefined();
    expect(demo.props.onOpenProfile).toBeUndefined();
    // Nor does the made-up reader get the visitor's own notifications.
    expect(screen.notifications).toBeDefined();
    expect(demo.props.notifications).toBeUndefined();

    demo.props.onOpenBookSelector();
    expect(onOpenPassage).toHaveBeenCalledWith({ bookId: "ROM", chapter: 8 });
    demo.dispose();
  });
});
