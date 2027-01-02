import { render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";
import { InlineVideoPanel } from "@packages/seed-bible/seed-bible/components/Discover/InlineVideoPanel";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { PlaylistItemData } from "@packages/seed-bible/seed-bible/managers/playlistSchema";
import { startPlaylistStepVideo } from "@packages/seed-bible/seed-bible/managers/playlistStepVideo";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

describe("a playing scripture step's video in the inline player", () => {
  let container: HTMLDivElement;
  const stops: (() => void)[] = [];

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
    render(null, container);
    container.remove();
  });

  /**
   * The shared player, drawn the way BibleReader draws it, and a way to start
   * a playlist on a scripture step with a video in a given tab. A video file
   * stands in for YouTube: its `<video>` reports how far it got, as YouTube's
   * player does through messages jsdom can't send.
   */
  function createApp(selected: string) {
    const selectedTab = signal(selected);
    const discover = createDiscoverManager({
      modals: createModalManager(),
      selectedTabId: () => selectedTab.peek(),
    });
    const Player = () => {
      const video = discover.inlineVideo.value;
      return video ? (
        <InlineVideoPanel
          key={`${video.id}:${discover.inlineVideoStarts.value}`}
          video={video}
          onClose={discover.closeInlineVideo}
          paused={discover.inlineVideoPaused.value}
          pauses={discover.inlineVideoPauses.value}
          onPlay={discover.markInlineVideoPlaying}
          onPause={discover.markInlineVideoPaused}
        />
      ) : null;
    };
    act(() => {
      render(<Player />, container);
    });
    const stepWith = (url: string): PlaylistItemData => ({
      type: "bible-verse",
      ref: { bookId: "GEN", chapter: 1 },
      video: { url },
    });
    /** Returns a way to go on to a next step, with its own video. */
    const play = (tabId: string, url: string) => {
      const step = signal(stepWith(url));
      const visit = signal(1);
      const inPlayer = signal(false);
      act(() => {
        stops.push(
          startPlaylistStepVideo({
            discover,
            currentItem: computed(() => step.value),
            stepVisit: visit,
            tabId: () => tabId,
            selectedTabId: () => selectedTab.value,
            onScreenTabIds: () => [selectedTab.value],
            inPlayer,
          })
        );
        inPlayer.value = true;
      });
      return (nextUrl: string) => {
        act(() => {
          step.value = stepWith(nextUrl);
          visit.value += 1;
        });
      };
    };
    const select = (tabId: string) => {
      act(() => {
        selectedTab.value = tabId;
      });
    };
    return { play, select };
  }

  const player = () => container.querySelector("video");

  function watchUntil(seconds: number) {
    const video = player()!;
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      value: seconds,
    });
    act(() => {
      video.dispatchEvent(new Event("timeupdate"));
    });
  }

  it("carries on where it was after another tab's playlist used the player", () => {
    const app = createApp("tab-a");
    app.play("tab-a", "https://example.com/creation.mp4");
    watchUntil(480);

    app.select("tab-b");
    app.play("tab-b", "https://example.com/exodus.mp4");
    expect(player()!.getAttribute("src")).toBe(
      "https://example.com/exodus.mp4"
    );

    app.select("tab-a");

    expect(player()!.getAttribute("src")).toBe(
      "https://example.com/creation.mp4#t=480"
    );
  });

  it("carries on where it was after another tab used the player, when two steps in a row share the video", () => {
    const app = createApp("tab-a");
    const next = app.play("tab-a", "https://example.com/creation.mp4");
    next("https://example.com/creation.mp4");
    watchUntil(480);

    app.select("tab-b");
    app.play("tab-b", "https://example.com/exodus.mp4");
    app.select("tab-a");

    expect(player()!.getAttribute("src")).toBe(
      "https://example.com/creation.mp4#t=480"
    );
  });
});
