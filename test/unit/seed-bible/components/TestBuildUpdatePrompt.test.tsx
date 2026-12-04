import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { TestBuildUpdatePrompt } from "@packages/seed-bible/seed-bible/components/TestBuildUpdatePrompt/TestBuildUpdatePrompt";
import {
  createTestBuildUpdateManager,
  type TestBuildStore,
  type TestBuildUpdateManager,
} from "@packages/seed-bible/seed-bible/managers/TestBuildUpdateManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

describe("TestBuildUpdatePrompt", () => {
  let container: HTMLDivElement;
  let manager: TestBuildUpdateManager;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    manager?.dispose();
  });

  async function mount(store: TestBuildStore, newestBuild: number | null) {
    const openStore = vi.fn(async () => {});
    manager = createTestBuildUpdateManager({
      source: signal({
        store,
        findNewerBuild: async () =>
          newestBuild === null ? null : { build: newestBuild },
        openStore,
      }),
      storage: { getItem: () => null, setItem: () => {} },
      visibility: null,
    });
    await manager.check();

    const state = await createTestSeedBibleState();
    act(() => {
      render(
        <TestHost state={state}>
          <TestBuildUpdatePrompt updates={manager} isMobile={false} />
        </TestHost>,
        container
      );
    });
    return openStore;
  }

  const prompt = () => document.querySelector(".sb-offline-prompt");
  const button = (selector: string) =>
    document.querySelector<HTMLButtonElement>(selector)!;

  it("renders nothing when the installed build is the newest", async () => {
    await mount("testflight", null);

    expect(prompt()).toBeNull();
  });

  it("sends iOS testers to TestFlight", async () => {
    const openStore = await mount("testflight", 42);

    expect(document.querySelector(".sb-offline-prompt-body")?.textContent).toBe(
      "Build 42 is ready to install from TestFlight."
    );
    const update = button(".sb-offline-prompt-btn-primary");
    expect(update.textContent).toBe("Open TestFlight");

    await act(async () => update.click());

    expect(openStore).toHaveBeenCalled();
    expect(prompt()).toBeNull();
  });

  it("sends Android testers to Google Play", async () => {
    const openStore = await mount("google-play", 42);

    expect(document.querySelector(".sb-offline-prompt-body")?.textContent).toBe(
      "Build 42 is ready to install from Google Play."
    );
    const update = button(".sb-offline-prompt-btn-primary");
    expect(update.textContent).toBe("Open Google Play");

    await act(async () => update.click());

    expect(openStore).toHaveBeenCalled();
  });

  it("closes without opening the store when dismissed", async () => {
    const openStore = await mount("testflight", 42);

    act(() => button(".sb-offline-prompt-btn-secondary").click());

    expect(openStore).not.toHaveBeenCalled();
    expect(prompt()).toBeNull();
  });
});
