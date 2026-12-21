import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { TutorialPrompt } from "@packages/seed-bible/seed-bible/components/TutorialPrompt/TutorialPrompt";
import type { TutorialManager } from "@packages/seed-bible/seed-bible/managers/TutorialManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

describe("TutorialPrompt", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function titleFor(customizationName: string | null) {
    const tutorial = {
      promptVisible: signal(true),
      dismissPrompt: vi.fn(),
      acceptPrompt: vi.fn(),
    } as unknown as TutorialManager;
    const state = await createTestSeedBibleState();
    act(() => {
      render(
        <TestHost state={state}>
          <TutorialPrompt
            tutorial={tutorial}
            customizationName={customizationName}
          />
        </TestHost>,
        container
      );
    });
    return container.querySelector(".sb-tutorial-prompt-title")?.textContent;
  }

  it("welcomes readers to Seed Bible when no ministry's Bible is open", async () => {
    expect(await titleFor(null)).toBe(
      "Welcome to Seed Bible. Would you like a tutorial?"
    );
  });

  it("welcomes readers to the ministry's Bible, as its showcase names it", async () => {
    expect(await titleFor("Ligonier Ministries")).toBe(
      "Welcome to the Ligonier Ministries Bible. Would you like a tutorial?"
    );
  });

  it("doesn't add a second Bible to a name that already ends in one", async () => {
    expect(await titleFor("Grace Fellowship Bible")).toBe(
      "Welcome to the Grace Fellowship Bible. Would you like a tutorial?"
    );
  });
});
