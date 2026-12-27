import { render } from "preact";
import { act } from "preact/test-utils";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import { openShareModal } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

// The editor's code is downloaded on the first tap, in more than one file. Here
// one of them, the color picker's, hangs until the test ends it, then fails.
const { failDownload, download } = vi.hoisted(() => {
  let fail = () => {};
  const hanging = new Promise<never>((_, reject) => {
    fail = () => reject(new Error("offline"));
  });
  // The app handles it, but a moment later than Vitest looks for that.
  hanging.catch(() => {});
  return { failDownload: () => fail(), download: hanging };
});
vi.mock(
  "@packages/seed-bible/seed-bible/components/ColorPicker/ColorPicker",
  () => download
);

describe("Share as image while the editor is loading", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  async function tapShareAsImage() {
    const modals = createModalManager();
    const toast = vi.fn();
    openShareModal(
      { modals, app: state.app, toast },
      new URL("http://localhost:3000/en/BSB/genesis/1?verse=2"),
      undefined,
      {
        imagePassage: {
          text: "And the earth was without form",
          reference: "Genesis 1:2 BSB",
          textDirection: "ltr",
          credit: null,
          fileName: "GEN-1-2",
        },
      }
    );
    const host = document.createElement("div");
    container.appendChild(host);
    await act(async () => {
      render(
        <TestHost state={state}>
          <ModalHost manager={modals} isMobile={state.app.isMobile} />
        </TestHost>,
        host
      );
    });
    const action = Array.from(document.querySelectorAll("button"))
      .filter((button) => button.textContent?.includes("Share as image"))
      .at(-1)!;
    await act(async () => action.click());
    return { modals, toast, action };
  }

  it("shows a spinner, then says so if it fails, unless the sheet was closed", async () => {
    state = await createTestSeedBibleState();
    const left = await tapShareAsImage();
    await act(async () => left.modals.closeAllModals());
    const waiting = await tapShareAsImage();
    expect(waiting.action.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      failDownload();
      await vi.waitFor(() => expect(waiting.toast).toHaveBeenCalled());
    });

    expect(waiting.toast.mock.calls[0]![0]).toContain(
      "Couldn't open the image editor"
    );
    expect(waiting.action.getAttribute("aria-busy")).toBeNull();
    expect(waiting.modals.modals.value).toHaveLength(1);
    expect(left.toast).not.toHaveBeenCalled();
  });
});
