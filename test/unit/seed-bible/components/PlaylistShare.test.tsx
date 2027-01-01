import { render } from "preact";
import type { Mock } from "vitest";
import { act } from "preact/test-utils";
import { PlaylistRow } from "@packages/seed-bible/seed-bible/components/Discover/PlaylistRow";
import { ModalHost } from "@packages/seed-bible/seed-bible/components/ModalHost/ModalHost";
import { ToastHost } from "@packages/seed-bible/seed-bible/components/ToastHost/ToastHost";
import type { Playlist } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import {
  PLAYLIST_PAGE_PANE_ID,
  type SeedBibleState,
} from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type { BibleReadingSession } from "@packages/seed-bible/seed-bible/managers/SessionsManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";

const PLAYLIST = {
  id: "p1",
  recordName: "rec",
  authorUserId: "user-1",
  title: "Morning devotions",
  description: null,
  items: [{ type: "text", text: "x" }],
  createdAtMs: 1761868800000,
  updatedAtMs: 1761868800000,
} as unknown as Playlist;

const CUSTOMIZATION = {
  id: "customization_1",
  studioId: "studio-1",
  name: "Grace Church",
  defaultVariantId: "variant_1",
  variants: [
    {
      id: "variant_1",
      name: "Light",
      baseTheme: "light",
      themes: {},
      highlightColors: {},
      createdAt: 1761868800000,
      updatedAt: 1761868800000,
    },
  ],
  createdAt: 1761868800000,
  updatedAt: 1761868800000,
};

describe("sharing a playlist", () => {
  let container: HTMLDivElement;
  let state: SeedBibleState;
  let writeText: ReturnType<typeof vi.fn>;
  let onPlay: Mock<(playlist: Playlist) => void>;

  beforeEach(async () => {
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    state = await createTestSeedBibleState();
    onPlay = vi.fn();
    act(() => {
      render(
        <TestHost state={state}>
          <>
            <ul>
              <PlaylistRow
                playlist={PLAYLIST}
                playlists={state.playlists}
                modals={state.modals}
                app={state.app}
                embedThemes={state.theme.themes}
                onPlay={onPlay}
              />
            </ul>
            <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
            <ToastHost app={state.app} />
          </>
        </TestHost>,
        container
      );
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  const shareActions = () =>
    Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(".sb-share-action")
    );

  const action = (label: string) =>
    shareActions().find((button) => button.textContent?.includes(label));

  async function openShareSheet() {
    await act(async () => {
      container.querySelector<HTMLElement>(".sb-discover-item-menu")!.click();
    });
    // The menu renders in a portal, outside the container.
    const share = Array.from(
      document.body.querySelectorAll<HTMLElement>(".sb-context-menu-item")
    ).find((item) => item.textContent?.includes("Share"));
    await act(async () => {
      share!.click();
    });
  }

  it("opens the share sheet instead of copying the link right away", async () => {
    await openShareSheet();

    expect(writeText).not.toHaveBeenCalled();
    expect(action("Copy playlist link")).toBeDefined();
    expect(action("Start and share session")).toBeDefined();
  });

  it("offers every theme in Embed, as sharing from the playlist's page does", async () => {
    await openShareSheet();
    await act(async () => {
      action("Embed")!.click();
    });

    const offered = Array.from(
      document.body.querySelectorAll<HTMLOptionElement>("select option"),
      (option) => option.value
    );
    const themes = state.theme.themes.value.map((theme) => theme.id);
    expect(themes.length).toBeGreaterThan(0);
    for (const id of themes) {
      expect(offered).toContain(id);
    }
  });

  it("shows a QR code of the playlist link", async () => {
    await openShareSheet();
    await waitFor(() =>
      Boolean(document.body.querySelector(".sb-session-qr-code img"))
    );

    expect(
      document.body.querySelector(".sb-session-qr")?.textContent
    ).toContain("Opens this playlist on their phone.");
    expect(
      document.body
        .querySelector(".sb-session-qr-code img")
        ?.getAttribute("alt")
    ).toBe("QR code to open this playlist");
  });

  it("copies the playlist link from Copy and closes the sheet", async () => {
    await openShareSheet();

    await act(async () => {
      action("Copy playlist link")!.click();
    });

    expect(writeText).toHaveBeenCalledWith(
      state.playlists.getPlaylistUrl(PLAYLIST)
    );
    await waitFor(() =>
      Boolean(
        document.body
          .querySelector(".sb-toast")
          ?.textContent?.includes("Playlist URL copied to clipboard")
      )
    );
    expect(shareActions()).toHaveLength(0);
  });

  it("shares the playlist in the Custom Branding the viewer is in", async () => {
    const getData = state.os.getData.bind(state.os);
    vi.spyOn(state.os, "getData").mockImplementation(
      (recordName: string, address: string) =>
        recordName === "studio-1" && address === "customization_1"
          ? Promise.resolve({
              success: true,
              data: CUSTOMIZATION,
            } as Awaited<ReturnType<typeof getData>>)
          : getData(recordName, address)
    );
    await act(async () => {
      await state.customizations.loadByLocator("studio-1.customization_1");
    });
    expect(state.customizations.activeCustomizationLocator.value).toBe(
      "studio-1.customization_1"
    );

    await openShareSheet();
    await act(async () => {
      action("Embed")!.click();
    });
    expect(
      document.body.querySelector<HTMLTextAreaElement>(
        ".sb-share-embed textarea"
      )?.value
    ).toContain("customization=studio-1.customization_1");
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>(".sb-share-embed-back")!
        .click();
    });
    await act(async () => {
      action("Copy playlist link")!.click();
    });

    expect(writeText).toHaveBeenCalledWith(
      `${state.playlists.getPlaylistUrl(PLAYLIST)}?customization=studio-1.customization_1`
    );
  });

  it("says so when the link can't be copied", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    writeText.mockRejectedValueOnce(new Error("denied"));
    await openShareSheet();

    await act(async () => {
      action("Copy playlist link")!.click();
    });

    await waitFor(() =>
      Boolean(
        document.body
          .querySelector(".sb-toast")
          ?.textContent?.includes("Couldn't copy the playlist link")
      )
    );
  });

  it("starts a session that plays the playlist and copies its invite link", async () => {
    const session = { id: "playlist-session" } as BibleReadingSession;
    vi.spyOn(state.app, "createSharedSession").mockResolvedValue(session);
    await openShareSheet();

    await act(async () => {
      action("Start and share session")!.click();
    });

    await waitFor(() => writeText.mock.calls.length > 0);
    expect(state.playlists.playing.value).not.toBeNull();
    expect(onPlay).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("sessionId=playlist-session")
    );
  });

  it("doesn't play the playlist when the session can't be started", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(state.app, "createSharedSession").mockRejectedValue(
      new Error("offline")
    );
    await openShareSheet();

    await act(async () => {
      action("Start and share session")!.click();
    });

    await waitFor(() => shareActions().length === 0);
    expect(state.playlists.playing.value).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("sharing from a playlist's page", () => {
  const PAGE_PLAYLIST: Playlist = {
    id: "p2",
    recordName: "rec",
    authorUserId: "user-1",
    title: "Evening",
    description: null,
    items: [{ type: "bible-verse", ref: { bookId: "JHN", chapter: 3 } }],
    createdAtMs: 1761868800000,
    updatedAtMs: 1761868800000,
  };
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
    vi.restoreAllMocks();
  });

  it("starts a session that plays the playlist", async () => {
    const getData = state.os.getData.bind(state.os);
    vi.spyOn(state.os, "getData").mockImplementation(
      (recordName: string, address: string) =>
        recordName === PAGE_PLAYLIST.recordName && address === PAGE_PLAYLIST.id
          ? Promise.resolve({
              success: true,
              data: PAGE_PLAYLIST,
            } as Awaited<ReturnType<typeof getData>>)
          : getData(recordName, address)
    );
    state.playlists.openPlaylistPage(PAGE_PLAYLIST);
    await waitFor(() =>
      state.panes.panes.value.some((pane) => pane.id === PLAYLIST_PAGE_PANE_ID)
    );
    const pane = state.panes.panes.value.find(
      (item) => item.id === PLAYLIST_PAGE_PANE_ID
    )!;
    act(() => {
      render(
        <TestHost state={state}>
          <>
            {pane.component()}
            <ModalHost manager={state.modals} isMobile={state.app.isMobile} />
          </>
        </TestHost>,
        container
      );
    });
    const tabsBefore = state.tabs.tabs.value.length;

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(".sb-playlist-page-share")!
        .click();
    });
    const start = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(".sb-share-action")
    ).find((button) => button.textContent?.includes("Start and share session"));
    await act(async () => {
      start!.click();
    });

    await waitFor(() => writeText.mock.calls.length > 0);
    expect(state.tabs.tabs.value).toHaveLength(tabsBefore + 1);
    expect(state.app.selectedTab.value?.sharedSession).not.toBeNull();
    expect(
      state.playlists.playing.value?.playlists.value.map((p) => p.id)
    ).toEqual(["p2"]);
  });
});
