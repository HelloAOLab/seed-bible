import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { ShareModal } from "@packages/seed-bible/seed-bible/components/ShareModal/shareModal";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import { QuickToolbar } from "@packages/seed-bible/seed-bible/components/QuickToolbar/QuickToolbar";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createTestSeedBibleState } from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

const website = {
  url: "https://seedbible.org/en/BSB/genesis/1?verse=2",
  target: {
    kind: "passage" as const,
    bookId: "GEN",
    bookName: "Genesis",
    chapter: 1,
    verses: "2",
    translationId: "BSB",
  },
};

describe("ShareModal actions", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let originalInnerWidth: number;
  let originalShare: Navigator["share"];

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    originalShare = window.navigator.share;
    Object.defineProperty(window.navigator, "share", {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalInnerWidth;
    Object.defineProperty(window.navigator, "share", {
      configurable: true,
      value: originalShare,
    });
  });

  async function renderSheetAt(viewportWidth: number, copyTitle?: string) {
    window.innerWidth = viewportWidth;
    state = await createTestSeedBibleState();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      render(
        <TestHost state={state}>
          <ShareModal
            app={state.app}
            modals={state.modals}
            session={null}
            website={website}
            copyTitle={copyTitle}
            onShareLink={() => undefined}
            onShareVia={() => undefined}
          />
        </TestHost>,
        container
      );
    });
  }

  function actionTitles() {
    return Array.from(
      container.querySelectorAll(".sb-share-action-title"),
      (title) => title.textContent
    );
  }

  function moreOptionsButton() {
    return Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("More options")
    );
  }

  it("lists Copy, Share via, the session, then Add to a website on a larger screen", async () => {
    await renderSheetAt(1280, "Copy verse");
    expect(state.app.isMobile.value).toBe(false);

    expect(actionTitles()).toEqual([
      "Copy verse",
      "Share via…",
      "Start and share session",
      "Add to a website",
    ]);
    expect(moreOptionsButton()).toBeUndefined();
  });

  it("tucks Add to a website under More options on a phone until it's opened", async () => {
    await renderSheetAt(400, "Copy verse");
    expect(state.app.isMobile.value).toBe(true);

    expect(actionTitles()).toEqual([
      "Copy verse",
      "Share via…",
      "Start and share session",
    ]);
    const more = moreOptionsButton();
    expect(more?.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      more!.click();
    });

    expect(more?.getAttribute("aria-expanded")).toBe("true");
    expect(actionTitles()).toEqual([
      "Copy verse",
      "Share via…",
      "Start and share session",
      "Add to a website",
    ]);
  });

  function copyAction() {
    return container.querySelector<HTMLElement>(".sb-share-action");
  }

  it("names what Copy copies, with Copy to clipboard beneath it", async () => {
    await renderSheetAt(1280, "Copy plan link");

    expect(
      copyAction()?.querySelector(".sb-share-action-title")?.textContent
    ).toBe("Copy plan link");
    expect(
      copyAction()?.querySelector(".sb-share-action-subtitle")?.textContent
    ).toBe("Copy to clipboard");
  });

  it("reads Copy to clipboard on its own when not told what it copies", async () => {
    await renderSheetAt(1280);

    expect(
      copyAction()?.querySelector(".sb-share-action-title")?.textContent
    ).toBe("Copy to clipboard");
    expect(copyAction()?.querySelector(".sb-share-action-subtitle")).toBeNull();
  });

  it("describes Share via by where it sends, not by the device's share sheet", async () => {
    await renderSheetAt(1280);

    expect(container.textContent).toContain("Text, email, WhatsApp, and more");
    expect(container.textContent).not.toContain("share sheet");
  });
});

describe("Add to a website from the reader", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    state = await createTestSeedBibleState();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  const click = async (label: string) => {
    const button = Array.from(document.querySelectorAll("button")).find(
      (candidate) =>
        candidate.textContent?.includes(label) ||
        candidate.getAttribute("aria-label") === label
    );
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  };
  const dialogTitle = () =>
    document.querySelector('[role="dialog"] h2')?.textContent;

  it("opens for the chapter on screen, with its themes, and goes back to sharing", async () => {
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    await act(async () => {
      render(
        <TestHost state={state}>
          <QuickToolbar
            toolsManager={state.tools}
            readingState={readingState}
            playlists={state.playlists}
            annotations={state.annotations}
            features={state.features}
            settings={state.settings}
            sharedSession={null}
            toast={state.app.toast}
            modals={state.modals}
            app={state.app}
            readingPlans={state.readingPlans}
            embedThemes={signal([{ id: "dark", name: "Dark" }])}
          />
          <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
        </TestHost>,
        container
      );
    });

    await click("Share");
    expect(dialogTitle()).toBe("Share");

    await click("Add to a website");
    expect(dialogTitle()).toMatch(/^Add .+ \d+ to a website$/);

    await act(async () =>
      document
        .querySelector<HTMLInputElement>('input[type="radio"][value="reader"]')!
        .click()
    );
    expect(
      Array.from(document.querySelectorAll("option"), (option) => option.value)
    ).toEqual(["system", "dark"]);

    await click("Back");
    expect(dialogTitle()).toBe("Share");
    expect(document.body.textContent).toContain("Copy to clipboard");

    // A window narrowed to a phone's width swaps the dialog for a sheet, which
    // starts from the list again.
    await click("Add to a website");
    const width = window.innerWidth;
    try {
      window.innerWidth = 390;
      await act(async () => {
        window.dispatchEvent(new Event("resize"));
      });

      expect(document.body.textContent).toContain("Copy to clipboard");
      expect(
        document.querySelector('[role="dialog"]')?.getAttribute("aria-label")
      ).toBe("Share");
      expect(document.querySelector('[aria-label="Back"]')).toBeNull();
    } finally {
      window.innerWidth = width;
    }
  });
});
