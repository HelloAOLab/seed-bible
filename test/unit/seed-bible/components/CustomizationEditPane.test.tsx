import { signal } from "@preact/signals";
import { buildCustomizationTutorialSteps } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/CustomizationEditPane";
import type { CustomizationEditorSection } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/customizationEditorSections";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

/**
 * Fakes only what a tutorial step's `onEnter`/`onLeave` touches: the editor's
 * section and two `customizations` members — the same "as unknown as X"
 * pattern `TutorialManager.test.tsx` uses for its sibling managers.
 */
function createState(editingVariantId: string | null = null): {
  state: SeedBibleState;
  selectActiveVariant: ReturnType<typeof vi.fn>;
} {
  const selectActiveVariant = vi.fn().mockResolvedValue(undefined);
  const section = signal<CustomizationEditorSection | null>(null);
  const state = {
    customizations: {
      editingVariantId: signal(editingVariantId),
      selectActiveVariant,
    },
    customizationEditorSection: section,
    showCustomizationEditorSection: (next: CustomizationEditorSection) => {
      section.value = next;
    },
  } as unknown as SeedBibleState;
  return { state, selectActiveVariant };
}

describe("buildCustomizationTutorialSteps", () => {
  it("covers the customization fields, then every theme-editor section, in order", () => {
    const { state } = createState();

    const steps = buildCustomizationTutorialSteps(state, "variant-1");

    expect(steps.map((step) => step.id)).toEqual([
      "customization-tutorial-name",
      "customization-tutorial-logo",
      "customization-tutorial-themes",
      "customization-tutorial-variant-name",
      "customization-tutorial-base",
      "customization-tutorial-theme-group-brand",
      "customization-tutorial-theme-group-surfaces",
      "customization-tutorial-theme-group-text",
      "customization-tutorial-theme-group-selection",
      "customization-tutorial-fonts",
      "customization-tutorial-highlights",
    ]);
    expect(steps.map((step) => step.target)).toEqual([
      '[data-tutorial="customization-name"]',
      '[data-tutorial="customization-logo"]',
      '[data-tutorial="customization-themes"]',
      '[data-tutorial="theme-variant-name"]',
      '[data-tutorial="theme-base"]',
      '[data-tutorial="theme-group-brand"]',
      '[data-tutorial="theme-group-surfaces"]',
      '[data-tutorial="theme-group-text"]',
      '[data-tutorial="theme-group-selection"]',
      '[data-tutorial="theme-group-fonts"]',
      '[data-tutorial="theme-group-highlights"]',
    ]);
  });

  it("opens the section each customization-level step points at", () => {
    const { state, selectActiveVariant } = createState();
    const [name, logo, themes] = buildCustomizationTutorialSteps(
      state,
      "variant-1"
    );

    themes!.onEnter?.();
    expect(state.customizationEditorSection.value).toBe("themes");
    name!.onEnter?.();
    expect(state.customizationEditorSection.value).toBe("general");
    state.showCustomizationEditorSection("people");
    logo!.onEnter?.();
    expect(state.customizationEditorSection.value).toBe("general");
    expect(selectActiveVariant).not.toHaveBeenCalled();
  });

  it("deep-links into the target variant's theme editor when its step group is entered", () => {
    const { state, selectActiveVariant } = createState();
    const steps = buildCustomizationTutorialSteps(state, "variant-1");

    // First step of the theme-editor group.
    steps[3]!.onEnter?.();

    expect(state.customizationEditorSection.value).toBe("theme");
    expect(state.customizations.editingVariantId.value).toBe("variant-1");
    expect(selectActiveVariant).toHaveBeenCalledWith("variant-1");
  });

  it("does not re-select the variant for a later step already inside the same group", () => {
    const { state, selectActiveVariant } = createState("variant-1");
    const steps = buildCustomizationTutorialSteps(state, "variant-1");

    // Enter the group, then clear the spy to isolate the next step's effect.
    steps[3]!.onEnter?.();
    selectActiveVariant.mockClear();

    steps[4]!.onEnter?.(); // "Base theme", still inside the group

    expect(selectActiveVariant).not.toHaveBeenCalled();
  });

  it("re-selects the variant on entry if editingVariantId had drifted to another one", () => {
    const { state, selectActiveVariant } = createState("some-other-variant");
    const steps = buildCustomizationTutorialSteps(state, "variant-1");

    steps[3]!.onEnter?.();

    expect(state.customizations.editingVariantId.value).toBe("variant-1");
    expect(selectActiveVariant).toHaveBeenCalledWith("variant-1");
  });

  it("goes back to the theme list when the tour leaves any theme-editor step", () => {
    const { state } = createState();
    const steps = buildCustomizationTutorialSteps(state, "variant-1");

    for (const step of steps.slice(3)) {
      step.onEnter?.();
      step.onLeave?.();
      expect(state.customizationEditorSection.value).toBe("themes");
    }
  });
});
