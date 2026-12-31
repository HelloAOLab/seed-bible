import { batch, signal, type Signal } from "@preact/signals";
import { afterEach, describe, expect, it } from "vitest";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { startDiscoverVideoReturn } from "@packages/seed-bible/seed-bible/managers/discoverVideoReturn";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { PlaylistItemData } from "@packages/seed-bible/seed-bible/managers/playlistSchema";
import { startPlaylistStepVideo } from "@packages/seed-bible/seed-bible/managers/playlistStepVideo";

const STEP_VIDEO_URL = "https://www.youtube.com/watch?v=abc123";

const picked = {
  id: "discover-media:x",
  title: "Picked",
  url: "https://vimeo.com/76979871",
};
const otherPicked = {
  id: "discover-media:y",
  title: "Also picked",
  url: "https://vimeo.com/12345",
};

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

/** Playlists play in the tabs given, each on a step whose video was played. */
function setup(playlistTabs = ["tab-a"]) {
  const selected = signal("tab-a");
  const onScreen = signal(["tab-a"]);
  const open = signal(["tab-a", "tab-b", "tab-c"]);
  const discover = createDiscoverManager({
    modals: createModalManager(),
    selectedTabId: () => selected.peek(),
  });
  const played = new Map<string, Signal<boolean>>();
  const playlists = new Map(
    playlistTabs.map((tabId) => {
      const item = signal<PlaylistItemData | null>({
        type: "bible-verse",
        ref: { bookId: "GEN", chapter: 1 },
        video: { url: STEP_VIDEO_URL },
      });
      const inPlayer = signal(false);
      stops.push(
        startPlaylistStepVideo({
          discover,
          currentItem: item,
          stepVisit: signal(0),
          tabId: () => tabId,
          selectedTabId: () => selected.value,
          onScreenTabIds: () => onScreen.value,
          inPlayer,
        })
      );
      inPlayer.value = true;
      played.set(tabId, inPlayer);
      return [tabId, item] as const;
    })
  );
  stops.push(
    startDiscoverVideoReturn({
      discover,
      onScreenTabIds: onScreen,
      openTabIds: open,
    })
  );
  /** Selects a tab, alone on screen unless a split view is given. */
  const select = (tabId: string, screen = [tabId]) => {
    batch(() => {
      selected.value = tabId;
      onScreen.value = screen;
    });
  };
  const closeTab = (tabId: string) => {
    open.value = open.value.filter((id) => id !== tabId);
  };
  const expectStepVideoIn = (tabId: string) => {
    expect(discover.inlineVideo.value?.url).toBe(STEP_VIDEO_URL);
    expect(discover.inlineVideoTabId.value).toBe(tabId);
  };
  /** The reader plays the video of the step a tab's playlist is on. */
  const playStepVideo = (tabId: string) => {
    played.get(tabId)!.value = true;
  };
  return {
    discover,
    playlists,
    playStepVideo,
    select,
    closeTab,
    expectStepVideoIn,
  };
}

describe("a Discover video replaced by a playlist in another tab", () => {
  it("comes back paused in its own tab, as the playlist's does in its own", () => {
    const { discover, select, expectStepVideoIn } = setup();
    select("tab-b");
    discover.playInline(picked);

    for (let visit = 0; visit < 2; visit++) {
      select("tab-a");
      expectStepVideoIn("tab-a");

      select("tab-b");
      // The same object, which is how the player knows where the video was.
      expect(discover.inlineVideo.value).toBe(picked);
      expect(discover.inlineVideoTabId.value).toBe("tab-b");
      expect(discover.inlineVideoPaused.value).toBe(true);
    }
  });

  it("comes back after the playlist has stopped showing a video, once its tab is on screen", () => {
    const { discover, playlists, select } = setup();
    select("tab-b");
    discover.playInline(picked);
    select("tab-a");

    playlists.get("tab-a")!.value = null;
    expect(discover.inlineVideo.value).toBeNull();

    select("tab-b");
    expect(discover.inlineVideo.value).toBe(picked);
  });

  it("comes back in each tab that had one", () => {
    const { discover, select } = setup();
    select("tab-b");
    discover.playInline(picked);
    select("tab-a");
    select("tab-c");
    discover.playInline(otherPicked);
    select("tab-a");

    select("tab-b");
    expect(discover.inlineVideo.value).toBe(picked);

    select("tab-a");
    select("tab-c");
    expect(discover.inlineVideo.value).toBe(otherPicked);
  });

  it("stays closed once the reader closes it, though the playlist's fills the player straight away", () => {
    const { discover, select, expectStepVideoIn } = setup();
    select("tab-b");
    discover.playInline(picked);

    discover.closeInlineVideo();
    expectStepVideoIn("tab-a");
    select("tab-a");
    select("tab-b");

    expectStepVideoIn("tab-a");
  });

  it("stays closed when the reader closes it after it came back", () => {
    const { discover, select, expectStepVideoIn } = setup();
    select("tab-b");
    discover.playInline(picked);
    select("tab-a");
    select("tab-b");

    discover.closeInlineVideo();
    select("tab-a");
    select("tab-b");

    expectStepVideoIn("tab-a");
  });

  it("is forgotten when its tab is closed", () => {
    const { discover, playlists, select, closeTab } = setup();
    select("tab-b");
    discover.playInline(picked);
    select("tab-a");

    closeTab("tab-b");
    playlists.get("tab-a")!.value = null;
    select("tab-b");

    expect(discover.inlineVideo.value).toBeNull();
  });

  it("gives way to a newer video played in its tab", () => {
    const { discover, select } = setup();
    select("tab-b");
    discover.playInline(picked);
    select("tab-a");
    select("tab-b");
    discover.playInline(otherPicked);
    select("tab-a");

    select("tab-b");

    expect(discover.inlineVideo.value).toBe(otherPicked);
  });

  it("stays in the tab the reader has since played it in", () => {
    const { discover, select } = setup();
    select("tab-b");
    discover.playInline(picked);
    select("tab-a");
    select("tab-c");
    discover.playInline({ ...picked });

    select("tab-b");

    expect(discover.inlineVideoTabId.value).toBe("tab-c");
  });

  it("waits while another tab on screen is using the player", () => {
    const { discover, playlists, select, expectStepVideoIn } = setup();
    select("tab-b");
    discover.playInline(picked);
    select("tab-a");

    select("tab-a", ["tab-a", "tab-b"]);
    expectStepVideoIn("tab-a");
    select("tab-b", ["tab-a", "tab-b"]);
    expectStepVideoIn("tab-a");

    playlists.get("tab-a")!.value = null;

    expect(discover.inlineVideo.value).toBe(picked);
    expect(discover.inlineVideoTabId.value).toBe("tab-b");
  });

  it("isn't brought back when the playlist playing in its own tab replaced it", () => {
    const { discover, playlists, playStepVideo, select } = setup();
    playlists.get("tab-a")!.value = null;
    discover.playInline(picked);

    playlists.get("tab-a")!.value = {
      type: "bible-verse",
      ref: { bookId: "GEN", chapter: 2 },
      video: { url: STEP_VIDEO_URL },
    };
    playStepVideo("tab-a");
    expect(discover.inlineVideo.value?.url).toBe(STEP_VIDEO_URL);
    playlists.get("tab-a")!.value = null;
    select("tab-b");
    select("tab-a");

    expect(discover.inlineVideo.value).toBeNull();
  });
});
