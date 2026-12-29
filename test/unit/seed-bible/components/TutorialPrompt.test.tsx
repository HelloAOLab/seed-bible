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

  async function textFor(customizationName: string | null) {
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
    return {
      title: container.querySelector(".sb-tutorial-prompt-title")?.textContent,
      body: container.querySelector(".sb-tutorial-prompt-body")?.textContent,
    };
  }

  it("welcomes readers to Seed Bible when no ministry's Bible is open", async () => {
    expect(await textFor(null)).toEqual({
      title: "Welcome to Seed Bible. Would you like a tutorial?",
      body: "A guided tour is available to help you learn the ins and outs of Seed Bible.",
    });
  });

  it("welcomes readers to the ministry's Bible, as its showcase names it", async () => {
    expect(await textFor("Ligonier Ministries")).toEqual({
      title:
        "Welcome to the Ligonier Ministries Bible. Would you like a tutorial?",
      body: "A guided tour is available to help you learn the ins and outs of the Ligonier Ministries Bible.",
    });
  });

  it.each([
    ["The Chapel", "Chapel Bible"],
    ["The Chapel Bible", "Chapel Bible"],
    ["Theology Hub", "Theology Hub Bible"],
  ])('says "the" once for a ministry named %s', async (name, shown) => {
    expect(await textFor(name)).toEqual({
      title: `Welcome to the ${shown}. Would you like a tutorial?`,
      body: `A guided tour is available to help you learn the ins and outs of the ${shown}.`,
    });
  });

  it("doesn't add a second Bible to a name that already ends in one", async () => {
    expect(await textFor("Grace Fellowship Bible")).toEqual({
      title:
        "Welcome to the Grace Fellowship Bible. Would you like a tutorial?",
      body: "A guided tour is available to help you learn the ins and outs of the Grace Fellowship Bible.",
    });
  });
});
