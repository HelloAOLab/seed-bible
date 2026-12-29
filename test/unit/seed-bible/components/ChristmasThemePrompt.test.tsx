import { render } from "preact";
import { act } from "preact/test-utils";
import { signal, type Signal } from "@preact/signals";
import {
  CHRISTMAS_PROMPT_ANSWERED_KEY,
  ChristmasThemePrompt,
} from "@packages/seed-bible/seed-bible/components/ChristmasDecorations/ChristmasThemePrompt";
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
  let promptVisible: Signal<boolean>;
  let tutorialCompleted: Signal<boolean>;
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
    promptVisible = signal(false);
    tutorialCompleted = signal(true);
    customizationTheme = signal<BibleTheme | null>(null);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    localStorage.removeItem(CHRISTMAS_PROMPT_ANSWERED_KEY);
  });

  async function renderPrompt(today: Date, themeManager = theme) {
    act(() => {
      render(
        <ChristmasThemePrompt
          theme={themeManager}
          tutorial={{
            promptVisible,
            activeTutorialId: signal(null),
            completed: tutorialCompleted,
            optedOut: signal(false),
          }}
          customizationTheme={customizationTheme}
          toast={(message, options) => toasts.push({ message, options })}
          now={() => today}
          showDelayMs={0}
        />,
        container
      );
    });
    // Let the zero-delay show timer fire.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const card = () => container.querySelector(".sb-christmas-prompt");
  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label
    );

  it("invites a reader on another theme to try it during the season", async () => {
    await renderPrompt(IN_SEASON);

    expect(card()?.textContent).toContain("Celebrate the season");
  });

  it("stays away outside the season", async () => {
    await renderPrompt(OUT_OF_SEASON);

    expect(card()).toBeNull();
  });

  it("stays away for a reader already on the Christmas theme", async () => {
    theme.setTheme("christmas");
    await renderPrompt(IN_SEASON);

    expect(card()).toBeNull();
  });

  it("switches to the Christmas theme, with a toast that undoes it", async () => {
    theme.setTheme("dark");
    await renderPrompt(IN_SEASON);

    act(() => button("Try it")!.click());

    expect(theme.currentTheme.value.id).toBe("christmas");
    expect(card()).toBeNull();
    expect(toasts).toHaveLength(1);

    act(() => toasts[0]!.options!.onClick!());

    expect(theme.currentTheme.value).toBe(DARK_THEME);
  });

  it("doesn't ask again this season once answered, even after switching back", async () => {
    await renderPrompt(IN_SEASON);
    act(() => button("Try it")!.click());
    act(() => theme.setTheme("light"));
    act(() => render(null, container));

    await renderPrompt(IN_SEASON);

    expect(card()).toBeNull();
  });

  it('puts itself away for the season on "Not now"', async () => {
    await renderPrompt(IN_SEASON);

    act(() => button("Not now")!.click());
    expect(card()).toBeNull();
    expect(theme.currentTheme.value).toBe(LIGHT_THEME);

    act(() => render(null, container));
    await renderPrompt(IN_SEASON);
    expect(card()).toBeNull();
  });

  it("asks again in the next season", async () => {
    localStorage.setItem(CHRISTMAS_PROMPT_ANSWERED_KEY, "2025");
    await renderPrompt(IN_SEASON);

    expect(card()).not.toBeNull();
  });

  it("waits while the tutorial offer is showing", async () => {
    promptVisible.value = true;
    await renderPrompt(IN_SEASON);
    expect(card()).toBeNull();

    act(() => {
      promptVisible.value = false;
    });
    expect(card()).not.toBeNull();
  });

  it("stays away while a Customization's own theme is on screen", async () => {
    customizationTheme.value = { ...LIGHT_THEME, id: "variant_brand" };
    await renderPrompt(IN_SEASON);

    expect(card()).toBeNull();
  });

  it("stays away where the Christmas theme isn't offered", async () => {
    const brandedTheme = createTheme(
      createSettings(
        CasualOSManager(),
        makeFakeLogin(null),
        createNavigationManager({ initialHref: "http://localhost:3000/" })
      ),
      [{ ...LIGHT_THEME, id: "brand" }]
    );
    await renderPrompt(IN_SEASON, brandedTheme);

    expect(card()).toBeNull();
  });

  it("waits for a new visitor to answer the tutorial offer first", async () => {
    tutorialCompleted.value = false;
    await renderPrompt(IN_SEASON);
    expect(card()).toBeNull();

    act(() => {
      tutorialCompleted.value = true;
    });
    expect(card()).not.toBeNull();
  });
});
