import type { Mock } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  computed,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import { Welcome } from "@packages/seed-bible/seed-bible/components/TodayPane/Welcome";
import { TimeProvider } from "@packages/seed-bible/seed-bible/components/TodayPane/TimeContext";
import type { TodayPassageTarget } from "@packages/seed-bible/seed-bible/managers/TodayManager";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import {
  todayStub,
  loginStub,
  loginWithName,
} from "../../testUtils/todayStubs";

// The pre-highlighted John 1:1 for `AAB`, straight out of the table Welcome
// owns. Asserted verbatim so a silent edit to the data shows up here.
const AAB_JOHN_1_1 =
  "In the <hl>beginning</hl> was the Word, and the Word was with God, and the <hl>Word was God.</hl>";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../../testUtils/mockI18n");
  return mockI18nManager();
});

function brand(
  overrides: Partial<SeedBibleCustomization> = {}
): SeedBibleCustomization {
  return {
    id: "branding-1",
    name: "Riverside Church",
    variants: [],
    defaultVariantId: "light",
    logoUrl: "https://example.com/church-logo.png",
    createdAt: 1,
    updatedAt: 1,
    extensionSettings: {},
    extensionSettingDefaults: {},
    extensionSensitiveProxies: {},
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("Welcome", () => {
  let container: HTMLDivElement;
  let onOpenBookSelector: Mock;
  let onOpenPassage: Mock;
  const passageHref = (target: TodayPassageTarget) =>
    `/${target.translationId}/${target.bookId}/${target.chapter}`;
  let onTakeTour: Mock;
  let getVerseText: Mock;
  let getDefaultTranslation: Mock;
  let lastTranslationId: Signal<string | undefined>;
  let customization: Signal<SeedBibleCustomization | null>;
  // As the app derives it on a light theme: the main logo.
  let customizationLogoUrl: ReadonlySignal<string | null>;
  let isMobile: Signal<boolean>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    onOpenBookSelector = vi.fn();
    onOpenPassage = vi.fn();
    onTakeTour = vi.fn();
    getVerseText = vi.fn(async () => "raw verse");
    getDefaultTranslation = vi.fn(() => "DEF");
    lastTranslationId = signal<string | undefined>("KJV");
    customization = signal<SeedBibleCustomization | null>(null);
    customizationLogoUrl = computed(() => customization.value?.logoUrl ?? null);
    isMobile = signal(false);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function setup(
    options: {
      username?: string | undefined;
      bookNames?: Map<string, string>;
      firstBook?: { id: string; name: string };
    } = {}
  ) {
    const today = todayStub({
      bookNames: signal(options.bookNames ?? new Map([["JHN", "John"]])),
      lastTranslationBooks: signal(
        options.firstBook
          ? {
              books: [{ ...options.firstBook, numberOfChapters: 1 }],
            }
          : null
      ),
      getVerseText,
      lastTranslationId,
      getDefaultTranslation,
    });
    act(() =>
      render(
        <TimeProvider>
          <Welcome
            today={today}
            login={loginWithName(options.username)}
            customization={customization}
            customizationLogoUrl={customizationLogoUrl}
            isMobile={isMobile}
            onOpenBookSelector={onOpenBookSelector}
            onOpenPassage={onOpenPassage}
            passageHref={passageHref}
            onTakeTour={onTakeTour}
          />
        </TimeProvider>,
        container
      )
    );
  }

  const q = <T extends Element = Element>(sel: string) =>
    container.querySelector<T>(sel);
  const btn = (sel: string) => container.querySelector<HTMLButtonElement>(sel)!;

  describe("greeting", () => {
    it("uses a personal greeting when a username is present", () => {
      setup({ username: "Gabriel" });
      expect(q(".sb-today-welcome-screen-greeting")!.textContent).toBe(
        "Welcome Gabriel"
      );
      expect(q(".sb-today-welcome-screen-greeting-name")!.textContent).toBe(
        "Gabriel"
      );
    });

    it("uses an anonymous greeting when there is no username", () => {
      setup({ username: undefined });
      expect(q(".sb-today-welcome-screen-greeting")!.textContent).toBe(
        "Welcome!"
      );
      expect(q(".sb-today-welcome-screen-greeting-name")).toBeNull();
    });

    it.each(["", "   "])(
      "uses the cached name when the account record's name is blank (%j)",
      (blankName) => {
        const today = todayStub({
          bookNames: signal(new Map([["JHN", "John"]])),
          lastTranslationBooks: signal(null),
          getVerseText,
          lastTranslationId,
          getDefaultTranslation,
        });
        act(() =>
          render(
            <TimeProvider>
              <Welcome
                today={today}
                login={loginStub({
                  userId: signal("user-1"),
                  profile: signal({ name: blankName }) as never,
                  cachedProfile: signal({ name: "John" }) as never,
                })}
                customization={customization}
                customizationLogoUrl={customizationLogoUrl}
                isMobile={isMobile}
                onOpenBookSelector={onOpenBookSelector}
                onOpenPassage={onOpenPassage}
                passageHref={passageHref}
                onTakeTour={onTakeTour}
              />
            </TimeProvider>,
            container
          )
        );
        expect(q(".sb-today-welcome-screen-greeting")!.textContent).toBe(
          "Welcome John"
        );
        expect(q(".sb-today-welcome-screen-greeting-name")!.textContent).toBe(
          "John"
        );
      }
    );

    it("shows a name that arrives after the welcome screen is already up", () => {
      const profile = signal<{ name: string } | null>(null);
      const cachedProfile = signal<{ name: string } | null>(null);
      const today = todayStub({
        bookNames: signal(new Map([["JHN", "John"]])),
        lastTranslationBooks: signal(null),
        getVerseText,
        lastTranslationId,
        getDefaultTranslation,
      });
      act(() =>
        render(
          <TimeProvider>
            <Welcome
              today={today}
              login={loginStub({
                userId: signal("user-1"),
                profile: profile as never,
                cachedProfile: cachedProfile as never,
              })}
              customization={customization}
              customizationLogoUrl={customizationLogoUrl}
              isMobile={isMobile}
              onOpenBookSelector={onOpenBookSelector}
              onOpenPassage={onOpenPassage}
              passageHref={passageHref}
              onTakeTour={onTakeTour}
            />
          </TimeProvider>,
          container
        )
      );
      expect(q(".sb-today-welcome-screen-greeting")!.textContent).toBe(
        "Welcome!"
      );

      act(() => {
        cachedProfile.value = { name: "John" };
      });
      expect(q(".sb-today-welcome-screen-greeting")!.textContent).toBe(
        "Welcome John"
      );
      expect(q(".sb-today-welcome-screen-greeting-name")!.textContent).toBe(
        "John"
      );
    });

    it("shows the date above the greeting", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 5, 15, 8, 0, 0));
      setup();
      const expectedMonth = new Date(2026, 5, 15)
        .toLocaleString("en", { month: "short" })
        .toUpperCase();
      expect(q(".sb-today-welcome-screen-date")!.textContent).toBe(
        `15 ${expectedMonth}`
      );
      vi.useRealTimers();
    });
  });

  describe("book reference", () => {
    it("formats the John 1:1 reference in uppercase", () => {
      setup({ bookNames: new Map([["JHN", "John"]]) });
      expect(q(".sb-today-welcome-screen-book")!.textContent).toBe("JOHN 1:1");
    });

    it("renders nothing until the translation's books have loaded", () => {
      setup({ bookNames: new Map() });
      const book = q(".sb-today-welcome-screen-book")!;
      expect(book.textContent).toBe("");
      expect(book.className).not.toContain(
        "sb-today-welcome-screen-passage-visible"
      );
    });

    it("falls back to the translation's first book when John is unavailable", () => {
      setup({
        bookNames: new Map([["GEN", "Genesis"]]),
        firstBook: { id: "GEN", name: "Genesis" },
      });
      expect(q(".sb-today-welcome-screen-book")!.textContent).toBe(
        "GENESIS 1:1"
      );
    });
  });

  describe("welcome verse", () => {
    it("prefers the pre-highlighted text for a mapped translation, skipping the API", async () => {
      lastTranslationId.value = "AAB";
      setup();
      await act(async () => {});

      // A mapped translation is applied straight from the table, so there is
      // no fetch to wait on or to have superseded it.
      expect(getVerseText).not.toHaveBeenCalled();
      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe(
        `"${AAB_JOHN_1_1.replace(/<\/?hl>/g, "")}"`
      );
    });

    it("renders the highlight markers as markup, not text", async () => {
      lastTranslationId.value = "AAB";
      setup();
      await act(async () => {});

      const verse = q(".sb-today-welcome-screen-verse")!;
      const highlights = [
        ...verse.querySelectorAll(".sb-today-welcome-screen-verse-highlight"),
      ].map((el) => el.textContent);

      expect(highlights).toEqual(["beginning", "Word was God."]);
      expect(verse.textContent).toBe(
        '"In the beginning was the Word, and the Word was with God, and the Word was God."'
      );
    });

    it("falls back to the raw verse text for an unmapped translation", async () => {
      lastTranslationId.value = "not-a-translation";
      getVerseText.mockResolvedValue("In the beginning");
      setup();
      await act(async () => {});

      const verse = q(".sb-today-welcome-screen-verse")!;
      expect(verse.textContent).toBe('"In the beginning"');
      expect(
        verse.querySelector(".sb-today-welcome-screen-verse-highlight")
      ).toBeNull();
    });

    it("escapes markup in the API-sourced fallback text", async () => {
      // The table's `<hl>` markers are author-controlled, but this text is not:
      // it comes straight from the Bible API, and used to be injected as HTML.
      lastTranslationId.value = "not-a-translation";
      getVerseText.mockResolvedValue('<img src=x onerror="boom">');
      setup();
      await act(async () => {});

      const verse = q(".sb-today-welcome-screen-verse")!;
      expect(verse.querySelector("img")).toBeNull();
      expect(verse.textContent).toBe('"<img src=x onerror="boom">"');
    });

    it("falls back to the default translation when there is no last one", async () => {
      lastTranslationId.value = undefined;
      getDefaultTranslation.mockReturnValue("DEF");
      setup();
      await act(async () => {});

      expect(getVerseText).toHaveBeenCalledWith("DEF", "JHN", 1, 1);
      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe(
        '"raw verse"'
      );
    });

    it("falls back to an empty translation id when none is available", async () => {
      lastTranslationId.value = undefined;
      getDefaultTranslation.mockReturnValue(undefined);
      setup();
      await act(async () => {});

      expect(getVerseText).toHaveBeenCalledWith("", "JHN", 1, 1);
    });

    it("shows no verse, rather than the last translation's, when the new one can't be loaded", async () => {
      const warn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      setup();
      await act(async () => {});
      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe(
        '"raw verse"'
      );

      getVerseText.mockRejectedValue(new Error("Status: 404"));
      await act(async () => {
        lastTranslationId.value = "GONE";
      });
      await act(async () => {});

      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe("");
      warn.mockRestore();
    });

    it("still shows a guest the logo when the verse can't be loaded", async () => {
      const warn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      getVerseText.mockRejectedValue(new Error("Status: 404"));
      setup();
      await act(async () => {});

      expect(
        q(".sb-today-welcome-screen-logo")!.childElementCount
      ).toBeGreaterThan(0);
      warn.mockRestore();
    });

    it("treats a missing verse text as an empty string", async () => {
      getVerseText.mockResolvedValue(null);
      setup();
      await act(async () => {});

      // "KJV" is unmapped, so nothing masks a null slipping through.
      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe('""');
    });

    it("skips the John 1:1 table and fetches the first book's first verse when John is unavailable", async () => {
      // AAB is mapped in the John 1:1 table, but that table shouldn't apply
      // once the target has fallen back to a different book.
      lastTranslationId.value = "AAB";
      getVerseText.mockResolvedValue(
        "In the beginning God created the heavens and the earth."
      );
      setup({
        bookNames: new Map([["GEN", "Genesis"]]),
        firstBook: { id: "GEN", name: "Genesis" },
      });
      await act(async () => {});

      expect(getVerseText).toHaveBeenCalledWith("AAB", "GEN", 1, 1);
      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe(
        '"In the beginning God created the heavens and the earth."'
      );
    });

    it("only reveals the book heading and verse together, once both have resolved", async () => {
      const verseDeferred = deferred<string>();
      getVerseText.mockReturnValue(verseDeferred.promise);
      setup({ bookNames: new Map([["JHN", "John"]]) });

      const book = q(".sb-today-welcome-screen-book")!;
      const verse = q(".sb-today-welcome-screen-verse")!;
      const visibleClass = "sb-today-welcome-screen-passage-visible";

      // The book name is already known, but the verse fetch hasn't resolved
      // yet, so neither should be revealed.
      expect(book.className).not.toContain(visibleClass);
      expect(verse.className).not.toContain(visibleClass);

      await act(async () => {
        verseDeferred.resolve("In the beginning");
      });

      expect(book.className).toContain(visibleClass);
      expect(verse.className).toContain(visibleClass);
    });

    it("ignores a stale fetch result after the translation changes", async () => {
      const d1 = deferred<string>();
      const d2 = deferred<string>();
      getVerseText
        .mockReturnValueOnce(d1.promise) // first effect run (translation "KJV")
        .mockReturnValueOnce(d2.promise); // re-run after the change

      setup();
      // Change the translation before the first fetch resolves → cancels it.
      act(() => {
        lastTranslationId.value = "NIV";
      });

      // The superseded fetch is resolved *last* on purpose. Resolving both in one
      // flush lets the later write win by ordering alone, which passes even with
      // the cancellation guard removed — the shape this test had before it was
      // mutation-checked.
      await act(async () => {
        d2.resolve("fresh text");
      });
      await act(async () => {
        d1.resolve("stale text");
      });

      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe(
        '"fresh text"'
      );
    });
  });

  describe("Seed Bible logo", () => {
    const logo = () => q(".sb-today-welcome-screen-logo");
    const logoIcon = () => q(".sb-today-welcome-screen-logo svg");
    // Not in Welcome's own table, so its verse arrives after the first paint and
    // fades in.
    const FETCHED_TRANSLATION = "KJV";
    const finishVerseReveal = () =>
      act(() => {
        q(".sb-today-welcome-screen-verse")!.dispatchEvent(
          new Event("transitionend", { bubbles: true })
        );
      });

    it("holds the logo's place for a guest, but waits for the verse before showing it", async () => {
      lastTranslationId.value = FETCHED_TRANSLATION;
      setup({ username: undefined });
      await act(async () => {});

      expect(logo()).not.toBeNull();
      expect(logoIcon()).toBeNull();
    });

    it("plays the logo's intro for a guest once the verse has finished revealing", async () => {
      lastTranslationId.value = FETCHED_TRANSLATION;
      setup({ username: undefined });
      await act(async () => {});

      finishVerseReveal();

      expect(logoIcon()).not.toBeNull();
      expect(
        q(".sb-today-welcome-screen-logo .sb-seed-icon-seed")
      ).not.toBeNull();
    });

    it("shows the logo right away when the verse was there from the first paint", async () => {
      lastTranslationId.value = "AAB";
      setup({ username: undefined });
      await act(async () => {});

      expect(logoIcon()).not.toBeNull();
    });

    it("ignores a reveal that finishes inside the verse rather than on it", async () => {
      lastTranslationId.value = FETCHED_TRANSLATION;
      setup({ username: undefined });
      await act(async () => {});

      act(() => {
        q(
          ".sb-today-welcome-screen-verse .sb-today-welcome-screen-reveal"
        )!.dispatchEvent(new Event("transitionend", { bubbles: true }));
      });

      expect(logoIcon()).toBeNull();
    });

    it("doesn't show the logo before the verse has loaded", async () => {
      const verse = deferred<string>();
      lastTranslationId.value = "not-a-translation";
      getVerseText.mockReturnValue(verse.promise);
      setup({ username: undefined });
      await act(async () => {});

      finishVerseReveal();

      expect(logoIcon()).toBeNull();
    });

    it("shows the logo anyway if the verse's reveal never reports finishing", async () => {
      vi.useFakeTimers();
      lastTranslationId.value = FETCHED_TRANSLATION;
      setup({ username: undefined });
      await act(async () => {});
      expect(logoIcon()).toBeNull();

      act(() => {
        vi.advanceTimersByTime(1500);
      });

      expect(logoIcon()).not.toBeNull();
    });

    it("fades in the active customization's logo instead of the Seed Bible animation", async () => {
      customization.value = brand();
      lastTranslationId.value = FETCHED_TRANSLATION;
      setup({ username: undefined });
      await act(async () => {});
      expect(q(".sb-today-welcome-screen-logo img")).toBeNull();

      finishVerseReveal();

      const image = q<HTMLImageElement>(".sb-today-welcome-screen-logo img")!;
      expect(image.getAttribute("src")).toBe(
        "https://example.com/church-logo.png"
      );
      expect(q(".sb-today-welcome-screen-logo .sb-seed-icon-seed")).toBeNull();
    });

    it("opens the Custom Branding's About card from its logo, as a sheet on a phone", async () => {
      customization.value = brand({
        about: { description: "A church on the river." },
      });
      isMobile.value = true;
      lastTranslationId.value = "AAB";
      setup({ username: undefined });
      await act(async () => {});
      finishVerseReveal();

      const button = q<HTMLButtonElement>(
        "button.sb-today-welcome-screen-logo-link"
      )!;
      expect(button.querySelector("img")?.getAttribute("src")).toBe(
        "https://example.com/church-logo.png"
      );
      act(() => button.click());

      expect(
        document.body.querySelector(".sb-brand-about-sheet")?.textContent
      ).toContain("A church on the river.");
    });

    it("links the Custom Branding's logo to its website when it has no About card", async () => {
      customization.value = brand({
        websiteUrl: "https://church.example.org/",
      });
      lastTranslationId.value = "AAB";
      setup({ username: undefined });
      await act(async () => {});
      finishVerseReveal();

      expect(
        q("a.sb-today-welcome-screen-logo-link")?.getAttribute("href")
      ).toBe("https://church.example.org/");
    });

    it("never shows the logo to a signed-in reader", async () => {
      lastTranslationId.value = "AAB";
      setup({ username: "Gabriel" });
      await act(async () => {});

      finishVerseReveal();

      expect(logo()).toBeNull();
    });
  });

  describe("book selector", () => {
    it("renders the selector text and a themed icon", () => {
      setup();
      expect(btn(".sb-today-book-selector-button").textContent).toBe(
        "Open Bible"
      );

      const icon = q<SVGSVGElement>(".sb-today-seed-bible-icon")!;
      // A CSS variable rather than a resolved colour, so customised themes and
      // theme switches restyle the icon without a re-render.
      expect(icon.style.getPropertyValue("fill")).toBe(
        "var(--sb-reader-font-color)"
      );
      expect(icon.style.width).toBe("1.25rem");
    });

    it("opens the book selector when clicked", () => {
      setup();
      act(() => btn(".sb-today-book-selector-button").click());
      expect(onOpenBookSelector).toHaveBeenCalledTimes(1);
    });
  });

  describe("start button", () => {
    it("renders the start text and the forward arrow", () => {
      setup();
      const button = btn(".sb-today-welcome-screen-start-button");
      expect(button.textContent).toContain("Read John 1");
      expect(
        button.querySelector(".material-symbols-outlined")!.textContent
      ).toBe("arrow_right_alt");
    });

    it("disables the button with a generic label until the translation's books have loaded", () => {
      setup({ bookNames: new Map() });
      const button = btn(".sb-today-welcome-screen-start-button");
      expect(button.hasAttribute("href")).toBe(false);
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(button.textContent).toContain("Read the Bible");
    });

    it("links to the passage, so it works before the app has loaded", () => {
      lastTranslationId.value = "KJV";
      setup();
      const link = btn(".sb-today-welcome-screen-start-button");
      expect(link.tagName).toBe("A");
      expect(link.getAttribute("href")).toBe("/KJV/JHN/1");
    });

    it("leaves a new-tab click to the browser", () => {
      setup();
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
      });
      let handled = true;
      // Recorded, then cancelled: jsdom can't follow links.
      window.addEventListener(
        "click",
        (e) => {
          handled = e.defaultPrevented;
          e.preventDefault();
        },
        { once: true }
      );
      act(() => {
        btn(".sb-today-welcome-screen-start-button").dispatchEvent(event);
      });
      expect(handled).toBe(false);
      expect(onOpenPassage).not.toHaveBeenCalled();
    });

    it("does nothing when clicked while disabled", () => {
      setup({ bookNames: new Map() });
      act(() => btn(".sb-today-welcome-screen-start-button").click());
      expect(onOpenPassage).not.toHaveBeenCalled();
    });

    it("falls back to the translation's first book when John is unavailable", () => {
      setup({
        bookNames: new Map([["GEN", "Genesis"]]),
        firstBook: { id: "GEN", name: "Genesis" },
      });
      const button = btn(".sb-today-welcome-screen-start-button");
      expect(button.textContent).toContain("Read Genesis 1");
    });

    it("opens the translation's first book when John is unavailable", () => {
      lastTranslationId.value = "KJV";
      setup({
        bookNames: new Map([["GEN", "Genesis"]]),
        firstBook: { id: "GEN", name: "Genesis" },
      });

      act(() => btn(".sb-today-welcome-screen-start-button").click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "GEN",
        chapter: 1,
        translationId: "KJV",
      });
    });

    it("opens John 1 with the last translation id", () => {
      lastTranslationId.value = "KJV";
      setup();

      act(() => btn(".sb-today-welcome-screen-start-button").click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "JHN",
        chapter: 1,
        translationId: "KJV",
      });
    });

    // No last translation leaves the id unset rather than resolving a default
    // here — `onOpenPassage` owns that fallback.
    it("leaves the translation unset when there is no last one", () => {
      lastTranslationId.value = undefined;
      setup();

      act(() => btn(".sb-today-welcome-screen-start-button").click());

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "JHN",
        chapter: 1,
        translationId: undefined,
      });
    });
  });

  describe("take a tour", () => {
    it("renders a Take a tour button below the reading actions", () => {
      setup();
      const actions = q(".sb-today-welcome-screen-actions")!;
      const buttons = Array.from(actions.querySelectorAll("button, a"));
      expect(buttons.map((button) => button.className)).toEqual([
        expect.stringContaining("sb-today-book-selector-button"),
        expect.stringContaining("sb-today-welcome-screen-start-button"),
        expect.stringContaining("sb-today-welcome-screen-tour-button"),
      ]);
      expect(btn(".sb-today-welcome-screen-tour-button").textContent).toBe(
        "Take a tour"
      );
    });

    it("starts the tour when clicked", () => {
      setup();
      act(() => btn(".sb-today-welcome-screen-tour-button").click());
      expect(onTakeTour).toHaveBeenCalledTimes(1);
    });
  });
});
