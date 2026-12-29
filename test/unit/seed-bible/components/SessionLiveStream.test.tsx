import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { SessionStreamButton } from "@packages/seed-bible/seed-bible/components/SessionLiveStream/SessionLiveStream";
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

describe("Watch the stream in a shared session", () => {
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
