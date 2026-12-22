import { computed, signal } from "@preact/signals";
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

function setup(items: PlaylistItemData[], tabId: string | null = "tab-2") {
  const discover = createDiscoverManager({
    modals: createModalManager(),
    selectedTabId: () => "tab-1",
  });
  const currentIndex = signal(0);
  const currentItem = computed(() => items[currentIndex.value] ?? null);
  const tab = signal(tabId);
  // Stands in for the open tabs, which finding the playlist's tab reads.
  const openTabs = signal(0);
  const goTo = (index: number) => {
    currentIndex.value = index;
  };
  const stop = startPlaylistStepVideo({
    discover,
    currentItem,
    currentIndex,
    tabId: () => {
      void openTabs.value;
      return tab.value;
    },
  });
  stops.push(stop);
  const openAnotherTab = () => {
    openTabs.value++;
  };
  return { discover, goTo, tab, openAnotherTab, stop };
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
