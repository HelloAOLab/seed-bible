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
import {
  quietStage,
  wakeQuiet,
} from "@packages/seed-bible/seed-bible/components/QuietMode/quietModeState";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import {
  todayStub,
  loginStub,
  loginWithName,
} from "../../testUtils/todayStubs";

// The John 1:1 for `AAB`, straight out of the table Welcome
// owns. Asserted verbatim so a silent edit to the data shows up here.
const AAB_JOHN_1_1 =
  "In the beginning was the Word, and the Word was with God, and the Word was God.";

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
  let onOpenPassage: Mock;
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
        <Welcome
          today={today}
          login={loginWithName(options.username)}
          customization={customization}
          customizationLogoUrl={customizationLogoUrl}
          isMobile={isMobile}
          onOpenPassage={onOpenPassage}
          onTakeTour={onTakeTour}
        />,
        container
      )
    );
  }

  const q = <T extends Element = Element>(sel: string) =>
    container.querySelector<T>(sel);
  const btn = (sel: string) => container.querySelector<HTMLButtonElement>(sel)!;

  /** Waits out the message's fade before the next screen opens. */
  const finishLeaving = () => act(() => void vi.advanceTimersByTime(250));

  describe("greeting", () => {
    it("uses a personal greeting when a username is present", () => {
      setup({ username: "Gabriel" });
      expect(q("h1")!.textContent).toBe("Welcome Gabriel");
    });

    it("uses an anonymous greeting when there is no username", () => {
      setup({ username: undefined });
      expect(q("h1")!.textContent).toBe("Welcome!");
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
              onOpenPassage={onOpenPassage}
              onTakeTour={onTakeTour}
            />,
            container
          )
        );
        expect(q("h1")!.textContent).toBe("Welcome John");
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
            onOpenPassage={onOpenPassage}
            onTakeTour={onTakeTour}
          />,
          container
        )
      );
      expect(q("h1")!.textContent).toBe("Welcome!");

      act(() => {
        cachedProfile.value = { name: "John" };
      });
      expect(q("h1")!.textContent).toBe("Welcome John");
    });
  });

  describe("book reference", () => {
    it("names the verse as John 1:1", () => {
      setup({ bookNames: new Map([["JHN", "John"]]) });
      expect(q(".sb-today-welcome-screen-reference")!.textContent).toBe(
        "— John 1:1"
      );
    });

    it("renders nothing until the translation's books have loaded", () => {
      setup({ bookNames: new Map() });
      const book = q(".sb-today-welcome-screen-reference")!;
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
      expect(q(".sb-today-welcome-screen-reference")!.textContent).toBe(
        "— Genesis 1:1"
      );
    });
  });

  describe("welcome verse", () => {
    it("prefers the built-in text for a mapped translation, skipping the API", async () => {
      lastTranslationId.value = "AAB";
      setup();
      await act(async () => {});

      // A mapped translation is applied straight from the table, so there is
      // no fetch to wait on or to have superseded it.
      expect(getVerseText).not.toHaveBeenCalled();
      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe(
        AAB_JOHN_1_1
      );
    });

    it("falls back to the raw verse text for an unmapped translation", async () => {
      lastTranslationId.value = "not-a-translation";
      getVerseText.mockResolvedValue("In the beginning");
      setup();
      await act(async () => {});

      const verse = q(".sb-today-welcome-screen-verse")!;
      expect(verse.textContent).toBe("In the beginning");
    });

    it("escapes markup in the API-sourced fallback text", async () => {
      // This text comes straight from the Bible API.
      lastTranslationId.value = "not-a-translation";
      getVerseText.mockResolvedValue('<img src=x onerror="boom">');
      setup();
      await act(async () => {});

      const verse = q(".sb-today-welcome-screen-verse")!;
      expect(verse.querySelector("img")).toBeNull();
      expect(verse.textContent).toBe('<img src=x onerror="boom">');
    });

    it("falls back to the default translation when there is no last one", async () => {
      lastTranslationId.value = undefined;
      getDefaultTranslation.mockReturnValue("DEF");
      setup();
      await act(async () => {});

      expect(getVerseText).toHaveBeenCalledWith("DEF", "JHN", 1, 1);
      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe(
        "raw verse"
      );
    });

    it("falls back to an empty translation id when none is available", async () => {
      lastTranslationId.value = undefined;
      getDefaultTranslation.mockReturnValue(undefined);
      setup();
      await act(async () => {});

      expect(getVerseText).toHaveBeenCalledWith("", "JHN", 1, 1);
    });

    it("treats a missing verse text as an empty string", async () => {
      getVerseText.mockResolvedValue(null);
      setup();
      await act(async () => {});

      // "KJV" is unmapped, so nothing masks a null slipping through.
      expect(q(".sb-today-welcome-screen-verse")!.textContent).toBe("");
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
        "In the beginning God created the heavens and the earth."
      );
    });

    it("only reveals the book heading and verse together, once both have resolved", async () => {
      const verseDeferred = deferred<string>();
      getVerseText.mockReturnValue(verseDeferred.promise);
      setup({ bookNames: new Map([["JHN", "John"]]) });

      const book = q(".sb-today-welcome-screen-reference")!;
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
        "fresh text"
      );
    });
  });

  describe("Custom Branding logo", () => {
    it("shows no logo to a guest without a Custom Branding", () => {
      setup({ username: undefined });
      expect(q(".sb-today-welcome-screen-logo")).toBeNull();
    });

    it("shows a guest the active Custom Branding's logo", () => {
      customization.value = brand();
      setup({ username: undefined });

      expect(q("img")!.getAttribute("src")).toBe(
        "https://example.com/church-logo.png"
      );
    });

    it("opens the Custom Branding's About card from its logo, as a sheet on a phone", () => {
      customization.value = brand({
        about: { description: "A church on the river." },
      });
      isMobile.value = true;
      setup({ username: undefined });

      act(() => q("img")!.closest("button")!.click());

      expect(
        document.body.querySelector(".sb-brand-about-sheet")?.textContent
      ).toContain("A church on the river.");
    });

    it("links the Custom Branding's logo to its website when it has no About card", () => {
      customization.value = brand({
        websiteUrl: "https://church.example.org/",
      });
      setup({ username: undefined });

      expect(q("img")!.closest("a")!.getAttribute("href")).toBe(
        "https://church.example.org/"
      );
    });

    it("never shows the logo to a signed-in reader", () => {
      customization.value = brand();
      setup({ username: "Gabriel" });

      expect(q("img")).toBeNull();
    });
  });

  describe("start button", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("renders the start text and the forward arrow", () => {
      setup();
      const button = btn(".sb-today-welcome-screen-read");
      expect(button.textContent).toContain("Read John 1");
      expect(button.disabled).toBe(false);
      expect(
        button.querySelector(".material-symbols-outlined")!.textContent
      ).toBe("arrow_right_alt");
    });

    it("disables the button with a generic label until the translation's books have loaded", () => {
      setup({ bookNames: new Map() });
      const button = btn(".sb-today-welcome-screen-read");
      expect(button.disabled).toBe(true);
      expect(button.textContent).toContain("Read the Bible");
    });

    it("does nothing when clicked while disabled", () => {
      setup({ bookNames: new Map() });
      act(() => btn(".sb-today-welcome-screen-read").click());
      finishLeaving();
      expect(onOpenPassage).not.toHaveBeenCalled();
    });

    it("falls back to the translation's first book when John is unavailable", () => {
      setup({
        bookNames: new Map([["GEN", "Genesis"]]),
        firstBook: { id: "GEN", name: "Genesis" },
      });
      const button = btn(".sb-today-welcome-screen-read");
      expect(button.textContent).toContain("Read Genesis 1");
    });

    it("opens the translation's first book when John is unavailable", () => {
      lastTranslationId.value = "KJV";
      setup({
        bookNames: new Map([["GEN", "Genesis"]]),
        firstBook: { id: "GEN", name: "Genesis" },
      });

      act(() => btn(".sb-today-welcome-screen-read").click());
      finishLeaving();

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "GEN",
        chapter: 1,
        translationId: "KJV",
      });
    });

    it("opens John 1 with the last translation id", () => {
      lastTranslationId.value = "KJV";
      setup();

      act(() => btn(".sb-today-welcome-screen-read").click());
      finishLeaving();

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

      act(() => btn(".sb-today-welcome-screen-read").click());
      finishLeaving();

      expect(onOpenPassage).toHaveBeenCalledWith({
        bookId: "JHN",
        chapter: 1,
        translationId: undefined,
      });
    });
  });

  describe("take a tour", () => {
    it("starts the tour once, however often it's clicked", () => {
      vi.useFakeTimers();
      setup();
      const button = btn(".sb-today-welcome-screen-tour");
      expect(button.textContent).toBe("Take a quick tour");

      act(() => button.click());
      act(() => button.click());
      finishLeaving();

      expect(onTakeTour).toHaveBeenCalledTimes(1);
    });
  });

  describe("show navigation", () => {
    const isBarHidden = () =>
      document.documentElement.hasAttribute("data-sb-welcome-bar-hidden");
    const link = () => btn(".sb-today-welcome-screen-show-nav");
    const enter = (pointerType: string) =>
      act(() => {
        const event = new MouseEvent("pointerenter");
        Object.defineProperty(event, "pointerType", { value: pointerType });
        link().dispatchEvent(event);
      });

    afterEach(() => wakeQuiet());

    it("keeps the bottom bar away until the link is hovered with a mouse", () => {
      setup();
      expect(isBarHidden()).toBe(true);

      enter("touch");
      expect(isBarHidden()).toBe(true);

      enter("mouse");
      expect(isBarHidden()).toBe(false);
    });

    it("brings the bottom bar with a click, for touch and the keyboard", () => {
      setup();
      act(() => link().click());
      expect(isBarHidden()).toBe(false);
    });

    it("puts the bottom bar away again once it has faded unused", () => {
      setup();
      act(() => link().click());

      act(() => {
        quietStage.value = "hidden";
      });

      expect(isBarHidden()).toBe(true);
    });

    it("gives the bottom bar back when the welcome page closes", () => {
      setup();
      act(() => render(null, container));
      expect(isBarHidden()).toBe(false);
    });
  });
});
