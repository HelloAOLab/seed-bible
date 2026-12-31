import { render } from "preact";
import { act } from "preact/test-utils";
import { TabsLayout } from "@packages/seed-bible/seed-bible/components/TabsLayout";
import { PlaylistSchema } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import {
  createTestSeedBibleState,
  waitFor,
} from "../testUtils/createTestSeedBibleState";
import { TestHost } from "./TestHost";
import {
  aabBooks,
  createResponse,
  makeChapter,
  makeUrl,
  translations,
} from "../managers/testUtils/mockBibleApiData";

const PRIVATE_API_ENDPOINT = "https://vmfnri.helloao.org";

const CALL_PROCEDURE_URL = "https://auth.seedbible.org/api/v3/callProcedure";

const playlist = PlaylistSchema.parse({
  id: "playlist_1",
  recordName: "owner",
  authorUserId: "owner",
  title: "Exodus Stories",
  description: null,
  items: [{ type: "html", title: "Welcome", html: "<p>Hello</p>" }],
  createdAtMs: 1,
  updatedAtMs: 1,
});

const url = (path: string) => makeUrl(path, PRIVATE_API_ENDPOINT);

describe("sharing from side-by-side panels", () => {
  const originalWidth = window.innerWidth;
  let container: HTMLDivElement;
  let state: SeedBibleState;

  beforeEach(async () => {
    localStorage.clear();
    window.innerWidth = 1500;
    window.history.replaceState(null, "", "/en/AAB/genesis/1");
    state = await createTestSeedBibleState({
      responses: {
        [url("/api/available_translations.json")]: createResponse(translations),
        [url("/api/AAB/books.json")]: createResponse(aabBooks),
        [url("/api/AAB/GEN/1.json")]: createResponse(
          makeChapter(aabBooks, "GEN", 1)
        ),
        [url("/api/AAB/EXO/2.json")]: createResponse(
          makeChapter(aabBooks, "EXO", 2)
        ),
        // Playing moves the address to the playlist's own, which loads it.
        [CALL_PROCEDURE_URL]: createResponse({ success: true, data: playlist }),
      },
      todayOpen: "fromUrl",
    });
    const genesis = state.app.selectedTab.value!;
    await waitFor(() => genesis.readingState.chapterData.value !== null, 2000);

    state.app.openInNewSlot(genesis.id);
    await waitFor(() => state.app.effectiveSlots.value.length === 2);
    await state.app.effectiveSlots.value[1]!.tab!.readingState.selectTranslationAndChapter(
      "AAB",
      "EXO",
      2
    );

    container = document.createElement("div");
    document.body.appendChild(container);
    await act(async () => {
      render(
        <TestHost state={state}>
          <TabsLayout state={state} />
        </TestHost>,
        container
      );
    });
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.innerWidth = originalWidth;
    Reflect.deleteProperty(navigator, "share");
  });

  /**
   * Selects the other panel, clicks this one's Share and then Share via…, and
   * returns what the device is given.
   */
  async function shareFromUnselected(panel: number): Promise<ShareData> {
    const share = vi.fn(async (_data: ShareData) => undefined);
    Object.defineProperty(navigator, "share", {
      value: share,
      configurable: true,
    });
    const other = state.app.effectiveSlots.value[1 - panel]!;
    await act(async () => state.app.selectSlot(other.id));

    const shell = container.querySelectorAll(".sb-pane-shell")[panel]!;
    const button = shell.querySelector<HTMLButtonElement>(
      'button[aria-label="Share"]'
    );
    await act(async () => button!.click());

    const sheet = document.createElement("div");
    await act(async () => {
      render(
        <TestHost state={state}>
          {state.modals.modals.value.at(-1)!.content({ t: (key) => key })}
        </TestHost>,
        sheet
      );
    });
    const shareVia = Array.from(sheet.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Share via")
    );
    await act(async () => shareVia!.click());
    render(null, sheet);

    expect(share).toHaveBeenCalledTimes(1);
    return share.mock.calls[0]![0];
  }

  it.each([
    { panel: 0, name: "Genesis 1", path: "/en/AAB/genesis/1" },
    { panel: 1, name: "Exodus 2", path: "/en/AAB/exodus/2" },
  ])(
    "names $name when that's the panel shared, though the other is selected",
    async ({ panel, name, path }) => {
      expect(await shareFromUnselected(panel)).toMatchObject({
        title: `${name} AAB | Seed Bible`,
        url: expect.stringContaining(path),
      });
    }
  );

  // What's playing is looked up in the selected panel, so this needs the click
  // to select the panel before its Share button acts.
  it("names the playlist's step when the panel shared is playing one, though the other is selected", async () => {
    const left = state.app.effectiveSlots.value[0]!;
    await act(async () => {
      state.app.selectSlot(left.id);
      state.playlists.startPlaying(playlist);
    });

    expect(await shareFromUnselected(0)).toMatchObject({
      title: "Welcome - Exodus Stories | Seed Bible",
      url: expect.stringContaining("/exodus-stories/1"),
    });
  });
});
