// @vitest-environment jsdom
import type { MockInstance } from "vitest";
import { fetchMediaDuration } from "@packages/seed-bible/seed-bible/managers/mediaDuration";

const YOUTUBE = "https://www.youtube.com";
const fetchMock = vi.fn();

// Lengths are remembered by URL for the page load, so each test uses its own.
let nextId = 0;
const uniqueId = () => String(1000 + nextId++);

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const players = () => [...document.querySelectorAll("iframe")];

const sendFrom = (iframe: HTMLIFrameElement, data: unknown, origin = YOUTUBE) =>
  window.dispatchEvent(
    new MessageEvent("message", {
      origin,
      source: iframe.contentWindow,
      data: JSON.stringify(data),
    })
  );

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a YouTube video", () => {
  it("is measured by a hidden player that's removed afterwards", async () => {
    const duration = fetchMediaDuration(`https://youtu.be/v${uniqueId()}`);
    await flush();
    const [player] = players();
    expect(player!.style.display).toBe("none");
    expect(new URL(player!.src).searchParams.get("enablejsapi")).toBe("1");
    expect(new URL(player!.src).searchParams.has("autoplay")).toBe(false);

    sendFrom(player!, { info: { duration: 99 } }, "https://evil.example");
    sendFrom(player!, { event: "onReady", info: null });
    sendFrom(player!, { event: "initialDelivery", info: { duration: 0 } });
    sendFrom(player!, { event: "infoDelivery", info: { duration: 635 } });

    await expect(duration).resolves.toBe(635);
    expect(players()).toEqual([]);
  });

  it("has no length when it can't be played here", async () => {
    const duration = fetchMediaDuration(`https://youtu.be/v${uniqueId()}`);
    await flush();
    sendFrom(players()[0]!, { event: "onError", info: 150 });

    await expect(duration).resolves.toBeNull();
    expect(players()).toEqual([]);
  });

  it("has no length when the player never answers", async () => {
    const duration = fetchMediaDuration(`https://youtu.be/v${uniqueId()}`);
    await vi.advanceTimersByTimeAsync(5000);

    await expect(duration).resolves.toBeNull();
    expect(players()).toEqual([]);
  });

  it("has no length while it's live, when the player gives the time since it began", async () => {
    const duration = fetchMediaDuration(
      `https://www.youtube.com/live/v${uniqueId()}`
    );
    await flush();
    sendFrom(players()[0]!, {
      event: "initialDelivery",
      info: { duration: 0, videoData: { isLive: false } },
    });
    sendFrom(players()[0]!, {
      event: "infoDelivery",
      info: { duration: 250000, videoData: { isLive: true } },
    });

    await expect(duration).resolves.toBeNull();
    expect(players()).toEqual([]);
  });

  it("waits its turn, so only one player loads at a time", async () => {
    const first = fetchMediaDuration(`https://youtu.be/v${uniqueId()}`);
    const second = fetchMediaDuration(`https://youtu.be/v${uniqueId()}`);
    await flush();
    expect(players()).toHaveLength(1);

    sendFrom(players()[0]!, { info: { duration: 60 } });
    await expect(first).resolves.toBe(60);
    await flush();
    expect(players()).toHaveLength(1);

    sendFrom(players()[0]!, { info: { duration: 120 } });
    await expect(second).resolves.toBe(120);
  });
});

describe("a Vimeo video", () => {
  it("is looked up once, however often it's asked for", async () => {
    const url = `https://vimeo.com/${uniqueId()}`;
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ duration: 62 })));

    await expect(fetchMediaDuration(url)).resolves.toBe(62);
    await expect(fetchMediaDuration(url)).resolves.toBe(62);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      new URL(fetchMock.mock.calls[0]![0] as string).searchParams.get("url")
    ).toBe(url);
  });

  it("is asked for again after a failure", async () => {
    const url = `https://vimeo.com/${uniqueId()}`;
    fetchMock
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ duration: 62 })));

    await expect(fetchMediaDuration(url)).resolves.toBeNull();
    await expect(fetchMediaDuration(url)).resolves.toBeNull();
    await expect(fetchMediaDuration(url)).resolves.toBe(62);
  });
});

describe("a media file", () => {
  let load: MockInstance<HTMLMediaElement["load"]>;

  beforeEach(() => {
    // jsdom doesn't implement it.
    load = vi
      .spyOn(HTMLMediaElement.prototype, "load")
      .mockImplementation(() => {});
  });

  /** Looks up `url`, answering as the browser's media element would. */
  const measure = (url: string, event: string, seconds: number) => {
    const create = vi.spyOn(document, "createElement");
    const duration = fetchMediaDuration(url);
    const element = create.mock.results.at(-1)!.value as HTMLVideoElement;
    expect(element.preload).toBe("metadata");
    Object.defineProperty(element, "duration", { value: seconds });
    element.dispatchEvent(new Event(event));
    return duration;
  };

  it.each(["mp3", "mp4"])(
    "is measured from its metadata (.%s)",
    async (ext) => {
      await expect(
        measure(`https://example.com/a.${ext}`, "loadedmetadata", 1800.5)
      ).resolves.toBe(1800.5);
    }
  );

  it("has no length when it's a live stream or won't load", async () => {
    await expect(
      measure("https://example.com/live.mp3", "loadedmetadata", Infinity)
    ).resolves.toBeNull();
    await expect(
      measure("https://example.com/gone.mp3", "error", NaN)
    ).resolves.toBeNull();
  });

  it("has no length, and stops downloading, when it never answers", async () => {
    const create = vi.spyOn(document, "createElement");
    const duration = fetchMediaDuration("https://example.com/slow.mp4");
    const element = create.mock.results.at(-1)!.value as HTMLVideoElement;
    // A download only stops if the address is already gone when it reloads.
    let srcWhenReloaded: string | null | undefined;
    load.mockImplementation(() => {
      srcWhenReloaded = element.getAttribute("src");
    });
    await vi.advanceTimersByTimeAsync(5000);

    await expect(duration).resolves.toBeNull();
    expect(srcWhenReloaded).toBeNull();
  });
});

it("looks nothing up for an ordinary page", async () => {
  await expect(
    fetchMediaDuration("https://example.com/essay")
  ).resolves.toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(players()).toEqual([]);
});
