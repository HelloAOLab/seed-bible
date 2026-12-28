import { render } from "preact";
import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import type { PlaylistManager } from "@packages/seed-bible/seed-bible/managers/PlaylistManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

// Stands in for the network: the editor's chunk arrives when a test lets it.
const chunk = {
  arrive: () => {},
  available: true,
  wait: null as Promise<void> | null,
};

/** Registered anew for each test, since a loaded mock is otherwise kept. */
const mockEditorChunk = () =>
  vi.doMock(
    "@packages/seed-bible/seed-bible/components/PlaylistEditor/playlistEditorUi",
    async () => {
      await chunk.wait;
      if (!chunk.available) {
        throw new TypeError("Failed to fetch dynamically imported module");
      }
      return {
        PlaylistEditorPanel: (props: { footerActions?: ComponentChildren }) => (
          <div className="stub-panel">{props.footerActions}</div>
        ),
        PublishButton: () => <button className="stub-publish">Publish</button>,
        PlaylistEditorWorkspace: (props: { children: ComponentChildren }) => (
          <div className="stub-workspace">{props.children}</div>
        ),
        PlaylistEditorToolbarStack: () => <div className="stub-stack" />,
        PlaylistStepNoteSheet: () => <div className="stub-note" />,
        PlaylistReaderHint: () => <div className="stub-hint" />,
      };
    }
  );

describe("loading the playlist editor on demand", () => {
  let container: HTMLDivElement;
  let readerMounts: number;
  const leaveEditorKeepingDraft = vi.fn();
  const isCompactPlaylistEditor = signal(false);
  const state = {
    app: { isCompactPlaylistEditor },
    playlists: { leaveEditorKeepingDraft },
  } as unknown as SeedBibleState;

  function Reader() {
    useEffect(() => {
      readerMounts++;
    }, []);
    return <div className="sb-pane-reader">In the beginning</div>;
  }

  beforeEach(() => {
    // Each test starts as a fresh page, with the editor not yet downloaded.
    vi.resetModules();
    mockEditorChunk();
    chunk.wait = new Promise((resolve) => {
      chunk.arrive = resolve;
    });
    chunk.available = true;
    readerMounts = 0;
    leaveEditorKeepingDraft.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function waitFor(selector: string): Promise<Element> {
    const deadline = Date.now() + 5000;
    for (;;) {
      const element = container.querySelector(selector);
      if (element) {
        return element;
      }
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for ${selector}`);
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  const button = (label: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (el) => el.textContent === label
    )!;

  /** The reader's workspace, and on desktop the side pane beside it. */
  async function openApp(options: { compact: boolean }) {
    const { LazyPlaylistEditorPanel, LazyPlaylistEditorWorkspace } =
      await import("@packages/seed-bible/seed-bible/components/PlaylistEditor/lazyPlaylistEditor");
    isCompactPlaylistEditor.value = options.compact;
    const editing = signal(false);
    function App() {
      return (
        <>
          <LazyPlaylistEditorWorkspace state={state} editing={editing.value}>
            <Reader />
          </LazyPlaylistEditorWorkspace>
          {editing.value && !options.compact ? (
            <LazyPlaylistEditorPanel
              state={state}
              playlists={state.playlists as PlaylistManager}
              tabs={{} as SeedBibleState["tabs"]}
              modals={{} as SeedBibleState["modals"]}
            />
          ) : null}
        </>
      );
    }
    await act(async () => render(<App />, container));
    return editing;
  }

  it("keeps the reader up beside a loading side pane on desktop, then shows the editor", async () => {
    const editing = await openApp({ compact: false });
    await act(async () => {
      editing.value = true;
    });

    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Loading"
    );
    expect(container.querySelector(".sb-pane-reader")).not.toBeNull();
    expect(container.querySelector(".sb-playlist-editor-waiting")).toBeNull();
    // Waiting mustn't remount the reader, which would lose its place.
    expect(readerMounts).toBe(1);

    chunk.arrive();
    await waitFor(".stub-panel .stub-publish");
    expect(
      container.querySelector(".stub-workspace .sb-pane-reader")
    ).not.toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(readerMounts).toBe(2);
  });

  it("shows the notice in the reader's place on a phone", async () => {
    const editing = await openApp({ compact: true });
    await act(async () => {
      editing.value = true;
    });

    expect(
      container.querySelector('.sb-playlist-editor-waiting [role="status"]')
    ).not.toBeNull();

    chunk.arrive();
    await waitFor(".stub-workspace");
    expect(container.querySelector(".sb-playlist-editor-waiting")).toBeNull();
  });

  it.each([
    { where: "in the side pane on desktop", compact: false },
    { where: "on a phone", compact: true },
  ])("can be closed while still downloading, $where", async ({ compact }) => {
    const editing = await openApp({ compact });
    leaveEditorKeepingDraft.mockImplementationOnce(() => {
      editing.value = false;
    });
    await act(async () => {
      editing.value = true;
    });

    expect(container.querySelector('[role="status"]')).not.toBeNull();
    await act(async () => button("Close").click());

    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector(".sb-pane-reader")).not.toBeNull();
    chunk.arrive();
  });

  it("offers a way out that keeps the draft, and a retry, when it can't be downloaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const capture = vi.fn();
    vi.stubGlobal("posthog", { capture });
    const editing = await openApp({ compact: true });
    await act(async () => {
      editing.value = true;
    });
    chunk.available = false;
    chunk.arrive();

    const alert = await waitFor('[role="alert"]');
    expect(alert.textContent).toContain("Couldn't open the playlist editor");
    expect(capture).toHaveBeenCalledWith(
      "playlist_editor_load_failed",
      expect.objectContaining({ retry: false })
    );

    act(() => button("Close").click());
    expect(leaveEditorKeepingDraft).toHaveBeenCalledTimes(1);

    chunk.available = true;
    await act(async () => button("Try again").click());
    await waitFor(".stub-workspace");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
