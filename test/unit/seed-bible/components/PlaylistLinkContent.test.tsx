import { render } from "preact";
import { act } from "preact/test-utils";
import { PlaylistLinkContent } from "@packages/seed-bible/seed-bible/components/PlaylistLinkContent/PlaylistLinkContent";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nContext", async () => {
  const { mockI18nContext } = await import("../testUtils/mockI18n");
  return mockI18nContext();
});

describe("PlaylistLinkContent", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("shows a link's preview image, site, title, and description above the Open button", () => {
    act(() => {
      render(
        <PlaylistLinkContent
          url="https://example.com/page"
          preview={{
            title: "Page title",
            description: "What the page is about.",
            imageUrl: "https://example.com/og.png",
            imageAlt: "A cover",
            siteName: "Example",
          }}
        />,
        container
      );
    });

    const image = container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe("https://example.com/og.png");
    expect(image.getAttribute("alt")).toBe("A cover");
    expect(container.textContent).toContain("Example");
    expect(container.textContent).toContain("Page title");
    expect(container.textContent).toContain("What the page is about.");
    expect(
      container
        .querySelector(".sb-play-playlist-open-button")!
        .getAttribute("href")
    ).toBe("https://example.com/page");
  });

  it("shows just the URL and Open button when there is no preview", () => {
    act(() => {
      render(<PlaylistLinkContent url="https://example.com/page" />, container);
    });

    expect(container.querySelector("img")).toBeNull();
    expect(
      container.querySelector(".sb-play-playlist-link-preview")
    ).toBeNull();
    expect(container.textContent).toContain("https://example.com/page");
  });

  it("leaves out a stored image URL that isn't http(s)", () => {
    act(() => {
      render(
        <PlaylistLinkContent
          url="https://example.com/page"
          preview={{ title: "Page title", imageUrl: "javascript:alert(1)" }}
        />,
        container
      );
    });

    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("Page title");
  });

  it("embeds a video link without a preview card", () => {
    act(() => {
      render(
        <PlaylistLinkContent
          url="https://www.youtube.com/watch?v=abc123"
          preview={{ title: "A video" }}
        />,
        container
      );
    });

    expect(container.querySelector("iframe")).not.toBeNull();
    expect(
      container.querySelector(".sb-play-playlist-link-preview")
    ).toBeNull();
  });

  it("starts a YouTube video playing from a given second", () => {
    act(() => {
      render(
        <PlaylistLinkContent
          url="https://www.youtube.com/watch?v=abc123"
          autoplay
          startAt={42.7}
        />,
        container
      );
    });

    const src = new URL(container.querySelector("iframe")!.src);
    expect(src.pathname).toBe("/embed/abc123");
    expect(src.searchParams.get("autoplay")).toBe("1");
    expect(src.searchParams.get("start")).toBe("42");
  });

  it("starts a Vimeo video from a given second", () => {
    act(() => {
      render(
        <PlaylistLinkContent url="https://vimeo.com/12345" startAt={90} />,
        container
      );
    });

    expect(container.querySelector("iframe")!.src).toBe(
      "https://player.vimeo.com/video/12345#t=90s"
    );
  });

  it("starts a video file from a given second and reports its position as it plays", () => {
    const onTimeUpdate = vi.fn();
    act(() => {
      render(
        <PlaylistLinkContent
          url="https://example.com/clip.mp4"
          startAt={12}
          onTimeUpdate={onTimeUpdate}
        />,
        container
      );
    });

    const video = container.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("https://example.com/clip.mp4#t=12");

    Object.defineProperty(video, "currentTime", { value: 15.5 });
    act(() => {
      video.dispatchEvent(new Event("timeupdate"));
    });
    expect(onTimeUpdate).toHaveBeenLastCalledWith(15.5);
  });

  it("reports a YouTube video's position from the player's messages, and ignores other pages", () => {
    const onTimeUpdate = vi.fn();
    act(() => {
      render(
        <PlaylistLinkContent
          url="https://www.youtube.com/watch?v=abc123"
          onTimeUpdate={onTimeUpdate}
        />,
        container
      );
    });
    const iframe = container.querySelector("iframe")!;
    expect(new URL(iframe.src).searchParams.get("enablejsapi")).toBe("1");

    const send = (origin: string, currentTime: number) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin,
          source: iframe.contentWindow,
          data: JSON.stringify({
            event: "infoDelivery",
            info: { currentTime },
          }),
        })
      );

    send("https://evil.example", 99);
    expect(onTimeUpdate).not.toHaveBeenCalled();

    send("https://www.youtube.com", 33.2);
    expect(onTimeUpdate).toHaveBeenLastCalledWith(33.2);
  });

  function renderPlayer(
    url: string,
    props: {
      paused?: boolean;
      onPlay?: () => void;
      onPause?: () => void;
      onTimeUpdate?: (seconds: number) => void;
    } = {}
  ) {
    act(() => {
      render(<PlaylistLinkContent url={url} {...props} />, container);
    });
  }

  const messagesSentTo = (spy: {
    mock: { calls: unknown[][] };
  }): Record<string, unknown>[] =>
    spy.mock.calls.map(([message]) => JSON.parse(message as string));

  const sendFrom = (iframe: HTMLIFrameElement, origin: string, data: unknown) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin,
          source: iframe.contentWindow,
          data: JSON.stringify(data),
        })
      );
    });

  it("asks a YouTube video to pause, keeping its place, once it's paused", () => {
    renderPlayer("https://www.youtube.com/watch?v=abc123", { paused: false });
    const iframe = container.querySelector("iframe")!;
    expect(new URL(iframe.src).searchParams.get("enablejsapi")).toBe("1");
    const post = vi.spyOn(iframe.contentWindow!, "postMessage");

    renderPlayer("https://www.youtube.com/watch?v=abc123", { paused: true });

    expect(container.querySelector("iframe")).toBe(iframe);
    expect(messagesSentTo(post)).toContainEqual({
      event: "command",
      func: "pauseVideo",
      args: [],
    });
    expect(post.mock.calls.at(-1)![1]).toBe("https://www.youtube.com");
  });

  it("asks a Vimeo video to pause once it's paused", () => {
    renderPlayer("https://vimeo.com/12345", { paused: false });
    const iframe = container.querySelector("iframe")!;
    const post = vi.spyOn(iframe.contentWindow!, "postMessage");

    renderPlayer("https://vimeo.com/12345", { paused: true });

    expect(messagesSentTo(post)).toContainEqual({ method: "pause" });
    expect(post.mock.calls.at(-1)![1]).toBe("https://player.vimeo.com");
  });

  it("pauses a video file once it's paused", () => {
    renderPlayer("https://example.com/clip.mp4", { paused: false });
    const video = container.querySelector("video")!;
    Object.defineProperty(video, "paused", {
      value: false,
      configurable: true,
    });
    const pause = vi.spyOn(video, "pause").mockImplementation(() => {});

    renderPlayer("https://example.com/clip.mp4", { paused: true });

    expect(pause).toHaveBeenCalledOnce();
  });

  it("reports a YouTube video starting to play once per start, not on every status update", () => {
    const onPlay = vi.fn();
    renderPlayer("https://www.youtube.com/watch?v=abc123", { onPlay });
    const iframe = container.querySelector("iframe")!;
    const youtube = "https://www.youtube.com";

    sendFrom(iframe, "https://evil.example", {
      event: "onStateChange",
      info: 1,
    });
    expect(onPlay).not.toHaveBeenCalled();

    sendFrom(iframe, youtube, { event: "onStateChange", info: 1 });
    sendFrom(iframe, youtube, {
      event: "infoDelivery",
      info: { playerState: 1 },
    });
    expect(onPlay).toHaveBeenCalledOnce();

    // Paused (2), then played again.
    sendFrom(iframe, youtube, { event: "onStateChange", info: 2 });
    sendFrom(iframe, youtube, {
      event: "infoDelivery",
      info: { playerState: 1 },
    });
    expect(onPlay).toHaveBeenCalledTimes(2);
  });

  it("reports a Vimeo video playing once it's listened for play", () => {
    const onPlay = vi.fn();
    renderPlayer("https://vimeo.com/12345", { onPlay });
    const iframe = container.querySelector("iframe")!;
    const post = vi.spyOn(iframe.contentWindow!, "postMessage");
    const vimeo = "https://player.vimeo.com";

    sendFrom(iframe, vimeo, { event: "ready" });
    expect(messagesSentTo(post)).toContainEqual({
      method: "addEventListener",
      value: "play",
    });

    sendFrom(iframe, vimeo, { event: "play" });
    expect(onPlay).toHaveBeenCalledOnce();
  });

  it("reports a YouTube video being paused once per pause, by its own controls or the page", () => {
    const onPause = vi.fn();
    renderPlayer("https://www.youtube.com/watch?v=abc123", { onPause });
    const iframe = container.querySelector("iframe")!;
    const youtube = "https://www.youtube.com";

    sendFrom(iframe, youtube, { event: "onStateChange", info: 1 });
    expect(onPause).not.toHaveBeenCalled();

    sendFrom(iframe, youtube, { event: "onStateChange", info: 2 });
    sendFrom(iframe, youtube, {
      event: "infoDelivery",
      info: { playerState: 2 },
    });
    expect(onPause).toHaveBeenCalledOnce();
  });

  it("ignores YouTube messages whose info is a bare number, such as an error", () => {
    const onPlay = vi.fn();
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener("error", onError);
    try {
      renderPlayer("https://www.youtube.com/watch?v=abc123", { onPlay });
      const iframe = container.querySelector("iframe")!;

      sendFrom(iframe, "https://www.youtube.com", {
        event: "onError",
        info: 150,
      });

      expect(errors).toEqual([]);
      expect(onPlay).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("error", onError);
    }
  });

  it("reports a Vimeo video being paused once it's listened for pauses", () => {
    const onPause = vi.fn();
    renderPlayer("https://vimeo.com/12345", { onPause });
    const iframe = container.querySelector("iframe")!;
    const post = vi.spyOn(iframe.contentWindow!, "postMessage");
    const vimeo = "https://player.vimeo.com";

    sendFrom(iframe, vimeo, { event: "ready" });
    expect(messagesSentTo(post)).toContainEqual({
      method: "addEventListener",
      value: "pause",
    });

    sendFrom(iframe, vimeo, { event: "pause" });
    expect(onPause).toHaveBeenCalledOnce();
  });

  it("reports a Vimeo video's position once it's listened for it", () => {
    const onTimeUpdate = vi.fn();
    renderPlayer("https://vimeo.com/12345", { onTimeUpdate });
    const iframe = container.querySelector("iframe")!;
    const post = vi.spyOn(iframe.contentWindow!, "postMessage");
    const vimeo = "https://player.vimeo.com";

    sendFrom(iframe, vimeo, { event: "ready" });
    expect(messagesSentTo(post)).toContainEqual({
      method: "addEventListener",
      value: "timeupdate",
    });

    sendFrom(iframe, vimeo, {
      event: "timeupdate",
      data: { duration: 60, percent: 0.2, seconds: 12.5 },
    });
    expect(onTimeUpdate.mock.calls).toEqual([[12.5]]);
  });

  it("reports a video file being paused, but not when it has simply ended", () => {
    const onPause = vi.fn();
    renderPlayer("https://example.com/clip.mp4", { onPause });
    const video = container.querySelector("video")!;
    let ended = false;
    Object.defineProperty(video, "ended", { get: () => ended });

    act(() => {
      video.dispatchEvent(new Event("pause"));
    });
    expect(onPause).toHaveBeenCalledOnce();

    ended = true;
    act(() => {
      video.dispatchEvent(new Event("pause"));
    });
    expect(onPause).toHaveBeenCalledOnce();
  });

  it("reports a video file playing", () => {
    const onPlay = vi.fn();
    renderPlayer("https://example.com/clip.mp4", { onPlay });

    act(() => {
      container.querySelector("video")!.dispatchEvent(new Event("play"));
    });

    expect(onPlay).toHaveBeenCalledOnce();
  });

  it("keeps asking YouTube to send its messages until it answers", () => {
    vi.useFakeTimers();
    try {
      renderPlayer("https://www.youtube.com/watch?v=abc123", {
        onPlay: () => {},
      });
      const iframe = container.querySelector("iframe")!;
      const post = vi.spyOn(iframe.contentWindow!, "postMessage");
      const asks = () =>
        messagesSentTo(post).filter((m) => m.event === "listening").length;

      vi.advanceTimersByTime(750);
      expect(asks()).toBe(3);

      sendFrom(iframe, "https://www.youtube.com", {
        event: "infoDelivery",
        info: { currentTime: 1 },
      });
      vi.advanceTimersByTime(1000);
      expect(asks()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a plain video link's URL alone when no playback options are given", () => {
    act(() => {
      render(
        <PlaylistLinkContent url="https://www.youtube.com/watch?v=abc123" />,
        container
      );
    });

    expect(container.querySelector("iframe")!.src).toBe(
      "https://www.youtube.com/embed/abc123"
    );
  });
});
