import { render } from "preact";
import { act } from "preact/test-utils";
import { BibleSelector } from "@packages/seed-bible/seed-bible/components/BibleSelector/BibleSelector";
import { Tutorial } from "@packages/seed-bible/seed-bible/components/Tutorial/Tutorial";
import { createDefaultSelectorManagerResponseMap } from "../managers/testUtils/mockBibleApiData";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nContext", async () => {
  const { mockI18nContext } = await import("../testUtils/mockI18n");
  return mockI18nContext();
});

it("keeps Next and Back focused between the book picker and the page", async () => {
  jsdom.reconfigure({ url: "https://seedbible.org/?useFreeBibleAPI" });
  localStorage.clear();
  const state = await createTestSeedBibleState({
    responses: createDefaultSelectorManagerResponseMap(),
  });
  const { tutorial } = state;
  const root = document.createElement("div");
  document.body.append(root);
  const button = (name: string) =>
    root.querySelector<HTMLButtonElement>(".sb-tour-btn-" + name)!;
  const activate = () =>
    act(() => (document.activeElement as HTMLElement).click());

  try {
    act(() =>
      render(
        <>
          <BibleSelector
            isOpen={true}
            onClose={vi.fn()}
            selectorState={state.selector}
            bibleDataManager={state.bibleData}
            app={state.app}
            tutorial={tutorial}
          />
          <Tutorial tutorial={tutorial} groupFilter="non-selector" />
        </>,
        root
      )
    );
    // The last picker step in the desktop introduction.
    act(() => void tutorial.startTutorial("introduction", 2));
    expect(tutorial.currentStep.value?.id).toBe("selector-testament");
    button("next").focus();
    activate();
    expect(tutorial.currentStep.value?.id).toBe("tabs");
    expect(document.activeElement).toBe(button("next"));

    button("back").focus();
    activate();
    expect(tutorial.currentStep.value?.id).toBe("selector-testament");
    expect(document.activeElement).toBe(button("back"));
    const dialog = button("back").closest('[role="dialog"]')!;
    for (const attribute of ["aria-labelledby", "aria-describedby"]) {
      const target = document.getElementById(dialog.getAttribute(attribute)!);
      expect(dialog.contains(target)).toBe(true);
      expect(target?.textContent).toBeTruthy();
    }
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
