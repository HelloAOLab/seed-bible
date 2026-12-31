import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { TodayPane } from "@packages/seed-bible/seed-bible/components/TodayPane/TodayPane";
import type { ReadingHistoryState } from "@packages/seed-bible/seed-bible/managers/TodayReadingHistory";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { ActiveContentLibrary } from "@packages/seed-bible/seed-bible/managers/CustomContentManager";
import type {
  ReadingPlan,
  ReadingPlanProgress,
} from "@packages/seed-bible/seed-bible/managers/ReadingPlansManager";
import type {
  ContentFeaturedEntry,
  ContentRecentEntry,
} from "@packages/seed-bible/seed-bible/managers/customContent/schema";
import type { LiveNowSession } from "@packages/seed-bible/seed-bible/managers/BrandingLiveSessionsManager";
import {
  localDateKey,
  type TodayLayout,
} from "@packages/seed-bible/seed-bible/managers/todayLayout";
import {
  churchSourcesStub,
  loginWithName,
  todayScreenPropsStub,
  todayStub,
} from "../../testUtils/todayStubs";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../../testUtils/mockI18n");
  return mockI18nManager();
});

// The built-in sections have tests of their own; here they only mark where
// the layout put them.
vi.mock("@packages/seed-bible/seed-bible/components/TodayPane/Welcome", () => ({
  Welcome: () => <div data-testid="welcome" />,
}));
vi.mock("@packages/seed-bible/seed-bible/components/TodayPane/Header", () => ({
  Header: () => <div data-testid="header" />,
}));
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/ResumeReadingSection",
  () => ({ ResumeReadingSection: () => <div data-testid="section-resume" /> })
);
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/BookmarksSection",
  () => ({ BookmarksSection: () => <div data-testid="section-bookmarks" /> })
);
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/SearchSection",
  () => ({ SearchSection: () => <div data-testid="section-search" /> })
);
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/SocialSection",
  () => ({ SocialSection: () => <div data-testid="section-social" /> })
);
vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/VerseOfTheDaySection",
  () => ({
    VerseOfTheDaySection: () => <div data-testid="section-verse-of-the-day" />,
  })
);

const TODAY = localDateKey(new Date());

function branding(todayLayout?: TodayLayout): SeedBibleCustomization {
  return {
    id: "customization_cedar",
    name: "Cedar Hill",
    todayLayout,
  } as SeedBibleCustomization;
}

function recent(
  itemId: string,
  categoryIds: string[],
  reference?: ContentRecentEntry["reference"]
): ContentRecentEntry {
  return {
    itemId,
    url: `https://example.org/${itemId}`,
    mediaKind: "video",
    title: itemId,
    categoryIds,
    ...(reference ? { reference } : {}),
    createdAt: 1,
  };
}

const library: ActiveContentLibrary = {
  recordName: "seedbible-content-1",
  categories: [
    { id: "sermons", name: "Sermons" },
    { id: "articles", name: "Articles" },
  ] as ActiveContentLibrary["categories"],
  recent: [
    recent("Living Water", ["sermons"], {
      book: "JHN",
      chapter: 4,
      verse: 1,
      endVerse: 26,
    }),
    recent("A blog post", ["articles"]),
    recent("Come and See", ["sermons"], { book: "JHN", chapter: 1 }),
    recent("The Word", ["sermons"], { book: "JHN", chapter: 1 }),
  ],
  featured: [
    {
      itemId: "video-1",
      url: "https://example.org/living-water",
      mediaKind: "video",
      title: "Living Water",
      reference: { book: "JHN", chapter: 4, verse: 1, endVerse: 26 },
      createdAt: 3,
    },
    {
      itemId: "playlist.p1",
      url: "/en/playlist/seedbible-content-1.p1",
      title: "Advent songs",
      author: "Cedar Hill Worship",
      collection: { kind: "playlist", locator: "seedbible-content-1.p1" },
      createdAt: 2,
    },
  ],
};

const plan = {
  recordName: "rec",
  address: "plan1",
  title: "Advent: The Coming King",
  description: "Twenty-four short readings.",
} as ReadingPlan;

describe("Church sections on Today", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
  });

  function setup(
    layout: TodayLayout | undefined,
    options: {
      history?: ReadingHistoryState["status"];
      progresses?: ReadingPlanProgress[];
      library?: ActiveContentLibrary | null;
      onOpenFeatured?: (entry: ContentFeaturedEntry) => void;
      pending?: Signal<boolean>;
      customization?: Signal<SeedBibleCustomization | null>;
      liveSessions?: Signal<readonly LiveNowSession[]>;
    } = {}
  ) {
    const status = options.history ?? "ready";
    const props = todayScreenPropsStub({
      today: todayStub({
        readingHistory: signal<ReadingHistoryState>(
          status === "ready"
            ? { status, lastReading: { bookId: "JHN", chapter: 3 } }
            : { status }
        ),
        bookNames: signal(new Map([["JHN", "John"]])),
      }),
      login: loginWithName("Tester"),
      customization: options.customization ?? signal(branding(layout)),
      customizationPending: options.pending ?? signal(false),
      church: churchSourcesStub({
        contentLibrary: signal(
          options.library === undefined ? library : options.library
        ),
        getReadingPlan: (locator) =>
          signal(locator === "rec.plan1" ? plan : null),
        readingPlanProgresses: signal(options.progresses ?? []),
        liveSessions: options.liveSessions ?? signal([]),
        ...(options.onOpenFeatured
          ? { onOpenFeatured: options.onOpenFeatured }
          : {}),
      }),
    });
    act(() => render(<TodayPane {...props} />, container));
    return props;
  }

  const q = (sel: string) => container.querySelector(sel);
  const text = () => container.textContent ?? "";
  const order = () =>
    [...container.querySelectorAll("[data-testid^='section-']")].map((el) =>
      el.getAttribute("data-testid")
    );

  it("keeps Seed Bible's own layout for a branding without one", () => {
    setup(undefined);
    expect(order()).toEqual([
      "section-resume",
      "section-verse-of-the-day",
      "section-search",
      "section-social",
    ]);
    expect(q(".sb-today-church-group")).toBeNull();
  });

  it("puts the built-in sections in the branding's order and leaves out hidden ones", () => {
    setup([
      { type: "search" },
      { type: "resume" },
      { type: "churchGroup", collapsible: true, sections: [] },
      { type: "verseOfTheDay", hidden: true },
      { type: "bookmarks" },
      { type: "friends" },
    ]);
    expect(order()).toEqual([
      "section-search",
      "section-resume",
      "section-social",
    ]);
    // An empty group leaves no stray heading.
    expect(q(".sb-today-church-group")).toBeNull();
  });

  // A page rendered by another build can carry a copy of the branding
  // without its layout; the real one only arrives with the record.
  it("waits for a branding that's still loading before showing any sections", () => {
    const pending = signal(true);
    const customization = signal<SeedBibleCustomization | null>(
      branding(undefined)
    );
    setup(undefined, { pending, customization });
    expect(order()).toEqual([]);

    act(() => {
      customization.value = branding([
        { type: "verseOfTheDay", hidden: true },
        { type: "search" },
      ]);
      pending.value = false;
    });
    expect(order()[0]).toBe("section-search");
    expect(order()).not.toContain("section-verse-of-the-day");
  });

  it("shows the church group with its sections, and remembers when it's folded away", () => {
    const layout: TodayLayout = [
      { type: "resume" },
      {
        type: "churchGroup",
        collapsible: true,
        sections: [
          {
            id: "a",
            type: "announcement",
            title: "Christmas services",
            body: "Dec 24 at 5 and 7 PM",
            buttonLabel: "Get tickets",
            buttonUrl: "https://example.org/christmas",
          },
        ],
      },
    ];
    setup(layout);
    expect(q(".sb-today-church-group-heading")!.textContent).toBe(
      "From Cedar Hill"
    );
    expect(text()).toContain("Christmas services");
    expect(
      container
        .querySelector<HTMLAnchorElement>(".sb-today-announcement a")!
        .getAttribute("href")
    ).toBe("https://example.org/christmas");

    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          "[aria-label='Hide church sections']"
        )!
        .click()
    );
    expect(text()).not.toContain("Christmas services");

    // Opening Today again keeps it folded.
    act(() => render(null, container));
    setup(layout);
    expect(q(".sb-today-church-group-heading")).not.toBeNull();
    expect(text()).not.toContain("Christmas services");
  });

  it("keeps each branding's group folded or open on its own", () => {
    const layout: TodayLayout = [
      {
        type: "churchGroup",
        collapsible: true,
        sections: [{ id: "a", type: "announcement", title: "Picnic" }],
      },
    ];
    const customization = signal<SeedBibleCustomization | null>(
      branding(layout)
    );
    setup(layout, { customization });
    const fold = () =>
      act(() =>
        container
          .querySelector<HTMLButtonElement>(
            "[aria-label='Hide church sections']"
          )!
          .click()
      );
    fold();
    expect(text()).not.toContain("Picnic");

    // Another branding, while Today stays open: its group was never folded.
    act(() => {
      customization.value = {
        ...branding(layout),
        id: "customization_oak",
        name: "Oak Street",
      };
    });
    expect(text()).toContain("Picnic");

    act(() => {
      customization.value = branding(layout);
    });
    expect(text()).not.toContain("Picnic");
  });

  it("shows an announcement only within its dates, and not again once dismissed", () => {
    const layout: TodayLayout = [
      {
        type: "churchGroup",
        collapsible: false,
        sections: [
          {
            id: "old",
            type: "announcement",
            title: "Easter",
            endDate: "2000-01-01",
          },
          {
            id: "now",
            type: "announcement",
            title: "Christmas",
            startDate: TODAY,
            endDate: TODAY,
          },
        ],
      },
    ];
    setup(layout);
    expect(text()).not.toContain("Easter");
    expect(text()).toContain("Christmas");
    // Not collapsible, so no fold button.
    expect(q("[aria-label='Hide church sections']")).toBeNull();

    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          "[aria-label='Dismiss announcement']"
        )!
        .click()
    );
    expect(q(".sb-today-church-group")).toBeNull();
    act(() => render(null, container));
    setup(layout);
    expect(text()).not.toContain("Christmas");
  });

  it("hides a dismissed announcement even when browser storage is full", () => {
    const layout: TodayLayout = [
      {
        type: "churchGroup",
        collapsible: false,
        sections: [
          { id: "full", type: "announcement", title: "Storage-full notice" },
        ],
      },
    ];
    const saves = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Storage is full", "QuotaExceededError");
      });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      setup(layout);
      expect(text()).toContain("Storage-full notice");
      act(() =>
        container
          .querySelector<HTMLButtonElement>(
            "[aria-label='Dismiss announcement']"
          )!
          .click()
      );
      expect(text()).not.toContain("Storage-full notice");
    } finally {
      saves.mockRestore();
      warn.mockRestore();
    }
  });

  it("lists the newest items of one category, opening each at its passage", () => {
    const props = setup([
      {
        type: "churchGroup",
        collapsible: true,
        sections: [
          { id: "r", type: "recentContent", categoryId: "sermons", count: 2 },
        ],
      },
    ]);
    // The category's name stands in for a heading the church didn't write.
    expect(q(".sb-today-recent-content h5")!.textContent).toBe("Sermons");
    const items = [
      ...container.querySelectorAll(".sb-today-recent-content-text"),
    ].map((item) => item.textContent);
    expect(items).toEqual(["Living WaterJohn 4:1–26", "Come and SeeJohn 1"]);

    act(() =>
      container
        .querySelector<HTMLButtonElement>(".sb-today-recent-content-item")!
        .click()
    );
    expect(props.onOpenPassage).toHaveBeenCalledWith({
      bookId: "JHN",
      chapter: 4,
      verse: 1,
    });
  });

  it("links an item about no passage to its own page", () => {
    setup([
      {
        type: "churchGroup",
        collapsible: true,
        sections: [
          { id: "r", type: "recentContent", categoryId: "articles", count: 3 },
        ],
      },
    ]);
    const link = container.querySelector<HTMLAnchorElement>(
      "a.sb-today-recent-content-item"
    )!;
    expect(link.href).toBe("https://example.org/A%20blog%20post");
    expect(link.target).toBe("_blank");
  });

  it("leaves out a recent section with nothing in it", () => {
    setup(
      [
        {
          type: "churchGroup",
          collapsible: true,
          sections: [{ id: "r", type: "recentContent", count: 3 }],
        },
      ],
      { library: null }
    );
    expect(q(".sb-today-church-group")).toBeNull();
  });

  it("lists everything the library features, opening the one clicked", () => {
    const onOpenFeatured = vi.fn();
    setup(
      [
        {
          type: "churchGroup",
          collapsible: true,
          sections: [{ id: "f", type: "featuredContent" }],
        },
      ],
      { onOpenFeatured }
    );
    expect(q(".sb-today-featured-content h5")!.textContent).toBe("Featured");
    const items = [
      ...container.querySelectorAll(
        ".sb-today-featured-content .sb-today-recent-content-text"
      ),
    ].map((item) => item.textContent);
    // A playlist about no passage says who made it instead.
    expect(items).toEqual([
      "Living WaterJohn 4:1–26",
      "Advent songsCedar Hill Worship",
    ]);

    const buttons = container.querySelectorAll<HTMLButtonElement>(
      ".sb-today-featured-content button"
    );
    act(() => buttons[1]!.click());
    expect(onOpenFeatured).toHaveBeenCalledWith(library.featured[1]);
  });

  it("uses the church's own heading for its featured section", () => {
    setup([
      {
        type: "churchGroup",
        collapsible: true,
        sections: [
          { id: "f", type: "featuredContent", heading: "This Advent" },
        ],
      },
    ]);
    expect(q(".sb-today-featured-content h5")!.textContent).toBe("This Advent");
  });

  it("leaves out a featured section when nothing is featured", () => {
    setup(
      [
        {
          type: "churchGroup",
          collapsible: true,
          sections: [{ id: "f", type: "featuredContent" }],
        },
      ],
      { library: { ...library, featured: [] } }
    );
    expect(q(".sb-today-church-group")).toBeNull();
  });

  it("features the church's plan, offering to start it or carry on", () => {
    const layout: TodayLayout = [
      {
        type: "churchGroup",
        collapsible: true,
        sections: [
          { id: "p", type: "readingPlan", planLocator: "rec.plan1" },
          { id: "missing", type: "readingPlan", planLocator: "rec.gone" },
        ],
      },
    ];
    const props = setup(layout);
    expect(text()).toContain("Advent: The Coming King");
    expect(container.querySelectorAll(".sb-today-reading-plan")).toHaveLength(
      1
    );
    const start = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Start the plan"
    )!;
    act(() => start.click());
    expect(props.church.onOpenReadingPlan).toHaveBeenCalledWith(plan);

    act(() => render(null, container));
    setup(layout, {
      progresses: [
        {
          id: "progress",
          planId: "rp_rec_plan1",
          recordName: "me",
          userId: "u1",
          selfPaced: false,
          startedAtMs: 1,
          sessions: [],
          percentComplete: 0.25,
          totalSessions: 4,
          totalReadings: 4,
          createdAtMs: 1,
          updatedAtMs: 1,
        },
      ],
    });
    expect(text()).toContain("Continue the plan");
    expect(q("[role='progressbar']")!.getAttribute("aria-valuenow")).toBe("25");
  });

  describe("Live now", () => {
    const liveLayout: TodayLayout = [
      {
        type: "churchGroup",
        heading: "Cedar Hill",
        collapsible: false,
        sections: [{ id: "live", type: "liveNow" }],
      },
    ];
    const sunday: LiveNowSession = {
      id: "live-sunday",
      sessionId: "session-sunday",
      thumbnailUrl: null,
      customizationId: "customization_cedar",
      title: "Sunday service",
      description: "Reading through John together",
      streamUrl: "https://youtube.com/live/abc",
      startedAt: 1,
    };

    it("shows nothing, not even the group's heading, while no session is live", () => {
      setup(liveLayout);

      expect(q(".sb-today-live-now")).toBeNull();
      expect(text()).not.toContain("Cedar Hill");
    });

    const button = (label: string) =>
      [...container.querySelectorAll("button")].find((element) =>
        element.textContent?.includes(label)
      );

    it("shows a running session with a way to join it and its stream", () => {
      const props = setup(liveLayout, { liveSessions: signal([sunday]) });

      expect(q(".sb-today-live-now h5")!.textContent).toBe("Live now");
      expect(text()).toContain("Sunday service");
      // Played in the reader's video player, not a new tab.
      expect(q(".sb-today-live-now a")).toBeNull();
      act(() => button("Watch the stream")!.click());
      expect(props.church.onWatchLiveStream).toHaveBeenCalledWith({
        title: "Sunday service",
        streamUrl: "https://youtube.com/live/abc",
        sessionId: "session-sunday",
      });
      const join = [...container.querySelectorAll("button")].find((button) =>
        button.textContent?.includes("Join")
      )!;
      act(() => join.click());
      expect(props.church.onJoinLiveSession).toHaveBeenCalledWith(
        "session-sunday"
      );
    });

    it("appears when a session starts and goes when it ends, without reopening Today", () => {
      const liveSessions = signal<readonly LiveNowSession[]>([]);
      setup(liveLayout, { liveSessions });
      expect(q(".sb-today-live-now")).toBeNull();

      act(() => {
        liveSessions.value = [{ ...sunday, streamUrl: null }];
      });
      expect(text()).toContain("Sunday service");
      // No stream link, no stream button.
      expect(text()).not.toContain("Watch the stream");

      act(() => {
        liveSessions.value = [];
      });
      expect(q(".sb-today-live-now")).toBeNull();
    });

    it("shows a session's description when it has one", () => {
      setup(liveLayout, {
        liveSessions: signal([
          sunday,
          { ...sunday, id: "b", description: null },
        ]),
      });

      expect(
        [...container.querySelectorAll(".sb-today-live-now-description")].map(
          (element) => element.textContent
        )
      ).toEqual(["Reading through John together"]);
    });

    it("shows a session's thumbnail when it has one", () => {
      setup(liveLayout, {
        liveSessions: signal([
          { ...sunday, thumbnailUrl: "https://files.example/sunday.jpg" },
        ]),
      });

      expect(q(".sb-today-live-now-image")!.getAttribute("src")).toBe(
        "https://files.example/sunday.jpg"
      );
    });

    it("opens a stream the reader's player can't show in a new tab", () => {
      const props = setup(liveLayout, {
        liveSessions: signal([
          { ...sunday, streamUrl: "https://facebook.com/cedarhill/live" },
        ]),
      });

      const link = q(".sb-today-live-now a")!;
      expect(link.textContent).toContain("Watch the stream");
      expect(link.getAttribute("href")).toBe(
        "https://facebook.com/cedarhill/live"
      );
      expect(link.getAttribute("target")).toBe("_blank");
      expect(button("Watch the stream")).toBeUndefined();
      expect(props.church.onWatchLiveStream).not.toHaveBeenCalled();
    });

    it("shows a YouTube stream's own picture when the session has none", () => {
      setup(liveLayout, { liveSessions: signal([sunday]) });

      expect(q(".sb-today-live-now-image")!.getAttribute("src")).toBe(
        "https://i.ytimg.com/vi/abc/hqdefault.jpg"
      );
    });

    it("shows no picture when the session has none and its stream gives none", () => {
      setup(liveLayout, {
        liveSessions: signal([
          { ...sunday, streamUrl: "https://facebook.com/cedarhill/live" },
          { ...sunday, id: "b", streamUrl: null },
        ]),
      });

      expect(q(".sb-today-live-now-image")).toBeNull();
    });

    it("uses the branding's own heading", () => {
      setup([{ id: "live", type: "liveNow", heading: "Join us live" }], {
        liveSessions: signal([sunday]),
      });

      expect(q(".sb-today-live-now h5")!.textContent).toBe("Join us live");
    });
  });

  it("shows the church's sections to a first-time visitor on the Welcome screen", () => {
    setup(
      [
        { type: "resume" },
        {
          type: "churchGroup",
          collapsible: true,
          sections: [
            { id: "a", type: "announcement", title: "Welcome, friend" },
          ],
        },
      ],
      { history: "empty" }
    );
    expect(q("[data-testid='welcome']")).not.toBeNull();
    expect(text()).toContain("Welcome, friend");
    expect(order()).toEqual([]);
  });
});
