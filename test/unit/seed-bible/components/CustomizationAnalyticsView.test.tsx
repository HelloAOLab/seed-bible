import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { CustomizationAnalyticsView } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationAnalyticsView";
import {
  createCustomizationsManager,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { createCustomizationVariantSelectionsManager } from "@packages/seed-bible/seed-bible/managers/CustomizationVariantSelectionsManager";
import { createCustomizationExtensionPreferencesManager } from "@packages/seed-bible/seed-bible/managers/CustomizationExtensionPreferencesManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

function makeCustomization(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "customization_1",
    name: "Grace Church",
    variants: [
      {
        id: "variant-1",
        name: "Light",
        baseTheme: "light",
        themes: {},
        highlightColors: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    defaultVariantId: "variant-1",
    logoUrl: null,
    icons: {},
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    ...overrides,
  };
}

const SESSION_KEY = "vSK1.dXNlci0x.c2Vzc2lvbg==.c2VjcmV0.MTAwMDAwMDAwMDAwMA==";

/** Waits for the analytics request and the re-render after it. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

interface AnalyticsRequest {
  url: string;
  authorization: string | null;
  body: Record<string, unknown>;
}

/**
 * The real customizations manager, signed in as `user-1`, with the site's
 * analytics endpoint (the only thing the screen talks to) answered by
 * `respond`.
 */
async function renderAnalytics(
  customization: SeedBibleCustomization,
  respond: (request: AnalyticsRequest) => { status: number; body: unknown },
  options: {
    studios?: string[];
    signedIn?: boolean;
    /** Translations the Bible API can be asked about, by ID. */
    translations?: Record<string, { name: string; books: [string, string][] }>;
    /** Book names in the translation the editor reads. */
    bookNames?: [string, string][];
  } = {}
) {
  const os = CasualOSManager();
  if (options.signedIn !== false) {
    os.sessionKey.value = SESSION_KEY;
  }
  vi.spyOn(os, "listStudios").mockResolvedValue({
    success: true,
    studios: (options.studios ?? []).map((studioId) => ({
      studioId,
      role: "admin" as const,
      displayName: "",
    })),
  });
  vi.spyOn(os, "listAllDataByMarker").mockImplementation(async (record) => ({
    success: true,
    items:
      record === (customization.studioId ?? "user-1")
        ? [{ address: customization.id, data: customization }]
        : [],
  }));
  vi.spyOn(os, "getData").mockResolvedValue({
    success: false,
    errorCode: "data_not_found",
    errorMessage: "",
  });

  const requests: AnalyticsRequest[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const request = {
      url: String(input),
      authorization: headers.Authorization ?? null,
      body: JSON.parse(String(init?.body ?? "{}")),
    };
    requests.push(request);
    const { status, body } = respond(request);
    return new Response(JSON.stringify(body), { status });
  });

  const login = {
    userId: signal("user-1"),
    authBot: signal(null),
    profile: signal(null),
    cachedProfile: signal(null),
    localConfig: signal({}),
  } as unknown as LoginManager;
  const settings = {
    settings: signal({ themeId: "light" }),
  } as unknown as SettingsManager;
  const customizations = createCustomizationsManager(
    os,
    login,
    createTheme(settings),
    createNavigationManager({ initialHref: "http://localhost/" }),
    createCustomizationVariantSelectionsManager(os, login),
    createCustomizationExtensionPreferencesManager(os, login)
  );
  await customizations.load();
  customizations.startEditing(customization.id);
  const availableTranslations = signal<{ id: string; name: string }[]>([]);
  const translationBooks = signal(new Map<string, unknown>());
  const state = {
    today: { bookNames: signal(new Map(options.bookNames ?? [])) },
    bibleData: {
      availableTranslations,
      translationBooks,
      // Like the real one, asking for a translation's books also makes its
      // name known.
      getTranslationBooks: async (id: string) => {
        const translation = options.translations?.[id];
        if (!translation) {
          throw new Error("Translation not found");
        }
        const books = translation.books.map(([bookId, name]) => ({
          id: bookId,
          name,
        }));
        translationBooks.value = new Map([[id, { books }]]);
        availableTranslations.value = [{ id, name: translation.name }];
      },
    },
    customizations,
    login,
    i18n: { language: signal("en") },
  } as unknown as SeedBibleState;

  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    render(<CustomizationAnalyticsView state={state} />, container);
  });
  await settle();

  return {
    container,
    requests,
    statValue: (label: string) =>
      Array.from(container.querySelectorAll(".sb-cz-analytics-stat"))
        .find((stat) => stat.querySelector("dt")?.textContent === label)
        ?.querySelector("dd")?.textContent,
    statDetail: (label: string) =>
      Array.from(container.querySelectorAll(".sb-cz-analytics-stat"))
        .find((stat) => stat.querySelector("dt")?.textContent === label)
        ?.querySelectorAll("dd")[1]?.textContent,
    buttonNamed: (name: string) =>
      Array.from(container.querySelectorAll("button")).find((button) =>
        button.textContent?.includes(name)
      ),
    cleanup: () => {
      render(null, container);
      container.remove();
    },
  };
}

const NUMBERS = {
  success: true,
  analytics: {
    days: 30,
    timeZone: "UTC",
    pageViews: 1234,
    uniqueUsers: 56,
    sessions: 80,
    averageSessionSeconds: 200,
    daily: [
      {
        date: "2026-12-01",
        pageViews: 1000,
        uniqueUsers: 40,
        sessions: 60,
        averageSessionSeconds: 180,
      },
      {
        date: "2026-12-02",
        pageViews: 0,
        uniqueUsers: 0,
        sessions: 0,
        averageSessionSeconds: null,
      },
      {
        date: "2026-12-03",
        pageViews: 234,
        uniqueUsers: 20,
        sessions: 20,
        averageSessionSeconds: 260,
      },
    ],
  },
};

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe("CustomizationAnalyticsView", () => {
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    vi.restoreAllMocks();
  });

  it("shows page views, unique users and average session for the last 30 days", async () => {
    const view = await renderAnalytics(makeCustomization(), () => ({
      status: 200,
      body: NUMBERS,
    }));
    cleanup = view.cleanup;

    expect(view.statValue("Page views")).toBe("1,234");
    expect(view.statValue("Unique users")).toBe("56");
    expect(view.statValue("Average session")).toBe("3m 20s");
    expect(view.requests).toEqual([
      {
        url: "http://localhost:3000/api/customization-analytics",
        authorization: `Bearer ${SESSION_KEY}`,
        body: {
          recordName: "user-1",
          id: "customization_1",
          days: 30,
          timeZone: TIME_ZONE,
        },
      },
    ]);
  });

  function withReading(reading: unknown) {
    return () => ({
      status: 200,
      body: { ...NUMBERS, analytics: { ...NUMBERS.analytics, reading } },
    });
  }
  const BSB = {
    name: "Berean Standard Bible",
    books: [
      ["JHN", "John"],
      ["TOB", "Tobit"],
    ] as [string, string][],
  };

  it("names the book visitors spent the most time in and their favorite translation", async () => {
    const view = await renderAnalytics(
      makeCustomization(),
      withReading({
        topBook: { bookId: "JHN", seconds: 5400 },
        favoriteTranslation: { translationId: "BSB", readers: 1234 },
      }),
      { translations: { BSB }, bookNames: [["JHN", "Juan"]] }
    );
    cleanup = view.cleanup;

    // The book is named as the editor's own Bible names it.
    expect(view.statValue("Most time spent in")).toBe("Juan");
    expect(view.statDetail("Most time spent in")).toBe("1h 30m of reading");
    expect(view.statValue("Favorite translation")).toBe(
      "Berean Standard Bible"
    );
    expect(view.statDetail("Favorite translation")).toBe(
      "Read by 1,234 people"
    );
  });

  it("names a book the editor's own translation doesn't have", async () => {
    const view = await renderAnalytics(
      makeCustomization(),
      withReading({
        topBook: { bookId: "TOB", seconds: 60 },
        favoriteTranslation: { translationId: "BSB", readers: 1 },
      }),
      { translations: { BSB }, bookNames: [["JHN", "John"]] }
    );
    cleanup = view.cleanup;

    expect(view.statValue("Most time spent in")).toBe("Tobit");
  });

  it("falls back to IDs when a translation can't be looked up", async () => {
    const view = await renderAnalytics(
      makeCustomization(),
      withReading({
        topBook: { bookId: "JHN", seconds: 60 },
        favoriteTranslation: { translationId: "GONE", readers: 2 },
      })
    );
    cleanup = view.cleanup;

    expect(view.statValue("Most time spent in")).toBe("JHN");
    expect(view.statValue("Favorite translation")).toBe("GONE");
  });

  it("shows dashes when nobody has read anything yet", async () => {
    const view = await renderAnalytics(
      makeCustomization(),
      withReading({ topBook: null, favoriteTranslation: null })
    );
    cleanup = view.cleanup;

    expect(view.statValue("Most time spent in")).toBe("—");
    expect(view.statDetail("Most time spent in")).toBeUndefined();
    expect(view.statValue("Favorite translation")).toBe("—");
  });

  it("leaves the reading cards out when the server couldn't work them out", async () => {
    const view = await renderAnalytics(makeCustomization(), withReading(null));
    cleanup = view.cleanup;

    expect(view.statValue("Page views")).toBe("1,234");
    expect(view.statValue("Most time spent in")).toBeUndefined();
    expect(view.statValue("Favorite translation")).toBeUndefined();
  });

  function withTopContent(topContent: unknown) {
    return () => ({
      status: 200,
      body: { ...NUMBERS, analytics: { ...NUMBERS.analytics, topContent } },
    });
  }

  it("lists the most opened content, with watch time for what was watched", async () => {
    const view = await renderAnalytics(
      makeCustomization(),
      withTopContent([
        {
          itemId: "a",
          title: "The Good Shepherd",
          kind: "video",
          openedBy: 1200,
          opens: 1500,
          watchedBy: 5,
          watchedSeconds: 5400,
        },
        {
          itemId: "b",
          title: "Advent article",
          kind: "link",
          openedBy: 1,
          opens: 1,
          watchedBy: 0,
          watchedSeconds: 0,
        },
      ])
    );
    cleanup = view.cleanup;

    const rows = Array.from(
      view.container.querySelectorAll(".sb-cz-analytics-content-item")
    ).map((row) => row.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("The Good Shepherd");
    expect(rows[0]).toContain("Opened by 1,200 people");
    expect(rows[0]).toContain("Watched for 1h 30m by 5 people");
    expect(rows[1]).toContain("Opened by 1 person");
    expect(rows[1]).not.toContain("Watched");
  });

  it("says so when no content has been opened, and nothing when the server couldn't tell", async () => {
    const empty = await renderAnalytics(
      makeCustomization(),
      withTopContent([])
    );
    expect(empty.container.textContent).toContain(
      "Nothing from your content library has been opened in this time."
    );
    empty.cleanup();

    const unknown = await renderAnalytics(
      makeCustomization(),
      withTopContent(null)
    );
    cleanup = unknown.cleanup;
    expect(unknown.container.textContent).not.toContain("Top content");
  });

  it("asks again for the range picked", async () => {
    const view = await renderAnalytics(makeCustomization(), ({ body }) => ({
      status: 200,
      body: {
        ...NUMBERS,
        analytics: { ...NUMBERS.analytics, days: body.days, pageViews: 7 },
      },
    }));
    cleanup = view.cleanup;

    act(() => {
      view.buttonNamed("Last 7 days")!.click();
    });
    await settle();

    expect(view.requests.map((request) => request.body.days)).toEqual([30, 7]);
    expect(view.statValue("Page views")).toBe("7");
  });

  it("looks a shared customization up in its studio, with where it moved from", async () => {
    const view = await renderAnalytics(
      makeCustomization({
        studioId: "studio-1",
        movedFromRecordName: "user-1",
      }),
      () => ({ status: 200, body: NUMBERS }),
      { studios: ["studio-1"] }
    );
    cleanup = view.cleanup;

    expect(view.requests[0]?.body).toEqual({
      recordName: "studio-1",
      id: "customization_1",
      movedFromRecordName: "user-1",
      days: 30,
      timeZone: TIME_ZONE,
    });
  });

  it("draws each number's trend over the period, and reads a day out", async () => {
    const view = await renderAnalytics(makeCustomization(), () => ({
      status: 200,
      body: NUMBERS,
    }));
    cleanup = view.cleanup;

    const charts = Array.from(
      view.container.querySelectorAll<HTMLElement>(".sb-trend-plot")
    );
    expect(charts.map((chart) => chart.getAttribute("aria-label"))).toEqual([
      "Page views by day",
      "Unique users by day",
      "Average session by day",
    ]);
    expect(charts[0]!.closest(".sb-trend")!.textContent).toContain("Dec 1");
    expect(charts[0]!.closest(".sb-trend")!.textContent).toContain("Dec 3");

    // Arrow keys step back from today; the quiet day has no average to give.
    const sessionChart = charts[2]!;
    act(() => {
      sessionChart.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })
      );
    });
    expect(sessionChart.querySelector("[role=status]")?.textContent).toBe(
      "No visitsDec 2"
    );
    act(() => {
      sessionChart.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true })
      );
    });
    expect(sessionChart.querySelector("[role=status]")?.textContent).toBe(
      "3m 0sDec 1"
    );
  });

  it("shows every day's numbers as a table, newest first", async () => {
    const view = await renderAnalytics(makeCustomization(), () => ({
      status: 200,
      body: NUMBERS,
    }));
    cleanup = view.cleanup;

    act(() => {
      view.buttonNamed("Show as table")!.click();
    });

    const rows = Array.from(
      view.container.querySelectorAll(".sb-cz-analytics-table tbody tr")
    ).map((row) => Array.from(row.children).map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["Dec 3", "234", "20", "4m 20s"],
      ["Dec 2", "0", "0", "—"],
      ["Dec 1", "1,000", "40", "3m 0s"],
    ]);
    expect(view.container.querySelector(".sb-trend")).toBeNull();
    expect(view.buttonNamed("Show as charts")).toBeDefined();
  });

  it("still shows the totals from a server that has no daily numbers yet", async () => {
    const { daily: _daily, timeZone: _timeZone, ...totals } = NUMBERS.analytics;
    const view = await renderAnalytics(makeCustomization(), () => ({
      status: 200,
      body: { success: true, analytics: totals },
    }));
    cleanup = view.cleanup;

    expect(view.statValue("Page views")).toBe("1,234");
    expect(view.container.querySelector(".sb-trend")).toBeNull();
    expect(view.buttonNamed("Show as table")).toBeUndefined();
  });

  it("keeps the last numbers up, dimmed, while another range loads", async () => {
    let answer: ((value: { status: number; body: unknown }) => void) | null =
      null;
    const view = await renderAnalytics(makeCustomization(), () => ({
      status: 200,
      body: NUMBERS,
    }));
    cleanup = view.cleanup;
    vi.mocked(globalThis.fetch).mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = ({ status, body }) =>
            resolve(new Response(JSON.stringify(body), { status }));
        })
    );

    act(() => {
      view.buttonNamed("Last 7 days")!.click();
    });
    await settle();

    const results = view.container.querySelector(".sb-cz-analytics-results");
    expect(results?.getAttribute("aria-busy")).toBe("true");
    expect(view.statValue("Page views")).toBe("1,234");

    answer!({
      status: 200,
      body: { ...NUMBERS, analytics: { ...NUMBERS.analytics, pageViews: 9 } },
    });
    await settle();
    expect(view.statValue("Page views")).toBe("9");
    expect(results?.getAttribute("aria-busy")).toBe("false");
  });

  it("shows a dash rather than 0s when nobody has visited", async () => {
    const view = await renderAnalytics(makeCustomization(), () => ({
      status: 200,
      body: {
        success: true,
        analytics: {
          days: 30,
          pageViews: 0,
          uniqueUsers: 0,
          sessions: 0,
          averageSessionSeconds: 0,
        },
      },
    }));
    cleanup = view.cleanup;

    expect(view.statValue("Page views")).toBe("0");
    expect(view.statValue("Average session")).toBe("—");
  });

  it("says why the numbers can't be shown, and tries again on request", async () => {
    let status = 403;
    const view = await renderAnalytics(makeCustomization(), () =>
      status === 200
        ? { status, body: NUMBERS }
        : { status, body: { success: false, errorCode: "not_authorized" } }
    );
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain(
      "Only people who can edit this Custom Branding can see its analytics."
    );

    status = 200;
    act(() => {
      view.buttonNamed("Try again")!.click();
    });
    await settle();

    expect(view.statValue("Unique users")).toBe("56");
  });

  it("explains a server without analytics set up", async () => {
    const view = await renderAnalytics(makeCustomization(), () => ({
      status: 503,
      body: { success: false, errorCode: "not_configured" },
    }));
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain(
      "Analytics aren't available on this server yet."
    );
  });

  it("asks a signed-out editor to sign in without calling the server", async () => {
    const view = await renderAnalytics(
      makeCustomization(),
      () => ({ status: 200, body: NUMBERS }),
      { signedIn: false }
    );
    cleanup = view.cleanup;

    expect(view.container.textContent).toContain(
      "Sign in again to see analytics."
    );
    expect(view.requests).toEqual([]);
  });
});
