import { signal } from "@preact/signals";
import {
  createAudioPlaybackManager,
  type AudioPlaybackController,
} from "@packages/seed-bible/seed-bible/managers/AudioPlaybackManager";
import type { BibleReadingState } from "@packages/seed-bible/seed-bible/managers/BibleReadingManager";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { startInlineVideoAutoPause } from "@packages/seed-bible/seed-bible/managers/inlineVideoAutoPause";

const video = {
  id: "video-1",
  title: "Genesis Overview",
  url: "https://www.youtube.com/watch?v=abc123",
};

/** Stands in for chapter narration, which the audio extension implements. */
function fakeNarration(): AudioPlaybackController {
  const isPlaying = signal(false);
  return {
    unit: "seconds",
    isPlaying,
    currentTime: signal(0),
    duration: signal(null),
    play: () => {
      isPlaying.value = true;
    },
    pause: () => {
      isPlaying.value = false;
    },
    seek: () => {},
    stop: () => {
      isPlaying.value = false;
    },
  };
}

function setup() {
  const selectedTabId = signal<string | null>("tab-1");
  const discover = createDiscoverManager({
    modals: createModalManager(),
    selectedTabId: () => selectedTabId.peek(),
  });
  const audioPlayback = createAudioPlaybackManager();
  const narration = fakeNarration();
  audioPlayback.show({} as BibleReadingState, narration);
  const readerCovered = signal(false);
  const onScreenTabIds = signal<string[]>(["tab-1"]);
  const openTabIds = signal<string[]>(["tab-1", "tab-2"]);
  const playlistTabIds = signal<string[]>([]);
  const pauseInBackground = signal(true);
  let visibility: DocumentVisibilityState = "visible";
  const doc = Object.defineProperty(new EventTarget(), "visibilityState", {
    get: () => visibility,
  }) as unknown as Document;

  const stop = startInlineVideoAutoPause({
    discover,
    audioPlayback,
    readerCovered,
    onScreenTabIds,
    openTabIds,
    playlistTabIds,
    pauseInBackground,
    document: doc,
  });

  return {
    discover,
    narration,
    readerCovered,
    onScreenTabIds,
    openTabIds,
    playlistTabIds,
    pauseInBackground,
    stop,
    goToBackground() {
      visibility = "hidden";
      doc.dispatchEvent(new Event("visibilitychange"));
    },
    comeBack() {
      visibility = "visible";
      doc.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

describe("startInlineVideoAutoPause", () => {
  let stops: (() => void)[] = [];
  const track = <T extends { stop: () => void }>(s: T) => {
    stops.push(s.stop);
    return s;
  };
  afterEach(() => {
    stops.forEach((stop) => stop());
    stops = [];
  });

  it("pauses the video when the reader is covered, and leaves it paused when uncovered", () => {
    const s = track(setup());
    s.discover.playInline(video);
    expect(s.discover.inlineVideoPaused.value).toBe(false);

    s.readerCovered.value = true;
    expect(s.discover.inlineVideoPaused.value).toBe(true);

    s.readerCovered.value = false;
    expect(s.discover.inlineVideoPaused.value).toBe(true);
    expect(s.discover.inlineVideo.value).toEqual(video);
  });

  it("lets the reader play the video again without being paused straight back", () => {
    const s = track(setup());
    s.discover.playInline(video);
    s.readerCovered.value = true;

    s.discover.markInlineVideoPlaying();

    expect(s.discover.inlineVideoPaused.value).toBe(false);
  });

  it("pauses the video when its tab leaves the screen", () => {
    const s = track(setup());
    s.discover.playInline(video);

    s.onScreenTabIds.value = ["tab-2"];

    expect(s.discover.inlineVideoPaused.value).toBe(true);
  });

  it("closes the video when its tab is closed", () => {
    const s = track(setup());
    s.discover.playInline(video);

    s.openTabIds.value = ["tab-2"];

    expect(s.discover.inlineVideo.value).toBeNull();
  });

  it("pauses the video when chapter narration starts", () => {
    const s = track(setup());
    s.discover.playInline(video);

    s.narration.play();

    expect(s.discover.inlineVideoPaused.value).toBe(true);
    expect(s.narration.isPlaying.value).toBe(true);
  });

  it("pauses chapter narration when the video starts, or plays again", () => {
    const s = track(setup());
    s.narration.play();

    s.discover.playInline(video);
    expect(s.narration.isPlaying.value).toBe(false);
    expect(s.discover.inlineVideoPaused.value).toBe(false);

    s.narration.play();
    expect(s.discover.inlineVideoPaused.value).toBe(true);

    s.discover.markInlineVideoPlaying();
    expect(s.narration.isPlaying.value).toBe(false);
    expect(s.discover.inlineVideoPaused.value).toBe(false);
  });

  it("pauses the video when a playlist starts", () => {
    const s = track(setup());
    s.discover.playInline(video);

    s.playlistTabIds.value = ["tab-1"];

    expect(s.discover.inlineVideoPaused.value).toBe(true);
  });

  it("pauses the video again only when a playlist starts in a tab that had none", () => {
    const s = track(setup());
    s.onScreenTabIds.value = ["tab-1", "tab-2"];
    s.discover.playInline(video);
    s.playlistTabIds.value = ["tab-1"];
    s.discover.markInlineVideoPlaying();

    s.playlistTabIds.value = ["tab-1"];
    expect(s.discover.inlineVideoPaused.value).toBe(false);

    s.playlistTabIds.value = ["tab-1", "tab-2"];
    expect(s.discover.inlineVideoPaused.value).toBe(true);

    s.discover.markInlineVideoPlaying();
    s.playlistTabIds.value = ["tab-2"];
    expect(s.discover.inlineVideoPaused.value).toBe(false);

    s.playlistTabIds.value = ["tab-2", "tab-1"];
    expect(s.discover.inlineVideoPaused.value).toBe(true);
  });

  it("lets the video play when a playlist starts in a tab off screen, then or once that tab is shown beside it", () => {
    const s = track(setup());
    s.discover.playInline(video);

    s.playlistTabIds.value = ["tab-2"];
    expect(s.discover.inlineVideoPaused.value).toBe(false);

    s.onScreenTabIds.value = ["tab-1", "tab-2"];
    expect(s.discover.inlineVideoPaused.value).toBe(false);
  });

  it("pauses the video when the app goes to the background on a phone, and doesn't resume it on return", () => {
    const s = track(setup());
    s.discover.playInline(video);

    s.goToBackground();
    expect(s.discover.inlineVideoPaused.value).toBe(true);

    s.comeBack();
    expect(s.discover.inlineVideoPaused.value).toBe(true);
  });

  it("keeps the video playing in the background where it isn't asked to pause (desktop)", () => {
    const s = track(setup());
    s.pauseInBackground.value = false;
    s.discover.playInline(video);

    s.goToBackground();

    expect(s.discover.inlineVideoPaused.value).toBe(false);
  });

  it("starts a newly picked video playing even if the last one was paused", () => {
    const s = track(setup());
    s.discover.playInline(video);
    s.readerCovered.value = true;
    s.readerCovered.value = false;

    s.discover.playInline({ ...video, id: "video-2" });

    expect(s.discover.inlineVideoPaused.value).toBe(false);
  });

  it("does nothing once stopped", () => {
    const s = setup();
    s.discover.playInline(video);
    s.stop();

    s.readerCovered.value = true;
    s.goToBackground();

    expect(s.discover.inlineVideoPaused.value).toBe(false);
  });
});
