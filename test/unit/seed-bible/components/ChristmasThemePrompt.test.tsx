import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import { ChristmasThemePrompt } from "@packages/seed-bible/seed-bible/components/ChristmasDecorations/ChristmasThemePrompt";
import {
  CHRISTMAS_PROMPT_ANSWERED_KEY,
  createChristmasThemeOffer,
} from "@packages/seed-bible/seed-bible/components/ChristmasDecorations/christmasThemeOffer";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createSettings } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import type { ToastOptions } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTheme,
  DARK_THEME,
  LIGHT_THEME,
  type BibleTheme,
  type ThemeManager,
} from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import { makeFakeLogin } from "../managers/testUtils/fakeLogin";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const actual = await vi.importActual<
    typeof import("@packages/seed-bible/seed-bible/i18n/I18nManager")
  >("@packages/seed-bible/seed-bible/i18n/I18nManager");
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, options?: { defaultValue?: string }) =>
        options?.defaultValue ?? key,
      language: "en",
    }),
  };
});

const IN_SEASON = new Date(2026, 11, 18);
const OUT_OF_SEASON = new Date(2026, 9, 1);

interface ShownToast {
  message: string;
  options?: ToastOptions;
}

describe("ChristmasThemePrompt", () => {
  let container: HTMLDivElement;
  let theme: ThemeManager;
  let toasts: ShownToast[];
  let customizationTheme: Signal<BibleTheme | null>;

  beforeEach(() => {
    localStorage.removeItem(CHRISTMAS_PROMPT_ANSWERED_KEY);
    container = document.createElement("div");
    document.body.appendChild(container);
    theme = createTheme(
      createSettings(
        CasualOSManager(),
        makeFakeLogin(null),
        createNavigationManager({ initialHref: "http://localhost:3000/" })
      )
    );
    toasts = [];
    customizationTheme = signal<BibleTheme | null>(null);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    localStorage.removeItem(CHRISTMAS_PROMPT_ANSWERED_KEY);
  });

  /** Makes the offer the way a visit does, and renders whatever comes of it. */
  function renderPrompt(today: Date, themeManager = theme) {
    const offer = createChristmasThemeOffer({
      theme: themeManager,
      customizationTheme,
      now: () => today,
    });
    let offered = false;
    act(() => {
      offered = offer.offer();
      render(
        <ChristmasThemePrompt
          offer={offer}
          toast={(message, options) => toasts.push({ message, options })}
        />,
        container
      );
    });
    // What it reports decides whether another pop-up may take the turn.
    expect(offered).toBe(card() !== null);
    return offer;
  }

  const card = () => container.querySelector(".sb-christmas-prompt");
  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label
    );

  it("invites a reader on another theme to try it during the season", () => {
    renderPrompt(IN_SEASON);

    expect(card()?.textContent).toContain("Celebrate the season");
  });

  it("stays away outside the season", () => {
    renderPrompt(OUT_OF_SEASON);

    expect(card()).toBeNull();
  });

  it("stays away for a reader already on the Christmas theme", () => {
    theme.setTheme("christmas");
    renderPrompt(IN_SEASON);

    expect(card()).toBeNull();
  });

  it("switches to the Christmas theme, with a toast that undoes it", () => {
    theme.setTheme("dark");
    renderPrompt(IN_SEASON);

    act(() => button("Try it")!.click());

    expect(theme.currentTheme.value.id).toBe("christmas");
    expect(card()).toBeNull();
    expect(toasts).toHaveLength(1);

    act(() => toasts[0]!.options!.onClick!());

    expect(theme.currentTheme.value).toBe(DARK_THEME);
  });

  it("doesn't ask again this season once answered, even after switching back", () => {
    renderPrompt(IN_SEASON);
    act(() => button("Try it")!.click());
    act(() => theme.setTheme("light"));
    act(() => render(null, container));

    renderPrompt(IN_SEASON);

    expect(card()).toBeNull();
  });

  it('puts itself away for the season on "Not now"', () => {
    renderPrompt(IN_SEASON);

    act(() => button("Not now")!.click());
    expect(card()).toBeNull();
    expect(theme.currentTheme.value).toBe(LIGHT_THEME);

    act(() => render(null, container));
    renderPrompt(IN_SEASON);
    expect(card()).toBeNull();
  });

  it("asks again in the next season", () => {
    localStorage.setItem(CHRISTMAS_PROMPT_ANSWERED_KEY, "2025");
    renderPrompt(IN_SEASON);

    expect(card()).not.toBeNull();
  });

  it("asks again another visit when it was taken down unanswered", () => {
    const offer = renderPrompt(IN_SEASON);
    act(() => offer.withdraw());
    expect(card()).toBeNull();
    act(() => render(null, container));

    renderPrompt(IN_SEASON);

    expect(card()).not.toBeNull();
  });

  it("stays away while a Customization's own theme is on screen", () => {
    customizationTheme.value = { ...LIGHT_THEME, id: "variant_brand" };
    renderPrompt(IN_SEASON);

    expect(card()).toBeNull();
  });

  it("stays away where the Christmas theme isn't offered", () => {
    const brandedTheme = createTheme(
      createSettings(
        CasualOSManager(),
        makeFakeLogin(null),
        createNavigationManager({ initialHref: "http://localhost:3000/" })
      ),
      [{ ...LIGHT_THEME, id: "brand" }]
    );
    renderPrompt(IN_SEASON, brandedTheme);

    expect(card()).toBeNull();
  });
});
