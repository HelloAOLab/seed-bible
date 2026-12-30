import type { Mock } from "vitest";
import { hydrate, render, type ComponentChildren } from "preact";
import { renderToString } from "preact-render-to-string";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  EARLY_TODAY_ATTR,
  TodayPane,
  type TodayScreenProps,
} from "@packages/seed-bible/seed-bible/components/TodayPane/TodayPane";
import type { TodayFeaturedEntry } from "@packages/seed-bible/seed-bible/managers/TodayFeaturedManager";
import type { ReadingHistoryState } from "@packages/seed-bible/seed-bible/managers/TodayReadingHistory";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import {
  loginWithName,
  notificationsStub,
  todayScreenPropsStub,
  todayStub,
} from "../../testUtils/todayStubs";
import { Welcome } from "@packages/seed-bible/seed-bible/components/TodayPane/Welcome";
import { Header } from "@packages/seed-bible/seed-bible/components/TodayPane/Header";
import { ResumeReadingSection } from "@packages/seed-bible/seed-bible/components/TodayPane/ResumeReadingSection";
import {
  BookmarksSection,
  type BookmarkStripItem,
} from "@packages/seed-bible/seed-bible/components/TodayPane/BookmarksSection";
import { SearchSection } from "@packages/seed-bible/seed-bible/components/TodayPane/SearchSection";
import { SocialSection } from "@packages/seed-bible/seed-bible/components/TodayPane/SocialSection";
import { VerseOfTheDaySection } from "@packages/seed-bible/seed-bible/components/TodayPane/VerseOfTheDaySection";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../../testUtils/mockI18n");
  return mockI18nManager();
});

vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/TimeContext",
  () => ({
    TimeProvider: vi.fn(({ children }: { children: ComponentChildren }) => (
      <div data-testid="time-provider">{children}</div>
    )),
  })
);

// Every section reads managers or context of its own, so they stand in for the
// real thing here — these tests are about which sections the layout renders,
// in what order, and what each one is handed.
vi.mock("@packages/seed-bible/seed-bible/components/TodayPane/Welcome", () => ({
  Welcome: vi.fn(() => <div data-testid="welcome" />),
}));

vi.mock("@packages/seed-bible/seed-bible/components/TodayPane/Header", () => ({
  Header: vi.fn(() => <div data-testid="header" />),
}));

vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/ResumeReadingSection",
  () => ({
    ResumeReadingSection: vi.fn(() => <div data-testid="section-resume" />),
  })
);

vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/BookmarksSection",
  () => ({
    BookmarksSection: vi.fn(() => <div data-testid="section-bookmarks" />),
  })
);

vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/SearchSection",
  () => ({
    SearchSection: vi.fn(() => <div data-testid="section-search" />),
  })
);

vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/SocialSection",
  () => ({
    SocialSection: vi.fn(() => <div data-testid="section-social" />),
  })
);

vi.mock(
  "@packages/seed-bible/seed-bible/components/TodayPane/VerseOfTheDaySection",
  () => ({
    VerseOfTheDaySection: vi.fn(() => (
      <div data-testid="section-verse-of-the-day" />
    )),
  })
);

const aBookmark: BookmarkStripItem = {
  id: "b1",
  name: "My bookmark",
  colorId: "orange",
  translationId: "BSB",
  bookId: "GEN",
  chapterNumber: 10,
};

describe("TodayPane", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    vi.clearAllMocks();
  });

  function setup(
    options: {
      status?: ReadingHistoryState["status"];
      bookmarks?: BookmarkStripItem[];
      signedIn?: boolean;
      isMobile?: boolean;
      customization?: SeedBibleCustomization | null;
      onClaimSample?: () => void;
      unread?: number;
    } = {}
  ) {
    const status = options.status ?? "ready";
    const readingHistory =
      status === "ready"
        ? signal<ReadingHistoryState>({
            status: "ready",
            lastReading: { bookId: "JHN", chapter: 3 },
          })
        : signal<ReadingHistoryState>({ status });
    const props = todayScreenPropsStub({
      today: todayStub({ readingHistory }),
      bookmarks: signal(options.bookmarks ?? []),
      login: loginWithName(options.signedIn === false ? undefined : "Tester"),
      isMobile: signal(options.isMobile ?? false),
      customization: signal(options.customization ?? null),
      customizationLogoUrl: signal(options.customization?.logoUrl ?? null),
      onClaimSample: options.onClaimSample,
      notifications: notificationsStub({
        unreadCount: signal(options.unread ?? 0),
      }),
    });
    act(() => render(<TodayPane {...props} />, container));
    return props;
  }

  const q = (sel: string) => container.querySelector(sel);
  const count = (sel: string) => container.querySelectorAll(sel).length;
  const todayContainer = () =>
    container.querySelector<HTMLDivElement>(".sb-today-container");

  it("nests the screen inside the time provider", () => {
    setup();
    const timeProvider = q("[data-testid='time-provider']")!;
    expect(timeProvider.querySelector(".sb-today-container")).not.toBeNull();
  });

  it("renders the sb-today-container element", () => {
    setup();
    expect(todayContainer()).not.toBeNull();
  });

  describe("Welcome vs the personalized layout", () => {
    it("renders Welcome, safe-centered, when history is empty", () => {
      setup({ status: "empty" });
      expect(q("[data-testid='welcome']")).not.toBeNull();
      expect(q("[data-testid='header']")).toBeNull();
      expect(todayContainer()!.style.alignItems).toBe("safe center");
    });

    it("shows the bell on Welcome only while something is unread", () => {
      const props = setup({ status: "empty", unread: 1 });
      const bell = q(".sb-today-notifications-button") as HTMLButtonElement;
      expect(bell).not.toBeNull();
      act(() => bell.click());
      expect(props.notifications!.openFeed).toHaveBeenCalledTimes(1);

      act(() => render(null, container));
      setup({ status: "empty", unread: 0 });
      expect(q(".sb-today-notifications-button")).toBeNull();
    });

    it("renders the personalized layout, top-aligned, while history loads", () => {
      setup({ status: "loading" });
      expect(q(".sb-today-content")).not.toBeNull();
      expect(q("[data-testid='welcome']")).toBeNull();
      expect(todayContainer()!.style.alignItems).toBe("flex-start");
    });

    it("renders the personalized layout, top-aligned, when history is ready", () => {
      setup({ status: "ready" });
      expect(q(".sb-today-content")).not.toBeNull();
      expect(q("[data-testid='welcome']")).toBeNull();
      expect(todayContainer()!.style.alignItems).toBe("flex-start");
    });
  });

  it("takes over from index.html's early placeholders once it has drawn", () => {
    document.documentElement.setAttribute(EARLY_TODAY_ATTR, "ready");
    setup({ status: "ready" });
    expect(document.documentElement.hasAttribute(EARLY_TODAY_ATTR)).toBe(false);
  });

  // The server can't see a session (it lives in `localStorage`), so it always
  // renders a signed-out reader's Welcome. `hydrate()` keeps the attributes
  // already in the page, so a signed-in reader whose client went straight to
  // the personalized layout would keep Welcome's centering.
  it("hydrates a signed-in reader's layout onto the server's Welcome without keeping its attributes", async () => {
    const serverProps = todayScreenPropsStub({
      today: todayStub({
        readingHistory: signal<ReadingHistoryState>({ status: "empty" }),
      }),
    });
    container.innerHTML = renderToString(<TodayPane {...serverProps} />);
    expect(todayContainer()!.style.alignItems).toBe("safe center");

    const clientProps = todayScreenPropsStub({
      today: todayStub({
        readingHistory: signal<ReadingHistoryState>({ status: "loading" }),
      }),
    });
    await act(async () => {
      hydrate(<TodayPane {...clientProps} />, container);
    });

    expect(q(".sb-today-content")).not.toBeNull();
    expect(q("[data-testid='welcome']")).toBeNull();
    expect(todayContainer()!.style.alignItems).toBe("flex-start");
  });

  describe("what the Seed Bible team features", () => {
    const entry: TodayFeaturedEntry = {
      kind: "readingPlan",
      locator: "ann.plan_gospels",
      title: "The Gospels",
    };

    async function showFeatured(
      overrides: Partial<TodayScreenProps> & {
        status?: ReadingHistoryState["status"];
      } = {}
    ) {
      const { status = "loading", ...rest } = overrides;
      const entries = signal<TodayFeaturedEntry[] | null>(null);
      const props = todayScreenPropsStub({
        today: todayStub({
          readingHistory: signal({ status } as ReadingHistoryState),
        }),
        featured: {
          entries,
          load: async () => {
            entries.value = [entry];
          },
        },
        ...rest,
      });
      await act(async () => {
        render(<TodayPane {...props} />, container);
      });
      return props;
    }

    it.each(["loading", "empty"] as const)(
      "shows it and opens it while history is %s",
      async (status) => {
        const props = await showFeatured({ status });

        const item = q(
          ".sb-today-recent-content-item"
        ) as HTMLButtonElement | null;
        expect(item?.textContent).toContain("The Gospels");
        act(() => item!.click());
        expect(props.onOpenFeatured).toHaveBeenCalledWith(entry);
      }
    );

    // "loading" draws the personalized layout, "empty" the Welcome screen.
    it.each(["loading", "empty"] as const)(
      "shows it on a Custom Branding's Today unless the branding hides it, while history is %s",
      async (status) => {
        const customization = signal({
          id: "c1",
          name: "Grace Church",
        } as SeedBibleCustomization);
        await showFeatured({ status, customization });
        expect(container.textContent).toContain("Featured by Seed Bible");
        expect(container.textContent).toContain("The Gospels");

        await act(async () => {
          customization.value = {
            ...customization.value,
            todayLayout: [{ type: "seedBibleFeatured", hidden: true }],
          };
        });
        expect(container.textContent).not.toContain("The Gospels");
      }
    );

    it("waits to know whether a Custom Branding is on", async () => {
      await showFeatured({
        status: "empty",
        customizationPending: signal(true),
      });
      expect(container.textContent).not.toContain("The Gospels");
    });
  });

  describe("the personalized layout", () => {
    it("renders the header", () => {
      setup();
      expect(q("[data-testid='header']")).not.toBeNull();
    });

    // Unconditional by construction: the only status that would hide it renders
    // Welcome instead, and `loading` shows the card's own placeholder.
    it("renders the resume section while history loads and once it is ready", () => {
      setup({ status: "loading" });
      expect(q("[data-testid='section-resume']")).not.toBeNull();

      act(() => render(null, container));
      setup({ status: "ready" });
      expect(q("[data-testid='section-resume']")).not.toBeNull();
    });

    it("renders the bookmarks strip when there is at least one bookmark", () => {
      setup({ bookmarks: [aBookmark] });
      expect(q("[data-testid='section-bookmarks']")).not.toBeNull();
    });

    it("omits the bookmarks strip when there are none", () => {
      setup({ bookmarks: [] });
      expect(q("[data-testid='section-bookmarks']")).toBeNull();
    });

    it("renders the verse of the day for a signed-in user", () => {
      setup({ signedIn: true });
      expect(q("[data-testid='section-verse-of-the-day']")).not.toBeNull();
    });

    // Signed out, history is always `empty` and Welcome shows instead, so the
    // personalized layout is only reachable here by forcing the status.
    it("omits the verse of the day when nobody is signed in", () => {
      setup({ signedIn: false, status: "ready" });
      expect(q(".sb-today-content")).not.toBeNull();
      expect(q("[data-testid='section-verse-of-the-day']")).toBeNull();
    });

    it("renders search and social with exactly one sb-today-divider between them", () => {
      setup();
      const order = Array.from(
        container.querySelectorAll(
          "[data-testid^='section-'], .sb-today-content > .sb-today-divider"
        )
      ).map((el) => el.getAttribute("data-testid") ?? "sb-today-divider");

      expect(order).toEqual([
        "section-resume",
        "section-verse-of-the-day",
        "section-search",
        "sb-today-divider",
        "section-social",
      ]);
      expect(count(".sb-today-divider")).toBe(1);
    });
  });

  // A dropped prop here would silently blank a whole section, and each section
  // takes a different subset — so the wiring is asserted per section.
  describe("prop wiring", () => {
    const propsOf = (component: unknown) =>
      (component as Mock).mock.calls[0]![0] as Record<string, unknown>;

    it("hands Welcome its managers and handlers", () => {
      const props = setup({ status: "empty" });
      expect(propsOf(Welcome)).toMatchObject({
        today: props.today,
        login: props.login,
        onOpenBookSelector: props.onOpenBookSelector,
        onOpenPassage: props.onOpenPassage,
        onTakeTour: props.onTakeTour,
      });
    });

    // Only the personalized layout's header row has a close button.
    it("shows Welcome without a close button", () => {
      setup({ status: "empty" });

      expect(container.querySelector(".sb-today-close-button")).toBeNull();
    });

    // The bell is in the personalized layout's header row, which Welcome
    // doesn't have.
    it("shows Welcome without a notifications bell", () => {
      setup({ status: "empty" });

      expect(
        container.querySelector(".sb-today-notifications-button")
      ).toBeNull();
    });

    it("hands each personalized section the props it needs", () => {
      const props = setup({ bookmarks: [aBookmark] });

      expect(propsOf(Header)).toMatchObject({
        login: props.login,
        notifications: props.notifications,
        onClose: props.onClose,
      });
      expect(propsOf(ResumeReadingSection)).toMatchObject({
        today: props.today,
        onOpenPassage: props.onOpenPassage,
      });
      expect(propsOf(VerseOfTheDaySection)).toMatchObject({
        today: props.today,
        onOpenPassage: props.onOpenPassage,
      });
      expect(propsOf(BookmarksSection)).toMatchObject({
        today: props.today,
        bookmarks: props.bookmarks,
        onOpenPassage: props.onOpenPassage,
      });
      expect(propsOf(SearchSection)).toMatchObject({
        today: props.today,
        isMobile: props.isMobile,
        onOpenBookSelector: props.onOpenBookSelector,
        onOpenPassage: props.onOpenPassage,
      });
      expect(propsOf(SocialSection)).toMatchObject({
        today: props.today,
        login: props.login,
        theme: props.theme,
        onOpenPassage: props.onOpenPassage,
      });
    });
  });

  describe("the Custom Branding's logo in the header", () => {
    const brand: SeedBibleCustomization = {
      id: "branding-1",
      name: "Riverside Church",
      variants: [],
      defaultVariantId: "light",
      logoUrl: "https://example.com/church-logo.png",
      about: { description: "A church on the river." },
      createdAt: 1,
      updatedAt: 1,
      extensionSettings: {},
      extensionSettingDefaults: {},
      extensionSensitiveProxies: {},
    };
    const headerLogo = () =>
      (Header as unknown as Mock).mock.lastCall?.[0].logo;

    it("hands the header a logo on a phone that opens the About card", () => {
      setup({ isMobile: true, customization: brand });

      const logoContainer = document.createElement("div");
      document.body.appendChild(logoContainer);
      act(() => render(headerLogo(), logoContainer));
      const button = logoContainer.querySelector<HTMLButtonElement>(
        "button.sb-today-header-logo"
      )!;
      expect(button.querySelector("img")?.getAttribute("src")).toBe(
        "https://example.com/church-logo.png"
      );
      act(() => button.click());

      expect(
        document.body.querySelector(".sb-brand-about-sheet")?.textContent
      ).toContain("A church on the river.");
      act(() => render(null, logoContainer));
      logoContainer.remove();
    });

    it("leaves the logo to the sidebar on a wider screen", () => {
      setup({ isMobile: false, customization: brand });

      expect(headerLogo()).toBeUndefined();
    });

    it("has no logo without a Custom Branding, or one with no logo", () => {
      setup({ isMobile: true, customization: null });
      expect(headerLogo()).toBeUndefined();

      setup({ isMobile: true, customization: { ...brand, logoUrl: null } });
      expect(headerLogo()).toBeUndefined();
    });
  });

  describe("the sample card", () => {
    const sample: SeedBibleCustomization = {
      id: "customization_grace",
      name: "Grace Fellowship",
      studioId: "studio-grace",
      variants: [],
      defaultVariantId: "light",
      createdAt: 1,
      updatedAt: 1,
      extensionSettings: {},
      extensionSettingDefaults: {},
      extensionSensitiveProxies: {},
      sample: {
        preparedFor: "Grace Fellowship",
        domain: "gracefellowship.org",
        createdBy: "craig",
        createdAt: 1,
      },
    };
    const makeItYours = () =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Make it yours"
      );

    it("says who a sample was prepared for above Welcome, and opens the claim", () => {
      const onClaimSample = vi.fn();
      setup({ status: "empty", customization: sample, onClaimSample });

      const card = q(".sb-sample-notice")!;
      expect(card.textContent).toContain(
        "Prepared for Grace Fellowship by AO Lab"
      );
      expect(card.nextElementSibling?.getAttribute("data-testid")).toBe(
        "welcome"
      );

      act(() => makeItYours()!.click());
      expect(onClaimSample).toHaveBeenCalledTimes(1);
    });

    it("explains claiming under the greeting of the personalized layout", () => {
      const onClaimSample = vi.fn();
      setup({ status: "ready", customization: sample, onClaimSample });

      const card = q(".sb-sample-notice")!;
      expect(card.textContent).toContain("A Bible made for Grace Fellowship");
      expect(card.textContent).toContain(
        "Claim it with an email address at gracefellowship.org"
      );
      expect(card.previousElementSibling?.getAttribute("data-testid")).toBe(
        "header"
      );

      act(() => makeItYours()!.click());
      expect(onClaimSample).toHaveBeenCalledTimes(1);
    });

    it("isn't there for a branding that isn't a sample", () => {
      setup({
        status: "ready",
        customization: { ...sample, sample: undefined },
        onClaimSample: vi.fn(),
      });
      expect(q(".sb-sample-notice")).toBeNull();

      setup({ status: "empty", customization: null, onClaimSample: vi.fn() });
      expect(q(".sb-sample-notice")).toBeNull();
    });

    it("isn't there when the sample can't be claimed here", () => {
      setup({ status: "ready", customization: sample });
      expect(q(".sb-sample-notice")).toBeNull();
      expect(makeItYours()).toBeUndefined();
    });
  });
});
