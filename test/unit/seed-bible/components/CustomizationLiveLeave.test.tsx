import { render } from "preact";
import { act } from "preact/test-utils";
import { CustomizationEditPane } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import { editingLiveSession } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationLiveView";
import type { SeedBibleCustomization } from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createCustomizationEditorState } from "../testUtils/customizationEditorState";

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

const BRANDING: SeedBibleCustomization = {
  id: "branding-1",
  name: "Our church",
  variants: [
    {
      id: "light-theme",
      name: "Daylight",
      baseTheme: "light",
      themes: {},
      highlightColors: {},
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  defaultVariantId: "light-theme",
  logoUrl: null,
  createdAt: 1,
  updatedAt: 1,
  extensionSettings: {},
  extensionSettingDefaults: {},
  extensionSensitiveProxies: {},
};

/**
 * Starting a session from the editor's Live setup page with unsaved changes
 * to the branding, which asks about them first.
 */
describe("starting a session with unsaved branding changes", () => {
  let container: HTMLDivElement;
  let modalContainer: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    modalContainer = document.createElement("div");
    document.body.append(container, modalContainer);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    render(null, container);
    render(null, modalContainer);
    container.remove();
    modalContainer.remove();
    editingLiveSession.value = null;
    vi.restoreAllMocks();
  });

  async function settle() {
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  function renderSetup(startFails: boolean) {
    const base = createCustomizationEditorState(BRANDING, {
      section: "live-setup",
    });
    const closePane = vi.fn();
    const startBrandingLiveSession = vi.fn(async () => {
      if (startFails) throw new Error("couldn't connect");
      return { id: "session-new" };
    });
    const state = {
      ...base,
      modals: createModalManager(),
      panes: { closePane },
      app: { ...base.app, startBrandingLiveSession },
    } as unknown as SeedBibleState;
    act(() => {
      render(<CustomizationEditPane state={state} />, container);
    });
    return { state, closePane, startBrandingLiveSession };
  }

  async function startAndDiscard(state: SeedBibleState) {
    const title = container.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      title.value = "Sunday service";
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true })
        );
    });
    const modal = state.modals.modals.value.at(-1)!;
    act(() => {
      render(
        modal.content({
          t: (key, options) => (options?.defaultValue as string) ?? key,
        }),
        modalContainer
      );
    });
    const discard = Array.from(modalContainer.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("Discard changes")
    )!;
    await act(async () => {
      discard.click();
    });
    await settle();
  }

  it("keeps the editor open, with the branding as it was saved, when the session can't start", async () => {
    const { state, closePane } = renderSetup(true);
    state.customizations.updateEditingName("Renamed, not saved");

    await startAndDiscard(state);

    expect(closePane).not.toHaveBeenCalled();
    expect(state.customizations.editingCustomization.value?.name).toBe(
      "Our church"
    );
    expect(state.customizations.hasUnsavedChanges.value).toBe(false);
    expect(state.app.toast).toHaveBeenCalledWith(
      "Couldn't start the session. Please try again."
    );
  });

  it("closes the editor for the session's tab once it starts", async () => {
    const { state, closePane, startBrandingLiveSession } = renderSetup(false);
    state.customizations.updateEditingName("Renamed, not saved");

    await startAndDiscard(state);

    expect(startBrandingLiveSession).toHaveBeenCalled();
    expect(closePane).toHaveBeenCalled();
  });
});
