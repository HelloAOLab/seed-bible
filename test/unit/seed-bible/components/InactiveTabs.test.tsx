import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  InactiveTabsExplainer,
  InactiveTabsNotice,
} from "@packages/seed-bible/seed-bible/components/InactiveTabs/InactiveTabs";
import {
  I18nProvider,
  createI18nManager,
} from "@packages/seed-bible/seed-bible/i18n";
import {
  createInactiveTabsManager,
  INACTIVE_TABS_CATEGORY,
} from "@packages/seed-bible/seed-bible/managers/InactiveTabsManager";
import { createFeaturesManager } from "@packages/seed-bible/seed-bible/managers/FeaturesManager";
import type {
  LoginManager,
  UserProfile,
} from "@packages/seed-bible/seed-bible/managers/LoginManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import { CasualOSManager } from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createSavesManager } from "@packages/seed-bible/seed-bible/managers/SavesManager";
import { createSettings } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { TabsLayoutManager } from "@packages/seed-bible/seed-bible/managers/TabsLayoutManager";
import type { TabsManager } from "@packages/seed-bible/seed-bible/managers/TabsManager";

describe("Inactive tabs notice and explanation", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.localStorage.clear();
  });

  /**
   * Renders the notice and explanation for a reader who has the sweep turned
   * off, so nothing is swept here, with `unseen` moved tabs left over from an
   * earlier sweep that they haven't been told about yet.
   */
  function renderInactiveTabs(unseen: number) {
    window.localStorage.setItem("sb-inactive-tabs-unseen", String(unseen));
    const navigation = createNavigationManager();
    const os = CasualOSManager();
    vi.spyOn(os, "getData").mockResolvedValue({
      success: false,
      errorCode: "data_not_found",
      errorMessage: "Data not found",
    } as never);
    vi.spyOn(os, "recordData").mockResolvedValue(undefined as never);
    const profile = signal<UserProfile | null>({
      name: "Reader",
      config: { moveInactiveTabs: false },
    } as UserProfile);
    const login = {
      userId: signal("user-1"),
      profile,
      cachedProfile: signal(null),
      localConfig: signal({}),
      isLocalConfigHydrated: signal(true),
      profilePromise: null,
      updateProfile: vi.fn(async (next: Partial<UserProfile>) => {
        profile.value = { ...profile.value!, ...next };
      }),
    } as unknown as LoginManager;
    const saves = createSavesManager(os, login);
    const settings = createSettings(os, login, navigation);
    const inactiveTabs = createInactiveTabsManager({
      tabs: { tabs: signal([]) } as unknown as TabsManager,
      tabsLayout: { slots: signal([]) } as unknown as TabsLayoutManager,
      saves,
      login,
      settings,
      features: createFeaturesManager({
        isFeatureEnabled: () => true,
        onFeatureFlags: (callback) => callback(["inactive-tabs"]),
      }),
      ready: signal(true),
    });
    const state = { inactiveTabs, settings } as unknown as SeedBibleState;

    act(() => {
      render(
        <I18nProvider i18n={createI18nManager(navigation, ["en"])}>
          <InactiveTabsNotice state={state} />
          <InactiveTabsExplainer state={state} />
        </I18nProvider>,
        container
      );
    });
    return { saves };
  }

  const notice = () => container.querySelector(".sb-inactive-tabs-notice");
  const explainer = () =>
    container.querySelector(".sb-inactive-tabs-explainer");
  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === label || b.getAttribute("aria-label") === label
    )!;

  it("says how many tabs were moved, in the singular for one", () => {
    renderInactiveTabs(1);

    expect(notice()?.textContent).toContain(
      "1 tab you hadn't used in 20 days was moved to Inactive tabs."
    );
  });

  it("says how many tabs were moved, in the plural for several", () => {
    renderInactiveTabs(3);

    expect(notice()?.textContent).toContain(
      "3 tabs you hadn't used in 20 days were moved to Inactive tabs."
    );
  });

  it("opens the Inactive tabs folder from Show and hides the notice", () => {
    const { saves } = renderInactiveTabs(3);

    act(() => button("Show").click());

    expect(saves.isFilterActive.value).toBe(true);
    expect(saves.expandedCategories.value.has(INACTIVE_TABS_CATEGORY)).toBe(
      true
    );
    expect(notice()).toBeNull();
    expect(window.localStorage.getItem("sb-inactive-tabs-unseen")).toBeNull();
  });

  it("hides the notice when it's closed, and doesn't show it again", () => {
    renderInactiveTabs(3);

    act(() => button("Close").click());

    expect(notice()).toBeNull();
    expect(window.localStorage.getItem("sb-inactive-tabs-unseen")).toBeNull();
  });

  it("explains the folder until the reader says they've got it", async () => {
    renderInactiveTabs(0);
    expect(explainer()?.textContent).toContain("Nothing is deleted.");

    await act(async () => {
      button("Got it").click();
      await Promise.resolve();
    });

    expect(explainer()).toBeNull();
  });
});
