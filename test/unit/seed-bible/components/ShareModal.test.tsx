import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { ShareModal } from "@packages/seed-bible/seed-bible/components/ShareModal/shareModal";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import { QuickToolbar } from "@packages/seed-bible/seed-bible/components/QuickToolbar/QuickToolbar";
import { openShareModal } from "@packages/seed-bible/seed-bible/managers/BibleToolsManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { BibleReadingSession } from "@packages/seed-bible/seed-bible/managers/SessionsManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

const shareUrl = new URL("http://localhost:3000/en/BSB/genesis/1?verse=2");

describe("ShareModal embed", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    state = await createTestSeedBibleState();
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function renderSheet(options?: {
    shareUrl?: URL;
    hideEmbed?: boolean;
    customizationLocator?: string | null;
  }) {
    const themes = signal([
      { id: "light", name: "Light" },
      { id: "dark", name: "Dark" },
    ]);
    const customizationLocator = signal(options?.customizationLocator ?? null);
    await act(async () => {
      render(
        <TestHost state={state}>
          <ShareModal
            app={state.app}
            modals={state.modals}
            session={null}
            shareUrl={options?.shareUrl}
            hideEmbed={options?.hideEmbed}
            themes={themes}
            customizationLocator={customizationLocator}
            onShareLink={() => undefined}
          />
        </TestHost>,
        container
      );
    });
  }

  function embedCode(): string {
    return document.querySelector("textarea")?.value ?? "";
  }

  function clickButton(label: string) {
    const button = Array.from(document.querySelectorAll("button")).find(
      (candidate) => candidate.textContent?.includes(label)
    );
    expect(button).toBeDefined();
    return button!;
  }

  it("hides Embed when there is no passage link", async () => {
    await renderSheet();

    expect(container.textContent).not.toContain("Embed");
  });

  it("hides Embed for a link that isn't a passage, still offering the link", async () => {
    await renderSheet({ shareUrl, hideEmbed: true });

    expect(container.textContent).not.toContain("Embed");
    expect(container.textContent).toContain("Copy to clipboard");
  });

  it("builds an iframe for the passage, theme, and customization", async () => {
    await renderSheet({
      shareUrl,
      customizationLocator: "alice.custom-1",
    });

    const embed = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("Embed")
    );
    expect(embed).toBeDefined();

    await act(async () => {
      embed!.click();
    });

    const preview = container.querySelector("iframe");
    expect(preview?.getAttribute("src")).toContain("embed=minimal");
    expect(preview?.getAttribute("src")).toContain("app.themeId=system");
    expect(preview?.getAttribute("src")).toContain(
      "customization=alice.custom-1"
    );
    expect(preview?.getAttribute("src")).toContain("verse=2");
    expect(embedCode()).toContain("<iframe");
    expect(embedCode()).toContain("embed=minimal");
    expect(embedCode()).toContain("app.themeId=system");
    expect(embedCode()).toContain("customization=alice.custom-1");
    expect(embedCode()).toContain("verse=2");

    const select = container.querySelector("select");
    expect(select?.value).toBe("system");
    await act(async () => {
      select!.value = "dark";
      select!.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(embedCode()).toContain("app.themeId=dark");
    expect(container.querySelector("iframe")?.getAttribute("src")).toContain(
      "app.themeId=dark"
    );

    const copy = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Copy"
    );
    await act(async () => {
      copy!.click();
    });
    expect(writeText).toHaveBeenCalledWith(embedCode());
  });

  it("names the theme dropdown and the embed code box, which can be copied but not edited", async () => {
    await renderSheet({ shareUrl });
    const embed = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("Embed")
    );
    await act(async () => {
      embed!.click();
    });

    const select = container.querySelector("select")!;
    expect(select.labels?.[0]?.textContent).toBe("Theme");
    const code = container.querySelector("textarea")!;
    expect(code.getAttribute("aria-label")).toBe("Embed code");
    expect(code.readOnly).toBe(true);
  });

  it("leaves customization off the embed link when none is open", async () => {
    await renderSheet({ shareUrl });

    const embed = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("Embed")
    );
    await act(async () => {
      embed!.click();
    });

    expect(embedCode()).not.toContain("customization=");
    expect(
      container.querySelector("iframe")?.getAttribute("src")
    ).not.toContain("customization=");
  });

  it("lists System, Light, and Dark and returns to the share actions", async () => {
    await renderSheet({ shareUrl });

    await act(async () => {
      clickButton("Embed").click();
    });

    const labels = Array.from(
      container.querySelectorAll("option"),
      (option) => option.textContent
    );
    expect(labels).toEqual(["System", "Light", "Dark"]);

    await act(async () => {
      clickButton("Back").click();
    });

    expect(container.textContent).toContain("Copy to clipboard");
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("keeps Copy in the footer, clear of the embed code", async () => {
    await renderSheet({ shareUrl });

    await act(async () => {
      clickButton("Embed").click();
    });

    const copy = clickButton("Copy");
    const footer = container.querySelector("footer.sb-share-embed-footer");
    const code = container.querySelector("textarea.sb-share-embed-code");
    const scroll = container.querySelector(".sb-share-embed-scroll");

    expect(footer?.contains(copy)).toBe(true);
    expect(code?.contains(copy)).toBe(false);
    expect(scroll?.contains(code)).toBe(true);
    expect(scroll?.contains(copy)).toBe(false);
  });

  it("copies the embed code and stays on the embed step", async () => {
    await renderSheet({ shareUrl });

    await act(async () => {
      clickButton("Embed").click();
    });
    await act(async () => {
      clickButton("Copy").click();
    });

    expect(writeText).toHaveBeenCalledWith(embedCode());
    expect(container.querySelector("textarea")).not.toBeNull();
    expect(state.app.currentToast.value?.message).toBe("Copied");
  });

  it("tells the user when copying the embed code fails", async () => {
    writeText.mockRejectedValue(new Error("clipboard denied"));
    await renderSheet({ shareUrl });

    await act(async () => {
      clickButton("Embed").click();
    });
    await act(async () => {
      clickButton("Copy").click();
    });

    expect(state.app.currentToast.value?.message).toBe(
      "Couldn't copy the embed code"
    );
    expect(container.querySelector("textarea")).not.toBeNull();
  });

  it("opens Embed from the share sheet with the passage theme and customization", async () => {
    const modals = createModalManager();
    const themes = signal([
      { id: "light", name: "Light" },
      { id: "dark", name: "Dark" },
    ]);
    const customizationLocator = signal("alice.custom-1");

    openShareModal(
      {
        modals,
        app: state.app,
        toast: state.app.toast,
        embedThemes: themes,
        customizationLocator,
      },
      shareUrl
    );

    await act(async () => {
      render(
        <TestHost state={state}>
          <ModalHost manager={modals} isMobile={state.app.isMobile} />
        </TestHost>,
        container
      );
    });

    await act(async () => {
      clickButton("Embed").click();
    });

    expect(embedCode()).toContain("embed=minimal");
    expect(embedCode()).toContain("app.themeId=system");
    expect(embedCode()).toContain("customization=alice.custom-1");
    expect(embedCode()).toContain("verse=2");
    expect(document.querySelector("iframe")?.getAttribute("src")).toContain(
      "embed=minimal"
    );
  });
});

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
            shareUrl={shareUrl}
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

  it("lists Copy, Share via, the session, then Embed on a larger screen", async () => {
    await renderSheetAt(1280, "Copy verse");
    expect(state.app.isMobile.value).toBe(false);

    expect(actionTitles()).toEqual([
      "Copy verse",
      "Share via…",
      "Start and share session",
      "Embed",
    ]);
    expect(moreOptionsButton()).toBeUndefined();
  });

  it("tucks Embed under More options on a phone until it's opened", async () => {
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
      "Embed",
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

describe("starting a session from the share sheet", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let writeText: ReturnType<typeof vi.fn>;
  let share: ReturnType<typeof vi.fn>;
  const originalShare = window.navigator.share;

  beforeEach(async () => {
    writeText = vi.fn().mockResolvedValue(undefined);
    share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    Object.defineProperty(window.navigator, "share", {
      configurable: true,
      value: share,
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    state = await createTestSeedBibleState();
    openShareModal(
      { modals: state.modals, app: state.app, toast: state.app.toast },
      shareUrl
    );
    await act(async () => {
      render(
        <TestHost state={state}>
          <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
        </TestHost>,
        container
      );
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
    Object.defineProperty(window.navigator, "share", {
      configurable: true,
      value: originalShare,
    });
  });

  const actionTitles = () =>
    Array.from(
      document.querySelectorAll(".sb-share-action-title"),
      (title) => title.textContent
    );

  async function clickAction(label: string) {
    const button = Array.from(
      document.querySelectorAll<HTMLButtonElement>(".sb-share-action")
    ).find((candidate) => candidate.textContent?.includes(label));
    await act(async () => {
      button!.click();
    });
  }

  it("reopens as the session's share sheet, leaving how to share to the user", async () => {
    vi.spyOn(state.app, "createSharedSession").mockResolvedValue({
      id: "new-session",
    } as BibleReadingSession);

    await clickAction("Start and share session");
    await waitFor(() =>
      Boolean(document.querySelector(".sb-session-qr-code img"))
    );

    expect(actionTitles()).toEqual(["Share via…", "Copy session link"]);
    expect(state.modals.modals.value).toHaveLength(1);
    expect(writeText).not.toHaveBeenCalled();

    await clickAction("Share via…");
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.stringContaining("sessionId=new-session"),
      })
    );
    expect(actionTitles()).toEqual([]);
  });

  it("closes without reopening when the session can't be started", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(state.app, "createSharedSession").mockRejectedValue(
      new Error("offline")
    );

    await clickAction("Start and share session");

    await waitFor(() => state.modals.modals.value.length === 0);
    expect(actionTitles()).toEqual([]);
  });
});

describe("QuickToolbar embed share", () => {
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

  it("carries the theme list and customization into the share sheet", async () => {
    const readingState = state.app.currentReadingState.value!.tab.readingState;
    const themes = signal([{ id: "dark", name: "Dark" }]);
    const customizationLocator = signal("alice.custom-1");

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
            embedThemes={themes}
            customizationLocator={customizationLocator}
          />
          <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
        </TestHost>,
        container
      );
    });

    const share = container.querySelector<HTMLButtonElement>(
      '[aria-label="Share"]'
    );
    expect(share).not.toBeNull();
    await act(async () => {
      share!.click();
    });

    const embed = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("Embed")
    );
    expect(embed).toBeDefined();
    await act(async () => {
      embed!.click();
    });

    const code = document.querySelector("textarea")?.value ?? "";
    expect(code).toContain("embed=minimal");
    expect(code).toContain("app.themeId=system");
    expect(code).toContain("customization=alice.custom-1");
    expect(
      Array.from(document.querySelectorAll("option"), (option) => option.value)
    ).toContain("dark");
  });
});
