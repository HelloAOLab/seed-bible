import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { SettingsPage } from "@packages/seed-bible/seed-bible/components/SettingsPage/SettingsPage";
import { CUSTOMIZATION_FONT_PRESETS } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createSettings,
  type SettingsManager,
} from "@packages/seed-bible/seed-bible/managers/SettingsManager";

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

const ROBOTO = "Roboto, sans-serif";
const FONT_OVERRIDE_VAR = "--sb-scripture-font-override";

function makeAnonymousLogin(): LoginManager {
  return {
    userId: signal<string | null>(null),
    profile: signal(null),
    cachedProfile: signal(null),
    isLocalConfigHydrated: signal(false),
    localConfig: signal<Record<string, unknown>>({}),
    profilePromise: Promise.resolve(null),
    updateProfile: () => undefined,
  } as unknown as LoginManager;
}

function makeState(settings: SettingsManager): SeedBibleState {
  return {
    settings,
    sidebar: { requestedSettingsView: signal<string>("display-and-theme") },
    app: { isMobile: signal(false) },
    customizations: { activeCustomization: signal(null) },
    theme: { themes: signal([]) },
  } as unknown as SeedBibleState;
}

describe("Display & Theme settings view", () => {
  let container: HTMLDivElement;
  let login: LoginManager;
  let settings: SettingsManager;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    login = makeAnonymousLogin();
    settings = createSettings(
      CasualOSManager(),
      login,
      createNavigationManager({ initialHref: "http://localhost:3000/" })
    );
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    document.documentElement.style.removeProperty(FONT_OVERRIDE_VAR);
  });

  function renderView() {
    act(() => {
      render(<SettingsPage state={makeState(settings)} />, container);
    });
  }

  const fontSelect = () =>
    container.querySelector<HTMLSelectElement>("#sb-font-select")!;

  function chooseFont(value: string) {
    act(() => {
      const select = fontSelect();
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("no longer offers the All settings screen", () => {
    renderView();

    expect(container.textContent).toContain("Display & Theme");
    expect(container.textContent).not.toContain("All settings");
  });

  it("offers Default followed by the customization font presets", () => {
    renderView();

    const options = Array.from(fontSelect().options).map((option) => ({
      name: option.textContent,
      value: option.value,
    }));
    expect(options).toEqual([
      { name: "Default", value: "default" },
      ...CUSTOMIZATION_FONT_PRESETS.map(({ name, value }) => ({ name, value })),
    ]);
  });

  it("shows Default when no font has been chosen", () => {
    renderView();

    expect(fontSelect().value).toBe("default");
  });

  it("shows the saved font when the screen is opened", () => {
    settings.setFontOverride(ROBOTO);

    renderView();

    expect(fontSelect().value).toBe(ROBOTO);
  });

  it("choosing a font saves it, applies it, and keeps it selected", () => {
    renderView();

    chooseFont(ROBOTO);

    expect(login.localConfig.value.fontOverride).toBe(ROBOTO);
    expect(
      document.documentElement.style.getPropertyValue(FONT_OVERRIDE_VAR)
    ).toBe(ROBOTO);
    expect(fontSelect().value).toBe(ROBOTO);
  });

  it("choosing Default removes the saved font", () => {
    settings.setFontOverride(ROBOTO);
    renderView();

    chooseFont("default");

    expect(login.localConfig.value.fontOverride).not.toBe(ROBOTO);
    expect(
      document.documentElement.style.getPropertyValue(FONT_OVERRIDE_VAR)
    ).toBe("");
    expect(fontSelect().value).toBe("default");
  });

  const lineSpacingButton = () =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Change line spacing"]'
    )!;

  it("treats a saved line spacing that is no longer a choice as the nearest one", () => {
    settings.setVerseLineHeight(1.8);
    renderView();
    const nearestIcon = lineSpacingButton().innerHTML;

    act(() => settings.setVerseLineHeight(1.7));
    expect(lineSpacingButton().innerHTML).toBe(nearestIcon);

    act(() => lineSpacingButton().click());
    expect(settings.settings.value.verseLineHeight).toBe(2);
  });

  it("goes back to the tightest line spacing after the widest", () => {
    settings.setVerseLineHeight(2.5);
    renderView();

    act(() => lineSpacingButton().click());

    expect(settings.settings.value.verseLineHeight).toBe(1.5);
  });

  function switchNamed(name: string) {
    const toggle = [
      ...container.querySelectorAll<HTMLInputElement>('[role="switch"]'),
    ].find((input) => input.labels?.[0]?.textContent === name);
    if (!toggle) {
      throw new Error(`No switch labelled "${name}"`);
    }
    return toggle;
  }

  it("names each switch by its own setting, and flipping one changes only that setting", () => {
    renderView();
    const before = settings.settings.value.scriptureElements;
    const headings = switchNamed("Show headings");
    expect(headings.checked).toBe(before.showHeadings);

    act(() => headings.click());

    const after = settings.settings.value.scriptureElements;
    expect(after.showHeadings).toBe(!before.showHeadings);
    expect(after.showFootnotes).toBe(before.showFootnotes);
    expect(switchNamed("Show headings").checked).toBe(after.showHeadings);
  });

  it("reads out the shared-sessions explanation with its switch", () => {
    renderView();
    const toggle = switchNamed("Show in shared sessions");

    expect(
      document.getElementById(toggle.getAttribute("aria-describedby")!)
        ?.textContent
    ).toBe("Only you see it. Others in the session won't.");
  });

  it("turns Keep screen awake off from its switch", () => {
    // Turning it on asks the browser for a wake lock, which tests don't have.
    settings.settings.value = {
      ...settings.settings.value,
      keepScreenAwake: true,
    };
    renderView();
    expect(switchNamed("Keep screen awake").checked).toBe(true);

    act(() => switchNamed("Keep screen awake").click());

    expect(settings.settings.value.keepScreenAwake).toBe(false);
    expect(switchNamed("Keep screen awake").checked).toBe(false);
  });
});
