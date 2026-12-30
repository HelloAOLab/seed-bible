import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { ReaderTab } from "@packages/seed-bible/seed-bible/managers/TabsManager";
import { PlaylistReturnBar } from "@packages/seed-bible/seed-bible/components/PlaylistReturnBar/PlaylistReturnBar";
import {
  createPlayingState,
  type PlaylistItemData,
} from "@packages/seed-bible/seed-bible/managers/PlaylistManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const resolveBookName = (id: string) =>
  ({ JHN: "John", GEN: "Genesis" })[id] ?? id;

const steps: PlaylistItemData[] = [
  { type: "bible-verse", ref: { bookId: "JHN", chapter: 3, verse: 16 } },
  { type: "bible-verse", ref: { bookId: "GEN", chapter: 1 } },
];

/**
 * A reader tab the playing state can move. jsdom has no reader, so this
 * stands in for the reading state: it records where it was sent.
 */
function fakeTab() {
  const selectTranslationAndChapter = vi.fn(async () => {});
  const tab = {
    id: "tab-1",
    readingState: {
      selectTranslationAndChapter,
      translationId: signal("BSB"),
      bookId: signal<string | null>(null),
      chapterNumber: signal(1),
      chapterData: signal(null),
      decorateVerses: vi.fn(() => "decoration"),
      removeDecoration: vi.fn(),
    },
  } as unknown as ReaderTab;
  return { tab, selectTranslationAndChapter };
}

describe("PlaylistReturnBar", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  async function renderBar() {
    const { tab, selectTranslationAndChapter } = fakeTab();
    const playing = createPlayingState(
      [{ id: "p1", title: "Playlist", description: null, items: steps }],
      tab
    );
    await act(() => playing.jumpTo(0));
    act(() => {
      render(
        <PlaylistReturnBar
          playing={playing}
          resolveBookName={resolveBookName}
          layout="mobile"
        />,
        container
      );
    });
    selectTranslationAndChapter.mockClear();
    return { playing, selectTranslationAndChapter };
  }

  const bar = () =>
    container.querySelector<HTMLButtonElement>(".sb-playlist-return-bar");

  it("shows nothing while the reader is on the step", async () => {
    await renderBar();

    expect(bar()).toBeNull();
  });

  it("offers the way back, naming the step, once a link takes the reader away", async () => {
    const { playing } = await renderBar();

    await act(() => playing.visitReference({ book: "ROM", chapter: 5 }));

    expect(bar()?.textContent).toContain("Go back to where you were");
    expect(bar()?.textContent).toContain("John 3:16");
  });

  it("takes the reader back to the step when tapped, and goes away", async () => {
    const { playing, selectTranslationAndChapter } = await renderBar();
    await act(() => playing.visitReference({ book: "ROM", chapter: 5 }));
    selectTranslationAndChapter.mockClear();

    await act(async () => bar()!.click());

    expect(selectTranslationAndChapter).toHaveBeenCalledWith("BSB", "JHN", 3, {
      scrollToVerse: 16,
    });
    expect(playing.currentIndex.value).toBe(0);
    expect(bar()).toBeNull();
  });

  it("goes away when another step is chosen instead", async () => {
    const { playing } = await renderBar();
    await act(() => playing.visitReference({ book: "ROM", chapter: 5 }));

    await act(() => playing.jumpTo(1));

    expect(bar()).toBeNull();
  });
});
