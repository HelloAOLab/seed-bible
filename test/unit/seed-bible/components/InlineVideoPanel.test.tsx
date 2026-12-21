import { render } from "preact";
import { act } from "preact/test-utils";
import { InlineVideoPanel } from "@packages/seed-bible/seed-bible/components/Discover/InlineVideoPanel";
import { stubPageVisibility } from "../testUtils/pageVisibility";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});
vi.mock("@packages/seed-bible/seed-bible/i18n/I18nContext", async () => {
  const { mockI18nContext } = await import("../testUtils/mockI18n");
  return mockI18nContext();
});

describe("InlineVideoPanel watch time", () => {
  let container: HTMLDivElement;
  let visibility: ReturnType<typeof stubPageVisibility>;
  let position: number;
  const onWatched = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    onWatched.mockClear();
    visibility = stubPageVisibility();
    position = 0;
    container = document.createElement("div");
    document.body.appendChild(container);
    act(() =>
      render(
        <InlineVideoPanel
          video={{
            id: "v",
            title: "Sermon",
            url: "https://example.com/sermon.mp4",
            onWatched,
          }}
          onClose={() => {}}
        />,
        container
      )
    );
    Object.defineProperty(container.querySelector("video")!, "currentTime", {
      get: () => position,
    });
    reportPosition();
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    visibility.restore();
    vi.useRealTimers();
  });

  function reportPosition() {
    act(() => {
      container.querySelector("video")!.dispatchEvent(new Event("timeupdate"));
    });
  }

  /** Plays for `seconds` of real time, the player reporting twice a second. */
  function play(seconds: number, speed = 1) {
    for (let i = 0; i < seconds * 2; i++) {
      vi.advanceTimersByTime(500);
      position += 0.5 * speed;
      reportPosition();
    }
  }

  const close = () => act(() => render(null, container));

  it("reports the seconds watched when the video is closed", () => {
    play(30);
    expect(onWatched).not.toHaveBeenCalled();

    close();

    expect(onWatched.mock.calls).toEqual([[30, undefined]]);
  });

  it("doesn't count pauses, skipping ahead or going back", () => {
    play(10);
    vi.advanceTimersByTime(600_000);
    play(5);
    position += 1200;
    reportPosition();
    position -= 900;
    reportPosition();
    play(5);

    close();

    expect(onWatched.mock.calls).toEqual([[20, undefined]]);
  });

  it("counts the time spent on a video played at double speed, not its length", () => {
    play(20, 2);
    close();

    expect(onWatched.mock.calls).toEqual([[20, undefined]]);
  });

  it("reports at once when the page is hidden, then only what's watched after", () => {
    play(10);
    visibility.set("hidden");
    expect(onWatched.mock.calls).toEqual([[10, { leavingPage: true }]]);

    // A video can play on in a background tab until that tab is closed.
    play(7);
    window.dispatchEvent(new Event("pagehide"));
    expect(onWatched).toHaveBeenLastCalledWith(7, { leavingPage: true });

    close();
    expect(onWatched).toHaveBeenCalledTimes(2);
  });

  it("reports nothing for a video that never played", () => {
    vi.advanceTimersByTime(60_000);
    close();

    expect(onWatched).not.toHaveBeenCalled();
  });
});
