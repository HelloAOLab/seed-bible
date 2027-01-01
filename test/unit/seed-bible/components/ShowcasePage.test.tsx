import { computed, signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ShowcasePage } from "@packages/seed-bible/seed-bible/components/ShowcasePage/ShowcasePage";
import { createContentImportClient } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/customizationModel";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createReadingPlan } from "@packages/seed-bible/seed-bible/managers/readingPlanSchema";
import { buildSharedPagePath } from "@packages/seed-bible/seed-bible/managers/SharedPagePath";
import { createShowcaseManager } from "@packages/seed-bible/seed-bible/managers/ShowcaseManager";
import type { TodayLayout } from "@packages/seed-bible/seed-bible/managers/todayLayout";
import { todayScreenPropsStub, todayStub } from "../testUtils/todayStubs";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const STUDIO = "studio-grace";
const BRANDING = "customization_grace";
const TOKEN = "tok_123";

function sampleBranding(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: BRANDING,
    name: "Grace Fellowship Bible",
    studioId: STUDIO,
    variants: [],
    defaultVariantId: "v",
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    defaultTranslationId: "ESV",
    sample: {
      preparedFor: "Grace Fellowship",
      domain: "gracefellowship.org",
      createdBy: "craig",
      createdAt: 1,
    },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function showcaseBody(overrides: Record<string, unknown> = {}) {
  return {
    token: TOKEN,
    studioId: STUDIO,
    brandingId: BRANDING,
    preparedFor: "Grace Fellowship",
    note: "Pastor Dan, we built this from your sermons on John.",
    contact: { name: "Craig", email: "craig@aolab.example" },
    passage: {
      translation: "BSB",
      book: "JHN",
      chapter: 3,
      verses: "16-17",
      label: "John 3:16-17",
    },
    claimed: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

/** The import worker's showcase endpoints. */
function fakeWorker(answer: () => Response) {
  const requests: { method: string; path: string }[] = [];
  let removeAnswer: () => Response = () => Response.json({ removed: true });
  const fetchImpl: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    requests.push({ method, path });
    if (method === "GET" && path === `/showcases/${TOKEN}`) {
      return answer();
    }
    if (method === "POST" && path === `/showcases/${TOKEN}/remove`) {
      return removeAnswer();
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  return {
    requests,
    fetchImpl,
    failRemoving(response: () => Response) {
      removeAnswer = response;
    },
  };
}

const PLAYLIST_RECORD = "user.craig";
const PLAYLIST_ID = "series_john";

function seriesPlaylist(overrides: Record<string, unknown> = {}) {
  return {
    id: PLAYLIST_ID,
    recordName: PLAYLIST_RECORD,
    authorUserId: "craig",
    title: "Life in His Name",
    description: "Our fall series through the Gospel of John.",
    heroImageUrl: "https://cdn.test/john.jpg",
    items: [],
    passages: [],
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides,
  };
}

const PLAN_ADDRESS = "plan_john";

function seriesPlan(overrides: Record<string, unknown> = {}) {
  return createReadingPlan(PLAYLIST_RECORD, "craig", PLAN_ADDRESS, 1, {
    title: "A Week in John",
    description: "One message a day.",
    ...overrides,
  });
}

function createState(
  answer: () => Response = () => Response.json(showcaseBody()),
  options: {
    isMobile?: boolean;
    customization?: SeedBibleCustomization | null;
    /** The page's background color, in the branding's theme. */
    background?: string;
    /** The records the page can read, by `{recordName}/{address}`. */
    records?: Record<string, unknown>;
    getVerseOfTheDay?: () => Promise<null>;
    userId?: string;
  } = {}
) {
  const records = options.records ?? {};
  const worker = fakeWorker(answer);
  const service = createContentImportClient(
    "https://import.test",
    worker.fetchImpl
  );
  const showcase = createShowcaseManager({
    token: TOKEN,
    service,
    getData: async (recordName: string, address: string) => {
      const key = `${recordName}/${address}`;
      return key in records
        ? { success: true, data: records[key] }
        : { success: false };
    },
  });
  const activeCustomization = signal(
    options.customization === undefined
      ? sampleBranding()
      : options.customization
  );
  // The app's own Today screen, whose branding sections the showcase shows.
  const activeLogoUrl = signal("https://cdn.test/grace.png");
  const todayScreen = todayScreenPropsStub({
    customization: activeCustomization,
    customizationLogoUrl: activeLogoUrl,
    today: todayStub({
      getTranslationBooks: async () =>
        ({
          books: [
            {
              id: "JHN",
              name: "John",
              commonName: "John",
              numberOfChapters: 21,
            },
            {
              id: "PSA",
              name: "Psalms",
              commonName: "Psalms",
              numberOfChapters: 150,
            },
          ],
        }) as never,
      getVerseOfTheDay: options.getVerseOfTheDay ?? (async () => null),
      translationBooks: signal(new Map()),
    }),
  });
  const pickedVariantId = signal<string | null>(null);
  const activeVariant = computed(() => {
    const variants = activeCustomization.value?.variants ?? [];
    return variants.find((v) => v.id === pickedVariantId.value) ?? variants[0];
  });
  const state = {
    customizations: {
      activeCustomization,
      activeVariant,
      selectActiveVariant: async (id: string) => {
        pickedVariantId.value = id;
      },
      activeLogoUrl,
      activeResolvedTheme: signal({
        variables: { background: options.background ?? "#f8fafc" },
      }),
      initialCustomizationLoadSettled: signal(true),
    },
    getTodayScreenProps: () => todayScreen,
    contentImportService: service,
    i18n: { language: signal("en") },
    login: { userId: signal(options.userId ?? null) },
    app: { isMobile: signal(options.isMobile ?? false) },
  } as unknown as SeedBibleState;
  return { state, showcase, worker };
}

const createStateWith =
  (...args: Parameters<typeof createState>) =>
  () =>
    createState(...args);

describe("ShowcasePage", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
  });

  async function show({ state, showcase }: ReturnType<typeof createState>) {
    await act(async () => {
      render(<ShowcasePage state={state} showcase={showcase} />, container);
    });
    // The worker answers asynchronously.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const button = (text: string) =>
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === text
    )!;
  const link = (text: string) =>
    [...container.querySelectorAll("a")].find(
      (a) => a.textContent?.trim() === text
    )!;
  const frames = () =>
    [...container.querySelectorAll("iframe")].map(
      (frame) => new URL(frame.getAttribute("src")!, "https://seedbible.org")
    );

  it("introduces the sample with its maker's note, and links to open and claim it", async () => {
    const ctx = createState();
    await show(ctx);

    const text = container.textContent!;
    expect(text).toContain("A private preview for Grace Fellowship");
    expect(text).toContain("Meet the Grace Fellowship Bible");
    expect(text).toContain(
      "Pastor Dan, we built this from your sermons on John."
    );
    expect(
      container.querySelector(".sb-showcase-note figcaption")?.textContent
    ).toBe("Craig");
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.test/grace.png"
    );
    expect(link("Open your Bible").getAttribute("href")).toBe(
      `/en/today?customization=${STUDIO}.${BRANDING}`
    );
    expect(link("Make it yours").getAttribute("href")).toBe(
      `/en/today?customization=${STUDIO}.${BRANDING}&claim=1`
    );
    expect(link("Questions? Talk to Craig").getAttribute("href")).toBe(
      "mailto:craig@aolab.example"
    );
  });

  describe("analytics", () => {
    const capture = vi.fn();

    beforeEach(() => {
      capture.mockReset();
      (globalThis as any).posthog = { capture };
    });

    afterEach(() => {
      delete (globalThis as any).posthog;
    });

    it("records one visit to the sample, marked as the showcase page", async () => {
      const ctx = createState();
      await show(ctx);
      await act(async () => ctx.showcase.load());

      expect(capture.mock.calls).toEqual([
        [
          "sample_branding_viewed",
          {
            customization_id: `${STUDIO}.${BRANDING}`,
            sample_page: "showcase",
          },
        ],
      ]);
    });

    it.each([
      [
        "claimed",
        createStateWith(() => Response.json(showcaseBody({ claimed: true }))),
      ],
      [
        "missing",
        createStateWith(() =>
          Response.json({ error: "not_found" }, { status: 404 })
        ),
      ],
      [
        "whose branding is gone",
        createStateWith(() => Response.json(showcaseBody()), {
          customization: null,
        }),
      ],
      [
        "read before its sample was claimed in this tab",
        createStateWith(() => Response.json(showcaseBody()), {
          customization: sampleBranding({ sample: undefined }),
        }),
      ],
      [
        "opened by the sample's own maker",
        createStateWith(() => Response.json(showcaseBody()), {
          userId: sampleBranding().sample!.createdBy,
        }),
      ],
    ])("records no visit for a showcase that is %s", async (_case, create) => {
      await show(create());

      expect(capture).not.toHaveBeenCalled();
    });
  });

  it("signs the note with the contact's profile picture", async () => {
    const contact = { name: "Craig Anders", email: null, userId: "user_craig" };
    await show(
      createState(() => Response.json(showcaseBody({ contact })), {
        records: {
          "user_craig/profile": {
            name: "Craig",
            pictureUrl: "https://cdn.test/craig.jpg",
          },
        },
      })
    );

    const signature = container.querySelector(".sb-showcase-note figcaption")!;
    expect(signature.textContent).toBe("Craig Anders");
    expect(signature.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.test/craig.jpg"
    );
  });

  it("lays out only the note's signature as a signature", async () => {
    await show(createState());

    expect(
      [...container.querySelectorAll(".sb-showcase-note-signature")].map(
        (el) => el.textContent
      )
    ).toEqual(["Craig"]);
  });

  it("signs the note with a signature, then the name, then the title", async () => {
    const contact = {
      name: "Craig Bradley",
      email: null,
      title: "Executive Director at AO Lab",
      signatureUrl: "https://cdn.test/signature.png",
    };
    await show(createState(() => Response.json(showcaseBody({ contact }))));

    const signature = container.querySelector(".sb-showcase-note figcaption")!;
    expect(signature.firstElementChild?.getAttribute("src")).toBe(
      "https://cdn.test/signature.png"
    );
    expect(signature.textContent).toBe(
      "Craig BradleyExecutive Director at AO Lab"
    );
    expect(
      container.querySelector(".sb-showcase-footer")?.textContent
    ).toContain("Questions? Talk to Craig Bradley");
    expect(
      container.querySelector(".sb-showcase-footer")?.textContent
    ).not.toContain("Executive Director");
  });

  describe("with a note heading", () => {
    const letter = (overrides: Record<string, unknown> = {}) =>
      showcaseBody({ noteHeading: "Dear Grace team,", ...overrides });
    const variant = (id: string, baseTheme: string) => ({
      id,
      name: id,
      baseTheme,
      themes: {},
      highlightColors: {},
      createdAt: 1,
      updatedAt: 1,
    });

    it("opens as a signed letter in place of the headline", async () => {
      await show(createState(() => Response.json(letter())));

      expect(container.querySelector("h1")?.textContent).toBe(
        "Dear Grace team,"
      );
      const text = container.textContent!;
      expect(text).toContain("A private preview for Grace Fellowship");
      expect(text).not.toContain("Meet the");
      expect(text).not.toContain("We set up Seed Bible");
      expect(
        text.split("Pastor Dan, we built this from your sermons on John.")
      ).toHaveLength(2);
      expect(
        container.querySelector(".sb-showcase-letter")!.textContent
      ).toMatch(/sermons on John\.Craig/);
      expect(frames()).toHaveLength(2);
    });

    it("says what the page is when there's no note", async () => {
      await show(createState(() => Response.json(letter({ note: null }))));

      expect(container.querySelector("h1")?.textContent).toBe(
        "Dear Grace team,"
      );
      expect(container.textContent).toContain("We set up Seed Bible");
    });

    it("shows the signature in place of the profile picture", async () => {
      const contact = {
        name: "Craig Bradley",
        email: null,
        userId: "user_craig",
        signatureUrl: null as string | null,
      };
      const records = {
        "user_craig/profile": {
          name: "Craig",
          pictureUrl: "https://cdn.test/craig.jpg",
        },
      };
      const pictures = () =>
        [...container.querySelectorAll(".sb-showcase-letter section img")].map(
          (img) => img.getAttribute("src")
        );

      await show(
        createState(() => Response.json(letter({ contact })), { records })
      );
      expect(pictures()).toEqual(["https://cdn.test/craig.jpg"]);

      act(() => render(null, container));
      contact.signatureUrl = "https://cdn.test/signature.png";
      await show(
        createState(() => Response.json(letter({ contact })), { records })
      );
      expect(pictures()).toEqual(["https://cdn.test/signature.png"]);
    });

    it("shows the profile picture when the signature doesn't load", async () => {
      await show(
        createState(() =>
          Response.json(
            letter({
              contact: {
                name: "Craig Bradley",
                email: null,
                userId: "user_craig",
                signatureUrl: "https://cdn.test/signature.png",
              },
            })
          )
        )
      );

      act(() => {
        container
          .querySelector('img[src="https://cdn.test/signature.png"]')!
          .dispatchEvent(new Event("error"));
      });

      expect(
        container.querySelector('img[src="https://cdn.test/signature.png"]')
      ).toBeNull();
      expect(
        container.querySelector(".sb-showcase-letter .sb-showcase-note-avatar")
      ).not.toBeNull();
    });

    it("jumps to the preview when the device asks for less motion", async () => {
      await show(createState(() => Response.json(letter())));
      const behaviors: unknown[] = [];
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = (options) => {
        behaviors.push((options as ScrollIntoViewOptions).behavior);
      };
      let reduce = false;
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: reduce && query === "(prefers-reduced-motion: reduce)",
      }));
      try {
        const prompt = [...container.querySelectorAll("button")].find((b) =>
          b.textContent?.includes("See it below")
        )!;
        act(() => prompt.click());
        reduce = true;
        act(() => prompt.click());
      } finally {
        Element.prototype.scrollIntoView = original;
        vi.unstubAllGlobals();
      }

      expect(behaviors).toEqual(["smooth", "auto"]);
    });

    it("doesn't count a Christmas theme as a light look", async () => {
      await show(
        createState(() => Response.json(letter()), {
          customization: sampleBranding({
            variants: [variant("night", "dark"), variant("xmas", "christmas")],
            defaultVariantId: "xmas",
            defaultDarkVariantId: "night",
          }),
        })
      );

      expect(
        container.querySelector('button[aria-label^="Switch to"]')
      ).toBeNull();
    });

    it("scrolls to the preview from the prompt under the letter", async () => {
      await show(createState(() => Response.json(letter())));
      const scrolledTo: Element[] = [];
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolledTo.push(this);
      };
      try {
        const prompt = [...container.querySelectorAll("button")].find((b) =>
          b.textContent?.includes("See it below")
        )!;
        act(() => prompt.click());
      } finally {
        Element.prototype.scrollIntoView = original;
      }

      expect(scrolledTo).toHaveLength(1);
      expect(scrolledTo[0]!.querySelector("h2")?.textContent).toBe(
        "Where your people start their day"
      );
    });

    it("switches between the sample's light and dark looks", async () => {
      await show(
        createState(() => Response.json(letter()), {
          customization: sampleBranding({
            variants: [variant("day", "light"), variant("night", "dark")],
            defaultVariantId: "day",
            defaultLightVariantId: "day",
            defaultDarkVariantId: "night",
          }),
        })
      );
      const press = (label: string) =>
        act(() =>
          container
            .querySelector<HTMLElement>(`button[aria-label="${label}"]`)!
            .click()
        );

      press("Switch to dark");
      press("Switch to light");
      expect(
        container.querySelector('button[aria-label="Switch to dark"]')
      ).not.toBeNull();
    });

    it("has no look to switch to when the sample only has one", async () => {
      await show(
        createState(() => Response.json(letter()), {
          customization: sampleBranding({
            variants: [variant("day", "light")],
            defaultVariantId: "day",
          }),
        })
      );

      expect(
        container.querySelector('button[aria-label^="Switch to"]')
      ).toBeNull();
    });
  });

  describe("signature image", () => {
    const contact = {
      name: "Craig Bradley",
      email: null,
      signatureUrl: "https://cdn.test/signature.png",
    };
    const ink = () =>
      container.querySelector<HTMLImageElement>(
        '.sb-showcase-note img[src="https://cdn.test/signature.png"]'
      );

    it.each([
      ["#f8fafc", "0"],
      ["#0b1a3a", "1"],
      ["rgb(11, 26, 58)", "1"],
      // Can't be measured, so the base theme decides.
      ["transparent", ""],
    ])(
      "on a %s background, inverts the ink by '%s'",
      async (background, by) => {
        await show(
          createState(() => Response.json(showcaseBody({ contact })), {
            background,
          })
        );

        expect(ink()!.style.getPropertyValue("--sb-showcase-ink-invert")).toBe(
          by
        );
      }
    );

    it("leaves out one that doesn't load", async () => {
      await show(createState(() => Response.json(showcaseBody({ contact }))));

      act(() => {
        ink()!.dispatchEvent(new Event("error"));
      });

      expect(ink()).toBeNull();
      expect(
        container.querySelector(".sb-showcase-note figcaption")?.textContent
      ).toBe("Craig Bradley");
    });
  });

  it("shows the contact's initials when their profile has no picture", async () => {
    const contact = { name: "Craig Anders", email: null, userId: "user_craig" };
    await show(
      createState(() => Response.json(showcaseBody({ contact })), {
        records: { "user_craig/profile": { name: "Craig" } },
      })
    );

    const signature = container.querySelector(".sb-showcase-note figcaption")!;
    expect(signature.querySelector("img")).toBeNull();
    expect(signature.textContent).toBe("CACraig Anders");
  });

  it("doesn't say Bible twice for a branding named as one", async () => {
    await show(createState());
    expect(container.querySelector("h1")?.textContent).toBe(
      "Meet the Grace Fellowship Bible"
    );

    act(() => render(null, container));
    await show(
      createState(undefined, {
        customization: sampleBranding({ name: "Grace Fellowship" }),
      })
    );
    expect(container.querySelector("h1")?.textContent).toBe(
      "Meet the Grace Fellowship Bible"
    );
  });

  it("embeds the sample's reader at its passage, in a light and a dark look", async () => {
    await show(createState());

    const [light, dark] = frames();
    for (const frame of [light!, dark!]) {
      expect(frame.pathname).toBe("/en/BSB/john/3");
      expect(frame.searchParams.get("verse")).toBe("16-17");
      // A desktop frame, which shows the app's sidebar and toolbar.
      expect(frame.searchParams.get("embed")).toBe("showcase-desktop");
      expect(frame.searchParams.get("customization")).toBe(
        `${STUDIO}.${BRANDING}`
      );
      expect(frame.searchParams.has("showcase")).toBe(false);
    }
    expect(light!.searchParams.get("app.themeId")).toBe("light");
    expect(dark!.searchParams.get("app.themeId")).toBe("dark");
  });

  it("opens at John 3 in the branding's translation when the showcase names no passage", async () => {
    await show(
      createState(() => Response.json(showcaseBody({ passage: null })))
    );

    expect(frames()[0]!.pathname).toBe("/en/ESV/john/3");
    expect(frames()[0]!.searchParams.has("verse")).toBe(false);
  });

  it("shows what the ministry can do with it: read together and see who's reading", async () => {
    await show(createState());

    expect(
      [...container.querySelectorAll("h2")].map((h) => h.textContent)
    ).toEqual([
      "Where your people start their day",
      "Your teaching, beside the text",
      "Read together, on Sunday and all week",
      "On every screen, day and night",
      "See your church growing in the Word",
      "It's yours if you want it",
    ]);
    expect(
      [...container.querySelectorAll("h3")].map((h) => h.textContent)
    ).toEqual([
      "Follow along with the sermon",
      "Prepare readings for your small group",
    ]);
    // The chart has no real numbers, so screen readers get the caption
    // that says it's an illustration rather than eight unlabeled bars.
    expect(
      container.querySelector(".sb-showcase-chart")?.getAttribute("aria-hidden")
    ).toBe("true");
    expect(
      container.querySelector(".sb-showcase-insights figcaption")?.textContent
    ).toContain("An illustration of weekly reading time");
    expect(container.textContent).toContain(
      "Nobody's personal reading is shown to anyone."
    );
  });

  it("features the series playlist the showcase names, in the sample's branding", async () => {
    const locator = `${PLAYLIST_RECORD}.${PLAYLIST_ID}`;
    await show(
      createState(() => Response.json(showcaseBody({ playlist: locator })), {
        records: { [`${PLAYLIST_RECORD}/${PLAYLIST_ID}`]: seriesPlaylist() },
      })
    );

    expect(container.textContent).toContain(
      "This series is already a playlist"
    );
    const card = [...container.querySelectorAll("a")].find((a) =>
      a.textContent?.includes("Life in His Name")
    )!;
    expect(card.textContent).toContain(
      "Our fall series through the Gospel of John."
    );
    expect(card.getAttribute("href")).toBe(
      `/en/playlist/${encodeURIComponent(locator)}/life-in-his-name?customization=${STUDIO}.${BRANDING}`
    );
    expect(card.querySelector("img")?.getAttribute("src")).toBe(
      "https://cdn.test/john.jpg"
    );
    // The visitor keeps the showcase open while they look at the playlist.
    expect(card.getAttribute("target")).toBe("_blank");
    expect(card.textContent).toContain("(opens in a new tab)");
  });

  it("leaves the series out when its playlist can't be opened", async () => {
    const locator = `${PLAYLIST_RECORD}.${PLAYLIST_ID}`;
    const answer = () => Response.json(showcaseBody({ playlist: locator }));

    await show(createState(answer));
    expect(container.textContent).not.toContain("already a playlist");
    expect(container.textContent).toContain(
      "Read together, on Sunday and all week"
    );

    act(() => render(null, container));
    await show(
      createState(answer, {
        records: {
          [`${PLAYLIST_RECORD}/${PLAYLIST_ID}`]: seriesPlaylist({
            draft: true,
          }),
        },
      })
    );
    expect(container.textContent).not.toContain("already a playlist");
  });

  it("features a reading plan on its own, in the sample's branding", async () => {
    const locator = `${PLAYLIST_RECORD}.${PLAN_ADDRESS}`;
    await show(
      createState(() => Response.json(showcaseBody({ readingPlan: locator })), {
        records: { [`${PLAYLIST_RECORD}/${PLAN_ADDRESS}`]: seriesPlan() },
      })
    );

    expect(container.textContent).toContain(
      "Follow this series a day at a time"
    );
    expect(container.textContent).not.toContain("already a playlist");
    const card = [...container.querySelectorAll("a")].find((a) =>
      a.textContent?.includes("A Week in John")
    )!;
    expect(card.textContent).toContain("One message a day.");
    expect(card.textContent).toContain("Open the reading plan");
    expect(card.getAttribute("href")).toBe(
      `${buildSharedPagePath({
        kind: "readingPlan",
        language: "en",
        locator,
        title: "A Week in John",
      })}?customization=${STUDIO}.${BRANDING}`
    );
  });

  it("features a playlist and a reading plan together, and either without the other's record", async () => {
    const answer = () =>
      Response.json(
        showcaseBody({
          playlist: `${PLAYLIST_RECORD}.${PLAYLIST_ID}`,
          readingPlan: `${PLAYLIST_RECORD}.${PLAN_ADDRESS}`,
        })
      );
    const playlistRecord = {
      [`${PLAYLIST_RECORD}/${PLAYLIST_ID}`]: seriesPlaylist(),
    };

    await show(
      createState(answer, {
        records: {
          ...playlistRecord,
          [`${PLAYLIST_RECORD}/${PLAN_ADDRESS}`]: seriesPlan(),
        },
      })
    );
    expect(container.textContent).toContain("Life in His Name");
    expect(container.textContent).toContain("A Week in John");

    act(() => render(null, container));
    await show(
      createState(answer, {
        records: {
          ...playlistRecord,
          [`${PLAYLIST_RECORD}/${PLAN_ADDRESS}`]: seriesPlan({
            status: "draft",
          }),
        },
      })
    );
    expect(container.textContent).toContain("Life in His Name");
    expect(container.textContent).not.toContain("a day at a time");
  });

  it("shows the sample's Today screen to a made-up reader, around the branding's own sections", async () => {
    const layout: TodayLayout = [
      { type: "resume" },
      {
        type: "churchGroup",
        collapsible: false,
        sections: [
          { id: "a", type: "announcement", title: "Christmas services" },
        ],
      },
      { type: "friends" },
    ];
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      await show(
        createState(undefined, {
          customization: sampleBranding({ todayLayout: layout }),
        })
      );
      const today = container.querySelector<HTMLElement>(".sb-showcase-today")!;

      // Greeted by name, back at the showcase's passage, with the branding's
      // announcement where the branding put it.
      expect(today.querySelector(".sb-today-header h1")!.textContent).toContain(
        "Jordan"
      );
      const resume = today.querySelector<HTMLElement>(".sb-today-resume-card")!;
      expect(resume.textContent).toContain("John 3");
      expect(today.textContent).toContain("Christmas services");
      // Today can't be left from here.
      expect(today.querySelector(".sb-today-close-button")).toBeNull();
      expect(container.textContent).toContain(
        "The reader, their friends and their reading are made up"
      );

      // Opening the passage opens the sample beside the showcase.
      act(() => resume.querySelector("button")!.click());
      expect(open).toHaveBeenCalledWith(
        `/en/BSB/john/3?customization=${STUDIO}.${BRANDING}`,
        "_blank",
        "noopener"
      );
    } finally {
      open.mockRestore();
    }
  });

  it("keeps Today hidden until its verse has arrived, so nothing on it moves", async () => {
    let arrive!: (verse: null) => void;
    const verse = new Promise<null>((resolve) => {
      arrive = resolve;
    });
    await show(createState(undefined, { getVerseOfTheDay: () => verse }));
    const isHidden = () =>
      container.querySelector(".sb-showcase-today-screen-loading") !== null;
    expect(isHidden()).toBe(true);

    await act(async () => {
      arrive(null);
    });
    await vi.waitFor(() => expect(isHidden()).toBe(false));
  });

  it("shows Today anyway when its verse takes too long", async () => {
    vi.useFakeTimers();
    try {
      const { state, showcase } = createState(undefined, {
        getVerseOfTheDay: () => new Promise(() => {}),
      });
      await act(async () => {
        render(<ShowcasePage state={state} showcase={showcase} />, container);
      });
      const pass = (ms: number) =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      // The showcase arrives and Today mounts, which starts its time limit.
      await pass(0);
      await pass(2000);
      const screen = container.querySelector(".sb-showcase-today-screen")!;
      const isHidden = () =>
        screen.classList.contains("sb-showcase-today-screen-loading");
      expect(isHidden()).toBe(true);

      await pass(1000);
      expect(isHidden()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("switches each frame between a desktop window and a phone", async () => {
    await show(createState());
    // The reader's frames, not Today's.
    const readerFrames = () =>
      [...container.querySelectorAll(".sb-showcase-frames")].filter(
        (frames) => !frames.querySelector(".sb-showcase-today")
      );
    const lightSection = readerFrames()[0]!;
    expect(lightSection.querySelector(".sb-showcase-window")).not.toBeNull();

    await act(async () => {
      [...lightSection.querySelectorAll<HTMLElement>("[aria-pressed]")]
        .find((option) => option.textContent?.endsWith("Phone"))!
        .click();
    });

    expect(lightSection.querySelector(".sb-showcase-phone")).not.toBeNull();
    expect(lightSection.querySelector(".sb-showcase-window")).toBeNull();
    // A phone frame, in the compact chrome.
    expect(
      new URL(
        lightSection.querySelector("iframe")!.getAttribute("src")!,
        "https://seedbible.org"
      ).searchParams.get("embed")
    ).toBe("showcase");
    // The other frame keeps its own choice.
    expect(
      readerFrames()[1]!.querySelector(".sb-showcase-window")
    ).not.toBeNull();
  });

  it("shows Today with the branding's logo in the sidebar on a computer, and beside the greeting on a phone", async () => {
    await show(createState());
    const section = container
      .querySelector(".sb-showcase-today")!
      .closest<HTMLElement>(".sb-showcase-frames")!;
    const logos = () =>
      [...section.querySelectorAll<HTMLImageElement>("img")]
        .filter((img) => img.src === "https://cdn.test/grace.png")
        .map((img) =>
          img.closest(".sb-today-header") ? "greeting" : "sidebar"
        );

    expect(section.querySelector(".sb-showcase-window")).not.toBeNull();
    expect(
      section.querySelector(".sb-showcase-sidebar")!.textContent
    ).toContain("JHN 3");
    expect(logos()).toEqual(["sidebar"]);

    // Switching keeps the same made-up reader on screen.
    const greeting = section.querySelector(".sb-today-header h1");
    await act(async () => {
      [...section.querySelectorAll<HTMLElement>("[aria-pressed]")]
        .find((option) => option.textContent?.endsWith("Phone"))!
        .click();
    });

    expect(section.querySelector(".sb-showcase-phone")).not.toBeNull();
    expect(section.querySelector(".sb-showcase-sidebar")).toBeNull();
    expect(logos()).toEqual(["greeting"]);
    expect(section.querySelector(".sb-today-header h1")).toBe(greeting);
    expect(greeting!.textContent).toContain("Jordan");
  });

  // Today's phone styles follow the screen it's drawn as, not the page
  // around it, so a computer's Today on a phone keeps the computer's look.
  it("draws Today's computer screen with the computer's styles, even on a phone", async () => {
    document.documentElement.setAttribute("data-sb-app-layout", "mobile");
    try {
      await show(createState(undefined, { isMobile: true }));
      const section = container
        .querySelector(".sb-showcase-today")!
        .closest<HTMLElement>(".sb-showcase-frames")!;
      const todayLayout = () =>
        section
          .querySelector(".sb-today-pane")!
          .getAttribute("data-sb-today-layout");
      expect(todayLayout()).toBe("mobile");

      await act(async () => {
        [...section.querySelectorAll<HTMLElement>("[aria-pressed]")]
          .find((option) => option.textContent?.endsWith("Desktop"))!
          .click();
      });

      expect(section.querySelector(".sb-showcase-sidebar")).not.toBeNull();
      expect(todayLayout()).toBe("desktop");
    } finally {
      document.documentElement.removeAttribute("data-sb-app-layout");
    }
  });

  it("starts on the phone frames on a phone", async () => {
    await show(createState(undefined, { isMobile: true }));

    expect(container.querySelectorAll(".sb-showcase-phone")).toHaveLength(3);
  });

  it("removes the sample only once the visitor confirms", async () => {
    const ctx = createState();
    await show(ctx);

    await act(async () => button("Prefer we remove this preview?").click());
    expect(document.body.textContent).toContain(
      "This deletes the sample Bible and this page."
    );
    await act(async () => button("Keep it").click());
    expect(ctx.worker.requests.some((r) => r.method === "POST")).toBe(false);

    await act(async () => button("Prefer we remove this preview?").click());
    await act(async () => button("Remove the preview").click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(ctx.worker.requests).toContainEqual({
      method: "POST",
      path: `/showcases/${TOKEN}/remove`,
    });
    expect(container.textContent).toContain("This preview has been removed");
    expect(frames()).toEqual([]);
  });

  it("says why removing failed, and keeps the page", async () => {
    const ctx = createState();
    ctx.worker.failRemoving(() =>
      Response.json(
        {
          error: "remove_failed",
          message:
            "The preview couldn't be removed just now. Please try again.",
        },
        { status: 502 }
      )
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await show(ctx);

    try {
      await act(async () => button("Prefer we remove this preview?").click());
      await act(async () => button("Remove the preview").click());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    } finally {
      errors.mockRestore();
    }

    expect(document.querySelector("[role=alert]")?.textContent).toBe(
      "The preview couldn't be removed just now. Please try again."
    );
    expect(frames()).toHaveLength(2);
  });

  describe("when removing doesn't work", () => {
    async function removeWith(response: () => Response) {
      const ctx = createState();
      ctx.worker.failRemoving(response);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      await show(ctx);
      try {
        await act(async () => button("Prefer we remove this preview?").click());
        await act(async () => button("Remove the preview").click());
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      } finally {
        errors.mockRestore();
      }
      return document.querySelector("[role=alert]")?.textContent;
    }

    it("doesn't show the visitor the import client's own messages", async () => {
      expect(
        await removeWith(() => {
          throw new TypeError("Failed to fetch");
        })
      ).toBe("The preview couldn't be removed just now. Please try again.");
      act(() => render(null, container));
      expect(
        await removeWith(
          () => new Response("<html>Bad gateway</html>", { status: 502 })
        )
      ).toBe("The preview couldn't be removed just now. Please try again.");
      expect(frames()).toHaveLength(2);
    });

    it("says when the ministry claimed it meanwhile", async () => {
      expect(
        await removeWith(() =>
          Response.json(
            { error: "sample_claimed", message: "Some server wording." },
            { status: 409 }
          )
        )
      ).toBe(
        "This Bible was just claimed, so it can't be removed from here. It can be deleted in Seed Bible."
      );
    });

    it("says it's removed when someone else removed it just now", async () => {
      await removeWith(() =>
        Response.json({ error: "showcase_not_found" }, { status: 404 })
      );
      expect(container.textContent).toContain("This preview has been removed");
    });
  });

  it("says the Bible is live once the ministry has claimed it", async () => {
    await show(
      createState(() => Response.json(showcaseBody({ claimed: true })), {
        customization: sampleBranding({ sample: undefined }),
      })
    );

    expect(container.textContent).toContain("Claimed by Grace Fellowship");
    expect(container.textContent).toContain("This Bible is now live");
    expect(link("Open the Grace Fellowship Bible").getAttribute("href")).toBe(
      `/en/today?customization=${STUDIO}.${BRANDING}`
    );
    expect(frames()).toEqual([]);
    expect(container.textContent).not.toContain("Prefer we remove");
  });

  it("says the preview isn't available for an unknown link, or one for another branding", async () => {
    await show(
      createState(() =>
        Response.json(
          { error: "showcase_not_found", message: "gone" },
          { status: 404 }
        )
      )
    );
    expect(container.textContent).toContain("This preview isn't available");

    act(() => render(null, container));
    await show(
      createState(() => Response.json(showcaseBody({ brandingId: "other" })))
    );
    expect(container.textContent).toContain("This preview isn't available");
    expect(frames()).toEqual([]);
  });

  it("offers to try again when the showcase couldn't be read", async () => {
    let fail = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = createState(() =>
      fail
        ? Response.json({ error: "boom" }, { status: 500 })
        : Response.json(showcaseBody())
    );
    try {
      await show(ctx);
    } finally {
      errors.mockRestore();
    }
    expect(container.textContent).toContain("This preview couldn't be loaded");

    fail = false;
    await act(async () => button("Try again").click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(frames()).toHaveLength(2);
  });
});
