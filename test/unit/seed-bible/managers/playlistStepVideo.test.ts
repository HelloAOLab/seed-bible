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
  const inPlayer = signal(false);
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
    inPlayer,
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
  /** The reader presses play on the step's video. */
  const play = () => {
    inPlayer.value = true;
  };
  return {
    discover,
    goTo,
    tab,
    openAnotherTab,
    stop,
    selectedTab,
    inPlayer,
    play,
  };
}

/** `setup`, with the first step's video played. */
function setupPlayed(...args: Parameters<typeof setup>) {
  const playlist = setup(...args);
  playlist.play();
  return playlist;
}

describe("a playing scripture step's video", () => {
  it("stays out of the player until the reader plays it", () => {
    const { discover, inPlayer, play } = setup([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);
    expect(discover.inlineVideo.value).toBeNull();

    play();

    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(discover.inlineVideoPaused.value).toBe(false);
    expect(inPlayer.value).toBe(true);
  });

  it("leaves a Discover video in the player when the playlist arrives at its step", () => {
    const app = createApp("tab-2");
    const chosen = { id: "sermon", title: "Sermon", url: OTHER_VIDEO_URL };
    app.discover.playInline(chosen);

    setup([scripture(1, { video: { url: VIDEO_URL } })], "tab-2", app);

    expect(app.discover.inlineVideo.value).toEqual(chosen);
  });

  it("plays in the playlist's tab, titled by its preview", () => {
    const { discover } = setupPlayed([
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
    expect(discover.inlineVideoTabId.value).toBe("tab-2");
  });

  it("goes by the note's title when the video has no preview", () => {
    const { discover } = setupPlayed([
      scripture(1, {
        noteTitle: "In the beginning",
        video: { url: VIDEO_URL },
      }),
    ]);

    expect(discover.inlineVideo.value?.title).toBe("In the beginning");
  });

  it("closes when the playlist moves on to a step without one", () => {
    const { discover, goTo } = setupPlayed([
      scripture(1, { video: { url: VIDEO_URL } }),
      scripture(2),
    ]);

    goTo(1);

    expect(discover.inlineVideo.value).toBeNull();
  });

  it("closes at a next step with its own video, which waits to be played", () => {
    const { discover, goTo, inPlayer, play } = setupPlayed([
      scripture(1, { video: { url: VIDEO_URL } }),
      scripture(2, { video: { url: OTHER_VIDEO_URL } }),
    ]);

    goTo(1);
    expect(discover.inlineVideo.value).toBeNull();
    expect(inPlayer.value).toBe(false);

    play();
    expect(discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
  });

  it("keeps playing into the next step when that step has the same video", () => {
    const { discover, goTo } = setupPlayed([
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
    const { discover, stop } = setupPlayed([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);

    stop();

    expect(discover.inlineVideo.value).toBeNull();
  });

  it("leaves a video the reader opened from Discover since", () => {
    const { discover, goTo } = setupPlayed([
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
    const { discover, openAnotherTab } = setupPlayed([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);

    discover.closeInlineVideo();
    openAnotherTab();

    expect(discover.inlineVideo.value).toBeNull();
  });

  it("goes back to being played from the step once the reader closes it", () => {
    const { discover, inPlayer, play } = setupPlayed([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);
    const video = discover.inlineVideo.value;

    discover.closeInlineVideo();
    expect(inPlayer.value).toBe(false);

    play();
    // The same object, which the player keeps the reader's place by.
    expect(discover.inlineVideo.value).toBe(video);

    discover.closeInlineVideo();
    expect(inPlayer.value).toBe(false);
    expect(discover.inlineVideo.value).toBeNull();
  });

  it("can be played again over a Discover video the reader played in its place", () => {
    const { discover, inPlayer, play } = setupPlayed([
      scripture(1, { video: { url: VIDEO_URL } }),
    ]);

    discover.playInline(
      { id: "sermon", title: "Sermon", url: OTHER_VIDEO_URL },
      { tabId: "tab-2" }
    );
    expect(inPlayer.value).toBe(false);

    play();
    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
  });

  it("waits for the playlist's tab to be found before opening", () => {
    const { discover, tab } = setupPlayed(
      [scripture(1, { video: { url: VIDEO_URL } })],
      null
    );
    expect(discover.inlineVideo.value).toBeNull();

    tab.value = "tab-3";

    expect(discover.inlineVideoTabId.value).toBe("tab-3");
    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
  });

  it("plays for a compare step too", () => {
    const { discover } = setupPlayed([
      scripture(1, {
        compare: { ref: { bookId: "JHN", chapter: 1 } },
        video: { url: VIDEO_URL },
      }),
    ]);

    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
  });
});

describe("step videos of playlists playing in two tabs", () => {
  const videoStep = (url: string) => [scripture(1, { video: { url } })];

  /** Playlist A plays in tab-a, then the reader opens tab-b, where B plays. */
  function playBoth() {
    const app = createApp("tab-a");
    const a = setupPlayed(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    const b = setupPlayed(videoStep(OTHER_VIDEO_URL), "tab-b", app);
    return { ...app, a, b };
  }

  it("gives the player to the playlist whose video was played last", () => {
    const { discover } = playBoth();

    expect(discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
    expect(discover.inlineVideoTabId.value).toBe("tab-b");
  });

  it("gives a playlist its video back, paused, when its tab is selected again", () => {
    const { discover, selectedTab } = playBoth();

    selectedTab.value = "tab-a";

    expect(discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(discover.inlineVideoTabId.value).toBe("tab-a");
    expect(discover.inlineVideoPaused.value).toBe(true);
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

  it("plays a video on one side of a split view over the other side's", () => {
    const app = createApp("tab-a");
    app.onScreen.value = ["tab-a", "tab-b"];
    setupPlayed(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    const b = setupPlayed(
      [scripture(1), scripture(2, { video: { url: OTHER_VIDEO_URL } })],
      "tab-b",
      app
    );
    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);

    b.goTo(1);
    b.play();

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
    setupPlayed(videoStep(VIDEO_URL), "tab-a", app);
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
    setupPlayed(videoStep(VIDEO_URL), "tab-a", app);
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
    setupPlayed(videoStep(VIDEO_URL), "tab-a", app);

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
    setupPlayed(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    setupPlayed(videoStep(VIDEO_URL), "tab-b", app);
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

  it("plays the next step's video after the reader played a Discover video in its place", () => {
    const app = createApp("tab-a");
    app.onScreen.value = ["tab-a", "tab-b"];
    const a = setupPlayed(
      [...videoStep(VIDEO_URL), scripture(2, { video: { url: VIDEO_URL } })],
      "tab-a",
      app
    );
    app.selectedTab.value = "tab-b";
    setupPlayed(videoStep(VIDEO_URL), "tab-b", app);
    app.selectedTab.value = "tab-a";
    app.discover.playInline(discoverVideo);

    a.goTo(1);
    a.play();

    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
  });

  it("doesn't bring back a video the reader closed", () => {
    const app = createApp("tab-a");
    setupPlayed(videoStep(VIDEO_URL), "tab-a", app);

    app.discover.closeInlineVideo();
    app.selectedTab.value = "tab-b";
    app.selectedTab.value = "tab-a";

    expect(app.discover.inlineVideo.value).toBeNull();
  });

  it("gets a video the reader closed and played again after another tab's playlist takes the player", () => {
    const app = createApp("tab-a");
    const a = setupPlayed(videoStep(VIDEO_URL), "tab-a", app);
    setupPlayed(videoStep(OTHER_VIDEO_URL), "tab-b", app);
    app.selectedTab.value = "tab-a";
    app.discover.closeInlineVideo();
    a.play();
    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);

    app.selectedTab.value = "tab-b";
    expect(app.discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);
    expect(a.inPlayer.value).toBe(false);

    app.selectedTab.value = "tab-a";
    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
  });

  it("notices another tab's playlist taking the same video, and takes it back", () => {
    const app = createApp("tab-a");
    setupPlayed(videoStep(VIDEO_URL), "tab-a", app);
    app.selectedTab.value = "tab-b";
    setupPlayed(videoStep(VIDEO_URL), "tab-b", app);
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
    setupPlayed(steps, "tab-a", app);
    app.selectedTab.value = "tab-b";
    const b = setupPlayed(steps, "tab-b", app);

    b.goTo(1);
    b.goTo(2);
    b.play();
    expect(app.discover.inlineVideo.value?.url).toBe(OTHER_VIDEO_URL);

    app.selectedTab.value = "tab-a";

    expect(app.discover.inlineVideo.value?.url).toBe(VIDEO_URL);
    expect(app.discover.inlineVideoTabId.value).toBe("tab-a");
  });
});
