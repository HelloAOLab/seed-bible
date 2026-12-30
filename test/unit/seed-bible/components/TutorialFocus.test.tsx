import { render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";
import { Tutorial } from "@packages/seed-bible/seed-bible/components/Tutorial/Tutorial";
import type {
  TutorialManager,
  TutorialStep,
} from "@packages/seed-bible/seed-bible/managers/TutorialManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const TARGET_SELECTOR = ".tutorial-target";

function makeStep(overrides: Partial<TutorialStep> = {}): TutorialStep {
  return {
    id: "step-1",
    target: TARGET_SELECTOR,
    titleKey: "step.title",
    titleDefault: "Title",
    bodyKey: "step.body",
    bodyDefault: "Body",
    ...overrides,
  };
}

describe("Tutorial navigation across the book picker", () => {
  const root = document.createElement("div");
  const opener = document.createElement("button");

  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    opener.remove();
  });

  function start(steps: TutorialStep[]) {
    const index = signal(0);
    const running = signal(true);
    const isLast = computed(() => index.value === steps.length - 1);
    const finish = () => {
      running.value = false;
    };
    const tutorial = {
      steps,
      index,
      running,
      isLast,
      currentStep: computed(() => steps[index.value]),
      canGoBack: computed(() => index.value > 0),
      next: () => {
        if (isLast.value) finish();
        else index.value++;
      },
      prev: () => index.value--,
      skip: finish,
    } as unknown as TutorialManager;

    document.body.append(opener, root);
    opener.focus();
    act(() =>
      render(
        <>
          <Tutorial tutorial={tutorial} groupFilter="selector" />
          <Tutorial tutorial={tutorial} groupFilter="non-selector" />
        </>,
        root
      )
    );
    expect(document.activeElement).toBe(root.querySelector(".sb-tour-popover"));
  }

  const button = (name: string) =>
    root.querySelector<HTMLButtonElement>(".sb-tour-btn-" + name)!;
  // Native Enter and Space activate the focused button. Never reselect it
  // between steps: that would hide a focus loss when the dialog changes.
  function activate() {
    act(() => (document.activeElement as HTMLElement).click());
  }

  const picker = makeStep({ id: "filter", group: "selector" });
  const tabs = makeStep({ id: "tabs", titleDefault: "Tabs and saves" });

  it("keeps Next when leaving the picker and restores focus after Done", () => {
    start([picker, tabs, makeStep({ id: "last" })]);
    button("next").focus();
    activate();
    expect(document.activeElement).toBe(button("next"));
    const dialog = root.querySelector('[role="dialog"]')!;
    expect(
      document.getElementById(dialog.getAttribute("aria-labelledby")!)
        ?.textContent
    ).toBe("Tabs and saves");
    expect(
      document.getElementById(dialog.getAttribute("aria-describedby")!)
        ?.textContent
    ).toBe("Body");
    activate();
    expect(document.activeElement).toBe(button("next"));
    expect(button("next").textContent).toContain("Done");
    activate();
    expect(root.childElementCount).toBe(0);
    expect(document.activeElement).toBe(opener);
  });

  it("ignores held Enter after Back becomes Next but allows a fresh press", () => {
    start([picker, tabs]);
    button("next").focus();
    activate();
    button("back").focus();

    // jsdom does not perform the native button click after keydown.
    function enter(repeat: boolean) {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        repeat,
        bubbles: true,
        cancelable: true,
      });
      if (document.activeElement!.dispatchEvent(event)) activate();
    }

    enter(false);
    expect(document.activeElement).toBe(button("next"));
    enter(true);
    expect(button("next")?.textContent).toContain("Next");
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keyup", { key: "Enter", bubbles: true })
    );
    enter(false);
    expect(button("next").textContent).toContain("Done");
    enter(true);
    expect(document.activeElement).toBe(button("next"));
  });

  it("moves Back to Next when the first step shares the same dialog", () => {
    start([makeStep(), tabs]);
    button("next").focus();
    activate();
    button("back").focus();
    activate();
    expect(document.activeElement).toBe(button("next"));
  });

  it("keeps Back across the picker, falling back to Next on the first step", () => {
    start([makeStep({ id: "intro" }), picker, tabs]);
    button("next").focus();
    activate();
    expect(document.activeElement).toBe(button("next"));
    activate();
    button("back").focus();
    activate();
    expect(document.activeElement).toBe(button("back"));
    activate();
    expect(document.activeElement).toBe(button("next"));
    button("skip").focus();
    activate();
    expect(root.childElementCount).toBe(0);
    expect(document.activeElement).toBe(opener);
  });
});
