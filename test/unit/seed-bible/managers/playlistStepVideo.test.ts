import { batch, computed, signal, type Signal } from "@preact/signals";
import { afterEach, describe, expect, it } from "vitest";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { PlaylistItemData } from "@packages/seed-bible/seed-bible/managers/playlistSchema";
import { startPlaylistStepVideo } from "@packages/seed-bible/seed-bible/managers/playlistStepVideo";

const VIDEO_URL = "https://www.youtube.com/watch?v=abc123";
const OTHER_VIDEO_URL = "https://vimeo.com/76979871";

function scripture(
  chapter: number,
  extra: Partial<Extract<PlaylistItemData, { type: "bible-verse" }>> = {}
): PlaylistItemData {
  return { type: "bible-verse", ref: { bookId: "GEN", chapter }, ...extra };
}

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

type Discover = ReturnType<typeof createDiscoverManager>;

/**
 * One player and one selected tab, which every playlist set up on it shares.
 * Only the selected tab is on screen, unless `onScreen` says which are (a
 * split view).
 */
function createApp(selected = "tab-1") {
  const selectedTab = signal<string | null>(selected);
  const onScreen = signal<string[] | null>(null);
  const discover = createDiscoverManager({
    modals: createModalManager(),
    selectedTabId: () => selectedTab.peek(),
  });
  return { discover, selectedTab, onScreen };
}

function setup(
  items: PlaylistItemData[],
  tabId: string | null = "tab-2",
  app: {
    discover: Discover;
    selectedTab: Signal<string | null>;
    onScreen: Signal<string[] | null>;
  } = createApp()
) {
  const { discover, selectedTab, onScreen } = app;
  const currentIndex = signal(0);
  const currentItem = computed(() => items[currentIndex.value] ?? null);
  // Counts arrivals at a step, as moving to one does in a real playing state.
  const stepVisit = signal(0);
  const hidden = signal(false);
  const tab = signal(tabId);
  // Stands in for the open tabs, which finding the playlist's tab reads.
  const openTabs = signal(0);
  const goTo = (index: number) => {
    batch(() => {
      currentIndex.value = index;
      stepVisit.value++;
    });
  };
  const stop = startPlaylistStepVideo({
    discover,
    currentItem,
    stepVisit,
    hidden,
    tabId: () => {
      void openTabs.value;
      return tab.value;
    },
    selectedTabId: () => selectedTab.value,
    onScreenTabIds: () =>
      onScreen.value ?? (selectedTab.value ? [selectedTab.value] : []),
  });
  stops.push(stop);
  const openAnotherTab = () => {
    openTabs.value++;
  };
  return { discover, goTo, tab, openAnotherTab, stop, selectedTab, hidden };
}

describe("a playing scripture step's video", () => {
  it("opens paused in the playlist's tab, titled by its preview", () => {
    const { discover } = setup([
      scripture(1, {
        video: {
          url: VIDEO_URL,
          preview: { title: "Creation", author: "BibleProject" },
        },
      }),
    ]);

    expect(discover.inlineVideo.value).toMatchObject({
      title: "Creation",
      author: "BibleProject",
      url: VIDEO_URL,
      fromPlaylist: true,
    });
    expect(discover.inlineVideoPaused.value).toBe(true);
    expect(discover.inlineVideoTabId.value).toBe("tab-2");
  });

  it("goes by the note's title when the video has no preview", () => {
    const { discover } = setup([
      scripture(1, {
        noteTitle: "In the beginning",
        video: { url: VIDEO_URL },
      }),
    ]);

    expect(discover.inlineVideo.value?.title).toBe("In the beginning");
  });

  it("closes when the playlist moves on to a step without one", () => {
    const { discover, goTo } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
      scripture(2),
    ]);

    goTo(1);

    expect(discover.inlineVideo.value).toBeNull();
  });

  it("is replaced by the next step's own video", () => {
    const { discover, goTo } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
      scripture(2, { video: { url: OTHER_VIDEO_URL } }),
    ]);

    goTo(1);

    expect(discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
  });

  it("keeps playing into the next step when that step has the same video", () => {
    const { discover, goTo } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
      scripture(2, { video: { url: VIDEO_URL } }),
    ]);
    discover.markInlineVideoPlaying();
    const starts = discover.inlineVideoStarts.value;

    goTo(1);

    expect(discover.inlineVideoPaused.value).toBe(false);
    expect(discover.inlineVideoStarts.value).toBe(starts);
  });

  it("closes when playback stops", () => {
    const { discover, stop } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);

    stop();

    expect(discover.inlineVideo.value).toBeNull();
  });

  it("leaves a video the reader opened from Discover since", () => {
    const { discover, goTo } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
      scripture(2),
    ]);
    const chosen = {
      id: "discover-media:x",
      title: "Picked",
      url: OTHER_VIDEO_URL,
    };

    discover.playInline(chosen);
    goTo(1);

    expect(discover.inlineVideo.value).toEqual(chosen);
  });

  it("stays closed once the reader closes it, while the step stays the same", () => {
    const { discover, openAnotherTab } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);

    discover.closeInlineVideo();
    openAnotherTab();

    expect(discover.inlineVideo.value).toBeNull();
  });

  it("can be brought back, paused, after the reader closes it", () => {
    const { discover, hidden } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);
    const video = discover.inlineVideo.value;
    expect(hidden.value).toBe(false);

    discover.closeInlineVideo();
    expect(hidden.value).toBe(true);

    hidden.value = false;
    // The same object, which the player keeps the reader's place by.
    expect(discover.inlineVideo.value).toBe(video);
    expect(discover.inlineVideoPaused.value).toBe(true);

    discover.closeInlineVideo();
    expect(hidden.value).toBe(true);
    expect(discover.inlineVideo.value).toBeNull();
  });

  it("is no longer offered once the playlist moves to another step", () => {
    const { discover, goTo, hidden } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
      scripture(2),
      scripture(3, { video: { url: OTHER_VIDEO_URL } }),
    ]);

    discover.closeInlineVideo();
    goTo(1);
    expect(hidden.value).toBe(false);
    expect(discover.inlineVideo.value).toBeNull();

    goTo(2);
    expect(hidden.value).toBe(false);
    expect(discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
  });

  it("can be brought back over a Discover video the reader played in its place", () => {
    const { discover, hidden } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);

    discover.playInline(
      { id: "sermon", title: "Sermon", url: OTHER_VIDEO_URL },
      { tabId: "tab-2" }
    );
    expect(hidden.value).toBe(true);

    hidden.value = false;
    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
  });

  it("waits for the playlist's tab to be found before opening", () => {
    const { discover, tab } = setup(
      [scripture(1, { video: { url: VIDEO_URL } })],
      null
    );
    expect(discover.inlineVideo.value).toBeNull();

    tab.value = "tab-3";

    expect(discover.inlineVideoTabId.value).toBe("tab-3");
    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
  });

  it("is shown for a compare step too, beside its passages", () => {
    const { discover } = setup([
      scripture(1, {
        compare: { ref: { bookId: "JHN", chapter: 1 } },
        video: { url: VIDEO_URL },
      }),
    ]);

    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(discover.inlineVideoPaused.value).toBe(true);
  });
});

describe("step videos of playlists playing in two tabs", () => {
  const videoStep = (url: string) => [scripture(1, { video: { url } })];

  /** Playlist A plays in tab-a, then the reader opens tab-b, where B plays. */
  function playBoth() {
    const app = createApp("tab-a");
    const a = setup(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    const b = setup(videoStep(OTHER_VIDEO_URL), "tab-b", app);
    return { ...app, a, b };
  }

  it("gives the player to the playlist of the tab just opened", () => {
    const { discover } = playBoth();

    expect(discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
    expect(discover.inlineVideoTabId.value).toBe("tab-b");
  });

  it("gives a playlist its video back when its tab is selected again", () => {
    const { discover, selectedTab } = playBoth();

    selectedTab.value = "tab-a";

    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("lets the reader close the video on screen, giving the other playlist its own back in its tab", () => {
    const { discover, selectedTab } = playBoth();

    discover.closeInlineVideo();

    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(discover.inlineVideoTabId.value).toBe("tab-a");

    selectedTab.value = "tab-a";
    selectedTab.value = "tab-b";

    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("takes the player back as soon as the other playlist stops", () => {
    const { discover, b } = playBoth();

    b.stop();

    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("leaves another playlist's video be while its tab is on screen beside it", () => {
    const app = playBoth();
    app.onScreen.value = ["tab-a", "tab-b"];

    app.selectedTab.value = "tab-a";

    expect(app.discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-b");
  });

  it("shows the video of a step the reader moves to on one side of a split view, though the other side's is open", () => {
    const app = createApp("tab-a");
    app.onScreen.value = ["tab-a", "tab-b"];
    setup(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    const b = setup(
      [scripture(1), scripture(2, { video: { url: OTHER_VIDEO_URL } })],
      "tab-b",
      app
    );
    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);

    b.goTo(1);

    expect(app.discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-b");

    app.selectedTab.value = "tab-a";

    expect(app.discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-b");
  });

  const discoverVideo = {
    id: "discover-media:x",
    title: "Picked",
    url: OTHER_VIDEO_URL,
  };

  it("gets its video back after a Discover video was played in another tab", () => {
    const app = createApp("tab-a");
    setup(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    app.discover.playInline(discoverVideo);
    expect(app.discover.inlineVideo.value).toEqual(discoverVideo);

    app.selectedTab.value = "tab-a";

    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("leaves a Discover video playing in a tab on screen beside it, and comes back once it's closed", () => {
    const app = createApp("tab-a");
    app.onScreen.value = ["tab-a", "tab-b"];
    setup(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    app.discover.playInline(discoverVideo);

    app.selectedTab.value = "tab-a";
    expect(app.discover.inlineVideo.value).toEqual(discoverVideo);

    app.discover.closeInlineVideo();

    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("doesn't come back after the reader plays a Discover video over it in its own tab", () => {
    const app = createApp("tab-a");
    setup(videoStep(VIDEO_URL), "tab-a", app);

    app.discover.playInline(discoverVideo);
    app.selectedTab.value = "tab-b";
    app.selectedTab.value = "tab-a";
    expect(app.discover.inlineVideo.value).toEqual(discoverVideo);

    app.discover.closeInlineVideo();

    expect(app.discover.inlineVideo.value).toBeNull();
  });

  it("leaves a Discover video the reader plays in its own tab after another tab's playlist took the player", () => {
    const app = createApp("tab-a");
    app.onScreen.value = ["tab-a", "tab-b"];
    setup(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    setup(videoStep(VIDEO_URL), "tab-b", app);
    app.selectedTab.value = "tab-a";
    expect(app.discover.inlineVideoTabId.value).toBe("tab-b");

    app.discover.playInline(discoverVideo);

    expect(app.discover.inlineVideo.value).toEqual(discoverVideo);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
    expect(app.discover.inlineVideoPaused.value).toBe(false);

    app.discover.closeInlineVideo();

    expect(app.discover.inlineVideo.value?.fromPlaylist).toBe(true);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-b");
  });

  it("shows the next step's video after the reader played a Discover video in its place", () => {
    const app = createApp("tab-a");
    app.onScreen.value = ["tab-a", "tab-b"];
    const a = setup(
      [...videoStep(VIDEO_URL), scripture(2, { video: { url: VIDEO_URL } })],
      "tab-a",
      app
    );
    app.selectedTab.value = "tab-b";
    setup(videoStep(VIDEO_URL), "tab-b", app);
    app.selectedTab.value = "tab-a";
    app.discover.playInline(discoverVideo);

    a.goTo(1);

    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("doesn't bring back a video the reader closed", () => {
    const app = createApp("tab-a");
    setup(videoStep(VIDEO_URL), "tab-a", app);

    app.discover.closeInlineVideo();
    app.selectedTab.value = "tab-b";
    app.selectedTab.value = "tab-a";

    expect(app.discover.inlineVideo.value).toBeNull();
  });

  it("gets a video the reader closed and brought back again after another tab's playlist takes the player", () => {
    const app = createApp("tab-a");
    const a = setup(videoStep(VIDEO_URL), "tab-a", app);
    setup(videoStep(OTHER_VIDEO_URL), "tab-b", app);
    app.discover.closeInlineVideo();
    a.hidden.value = false;
    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);

    app.selectedTab.value = "tab-b";
    expect(app.discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
    expect(a.hidden.value).toBe(false);

    app.selectedTab.value = "tab-a";
    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
  });

  it("waits for its tab to be selected rather than take a video the reader is watching elsewhere", () => {
    const app = createApp("tab-c");
    const chosen = {
      id: "discover-media:x",
      title: "Picked",
      url: OTHER_VIDEO_URL,
    };
    app.discover.playInline(chosen);

    setup(videoStep(VIDEO_URL), "tab-a", app);
    expect(app.discover.inlineVideo.value).toEqual(chosen);

    app.selectedTab.value = "tab-a";
    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("notices another tab's playlist taking the same video, and takes it back", () => {
    const app = createApp("tab-a");
    setup(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    setup(videoStep(VIDEO_URL), "tab-b", app);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-b");

    app.selectedTab.value = "tab-a";

    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("gets its video back when the same playlist moved on in another tab, past a step without one to another video", () => {
    const app = createApp("tab-a");
    const steps = [
      scripture(1, { video: { url: VIDEO_URL } }),
      scripture(2),
      scripture(3, { video: { url: OTHER_VIDEO_URL } }),
    ];
    setup(steps, "tab-a", app);
    app.selectedTab.value = "tab-b";
    const b = setup(steps, "tab-b", app);

    b.goTo(1);
    b.goTo(2);
    expect(app.discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);

    app.selectedTab.value = "tab-a";

    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
  });
});
