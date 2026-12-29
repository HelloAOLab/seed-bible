import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import {
  SessionLiveStreamFeature,
  SessionStreamButton,
} from "@packages/seed-bible/seed-bible/components/SessionLiveStream/SessionLiveStream";
import { createDiscoverManager } from "@packages/seed-bible/seed-bible/managers/DiscoverManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import type {
  BibleReadingSession,
  SessionOptions,
} from "@packages/seed-bible/seed-bible/managers/SessionsManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const YOUTUBE_LIVE = "https://www.youtube.com/live/abc123";

describe("a shared session's livestream", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
  });

  function setup(options: Partial<SessionOptions>) {
    const modals = createModalManager();
    const discover = createDiscoverManager({ modals });
    const state = { discover, modals } as unknown as SeedBibleState;
    const sessionOptions = signal({
      title: null,
      streamUrl: null,
      thumbnailUrl: null,
      ...options,
    } as SessionOptions);
    const session = {
      options: sessionOptions,
    } as unknown as BibleReadingSession;
    return { state, session, sessionOptions, discover, modals };
  }

  const poster = () =>
    container.querySelector<HTMLElement>(".sb-session-live-stream-poster");

  it("isn't featured until the host adds a stream link, then appears", () => {
    const { state, session, sessionOptions } = setup({ title: "Sunday" });
    act(() =>
      render(
        <SessionLiveStreamFeature state={state} session={session} />,
        container
      )
    );
    expect(container.querySelector(".sb-session-live-stream")).toBeNull();

    act(() => {
      sessionOptions.value = {
        ...sessionOptions.value,
        streamUrl: YOUTUBE_LIVE,
        thumbnailUrl: "https://example.com/sunday.jpg",
      };
    });
    expect(
      container.querySelector(".sb-session-live-stream-title")?.textContent
    ).toBe("Sunday");
    expect(
      container
        .querySelector(".sb-session-live-stream-image")
        ?.getAttribute("src")
    ).toBe("https://example.com/sunday.jpg");
  });

  it("pictures a YouTube stream by its own picture when the host gave none", () => {
    const { state, session } = setup({ streamUrl: YOUTUBE_LIVE });
    act(() =>
      render(
        <SessionLiveStreamFeature state={state} session={session} />,
        container
      )
    );
    expect(
      container
        .querySelector(".sb-session-live-stream-image")
        ?.getAttribute("src")
    ).toBe("https://i.ytimg.com/vi/abc123/hqdefault.jpg");
  });

  it("plays in the reader's video player when pressed, and says it's playing", () => {
    const { state, session, discover } = setup({
      title: "Sunday",
      streamUrl: YOUTUBE_LIVE,
    });
    act(() =>
      render(
        <SessionLiveStreamFeature state={state} session={session} />,
        container
      )
    );
    expect(poster()!.getAttribute("aria-label")).toBe("Play Sunday");
    expect(poster()!.getAttribute("aria-pressed")).toBe("false");

    act(() => poster()!.click());

    expect(discover.inlineVideo.value).toMatchObject({
      title: "Sunday",
      url: YOUTUBE_LIVE,
    });
    expect(poster()!.getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Playing");

    act(() => discover.pauseInlineVideo());
    expect(poster()!.getAttribute("aria-pressed")).toBe("false");
    expect(container.textContent).not.toContain("Playing");
  });

  it("goes back to a play button when another video takes the player", () => {
    const { state, session, discover } = setup({ streamUrl: YOUTUBE_LIVE });
    act(() =>
      render(
        <SessionLiveStreamFeature state={state} session={session} />,
        container
      )
    );
    act(() => poster()!.click());
    // Without a title it's still named, so the player has a heading.
    expect(discover.inlineVideo.value?.title).toBe("Live stream");

    act(() =>
      discover.playInline({
        id: "other",
        title: "Another video",
        url: "https://vimeo.com/1234",
      })
    );
    expect(poster()!.getAttribute("aria-pressed")).toBe("false");
  });

  it("opens a stream the player can't show in a new tab instead", () => {
    const { state, session, discover } = setup({
      title: "Sunday",
      streamUrl: "https://facebook.com/ourchurch/live",
    });
    act(() =>
      render(
        <SessionLiveStreamFeature state={state} session={session} />,
        container
      )
    );
    const link = poster() as HTMLAnchorElement;
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe(
      "https://facebook.com/ourchurch/live"
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("aria-label")).toBe("Open Sunday in a new tab");
    expect(discover.inlineVideo.value).toBeNull();
  });

  it("has the participants' Watch the stream button play it in the reader too", () => {
    const { state, session, discover } = setup({
      title: "Sunday",
      streamUrl: YOUTUBE_LIVE,
    });
    const onPlay = vi.fn();
    act(() =>
      render(
        <SessionStreamButton state={state} session={session} onPlay={onPlay} />,
        container
      )
    );
    const button = container.querySelector<HTMLElement>("button")!;
    expect(button.textContent).toContain("Watch the stream");

    act(() => button.click());
    expect(discover.inlineVideo.value?.url).toBe(YOUTUBE_LIVE);
    expect(onPlay).toHaveBeenCalled();
  });

  it("keeps Watch the stream as a link for a stream the player can't show", () => {
    const { state, session } = setup({
      streamUrl: "https://facebook.com/ourchurch/live",
    });
    act(() =>
      render(<SessionStreamButton state={state} session={session} />, container)
    );
    const link = container.querySelector("a")!;
    expect(link.getAttribute("href")).toBe(
      "https://facebook.com/ourchurch/live"
    );
    expect(container.querySelector("button")).toBeNull();
  });
});
